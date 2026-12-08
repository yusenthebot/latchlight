import * as T from "three/webgpu";

const width = 256, height = 192;
const cadence = 1 / 6;

// The vestibule feed stays on the GPU. Only the recorder's text comes from a canvas.
export function createCrtMonitor(renderer, scene, screen) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const labels = new T.CanvasTexture(canvas);
  labels.colorSpace = T.SRGBColorSpace;
  labels.generateMipmaps = false;
  labels.minFilter = T.LinearFilter;
  labels.flipY = screen.material.map?.flipY ?? !screen.userData.gltfScreen;

  const target = new T.RenderTarget(width, height);
  const lens = new T.PerspectiveCamera(66, width / height, .035, 16);
  lens.position.set(.23, 2.45, -4.44);
  lens.lookAt(1.24, 1.17, -1.6);
  const screenPosition = new T.Box3().setFromObject(screen).getCenter(new T.Vector3());
  const facing = new T.Vector3(), direction = new T.Vector3();

  const { dot, mix, texture, uniform, uv, vec3 } = T.TSL;
  const signal = uniform(0);
  const interference = uniform(0), field = uniform(0);
  const screenUv = uv();
  const feedUv = labels.flipY ? screenUv.flipY() : screenUv;
  const pixels = texture(target.texture, feedUv).rgb;
  const stamp = texture(labels, screenUv);
  const radius = feedUv.sub(.5).length();
  const scanline = feedUv.y.mul(height / 2).fract().smoothstep(.12, .48);
  const shade = radius.smoothstep(.25, .69).oneMinus().mul(.68).add(.32);
  const phosphor = dot(pixels, vec3(.22, .67, .11)).max(0).pow(.64)
    .mul(mix(.67, 1, scanline)).mul(shade).mul(.97).add(.012);
  const tint = vec3(.86, 1, .94);
  const standby = mix(.020, .004, radius.smoothstep(.08, .72));
  const material = new T.MeshBasicNodeMaterial({ map: labels, toneMapped: false });
  const noise = dot(feedUv, T.TSL.vec2(383.37, 921.71)).add(field).sin().mul(43758.55).fract();
  const tracking = feedUv.y.add(field.mul(.17)).fract().sub(.5).abs().smoothstep(.005, .055).oneMinus();
  const snow = noise.mul(.44).add(tracking.mul(.47));
  const picture = mix(phosphor.mul(interference.mul(.28).add(1)), snow, interference.mul(tracking.mul(.49).add(.085)));
  material.colorNode = mix(tint.mul(standby), mix(tint.mul(picture), stamp.rgb, stamp.a), signal);
  screen.material = material;

  let powered = false, nextFrame = 0, frame = 0, stampTime = "", burst = 0;

  function paintLabels() {
    const utc = new Date().toISOString().slice(11, 19) + "Z";
    if (utc === stampTime) return;
    stampTime = utc;
    ctx.clearRect(0, 0, width, height);
    ctx.font = "bold 11px monospace";
    ctx.shadowColor = "#000";
    ctx.shadowBlur = 3;
    ctx.fillStyle = "#c8d7cb";
    ctx.fillText("CAM 02 · NORTH VESTIBULE", 9, 15);
    ctx.fillText(utc, 9, height - 9);
    labels.needsUpdate = true;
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

  return {
    get frame() { return frame; },
    get interference() { return burst > 0; },
    disturb() { burst = .29; },
    advance(dt) {
      if (!burst) return;
      burst = Math.max(0, burst - dt);
      field.value = Math.floor(burst * 68);
      interference.value = Math.min(1, burst * 8);
    },
    prepare(omit) {
      paintLabels();
      renderFeed(omit);
    },
    setPower(on, immediate = false) {
      if (powered === on && !immediate) return;
      powered = on;
      nextFrame = 0;
      if (!on) {
        frame = 0;
        burst = interference.value = 0;
        signal.value = 0;
      }
    },
    update(time, camera, omit = []) {
      if (!powered || time < nextFrame) return;
      const range = facing.subVectors(screenPosition, camera.position).length();
      if (range > 5 || facing.dot(camera.getWorldDirection(direction)) < range * .28) return;
      nextFrame = time + cadence;
      renderFeed(omit);
      paintLabels();
      signal.value = 1;
      frame++;
    },
  };
}
