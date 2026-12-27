import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createIconStore } from "../src/icons.js";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRdcAAAAASUVORK5CYII=", "base64");

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(homedir(), ".lithus-icons-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, icons: createIconStore(dir) };
}

test("validates PNG uploads before writing and enforces the byte cap", (t) => {
  const { dir, icons } = fixture(t);
  const data = png.toString("base64");
  for (const [name, mime, payload] of [
    ["", "image/png", data],
    ["x".repeat(256), "image/png", data],
    ["com.example", "image/svg+xml", data],
    ["com.example", "image/png", data + "!"],
    ["com.example", "image/png", Buffer.from("not a PNG").toString("base64")],
    ["com.example", "image/png", Buffer.concat([png, Buffer.alloc(24 * 1024)], 24 * 1024 + 1).toString("base64")],
  ]) assert.equal(icons.save(name, mime, payload), false);
  assert.deepEqual(readdirSync(dir), []);
  const atLimit = Buffer.concat([png, Buffer.alloc(24 * 1024)], 24 * 1024);
  assert.equal(icons.save("com.example", "image/png", atLimit.toString("base64")), true);
  assert.deepEqual(icons.resolve("com.example"), { mime: "image/png", body: atLimit });
});

test("rejects PNGs with a missing IHDR or out-of-bounds dimensions", (t) => {
  const { dir, icons } = fixture(t);
  const malformed = Buffer.from(png);
  malformed.writeUInt32BE(12, 8);
  for (const input of [png.subarray(0, 23), malformed]) {
    assert.equal(icons.save("com.example", "image/png", input.toString("base64")), false);
  }
  for (const [width, height] of [[257, 256], [256, 257], [0, 1], [1, 0]]) {
    const input = Buffer.from(png);
    input.writeUInt32BE(width, 16);
    input.writeUInt32BE(height, 20);
    assert.equal(icons.save("com.example", "image/png", input.toString("base64")), false);
  }
  assert.deepEqual(readdirSync(dir), []);
});

test("persists uploaded icons under safe filenames and falls back if the file is corrupt", (t) => {
  const { dir, icons } = fixture(t);
  const name = "../../escape";
  assert.equal(icons.save(name, "image/png", png.toString("base64")), true);
  assert.deepEqual(readdirSync(dir), ["icons"]);
  const [file, ...others] = readdirSync(join(dir, "icons"));
  assert.match(file, /^[a-f0-9]{64}\.png$/);
  assert.deepEqual(others, []);
  assert.deepEqual(createIconStore(dir).resolve(name), { mime: "image/png", body: png });
  writeFileSync(join(dir, "icons", file), "broken");
  assert.equal(createIconStore(dir).resolve(name).mime, "image/svg+xml; charset=utf-8");
});

test("prefers phone icons to built-ins, then uses a deterministic monogram for unknown apps", (t) => {
  const { icons } = fixture(t);
  for (const name of ["com.whatsapp", "lithus.test"]) {
    const builtIn = icons.resolve(name, "Unused name");
    assert.equal(builtIn.mime, "image/svg+xml; charset=utf-8");
    assert.match(String(builtIn.body), /<svg.*<path/);
    assert.doesNotMatch(String(builtIn.body), /<text/);
    assert.equal(icons.save(name, "image/png", png.toString("base64")), true);
    assert.deepEqual(icons.resolve(name), { mime: "image/png", body: png });
  }
  const monogram = icons.resolve("com.example.chat");
  assert.deepEqual(icons.resolve("com.example.chat"), monogram);
  assert.match(String(monogram.body), />C<\/text>/);
  assert.match(String(icons.resolve("com.example.chat", "Help & Support").body), />H<\/text>/);
  assert.doesNotMatch(String(icons.resolve("com.example.chat", "<script>bad</script>").body), /<script>/);
});
