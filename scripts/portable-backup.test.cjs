const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { seal, open } = require("./portable-backup.cjs");

test("portable snapshot validates both authenticated content and dump digest", () => {
  const dump = Buffer.from("PGDMP fixture");
  const manifest = Buffer.from(JSON.stringify({inv: {}, sha: crypto.createHash("sha256").update(dump).digest("hex")}));
  const key = crypto.randomBytes(32);
  const archive = seal(dump, manifest, key);
  assert.deepEqual(open(archive,key), {dump,manifest});
  assert.throws(() => seal(Buffer.concat([dump,dump]), manifest, key));
  assert.throws(() => open(archive, crypto.randomBytes(32)));
  assert.throws(() => open(archive.subarray(0,-1),key));
  for (const index of [0, 12, 38, archive.length-1]) {
    const copy = Buffer.from(archive);
    copy[index] ^= 1;
    assert.throws(() => open(copy,key));
  }
});
