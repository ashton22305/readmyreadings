import { describe, expect, it } from 'vitest';
import { KOKORO_CHANNEL_SLICES } from '../src/lib/tts/kokoro-slices';
import { patchKokoroForWebGpu, UnexpectedModelError, usesWebGpu } from '../src/lib/tts/kokoro-patch';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// A small, test-local ONNX protobuf writer. The synthetic graphs exercise the same wire format as the
// real model without loading the optional 326 MB Kokoro checkpoint.
function concat(parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function encodeVarint(value: number | bigint): Uint8Array {
  let remaining = BigInt.asUintN(64, BigInt(value));
  const bytes: number[] = [];
  do {
    let byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    if (remaining) byte |= 0x80;
    bytes.push(byte);
  } while (remaining);
  return Uint8Array.from(bytes);
}

function lengthField(field: number, payload: Uint8Array): Uint8Array {
  return concat([encodeVarint((field << 3) | 2), encodeVarint(payload.length), payload]);
}

function intField(field: number, value: number): Uint8Array {
  return concat([encodeVarint(field << 3), encodeVarint(value)]);
}

function stringField(field: number, value: string): Uint8Array {
  return lengthField(field, encoder.encode(value));
}

function fixed64Field(field: number, value: bigint): Uint8Array {
  const payload = new Uint8Array(8);
  new DataView(payload.buffer).setBigUint64(0, value, true);
  return concat([encodeVarint((field << 3) | 1), payload]);
}

function fixed32Field(field: number, value: number): Uint8Array {
  const payload = new Uint8Array(4);
  new DataView(payload.buffer).setUint32(0, value, true);
  return concat([encodeVarint((field << 3) | 5), payload]);
}

function attributeInt(name: string, value: number): Uint8Array {
  return lengthField(5, concat([stringField(1, name), intField(3, value), intField(20, 2)]));
}

function attributeInts(name: string, values: number[], packed = false): Uint8Array {
  const encoded = values.map((value) => encodeVarint(value));
  const valuesFields = packed
    ? [lengthField(8, concat(encoded))]
    : encoded.map((value) => concat([encodeVarint(8 << 3), value]));
  return lengthField(5, concat([stringField(1, name), ...valuesFields, intField(20, 7)]));
}

function nodePayload(
  op: string,
  name: string,
  inputs: string[],
  outputs: string[],
  attributes: Uint8Array[] = [],
): Uint8Array {
  return concat([
    ...inputs.map((input) => stringField(1, input)),
    ...outputs.map((output) => stringField(2, output)),
    stringField(3, name),
    stringField(4, op),
    ...attributes,
  ]);
}

function node(
  op: string,
  name: string,
  inputs: string[],
  outputs: string[],
  attributes: Uint8Array[] = [],
): Uint8Array {
  return lengthField(1, nodePayload(op, name, inputs, outputs, attributes));
}

// Unknown fixed-width fields are deliberately included in some nodes. They must survive untouched when
// the containing node is not one of the Kokoro nodes being rewritten.
function nodeWithUnknownFields(
  op: string,
  name: string,
  inputs: string[],
  outputs: string[],
  attributes: Uint8Array[] = [],
): Uint8Array {
  return lengthField(
    1,
    concat([
      nodePayload(op, name, inputs, outputs, attributes),
      fixed64Field(20, 0x0102030405060708n),
      fixed32Field(21, 0x01020304),
    ]),
  );
}

function tensor(name: string, type: number, dims: number[], data: BigInt64Array | Float32Array): Uint8Array {
  return lengthField(
    5,
    concat([
      ...dims.map((dim) => intField(1, dim)),
      intField(2, type),
      stringField(8, name),
      lengthField(9, new Uint8Array(data.buffer, data.byteOffset, data.byteLength)),
    ]),
  );
}

// ValueInfoProto with a tensor type and shape, used to declare the synthetic graph's external inputs.
function valueInfo(field: number, name: string, type: number, dims: number[]): Uint8Array {
  const shape = concat(dims.map((dim) => lengthField(1, intField(1, dim))));
  const tensorType = concat([intField(1, type), lengthField(2, shape)]);
  return lengthField(field, concat([stringField(1, name), lengthField(2, lengthField(1, tensorType))]));
}

const GEN = '/decoder/decoder/generator/';
const ISTFT = `${GEN}istft/stft/`;
const PITCH_SIN = `${GEN}m_source/l_sin_gen/Sin`;
const FLOAT = 1;
const INT64 = 7;

interface ConvSpec {
  name: string;
  cin: number;
  cout: number;
  stride: number;
  kernel: number;
  pads: [number, number];
  bias: boolean;
  optionalAttrs?: boolean;
}

const CONV_SPECS: ConvSpec[] = [
  {
    name: `${GEN}ups.0/ConvTranspose`,
    cin: 512,
    cout: 256,
    stride: 10,
    kernel: 20,
    pads: [5, 5],
    bias: true,
  },
  {
    name: `${GEN}ups.1/ConvTranspose`,
    cin: 256,
    cout: 128,
    stride: 6,
    kernel: 12,
    pads: [3, 3],
    bias: false,
    optionalAttrs: false,
  },
  {
    name: `${ISTFT}ConvTranspose`,
    cin: 22,
    cout: 1,
    stride: 5,
    kernel: 20,
    pads: [0, 0],
    bias: true,
  },
];

function sliceNode(
  name: string,
  input: string,
  output: string,
  starts: number[],
  ends: number[],
  axes: number[],
): Uint8Array {
  // Opset-10 Slice attributes also exercise packed repeated-int decoding in the reader.
  return node(
    'Slice',
    name,
    [input],
    [output],
    [attributeInts('starts', starts, true), attributeInts('ends', ends, true), attributeInts('axes', axes, true)],
  );
}

function convNode(spec: ConvSpec, overrides: Record<string, number[] | undefined> = {}): Uint8Array {
  const attributes: Record<string, number[] | undefined> = {
    strides: [spec.stride],
    kernel_shape: [spec.kernel],
    pads: [...spec.pads],
  };
  if (spec.optionalAttrs !== false) {
    attributes.group = [1];
    attributes.dilations = [1];
    attributes.output_padding = [0];
  }
  Object.assign(attributes, overrides);
  const inputs = [`${spec.name}/x`, `${spec.name}/w`];
  if (spec.bias) inputs.push(`${spec.name}/b`);
  return node(
    'ConvTranspose',
    spec.name,
    inputs,
    [`${spec.name}/out`],
    Object.entries(attributes).flatMap(([name, values]) => {
      if (values === undefined) return [];
      if (name === 'group' && values.length === 1) return [attributeInt(name, values[0]!)];
      return [attributeInts(name, values, true)];
    }),
  );
}

function graphInputs(): Uint8Array[] {
  const inputs = [
    valueInfo(11, 'channel_data', FLOAT, [1, 4096, 4]),
    valueInfo(11, 'window_sum', FLOAT, [20]),
    valueInfo(11, 'istft_window', FLOAT, [1, 1, 100]),
    valueInfo(11, 'pitch_angle', FLOAT, [1]),
  ];
  for (const spec of CONV_SPECS) {
    inputs.push(valueInfo(11, `${spec.name}/x`, FLOAT, [1, spec.cin, 8]));
    inputs.push(valueInfo(11, `${spec.name}/w`, FLOAT, [spec.cin, spec.cout, spec.kernel]));
    if (spec.bias) inputs.push(valueInfo(11, `${spec.name}/b`, FLOAT, [spec.cout]));
  }
  return inputs;
}

function defaultNodes(): Uint8Array[] {
  const channelNodes = KOKORO_CHANNEL_SLICES.flatMap(([start, end, names]) =>
    names.map((name) => sliceNode(name, 'channel_data', `${name}/out`, [start], [end], [1])),
  );
  return [
    node('Squeeze', `${ISTFT}Squeeze`, ['window_sum'], [`${ISTFT}Squeeze_output_0`]),
    ...channelNodes,
    sliceNode(`${ISTFT}Slice_1`, 'window_sum', 'window_sum_slice', [0], [20], [0]),
    sliceNode(`${ISTFT}Slice_3`, 'istft_window', 'istft_window_3', [10], [1000], [2]),
    sliceNode(`${ISTFT}Slice_4`, 'istft_window', 'istft_window_4', [0], [-10], [2]),
    node('Sin', PITCH_SIN, ['pitch_angle'], ['pitch_sine']),
    ...CONV_SPECS.map((spec) => convNode(spec)),
    nodeWithUnknownFields('Relu', 'preserved/relu', ['channel_data'], ['preserved_relu']),
    nodeWithUnknownFields(
      'Slice',
      'preserved/integer_slice',
      ['channel_data'],
      ['preserved_integer_slice'],
      [attributeInts('starts', [0]), attributeInts('ends', [4]), attributeInts('axes', [2])],
    ),
  ];
}

const MODEL_PREFIX = concat([fixed64Field(30, 0x1112131415161718n), fixed32Field(31, 0x21222324)]);
const MODEL_SUFFIX = lengthField(32, encoder.encode('preserved model suffix'));

function makeModel(nodes: Uint8Array[] = defaultNodes()): Uint8Array {
  const graph = concat([
    stringField(2, 'synthetic Kokoro graph'),
    ...graphInputs(),
    ...nodes,
    tensor('preserved_initializer', INT64, [3], BigInt64Array.from([1n, 2n, 3n])),
    fixed64Field(20, 0x0102030405060708n),
    fixed32Field(21, 0x01020304),
  ]);
  return concat([MODEL_PREFIX, lengthField(7, graph), MODEL_SUFFIX]);
}

// The reader below is intentionally test-local as well. It lets the assertions inspect the rewritten
// graph rather than merely checking that patching returned some bytes.
interface Field {
  field: number;
  wire: number;
  start: number;
  end: number;
  fieldStart: number;
}

function decodeVarint(buffer: Uint8Array, start: number): [bigint, number] {
  let position = start;
  let result = 0n;
  let shift = 0n;
  for (;;) {
    if (position >= buffer.length) throw new Error('Truncated varint');
    const byte = buffer[position++]!;
    result |= BigInt(byte & 0x7f) << shift;
    if (!(byte & 0x80)) return [result, position];
    shift += 7n;
  }
}

function* decodeFields(buffer: Uint8Array, start = 0, end = buffer.length): Generator<Field> {
  let position = start;
  while (position < end) {
    const fieldStart = position;
    let key: bigint;
    [key, position] = decodeVarint(buffer, position);
    const field = Number(key >> 3n);
    const wire = Number(key & 7n);
    let valueStart = position;
    let valueEnd: number;
    if (wire === 0) [, valueEnd] = decodeVarint(buffer, position);
    else if (wire === 1) valueEnd = position + 8;
    else if (wire === 5) valueEnd = position + 4;
    else if (wire === 2) {
      let length: bigint;
      [length, valueStart] = decodeVarint(buffer, position);
      valueEnd = valueStart + Number(length);
    } else throw new Error(`Unsupported protobuf wire type ${wire}`);
    if (valueEnd > end) throw new Error('Truncated protobuf field');
    position = valueEnd;
    yield { field, wire, start: valueStart, end: valueEnd, fieldStart };
  }
}

function decodeText(buffer: Uint8Array, field: Field): string {
  return decoder.decode(buffer.subarray(field.start, field.end));
}

function decodeInts(buffer: Uint8Array, field: Field): number[] {
  if (field.wire === 0) return [Number(BigInt.asIntN(64, decodeVarint(buffer, field.start)[0]))];
  const values: number[] = [];
  for (let position = field.start; position < field.end;) {
    let value: bigint;
    [value, position] = decodeVarint(buffer, position);
    values.push(Number(BigInt.asIntN(64, value)));
  }
  return values;
}

interface DecodedNode {
  name: string;
  op: string;
  inputs: string[];
  outputs: string[];
  attrs: Record<string, number[]>;
  raw: Uint8Array;
}

function decodeNode(buffer: Uint8Array, field: Field): DecodedNode {
  const result: DecodedNode = {
    name: '',
    op: '',
    inputs: [],
    outputs: [],
    attrs: {},
    raw: buffer.subarray(field.fieldStart, field.end),
  };
  for (const nested of decodeFields(buffer, field.start, field.end)) {
    if (nested.field === 1) result.inputs.push(decodeText(buffer, nested));
    else if (nested.field === 2) result.outputs.push(decodeText(buffer, nested));
    else if (nested.field === 3) result.name = decodeText(buffer, nested);
    else if (nested.field === 4) result.op = decodeText(buffer, nested);
    else if (nested.field === 5) {
      let name = '';
      const values: number[] = [];
      for (const attribute of decodeFields(buffer, nested.start, nested.end)) {
        if (attribute.field === 1) name = decodeText(buffer, attribute);
        else if (attribute.field === 3 || attribute.field === 8) values.push(...decodeInts(buffer, attribute));
      }
      result.attrs[name] = values;
    }
  }
  return result;
}

interface DecodedTensor {
  name: string;
  type: number;
  dims: number[];
  raw: Uint8Array;
  values: number[];
}

function decodeTensor(buffer: Uint8Array, field: Field): DecodedTensor {
  let name = '';
  let type = 0;
  const dims: number[] = [];
  let raw: Uint8Array = new Uint8Array();
  for (const nested of decodeFields(buffer, field.start, field.end)) {
    if (nested.field === 1) dims.push(...decodeInts(buffer, nested));
    else if (nested.field === 2) type = decodeInts(buffer, nested)[0]!;
    else if (nested.field === 8) name = decodeText(buffer, nested);
    else if (nested.field === 9) raw = buffer.subarray(nested.start, nested.end);
  }
  let values: number[] = [];
  if (raw.byteLength) {
    // Copy so the typed-array view does not depend on the protobuf buffer's alignment.
    const copy = raw.slice();
    if (type === INT64) values = Array.from(new BigInt64Array(copy.buffer), Number);
    else if (type === FLOAT) values = Array.from(new Float32Array(copy.buffer));
  }
  return { name, type, dims, raw, values };
}

interface DecodedGraph {
  nodes: DecodedNode[];
  initializers: Map<string, DecodedTensor>;
  rawFields: Uint8Array[];
}

function decodeGraph(model: Uint8Array): DecodedGraph {
  let graph: Field | undefined;
  for (const field of decodeFields(model)) if (field.field === 7) graph = field;
  if (!graph) throw new Error('No graph');
  const nodes: DecodedNode[] = [];
  const initializers = new Map<string, DecodedTensor>();
  const rawFields: Uint8Array[] = [];
  for (const field of decodeFields(model, graph.start, graph.end)) {
    if (field.field === 1) nodes.push(decodeNode(model, field));
    else if (field.field === 5) {
      const initializer = decodeTensor(model, field);
      initializers.set(initializer.name, initializer);
    } else rawFields.push(model.subarray(field.fieldStart, field.end));
  }
  return { nodes, initializers, rawFields };
}

function getNode(graph: DecodedGraph, name: string): DecodedNode {
  const result = graph.nodes.find((node) => node.name === name);
  if (!result) throw new Error(`Missing node ${name}`);
  return result;
}

describe('usesWebGpu', () => {
  it('recognizes string and object providers', () => {
    expect(usesWebGpu({ executionProviders: ['webgpu'] })).toBe(true);
    expect(usesWebGpu({ executionProviders: [{ name: 'webgpu', preferredLayout: 'NCHW' }] })).toBe(true);
    expect(usesWebGpu({ executionProviders: ['wasm', 'WebGPU'] })).toBe(false);
    expect(usesWebGpu({ executionProviders: [{ name: 'wasm' }, {}] })).toBe(false);
  });

  it('handles null options, provider lists, and provider entries', () => {
    expect(usesWebGpu(undefined)).toBe(false);
    expect(usesWebGpu(null)).toBe(false);
    expect(usesWebGpu('webgpu')).toBe(false);
    expect(usesWebGpu({})).toBe(false);
    expect(usesWebGpu({ executionProviders: null })).toBe(false);
    expect(usesWebGpu({ executionProviders: [null, {}, { name: 'wasm' }] })).toBe(false);
    expect(usesWebGpu({ executionProviders: [null, { name: 'webgpu' }] })).toBe(true);
  });
});

describe('patchKokoroForWebGpu', () => {
  it('rewrites every Kokoro node and preserves unrelated protobuf data', () => {
    const original = makeModel();
    const originalGraph = decodeGraph(original);
    const patched = patchKokoroForWebGpu(original);
    const graph = decodeGraph(patched);

    expect(patched).not.toBe(original);
    expect(patched.subarray(0, MODEL_PREFIX.length)).toEqual(MODEL_PREFIX);
    expect(patched.subarray(patched.length - MODEL_SUFFIX.length)).toEqual(MODEL_SUFFIX);

    // Every channel slice becomes a Gather over the exact range from KOKORO_CHANNEL_SLICES.
    for (const [start, end, names] of KOKORO_CHANNEL_SLICES) {
      for (const name of names) {
        const rewritten = getNode(graph, name);
        expect(rewritten.op).toBe('Gather');
        expect(rewritten.inputs).toEqual(['channel_data', `patch/range_${start}_${end}`]);
        expect(rewritten.outputs).toEqual([`${name}/out`]);
        expect(rewritten.attrs.axis).toEqual([1]);
        expect(graph.initializers.get(`patch/range_${start}_${end}`)?.values).toEqual(
          Array.from({ length: end - start }, (_, index) => start + index),
        );
      }
    }

    // The dynamic ISTFT slices use shape/range arithmetic instead of unsafe constant Gather ends.
    const slice1 = `${ISTFT}Slice_1`;
    expect(graph.nodes.filter((node) => node.name.startsWith(slice1)).map((node) => node.op)).toEqual([
      'Min',
      'Range',
      'Gather',
    ]);
    expect(getNode(graph, `${slice1}/end`).inputs).toEqual([`${ISTFT}Squeeze_output_0`, 'patch/scalar_20']);
    expect(getNode(graph, slice1).inputs).toEqual(['window_sum', `${slice1}/idx`]);
    expect(getNode(graph, slice1).attrs.axis).toEqual([0]);

    const slice3 = `${ISTFT}Slice_3`;
    expect(graph.nodes.filter((node) => node.name.startsWith(slice3)).map((node) => node.op)).toEqual([
      'Shape',
      'Gather',
      'Range',
      'Gather',
    ]);
    expect(getNode(graph, `${slice3}/range`).inputs).toEqual(['patch/scalar_10', `${slice3}/len`, 'patch/scalar_1']);
    expect(getNode(graph, slice3).attrs.axis).toEqual([2]);

    const slice4 = `${ISTFT}Slice_4`;
    expect(graph.nodes.filter((node) => node.name.startsWith(slice4)).map((node) => node.op)).toEqual([
      'Shape',
      'Gather',
      'Sub',
      'Range',
      'Gather',
    ]);
    expect(getNode(graph, `${slice4}/end`).inputs).toEqual([`${slice4}/len`, 'patch/scalar_10']);
    expect(getNode(graph, `${slice4}/range`).inputs).toEqual(['patch/scalar_0', `${slice4}/end`, 'patch/scalar_1']);
    expect(getNode(graph, slice4).attrs.axis).toEqual([2]);

    // Pitch angles are wrapped around a split 2π constant before the original Sin node.
    const pitchNodes = graph.nodes.filter((node) => node.name.startsWith(PITCH_SIN));
    expect(pitchNodes.map((node) => node.op)).toEqual(['Mul', 'Add', 'Floor', 'Mul', 'Sub', 'Mul', 'Sub', 'Sin']);
    expect(pitchNodes[pitchNodes.length - 1]!.inputs).toEqual([`${PITCH_SIN}/wrap/r`]);
    expect(pitchNodes[pitchNodes.length - 1]!.outputs).toEqual(['pitch_sine']);
    expect(graph.initializers.get('wrap/c1')?.values).toEqual([6.28125]);
    expect(graph.initializers.get('wrap/half')?.values[0]).toBe(0.5);
    expect(graph.initializers.get('wrap/inv_2pi')?.values[0]).toBeCloseTo(1 / (2 * Math.PI));

    // Each ConvTranspose becomes the polyphase Conv/reshape/interleave/trim sequence. One graph has
    // optional attributes omitted, and the three nodes cover both bias and no-bias paths.
    for (const spec of CONV_SPECS) {
      const prefix = `${spec.name}/poly`;
      const rewritten = graph.nodes.filter((node) => node.name.startsWith(prefix));
      const phases = spec.kernel / spec.stride;
      const commonOps = [
        'Reshape',
        'Gather',
        'Transpose',
        'Reshape',
        'Conv',
        'Reshape',
        'Transpose',
        'Reshape',
        'Shape',
        'Gather',
        'Sub',
        'Range',
      ];
      expect(rewritten.map((node) => node.op)).toEqual([
        ...commonOps,
        ...(spec.bias ? ['Gather', 'Reshape', 'Add'] : ['Gather']),
      ]);

      const convolution = rewritten.find((node) => node.op === 'Conv')!;
      expect(convolution.inputs).toEqual([`${spec.name}/x`, `${prefix}/v`]);
      expect(convolution.attrs.kernel_shape).toEqual([phases]);
      expect(convolution.attrs.pads).toEqual([phases - 1, phases - 1]);
      expect(convolution.attrs.strides).toEqual([1]);
      expect(convolution.attrs.dilations).toEqual([1]);
      expect(convolution.attrs.group).toEqual([1]);
      expect(graph.initializers.get(`${prefix}/w_shape`)?.values).toEqual([spec.cin, spec.cout, phases, spec.stride]);
      expect(graph.initializers.get(`${prefix}/v_shape`)?.values).toEqual([spec.cout * spec.stride, spec.cin, phases]);
      expect(graph.initializers.get(`${prefix}/phase_shape`)?.values).toEqual([0, spec.cout, spec.stride, -1]);
      expect(graph.initializers.get(`${prefix}/out_shape`)?.values).toEqual([0, spec.cout, -1]);
      expect(graph.initializers.get(`${prefix}/flip`)?.values).toEqual(
        Array.from({ length: phases }, (_, index) => phases - 1 - index),
      );
      expect(graph.initializers.get(`${prefix}/start`)?.values).toEqual([spec.pads[0]]);
      expect(graph.initializers.get(`${prefix}/trim_end`)?.values).toEqual([spec.pads[1]]);

      const last = rewritten[rewritten.length - 1]!;
      expect(last.outputs).toEqual([`${spec.name}/out`]);
      if (spec.bias) {
        expect(last.op).toBe('Add');
        expect(last.inputs).toEqual([`${prefix}/crop`, `${prefix}/b3`]);
        expect(graph.initializers.get(`${prefix}/b_shape`)?.values).toEqual([1, spec.cout, 1]);
      } else {
        expect(last.op).toBe('Gather');
        expect(last.inputs).toEqual([`${prefix}/full`, `${prefix}/idx`]);
        expect(last.attrs.axis).toEqual([2]);
      }
    }

    // Unrelated nodes, initializers, graph metadata, and unknown fixed-width fields are byte-for-byte
    // preserved. The generated output contains the expected structural markers as well.
    for (const name of ['preserved/relu', 'preserved/integer_slice']) {
      expect(getNode(graph, name).raw).toEqual(getNode(originalGraph, name).raw);
    }
    expect(graph.rawFields).toEqual(originalGraph.rawFields);
    expect(graph.initializers.get('preserved_initializer')?.raw).toEqual(
      originalGraph.initializers.get('preserved_initializer')?.raw,
    );
    const outputText = decoder.decode(patched);
    expect(outputText).toContain(`${CONV_SPECS[0]!.name}/poly/conv`);
    expect(outputText).toContain(`${PITCH_SIN}/wrap/r`);
  });

  it('rejects a model without a graph or with the wrong Kokoro layout', () => {
    expect(() => patchKokoroForWebGpu(new Uint8Array())).toThrow(UnexpectedModelError);
    const unrelated = makeModel([node('Relu', 'unrelated', ['channel_data'], ['unrelated_out'])]);
    expect(() => patchKokoroForWebGpu(unrelated)).toThrow(UnexpectedModelError);
    expect(() => patchKokoroForWebGpu(unrelated)).toThrow(/Slice 0\/\d+, Sin 0\/1, ConvTranspose 0\/3/);
  });

  it('reports malformed varints, wire types, and truncated fields', () => {
    const cases: [Uint8Array, string][] = [
      [Uint8Array.of(0x80), 'Truncated varint'],
      [Uint8Array.of(0x3b), 'Unsupported protobuf wire type 3'],
      [Uint8Array.of(0x3a, 0x02, 0x0a), 'Truncated protobuf field'],
      [lengthField(7, Uint8Array.of(0x0a, 0x80)), 'Truncated varint'],
      [lengthField(7, Uint8Array.of(0x0b)), 'Unsupported protobuf wire type 3'],
      [lengthField(7, Uint8Array.of(0x0a, 0x05, 0x01)), 'Truncated protobuf field'],
    ];
    for (const [model, message] of cases) expect(() => patchKokoroForWebGpu(model)).toThrow(message);
  });

  const invalidAttributes: [string, Record<string, number[] | undefined>][] = [
    ['strides', { strides: [9] }],
    ['kernel_shape', { kernel_shape: [19] }],
    ['pads', { pads: [0, 0] }],
    ['group', { group: [2] }],
    ['dilations', { dilations: [2] }],
    ['output_padding', { output_padding: [1] }],
    ['missing strides', { strides: undefined }],
  ];

  it.each(invalidAttributes)('rejects invalid ConvTranspose %s attributes', (_label, overrides) => {
    const spec = CONV_SPECS[0]!;
    const model = makeModel([convNode(spec, overrides)]);
    expect(() => patchKokoroForWebGpu(model)).toThrow(UnexpectedModelError);
    expect(() => patchKokoroForWebGpu(model)).toThrow(`${spec.name} has unexpected attributes`);
  });
});
