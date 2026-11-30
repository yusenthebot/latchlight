import * as T from "three/webgpu";

// Keep the channel sampled by the shader at the original resolution.
export async function loadScalarTexture(file, channel) {
  const image = await new T.ImageLoader().loadAsync("assets/" + file);
  const { width, height } = image;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.min(height, 128);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const red = new Uint8Array(width * height);
  // Read strips to bound temporary RGBA storage. Match the vertical flip of an image texture.
  for (let y = 0; y < height; y += 128) {
    const rows = Math.min(128, height - y);
    ctx.drawImage(image, 0, y, width, rows, 0, 0, width, rows);
    const rgba = ctx.getImageData(0, 0, width, rows).data;
    for (let row = 0; row < rows; row++) {
      const dest = (height - 1 - y - row) * width;
      let src = row * width * 4 + channel;
      for (let x = 0; x < width; x++, src += 4) red[dest + x] = rgba[src];
    }
  }
  canvas.width = canvas.height = 1;
  const mask = new T.DataTexture(red, width, height, T.RedFormat);
  mask.name = file;
  mask.wrapS = mask.wrapT = T.RepeatWrapping;
  mask.magFilter = T.LinearFilter;
  mask.minFilter = T.LinearMipmapLinearFilter;
  mask.anisotropy = 8;
  mask.generateMipmaps = true;
  mask.needsUpdate = true;
  return mask;
}
