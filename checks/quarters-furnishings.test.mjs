import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from "three/webgpu";
import { drapedCloth, mountFurnishing, sleptPillow, RECONSTRUCTED_MODELS } from "../src/quarters-furnishings.js";
import { HURDLE } from "../src/solo-layout.js";

const folder = new URL("../assets/quarters-furnishings/", import.meta.url);
const reconstructedFolder = new URL("../assets/models/reconstructed/", import.meta.url);

test("the photographed parcel bench fits the physical jump and the assets have no external texture requests", async () => {
  const models = (await readdir(folder)).filter(name => name.endsWith(".glb"));
  for (const name of ["call-clock","first-aid-case","folding-wheelchair","parcel-bench","service-cart","steel-cot","switch-cabinet","work-boots"])
    assert.ok(models.includes(name + ".glb"),name);
  for (const name of models) {
    const bytes = await readFile(new URL(name, folder));
    assert.equal(bytes.toString("ascii",0,4), "glTF");
    const gltf = JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
    assert.ok(gltf.images.length > 0);
    assert.ok(gltf.images.every(image => !image.uri && Number.isInteger(image.bufferView)));
    assert.ok(gltf.buffers.every(buffer => !buffer.uri));
    if (name !== "parcel-bench.glb") continue;
    // Blender retains the original authoring scale as a node transform.
    const primitive = gltf.meshes[0].primitives[0], a = gltf.accessors[primitive.attributes.POSITION];
    const node = gltf.nodes.find(n => n.mesh === 0);
    const span = a.min.map((min,i) => (a.max[i]-min) * (node.scale?.[i] ?? 1));
    for (const [i,expected] of [HURDLE.w,HURDLE.h,HURDLE.d].entries()) {
      assert.ok(Math.abs(span[i]-expected) < .06, name + " axis " + i);
    }
  }
});

test("cot blankets hang over the edge and the pillow keeps its filling and seam", () => {
  const blanket = drapedCloth(.85,1.2,.2,.4), pillow = sleptPillow(.68,.4,.14,1);
  for (const geometry of [blanket, pillow]) {
    for (const name of ["position","normal","uv"])
      assert.ok(geometry.getAttribute(name).array.every(Number.isFinite));
    geometry.computeBoundingBox();
    assert.ok(geometry.boundingBox.max.y > .025);
  }
  assert.ok(blanket.boundingBox.min.y < -.16);
  assert.ok(pillow.boundingBox.min.y < -.037);
  assert.equal(blanket.attributes.color.count, blanket.attributes.position.count);
  assert.equal(pillow.index.count % 3, 0);
});

test("static furniture shares art between mounts and a removable pickup never registers a solid", () => {
  const source = new Group(), shelf = new Mesh(new BoxGeometry(1,1,1), new MeshStandardMaterial());
  source.add(shelf);
  const models = new Map([["fixture",source]]), scene = new Group(), solids = [];
  const a = mountFurnishing(models,"fixture",scene,1,0,2,.2,.7,"metal",mesh=>solids.push(mesh));
  const b = mountFurnishing(models,"fixture",scene,-1,0,2,0,1,"metal");
  assert.equal(a.children[0].children[0].geometry,b.children[0].children[0].geometry);
  assert.deepEqual(solids,[a.children[0].children[0]]);
  assert.equal(solids[0].userData.surface,"metal");
  assert.equal(solids[0].castShadow,true);
  b.visible=false;
  assert.equal(a.visible,true);
});

test("reconstructed Blender 5.2 worn props are self-contained WebP GLBs with real-scale hero nodes", async () => {
  const files = (await readdir(reconstructedFolder)).filter((name) => name.endsWith(".glb"));
  for (const name of RECONSTRUCTED_MODELS) {
    assert.ok(files.includes(name + ".glb"), name);
  }
  const expectedNodes = {
    "fire-door-assembly": ["FireDoorFrame", "FireDoorLeaf"],
    "utility-cart": ["UtilityCart"],
    "breaker-panel": ["BreakerPanel"],
    "bulkhead-fixture": ["BulkheadLamp", "FluorescentTroffer"],
    "corridor-trim-kit": [
      "WallGuardRail",
      "ScuffedBaseboard",
      "OverheadPipeRack",
      "StairHandrailSection",
      "StairTreadNosing",
    ],
  };
  let totalBytes = 0;
  for (const name of RECONSTRUCTED_MODELS) {
    const bytes = await readFile(new URL(name + ".glb", reconstructedFolder));
    totalBytes += bytes.byteLength;
    assert.equal(bytes.toString("ascii", 0, 4), "glTF");
    const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    assert.ok(gltf.images.length > 0, name + " must embed PBR textures");
    assert.ok(gltf.images.every((img) => !img.uri && Number.isInteger(img.bufferView)), name);
    assert.ok(gltf.buffers.every((buf) => !buf.uri), name);
    const nodeNames = (gltf.nodes ?? []).map((n) => n.name);
    for (const hero of expectedNodes[name]) {
      assert.ok(nodeNames.includes(hero), `${name}.glb missing node ${hero}`);
    }
  }
  assert.ok(totalBytes < 4 * 1024 * 1024, `total reconstructed GLB size (${totalBytes}) must stay under 4 MB`);
});
