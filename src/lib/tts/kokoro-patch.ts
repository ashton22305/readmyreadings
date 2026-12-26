/**
 * Rewrites the full-precision Kokoro model so it runs correctly on GPUs where ONNX Runtime's Slice and
 * ConvTranspose shaders return wrong numbers and sin() loses accuracy for large angles.
 *
 * Seen on a recent Radeon on Windows (Dec 2026), where the original model is wrong in both Firefox and Chrome.
 * Others report the same on Radeon cards, with ConvTranspose at fault on an RX 9070 XT:
 * https://huggingface.co/JakeJamesDev/Kokoro-82M-v1.0-ONNX-Formamorph
 * The cause isn't confirmed; the GPU driver is the main suspect. Both of ONNX Runtime's WebGPU backends are affected.
 *
 * Each replacement computes the same thing with ops that work there:
 *
 * - Slice → Gather of the same positions (Gather is correct where Slice is not).
 * - ConvTranspose in the waveform generator → a polyphase Conv: one Conv with out × stride channels,
 *   Reshape/Transpose/Reshape to interleave them, then a Gather to trim the padding.
 * - The pitch generator's Sin gets its angle (up to ~62,000 rad) reduced to about [-π, π] first.
 *
 * On the CPU the rewritten model matches the original to ~1e-6. The model is ONNX (protobuf); this file
 * reads and writes just the parts it needs, and copies the 326 MB of weights once.
 */
import { KOKORO_CHANNEL_SLICES } from './kokoro-slices';

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();

// ---------------------------------------------------------------------------------------------
// Protobuf reading

interface Field {
  field: number;
  wire: number;
  /** Where the value starts and ends (for length-delimited fields, the payload). */
  start: number;
  end: number;
  /** Where the field's key starts, so the whole field is bytes[fieldStart, end). */
  fieldStart: number;
}

function readVarint(buf: Uint8Array, pos: number): [bigint, number] {
  let result = 0n;
  let shift = 0n;
  for (;;) {
    if (pos >= buf.length) throw new Error('Truncated varint');
    const b = buf[pos++]!;
    result |= BigInt(b & 0x7f) << shift;
    if (!(b & 0x80)) return [result, pos];
    shift += 7n;
  }
}

function* fields(buf: Uint8Array, start = 0, end = buf.length): Generator<Field> {
  let pos = start;
  while (pos < end) {
    const fieldStart = pos;
    let key: bigint;
    [key, pos] = readVarint(buf, pos);
    const field = Number(key >> 3n);
    const wire = Number(key & 7n);
    let vStart = pos;
    let vEnd: number;
    if (wire === 0) [, vEnd] = readVarint(buf, pos);
    else if (wire === 1) vEnd = pos + 8;
    else if (wire === 5) vEnd = pos + 4;
    else if (wire === 2) {
      let n: bigint;
      [n, vStart] = readVarint(buf, pos);
      vEnd = vStart + Number(n);
    } else throw new Error(`Unsupported protobuf wire type ${wire}`);
    if (vEnd > end) throw new Error('Truncated protobuf field');
    pos = vEnd;
    yield { field, wire, start: vStart, end: vEnd, fieldStart };
  }
}

const text = (buf: Uint8Array, f: Field) => fromUtf8.decode(buf.subarray(f.start, f.end));

/** The integer(s) in a varint field, packed or not, as signed numbers. */
function ints(buf: Uint8Array, f: Field): number[] {
  if (f.wire === 0) return [Number(BigInt.asIntN(64, readVarint(buf, f.start)[0]))];
  const out: number[] = [];
  for (let p = f.start; p < f.end;) {
    let v: bigint;
    [v, p] = readVarint(buf, p);
    out.push(Number(BigInt.asIntN(64, v)));
  }
  return out;
}

// ONNX field numbers.
const MODEL_GRAPH = 7;
const GRAPH_NODE = 1;
const GRAPH_INITIALIZER = 5;
const NODE_INPUT = 1,
  NODE_OUTPUT = 2,
  NODE_NAME = 3,
  NODE_OP = 4,
  NODE_ATTRIBUTE = 5;
const ATTR_NAME = 1,
  ATTR_I = 3,
  ATTR_INTS = 8,
  ATTR_TYPE = 20;
const ATTR_TYPE_INT = 2,
  ATTR_TYPE_INTS = 7;
const TENSOR_DIMS = 1,
  TENSOR_TYPE = 2,
  TENSOR_NAME = 8,
  TENSOR_RAW = 9;
const FLOAT = 1,
  INT64 = 7;

interface OnnxNode {
  name: string;
  op: string;
  inputs: string[];
  outputs: string[];
  attrs: Record<string, number[]>;
}

function readNode(buf: Uint8Array, f: Field): OnnxNode {
  const node: OnnxNode = { name: '', op: '', inputs: [], outputs: [], attrs: {} };
  for (const g of fields(buf, f.start, f.end)) {
    if (g.field === NODE_INPUT) node.inputs.push(text(buf, g));
    else if (g.field === NODE_OUTPUT) node.outputs.push(text(buf, g));
    else if (g.field === NODE_NAME) node.name = text(buf, g);
    else if (g.field === NODE_OP) node.op = text(buf, g);
    else if (g.field === NODE_ATTRIBUTE) {
      let name = '';
      const values: number[] = [];
      for (const a of fields(buf, g.start, g.end)) {
        if (a.field === ATTR_NAME) name = text(buf, a);
        else if (a.field === ATTR_I || a.field === ATTR_INTS) values.push(...ints(buf, a));
      }
      node.attrs[name] = values;
    }
  }
  return node;
}

// ---------------------------------------------------------------------------------------------
// Protobuf writing

function varint(n: number | bigint): Uint8Array {
  let v = BigInt.asUintN(64, BigInt(n));
  const out: number[] = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return Uint8Array.from(out);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

const lenField = (field: number, payload: Uint8Array) =>
  concat([varint((field << 3) | 2), varint(payload.length), payload]);
const intField = (field: number, n: number) => concat([varint(field << 3), varint(n)]);
const strField = (field: number, s: string) => lenField(field, utf8.encode(s));

const attrInt = (name: string, v: number) =>
  lenField(
    NODE_ATTRIBUTE,
    concat([strField(ATTR_NAME, name), intField(ATTR_I, v), intField(ATTR_TYPE, ATTR_TYPE_INT)]),
  );
const attrInts = (name: string, vs: number[]) =>
  lenField(
    NODE_ATTRIBUTE,
    concat([strField(ATTR_NAME, name), ...vs.map((v) => intField(ATTR_INTS, v)), intField(ATTR_TYPE, ATTR_TYPE_INTS)]),
  );

function node(op: string, name: string, inputs: string[], outputs: string[], attrs: Uint8Array[] = []): Uint8Array {
  return lenField(
    GRAPH_NODE,
    concat([
      ...inputs.map((i) => strField(NODE_INPUT, i)),
      ...outputs.map((o) => strField(NODE_OUTPUT, o)),
      strField(NODE_NAME, name),
      strField(NODE_OP, op),
      ...attrs,
    ]),
  );
}

function tensor(name: string, type: number, dims: number[], data: BigInt64Array | Float32Array): Uint8Array {
  return lenField(
    GRAPH_INITIALIZER,
    concat([
      ...dims.map((d) => intField(TENSOR_DIMS, d)),
      intField(TENSOR_TYPE, type),
      strField(TENSOR_NAME, name),
      lenField(TENSOR_RAW, new Uint8Array(data.buffer, data.byteOffset, data.byteLength)),
    ]),
  );
}

// ---------------------------------------------------------------------------------------------
// The rewrite

const GEN = '/decoder/decoder/generator/';
const ISTFT = `${GEN}istft/stft/`;
const PITCH_SIN = `${GEN}m_source/l_sin_gen/Sin`;

/** The generator's ConvTranspose nodes and the shapes and attributes the rewrite assumes. */
const CONV_TRANSPOSES: Record<
  string,
  { cin: number; cout: number; stride: number; kernel: number; pads: [number, number] }
> = {
  [`${GEN}ups.0/ConvTranspose`]: { cin: 512, cout: 256, stride: 10, kernel: 20, pads: [5, 5] },
  [`${GEN}ups.1/ConvTranspose`]: { cin: 256, cout: 128, stride: 6, kernel: 12, pads: [3, 3] },
  [`${ISTFT}ConvTranspose`]: { cin: 22, cout: 1, stride: 5, kernel: 20, pads: [0, 0] },
};

const CHANNEL_SLICES = new Map<string, [number, number]>();
for (const [start, end, names] of KOKORO_CHANNEL_SLICES) for (const n of names) CHANNEL_SLICES.set(n, [start, end]);

/** Thrown when the model isn't the one this rewrite was made for; the caller should use it unchanged. */
export class UnexpectedModelError extends Error {}

/** Whether ONNX Runtime session options ask for WebGPU. */
export function usesWebGpu(options: unknown): boolean {
  const providers = (options as { executionProviders?: unknown[] } | undefined)?.executionProviders ?? [];
  return providers.some((p) => (typeof p === 'string' ? p : (p as { name?: string })?.name) === 'webgpu');
}

/** Returns a rewritten copy of Kokoro's model.onnx; throws UnexpectedModelError for any other model. */
export function patchKokoroForWebGpu(model: Uint8Array): Uint8Array {
  let graph: Field | undefined;
  for (const f of fields(model)) if (f.field === MODEL_GRAPH) graph = f;
  if (!graph) throw new UnexpectedModelError('No graph in the model');

  const parts: Uint8Array[] = [];
  const constants = new Map<string, Uint8Array>();
  const i64 = (name: string, values: number[], dims = [values.length]) => {
    if (!constants.has(name)) constants.set(name, tensor(name, INT64, dims, BigInt64Array.from(values.map(BigInt))));
    return name;
  };
  const f32 = (name: string, value: number) => {
    if (!constants.has(name)) constants.set(name, tensor(name, FLOAT, [], Float32Array.of(value)));
    return name;
  };
  const scalar = (v: number) => i64(`patch/scalar_${v}`, [v], []);
  const range = (start: number, end: number) =>
    i64(
      `patch/range_${start}_${end}`,
      Array.from({ length: end - start }, (_, i) => start + i),
    );

  let slices = 0,
    sins = 0,
    convs = 0;
  for (const f of fields(model, graph.start, graph.end)) {
    const raw = model.subarray(f.fieldStart, f.end);
    if (f.field !== GRAPH_NODE) {
      parts.push(raw);
      continue;
    }
    const n = readNode(model, f);
    if (n.op === 'Slice') {
      const channels = CHANNEL_SLICES.get(n.name);
      if (channels) {
        parts.push(node('Gather', n.name, [n.inputs[0]!, range(...channels)], n.outputs, [attrInt('axis', 1)]));
        slices++;
      } else if (n.name === `${ISTFT}Slice_1`) {
        // window_sum[0:n], n = Squeeze_output_0. Slice clamps an end past the 20 values; Gather would fail, so clamp.
        const p = n.name;
        parts.push(
          node('Min', `${p}/end`, [`${ISTFT}Squeeze_output_0`, scalar(20)], [`${p}/end`]),
          node('Range', `${p}/range`, [scalar(0), `${p}/end`, scalar(1)], [`${p}/idx`]),
          node('Gather', p, [n.inputs[0]!, `${p}/idx`], n.outputs, [attrInt('axis', 0)]),
        );
        slices++;
      } else if (n.name === `${ISTFT}Slice_3` || n.name === `${ISTFT}Slice_4`) {
        // x[:, :, 10:] and x[:, :, :-10] on the time axis, whose length varies.
        const p = n.name;
        parts.push(
          node('Shape', `${p}/shape`, [n.inputs[0]!], [`${p}/shape`]),
          node('Gather', `${p}/len`, [`${p}/shape`, scalar(2)], [`${p}/len`], [attrInt('axis', 0)]),
        );
        if (p.endsWith('Slice_3'))
          parts.push(node('Range', `${p}/range`, [scalar(10), `${p}/len`, scalar(1)], [`${p}/idx`]));
        else
          parts.push(
            node('Sub', `${p}/end`, [`${p}/len`, scalar(10)], [`${p}/end`]),
            node('Range', `${p}/range`, [scalar(0), `${p}/end`, scalar(1)], [`${p}/idx`]),
          );
        parts.push(node('Gather', p, [n.inputs[0]!, `${p}/idx`], n.outputs, [attrInt('axis', 2)]));
        slices++;
      } else parts.push(raw); // Slices of integer shape data run on the CPU and are fine.
    } else if (n.op === 'Sin' && n.name === PITCH_SIN) {
      // r = x - k·2π with k = round(x / 2π); 2π split as C1 + C2 with C1 = 6.28125 exact in 8 bits,
      // so k·C1 is exact for k < 2^16 and the subtraction loses nothing.
      const p = `${n.name}/wrap`,
        x = n.inputs[0]!;
      const C1 = 6.28125;
      parts.push(
        node('Mul', `${p}/scaled`, [x, f32('wrap/inv_2pi', 1 / (2 * Math.PI))], [`${p}/scaled`]),
        node('Add', `${p}/plus_half`, [`${p}/scaled`, f32('wrap/half', 0.5)], [`${p}/plus_half`]),
        node('Floor', `${p}/k`, [`${p}/plus_half`], [`${p}/k`]),
        node('Mul', `${p}/k_c1`, [`${p}/k`, f32('wrap/c1', C1)], [`${p}/k_c1`]),
        node('Sub', `${p}/r1`, [x, `${p}/k_c1`], [`${p}/r1`]),
        node('Mul', `${p}/k_c2`, [`${p}/k`, f32('wrap/c2', 2 * Math.PI - C1)], [`${p}/k_c2`]),
        node('Sub', `${p}/r`, [`${p}/r1`, `${p}/k_c2`], [`${p}/r`]),
        node('Sin', n.name, [`${p}/r`], n.outputs),
      );
      sins++;
    } else if (n.op === 'ConvTranspose' && CONV_TRANSPOSES[n.name]) {
      parts.push(...polyphase(n, CONV_TRANSPOSES[n.name]!, i64));
      convs++;
    } else parts.push(raw);
  }

  const expected = KOKORO_CHANNEL_SLICES.reduce((sum, [, , names]) => sum + names.length, 0) + 3;
  if (slices !== expected || sins !== 1 || convs !== 3) {
    throw new UnexpectedModelError(
      `The model's layout is not the expected one (Slice ${slices}/${expected}, Sin ${sins}/1, ConvTranspose ${convs}/3)`,
    );
  }
  const graphParts = [...parts, ...constants.values()];
  const graphLength = graphParts.reduce((n, p) => n + p.length, 0);
  return concat([
    model.subarray(0, graph.fieldStart),
    varint((MODEL_GRAPH << 3) | 2),
    varint(graphLength),
    ...graphParts,
    model.subarray(graph.end),
  ]);
}

/**
 * y = ConvTranspose(x, W) + b as an ordinary Conv. With J = kernel / stride taps per phase,
 * y_full[q·s + r] = Σ_j x[q − j] · W[j·s + r], which is a Conv over x with kernel V[o·s + r, i, t] = W[i, o, (J−1−t)·s + r]
 * and J−1 zeros of padding on each side; then drop pads[0] samples at the start and pads[1] at the end.
 */
function polyphase(
  n: OnnxNode,
  t: { cin: number; cout: number; stride: number; kernel: number; pads: [number, number] },
  i64: (name: string, values: number[], dims?: number[]) => string,
): Uint8Array[] {
  const a = n.attrs;
  const same = (x: number[] | undefined, y: number[]) => (x ?? []).join() === y.join();
  if (
    !same(a.strides, [t.stride]) ||
    !same(a.kernel_shape, [t.kernel]) ||
    !same(a.pads, t.pads) ||
    (a.group && !same(a.group, [1])) ||
    (a.dilations && !same(a.dilations, [1])) ||
    (a.output_padding && !same(a.output_padding, [0])) ||
    t.kernel % t.stride
  ) {
    throw new UnexpectedModelError(`${n.name} has unexpected attributes`);
  }
  const { cin, cout, stride: s, pads } = t;
  const J = t.kernel / s;
  const [x, w, b] = n.inputs as [string, string, string | undefined];
  const p = `${n.name}/poly`;
  const out = [
    node('Reshape', `${p}/w4`, [w, i64(`${p}/w_shape`, [cin, cout, J, s])], [`${p}/w4`]),
    node(
      'Gather',
      `${p}/wflip`,
      [
        `${p}/w4`,
        i64(
          `${p}/flip`,
          Array.from({ length: J }, (_, i) => J - 1 - i),
        ),
      ],
      [`${p}/wflip`],
      [attrInt('axis', 2)],
    ),
    node('Transpose', `${p}/wt`, [`${p}/wflip`], [`${p}/wt`], [attrInts('perm', [1, 3, 0, 2])]),
    node('Reshape', `${p}/v`, [`${p}/wt`, i64(`${p}/v_shape`, [cout * s, cin, J])], [`${p}/v`]),
    node(
      'Conv',
      `${p}/conv`,
      [x, `${p}/v`],
      [`${p}/conv`],
      [
        attrInts('kernel_shape', [J]),
        attrInts('pads', [J - 1, J - 1]),
        attrInts('strides', [1]),
        attrInts('dilations', [1]),
        attrInt('group', 1),
      ],
    ),
    node('Reshape', `${p}/phases`, [`${p}/conv`, i64(`${p}/phase_shape`, [0, cout, s, -1])], [`${p}/phases`]),
    node('Transpose', `${p}/interleave`, [`${p}/phases`], [`${p}/interleave`], [attrInts('perm', [0, 1, 3, 2])]),
    node('Reshape', `${p}/full`, [`${p}/interleave`, i64(`${p}/out_shape`, [0, cout, -1])], [`${p}/full`]),
    node('Shape', `${p}/shape`, [`${p}/full`], [`${p}/shape`]),
    node('Gather', `${p}/full_len`, [`${p}/shape`, i64(`${p}/two`, [2], [])], [`${p}/full_len`], [attrInt('axis', 0)]),
    node('Sub', `${p}/end`, [`${p}/full_len`, i64(`${p}/trim_end`, [pads[1]], [])], [`${p}/end`]),
    node('Range', `${p}/idx`, [i64(`${p}/start`, [pads[0]], []), `${p}/end`, i64(`${p}/one`, [1], [])], [`${p}/idx`]),
  ];
  if (!b) {
    out.push(node('Gather', `${p}/crop`, [`${p}/full`, `${p}/idx`], n.outputs, [attrInt('axis', 2)]));
    return out;
  }
  out.push(
    node('Gather', `${p}/crop`, [`${p}/full`, `${p}/idx`], [`${p}/crop`], [attrInt('axis', 2)]),
    node('Reshape', `${p}/b3`, [b, i64(`${p}/b_shape`, [1, cout, 1])], [`${p}/b3`]),
    node('Add', `${p}/bias`, [`${p}/crop`, `${p}/b3`], n.outputs),
  );
  return out;
}
