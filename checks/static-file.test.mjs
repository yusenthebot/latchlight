import assert from "node:assert/strict";
import { createServer, get } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { sendStatic } from "../tools/static-file.mjs";

test("同地址重进可复用模型，旧模型或旧构建重新传输", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "latchlight-static-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "model.glb");
  const first = Buffer.alloc(4096, 21);
  await writeFile(path, first);
  let build = "first";
  const server = createServer((req, res) => {
    sendStatic(req, res, path, "application/octet-stream", build)
      .catch((error) => res.destroy(error));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((done) => server.close(done)));
  async function request(headers, method = "GET") {
    const req = get("http://127.0.0.1:" + server.address().port + "/", { headers, method, agent: false });
    const [response] = await once(req, "response");
    const chunks = [];
    for await (const chunk of response) chunks.push(chunk);
    return { status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) };
  }
  const packed = await request({ "accept-encoding": "gzip" });
  assert.equal(packed.status, 200);
  assert.equal(packed.headers.vary, "Accept-Encoding");
  assert.equal(packed.headers["content-encoding"], "gzip");
  assert.deepEqual(gunzipSync(packed.body), first);
  const tag = packed.headers.etag;
  const cached = await request({ "if-none-match": '"other", ' + tag });
  assert.equal(cached.status, 304);
  assert.equal(cached.body.length, 0);
  assert.equal(cached.headers.etag, tag);
  const plain = await request({ "accept-encoding": "gzip;q=0, *;q=1" });
  assert.equal(plain.headers["content-encoding"], undefined);
  assert.deepEqual(plain.body, first);
  const refused = await request({ "accept-encoding": "br, identity;q=0", "if-none-match": tag });
  assert.equal(refused.status, 406);
  assert.equal(refused.body.length, 0);
  const head = await request({}, "HEAD");
  assert.equal(head.body.length, 0);
  assert.equal(Number(head.headers["content-length"]), first.length);
  const second = Buffer.alloc(first.length, 22);
  await writeFile(path, second);
  const modified = await request({ "if-none-match": tag });
  assert.equal(modified.status, 200);
  assert.deepEqual(modified.body, second);
  build = "next";
  const upgraded = await request({ "if-none-match": modified.headers.etag });
  assert.equal(upgraded.status, 200);
  assert.notEqual(upgraded.headers.etag, modified.headers.etag);
});
