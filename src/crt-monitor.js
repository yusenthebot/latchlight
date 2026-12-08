import * as T from "three/webgpu";
import { seededRandom } from "./seeded-random.js";

const width = 256, height = 192;
const cadence = 1 / 6;

// The records-room CRT has its own fixed lens. A tiny, rate-limited readback
// keeps the phosphor, sync tear and timestamps in one CanvasTexture.
export function createCrtMonitor(renderer, scene, screen) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(width, height);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = T.LinearFilter;
  texture.flipY = screen.material.map?.flipY ?? !screen.userData.gltfScreen;
  screen.material = new T.MeshBasicMaterial({ map: texture, toneMapped: false, color: 0xffffff });
  const target = new T.RenderTarget(width, height);
  const lens = new T.PerspectiveCamera(66, width / height, .035, 16);
  lens.position.set(.23, 2.45, -4.44);
  lens.lookAt(1.24, 1.17, -1.6);
  // The authored screen's origin belongs to the monitor chassis.
  const screenPosition = new T.Box3().setFromObject(screen).getCenter(new T.Vector3());
  const facing = new T.Vector3(), direction = new T.Vector3();
  let powered = false, pending = false, nextFrame = 0, frame = 0, revision = 0;
  const random = seededRandom(209);

  function blackout() {
    ctx.fillStyle = "#080a09";
    ctx.fillRect(0, 0, width, height);
    const glass = ctx.createRadialGradient(125, 89, 9, 128, 96, 139);
    glass.addColorStop(0, "#171c1a");
    glass.addColorStop(.72, "#0f1311");
    glass.addColorStop(1, "#050606");
    ctx.fillStyle = glass;
    ctx.fillRect(0, 0, width, height);
    texture.needsUpdate = true;
  }

  function putFeed(pixels) {
    const tear = frame % 19 === 3 ? 28 + (frame * 7 % 99) : -30;
    const roll = frame * 7 % height;
    const data = image.data;
    for (let y = 0; y < height; y++) {
      const sourceY = renderer.backend.isWebGLBackend ? height - 1 - y : y;
      const row = sourceY * width * 4;
      const slip = y >= tear && y < tear + 5 ? 9 : 0;
      const gain = (y % 2 ? .77 : 1) * (Math.abs(roll - y) < 4 ? .86 : 1);
      for (let x = 0; x < width; x++) {
        const source = row + ((x + slip) % width) * 4;
        const dest = (y * width + x) * 4;
        const luma = .22 * pixels[source] + .67 * pixels[source + 1] + .11 * pixels[source + 2];
        const signal = (21 + Math.pow(luma / 255, .41) * 213) * gain + random() * 14 - 7;
        data[dest] = signal * .89;
        data[dest + 1] = signal;
        data[dest + 2] = signal * .94;
        data[dest + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    const shade = ctx.createRadialGradient(128, 96, 48, 128, 96, 152);
    shade.addColorStop(0, "#0000");
    shade.addColorStop(1, "#000b");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);
    ctx.font = "bold 11px monospace";
    ctx.shadowColor = "#000";
    ctx.shadowBlur = 3;
    ctx.fillStyle = "#c8d7cb";
    ctx.fillText("CAM 02 · NORTH VESTIBULE", 9, 15);
    ctx.fillText(new Date().toISOString().slice(11, 19) + "Z", 9, height - 9);
    ctx.shadowBlur = 0;
    texture.needsUpdate = true;
    frame++;
  }

  function renderFeed(omit) {
    const previous = renderer.getRenderTarget();
    const previousVisibility = omit.map(object => object.visible);
    try {
      for (const object of omit) object.visible = false;
      renderer.setRenderTarget(target);
      renderer.render(scene, lens);
    } finally {
      renderer.setRenderTarget(previous);
      omit.forEach((object, i) => { object.visible = previousVisibility[i]; });
    }
  }

  blackout();
  return {
    get frame() { return frame; },
    prepare(omit) { renderFeed(omit); },
    setPower(on, immediate = false) {
      if (powered === on && !immediate) return;
      powered = on;
      revision++;
      nextFrame = 0;
      if (!on) {
        frame = 0;
        blackout();
      }
    },
    update(time, camera, omit = []) {
      if (!powered || pending || time < nextFrame) return;
      const range = facing.subVectors(screenPosition, camera.position).length();
      if (range > 5 || facing.dot(camera.getWorldDirection(direction)) < range * .28) return;
      nextFrame = time + cadence;
      const currentRevision = revision;
      renderFeed(omit);
      pending = true;
      renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height).then(pixels => {
        if (currentRevision === revision) putFeed(pixels);
      }).catch(error => {
        if (currentRevision === revision) console.error("CRT camera feed readback failed", error);
      }).finally(() => { pending = false; });
    },
  };
}
