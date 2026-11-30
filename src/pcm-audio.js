// All shipped clips are little-endian, signed 16-bit PCM WAV.
export function readPCM(context, bytes) {
  const view = new DataView(bytes);
  const tag = at => view.getUint32(at, false);
  if (bytes.byteLength < 12 || tag(0) !== 0x52494646 || tag(8) !== 0x57415645)
    throw Error("无效的 WAV 录音");
  const end = view.getUint32(4, true) + 8;
  if (end > bytes.byteLength) throw Error("录音文件不完整");
  let channels, rate, offset, size;
  for (let at = 12; at + 8 <= end;) {
    const id = tag(at), length = view.getUint32(at + 4, true), start = at + 8;
    if (start + length > end) throw Error("录音片段不完整");
    if (id === 0x666d7420) {
      if (length < 16 || view.getUint16(start, true) !== 1 || view.getUint16(start+14, true) !== 16)
        throw Error("录音需要 16 位 PCM");
      channels = view.getUint16(start+2,true);
      rate = view.getUint32(start+4,true);
    }
    if (id === 0x64617461) { offset = start; size = length; }
    at = start + length + (length % 2);
  }
  if (![1,2].includes(channels) || !rate || !size || size % (2*channels))
    throw Error("录音声道或采样数据无效");
  const frames = size / (channels*2);
  const buffer = context.createBuffer(channels, frames, rate);
  for (let c = 0; c < channels; c++) {
    const samples = buffer.getChannelData(c);
    for (let frame = 0; frame < frames; frame++)
      samples[frame] = view.getInt16(offset + 2 * (frame * channels + c), true) / 32768;
  }
  return buffer;
}
