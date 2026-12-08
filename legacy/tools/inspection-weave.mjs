// Embed the authored seamless weave and its tangent normal map in the generated glTF.
import { crc32, deflateSync } from "node:zlib";
function png(size, pixels) {
  function chunk(name, data) {
    const tag = Buffer.from(name),
      header = Buffer.alloc(4),
      crc = Buffer.alloc(4);
    header.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(Buffer.concat([tag, data])));
    return Buffer.concat([header, tag, data, crc]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
function texture(normal) {
  const size = 128,
    stride = 3 * size + 1,
    buf = Buffer.alloc(size * stride),
    tau = 2 * Math.PI;
  const height = (x, y) =>
    0.5 * Math.cos((x * tau) / 8) * Math.cos((y * tau) / 8) +
    0.32 * Math.cos(((x - y) * tau) / 16) +
    0.09 * Math.sin(((x + 2 * y) * tau) / 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * stride + 1 + 3 * x;
      if (normal) {
        buf[i] = 128 + 52 * (height(x - 1, y) - height(x + 1, y));
        buf[i + 1] = 128 + 52 * (height(x, y - 1) - height(x, y + 1));
        buf[i + 2] = 251;
      } else buf[i] = buf[i + 1] = buf[i + 2] = 239 + 13 * height(x, y);
    }
  return png(size, buf);
}
export function weaveGLB(raw) {
  const jsonEnd = 20 + raw.readUInt32LE(12),
    doc = JSON.parse(raw.subarray(20, jsonEnd));
  const blocks = [raw.subarray(jsonEnd + 8)];
  let length = blocks[0].length;
  // All garment pieces were bound to the same joints and inverse bind matrices.
  const first = doc.skins[0];
  for (const other of doc.skins) {
    if (other.joints.join() !== first.joints.join())
      throw Error("Unexpected joint palette");
    const bytes = (skin) => {
      const accessor = doc.accessors[skin.inverseBindMatrices];
      const view = doc.bufferViews[accessor.bufferView];
      const offset = (view.byteOffset || 0) + (accessor.byteOffset || 0);
      return blocks[0].subarray(offset, offset + accessor.count * 64);
    };
    if (!bytes(other).equals(bytes(first))) throw Error("Unexpected bind pose");
  }
  for (const node of doc.nodes) if (node.skin !== undefined) node.skin = 0;
  doc.skins = [first];
  doc.images = [];
  doc.textures = [];
  doc.samplers = [
    { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 },
  ];
  for (const normal of [false, true]) {
    const png = texture(normal);
    const id =
      doc.bufferViews.push({
        buffer: 0,
        byteOffset: length,
        byteLength: png.length,
      }) - 1;
    const source =
      doc.images.push({ bufferView: id, mimeType: "image/png" }) - 1;
    doc.textures.push({ source, sampler: 0 });
    const padded = Buffer.alloc(Math.ceil(png.length / 4) * 4);
    png.copy(padded);
    blocks.push(padded);
    length += padded.length;
  }
  for (const m of doc.materials.filter((m) =>
    ["waxed canvas", "work twill", "canvas reinforcement", "webbing"].includes(
      m.name,
    ),
  )) {
    m.pbrMetallicRoughness.baseColorTexture = { index: 0 };
    m.normalTexture = { index: 1, scale: 0.44 };
  }
  doc.buffers[0].byteLength = length;
  const json = Buffer.from(JSON.stringify(doc)),
    aligned = Buffer.alloc(Math.ceil(json.length / 4) * 4, 32);
  json.copy(aligned);
  const head = Buffer.from(raw.subarray(0, 20));
  head.writeUInt32LE(aligned.length, 12);
  head.writeUInt32LE(28 + aligned.length + length, 8);
  const bin = Buffer.alloc(8);
  bin.writeUInt32LE(length);
  bin.write("BIN", 4);
  return Buffer.concat([head, aligned, bin, ...blocks]);
}
