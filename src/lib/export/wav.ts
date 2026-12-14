/** The 44-byte header of a 16-bit mono PCM WAV file holding `sampleCount` samples. */
export function wavHeader(sampleCount: number, sampleRate: number): Uint8Array {
  const bytesPerSample = 2;
  const dataSize = sampleCount * bytesPerSample;
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  const ascii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true); // byte rate
  view.setUint16(32, bytesPerSample, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, 'data');
  view.setUint32(40, dataSize, true);
  return header;
}

/** 16-bit chunks are little-endian on every platform browsers run on, so they can go into the file as they are. */
function littleEndian(): boolean {
  return new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
}

/**
 * A WAV file as a Blob built from the chunks, so the audio is never joined
 * into one buffer in JavaScript memory.
 */
export function wavBlob(chunks: Int16Array[], sampleRate: number): Blob {
  if (!littleEndian()) throw new Error('WAV export needs a little-endian device.');
  const sampleCount = chunks.reduce((n, c) => n + c.length, 0);
  return new Blob([wavHeader(sampleCount, sampleRate) as BlobPart, ...(chunks as BlobPart[])], { type: 'audio/wav' });
}
