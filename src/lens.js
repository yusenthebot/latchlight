import * as T from "three/webgpu";
export function createLens(renderer, scene, camera, rig, quarters = false) {
  const { pass, screenUV, vec3, vec4, uniform, fract, sin, dot } = T.TSL;
  const passNode = pass(scene, camera, quarters ? {samples:0} : {}),
    color = passNode.getTextureNode("output"),
    center = screenUV.sub(0.5),
    radius = dot(center, center);
  const uv = center.mul(radius.mul(quarters ? .19 : .09).add(quarters ? .913 : .956)).add(.5);
  const shift = center.mul(radius).mul(quarters ? .0036 : .0045);
  const worldRGB = vec3(
    color.sample(uv.add(shift)).r,
    color.sample(uv).g,
    color.sample(uv.sub(shift)).b,
  );
  const front = pass(rig.scene, rig.camera).getTextureNode("output");
  const hands = front.sample(uv);
  const exposure=uniform(1), shotExposure=uniform(1);
  let rgb;
  if(quarters) {
    // The transparent foreground target contains premultiplied surface light
    // and additive flame. Composite both before the lens scatters highlights.
    const composite = (background, foreground) =>
      background.mul(foreground.a.oneMinus()).add(foreground.rgb);
    const hot = (offset) => {
      const at = uv.add(offset);
      return composite(color.sample(at).rgb, front.sample(at)).sub(.95).max(0);
    };
    const spread = T.TSL.vec2(.0026,.0039);
    const glow = hot(spread).add(hot(spread.negate())).mul(vec3(.069,.051,.037));
    rgb = composite(worldRGB,hands).add(glow).mul(exposure).mul(shotExposure);
  } else rgb = T.TSL.mix(worldRGB, hands.rgb, hands.a).mul(exposure);
  const seed = uniform(0);
  const noise = fract(
    sin(dot(screenUV, T.TSL.vec2(41.23, 93.17)).mul(210).add(seed)).mul(
      23751.13,
    ),
  ).sub(0.5);
  const vignette = T.TSL.float(1).sub(
    T.TSL.smoothstep(0.1, 0.51, radius).mul(0.48),
  );
  const muted = T.TSL.mix(
    vec3(dot(rgb, vec3(0.2126, 0.7152, 0.0722))),
    rgb,
    0.82,
  );
  const pipeline = new T.RenderPipeline(
    renderer,
    vec4(muted.mul(vignette).mul(noise.mul(quarters?.027:.043).add(1)), 1),
  );
  return { seed, exposure, shotExposure, pipeline,
    setWorldScale(scale){ passNode.setResolutionScale(scale); } };
}
