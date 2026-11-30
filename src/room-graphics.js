import { Vector3 } from "three/webgpu";

// The renderer builds separate programs for the foreground, reflections and shadows.
// Submit representative frames while the loading screen still covers the canvas.
export async function prepareRoomGraphics({
  scene,
  resize,
  renderer,
  camera,
  canvas,
  world,
  rig,
  avatar,
  fx,
  marks,
  lens,
  campaign,
}) {
  const eye = camera.position.clone(),
    rotation = camera.quaternion.clone(),
    visibility = canvas.style.visibility;
  const point = new Vector3(0.25, 1.3, 1.15),
    normal = new Vector3(0, 0, 1);
  const pose = {
    x: -0.28,
    z: 0.85,
    heading: 0,
    vx: 0,
    vz: 0,
    aiming: true,
    crouched: false,
    down: false,
    fireEvent: 0,
    hitEvent: 0,
  };
  const pixelRatio = renderer.getPixelRatio();
  let releaseEnds, yardPreview = false;
  canvas.style.visibility = "hidden";
  try {
    renderer.setPixelRatio(
      Math.min(pixelRatio, 640 / innerWidth, 360 / innerHeight),
    );
    campaign?.previewCrew(true);
    for (const type of ["glass", "plaster", "wood"])
      world.ruin.debris(point, normal, type);
    world.ruin.eject(point, normal);
    world.ruin.update(1 / 60, 0, null, camera.position);
    releaseEnds = world.ruin.electric.previewBreaks(point);
    avatar.root.visible = true;
    rig.scene.visible = true;
    fx.muzzle(point, normal, 1);
    fx.impact(point, normal, "metal", 1);
    fx.impact(point, normal, "stone", 1);
    fx.update(0);
    for (const surface of ["stone", "metal", "wood"])
      marks.add(point, normal, surface, 1);
    for (const slot of [0, 1]) {
      rig.equip(slot);
      rig.shoot();
      avatar.update(1 / 60, { ...pose, slot });
      camera.position.set(0, 1.6, 3.9);
      camera.lookAt(0, 1.25, 0);
      world.updateShadows(0, true);
      if (slot === 0) await renderer.compileAsync(scene, camera);
      lens.pipeline.render();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    // The side rooms contain distinct scanned-material programs and are reached in the first encounter.
    camera.position.set(12, 1.6, -3.5);
    camera.lookAt(26, 1.2, -8);
    world.updateShadows(0, true);
    lens.pipeline.render();
    // The return route exposes the masked caller and cargo materials for the first time.
    if (campaign) {
      campaign.previewRelay(true);
      camera.position.set(-0.55, 3.47, -20.52);
      camera.lookAt(3, 3.47, -13);
      world.updateShadows(0, true);
      await renderer.compileAsync(scene, camera);
      lens.pipeline.render();
      camera.position.set(-0.5, 1.6, -4.5);
      camera.lookAt(21, 1.6, -8);
      world.updateShadows(0, true);
      lens.pipeline.render();
      if (campaign.previewYard) {
        yardPreview = true;
        campaign.previewYard(true);
        camera.position.set(92.5,2.72,6.5);
        camera.lookAt(101.4,1.3,-2.3);
        await renderer.compileAsync(scene,camera);
        lens.pipeline.render();
        await new Promise(resolve => setTimeout(resolve,0));
      }
    }
  } finally {
    try {
      if (yardPreview) campaign.previewYard(false);
      releaseEnds?.();
      world.ruin.reset();
      campaign?.previewRelay(false);
      campaign?.previewCrew(false);
      fx.reset();
      marks.reset();
      rig.reset();
      avatar.reset();
      rig.scene.visible = false;
      avatar.root.visible = false;
      camera.position.copy(eye);
      camera.quaternion.copy(rotation);
      resize();
      world.updateShadows(0, true);
      lens.pipeline.render();
    } finally {
      canvas.style.visibility = visibility;
    }
  }
}
