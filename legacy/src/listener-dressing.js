// The dressing is authored in the Peter_D Head joint's native bind coordinates.
export function fitListenerDressing(template, head) {
  if (!template || !head) return null;
  const wrap = template.clone(true);
  wrap.name = "Listener dressing";
  wrap.traverse(node => {
    if (!node.isMesh) return;
    node.name = "Gauze wrap";
    node.castShadow = node.receiveShadow = true;
  });
  head.add(wrap);
  return wrap;
}
