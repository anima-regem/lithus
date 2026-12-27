import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeBase64, open, seal, validProof } from "../src/crypto.js";

test("uses the interoperable HMAC proof and rejects malformed values", () => {
  const key = Buffer.alloc(32);
  const nonce = Buffer.alloc(16);
  assert.equal(validProof(key, nonce, "hTx0A5N9i2I5VpsYTreZP8X3Ua786ijyyGOFji0pxQs="), true);
  assert.equal(validProof(key, nonce, Buffer.alloc(32).toString("base64")), false);
  assert.equal(decodeBase64("A".repeat(42) + "B", 32, "base64url"), undefined);
});

test("authenticates the GCM ciphertext and AAD", () => {
  const key = Buffer.alloc(32);
  const payload = { type: "notification", text: "始め 🐱" };
  const { iv, ct } = seal(key, payload, "1");
  assert.deepEqual(open(key, iv, ct, "1"), payload);
  assert.throws(() => open(key, iv, ct, "2"));
  const bytes = Buffer.from(ct, "base64");
  bytes[0] ^= 1;
  assert.throws(() => open(key, iv, bytes.toString("base64"), "1"));
  assert.throws(() => open(key, "", ct, "1"));
});
