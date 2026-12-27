import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { WebSocket } from "ws";
import { open, seal } from "../src/crypto.js";
import { createLithusServer } from "../src/server.js";
import { chunkSize, createClipboard, safeFileName, webLink } from "../src/share.js";

type Message = Record<string, unknown>;

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(homedir(), ".lithus-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const downloads = join(dir, "downloads");
  const opened: string[] = [];
  const written: string[] = [];
  const clipboard = {
    text: "from the Mac",
    copy: undefined as ((text: string) => void) | undefined,
    read: async () => clipboard.text,
    write: async (text: string) => { written.push(text); },
    watch: (onText: (text: string) => void) => {
      clipboard.copy = onText;
      return () => { clipboard.copy = undefined; };
    },
  };
  const server = createLithusServer({ port: 0, dashboardPort: 0, configDir: dir, lanIp: "192.0.2.5",
    downloadDir: downloads, clipboard, openUrl: async (url) => { opened.push(url); }, notifier: async () => {} });
  const { dashboardPort, port, key } = await server.start();
  t.after(server.close);
  const api = (path: string, body?: string | Uint8Array<ArrayBuffer>, headers = {}) =>
    fetch(`http://127.0.0.1:${dashboardPort}${path}`, { method: "POST", body, headers });
  const keyBytes = Buffer.from(key, "base64url");

  async function connect() {
    const socket = new WebSocket(`wss://127.0.0.1:${port}/ws/device`, { rejectUnauthorized: false });
    const inbox: Message[] = [];
    let wake = () => {};
    let incoming = 0;
    let outgoing = 0;
    let authenticated = () => {};
    const ready = new Promise<void>((resolve) => { authenticated = resolve; });
    socket.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === "challenge") {
        const proof = createHmac("sha256", keyBytes).update(Buffer.from(message.nonce, "base64")).digest("base64");
        socket.send(JSON.stringify({ type: "auth", proof }));
      } else if (message.type === "auth_ok") authenticated();
      else {
        // Everything after authentication must be encrypted.
        assert.equal(message.type, "enc");
        assert.equal(message.seq, ++incoming);
        inbox.push(open(keyBytes, message.iv, message.ct, String(message.seq)) as Message);
        wake();
      }
    });
    await ready;
    return {
      socket,
      inbox,
      send: (message: Message) => {
        const seq = ++outgoing;
        socket.send(JSON.stringify({ type: "enc", seq, ...seal(keyBytes, message, String(seq)) }));
      },
      next: async (): Promise<Message> => {
        while (!inbox.length) await new Promise<void>((resolve) => { wake = resolve; });
        return inbox.shift()!;
      },
    };
  }
  return { api, connect, clipboard, downloads, opened, written };
}

test("sanitizes file names and accepts only web links", () => {
  assert.equal(safeFileName("../../etc/passwd"), "passwd");
  assert.equal(safeFileName("..\\..\\.zshrc"), "zshrc");
  assert.equal(safeFileName("a:b\n.txt"), "a_b_.txt");
  assert.equal(safeFileName(".."), "file");
  const long = safeFileName("é".repeat(300) + ".jpg");
  assert.ok(Buffer.byteLength(long) <= 200 && long.endsWith(".jpg"));
  assert.equal(webLink("https://example.com/a?b=1"), "https://example.com/a?b=1");
  for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "-a Calculator", "https://a b", 4]) {
    assert.equal(webLink(bad), undefined);
  }
});

test("receives clipboard, links and files from the phone", async (t) => {
  const { connect, clipboard, downloads, opened, written } = await fixture(t);
  const phone = await connect();
  phone.send({ type: "clipboard", id: "1", text: "from the phone 🐱" });
  assert.deepEqual(await phone.next(), { type: "done", id: "1" });
  assert.deepEqual(written, ["from the phone 🐱"]);
  phone.send({ type: "link", id: "2", url: "https://example.com/" });
  assert.deepEqual(await phone.next(), { type: "done", id: "2" });
  phone.send({ type: "link", id: "3", url: "file:///etc/passwd" });
  assert.deepEqual(await phone.next(), { type: "failed", id: "3" });
  assert.deepEqual(opened, ["https://example.com/"]);

  // The phone's own text must not bounce back to it.
  clipboard.copy!("from the phone 🐱");
  const data = randomBytes(200_000);
  for (const [id, expected] of [["4", "photo.jpg"], ["5", "photo (1).jpg"]]) {
    phone.send({ type: "file_start", id, name: "../photo.jpg" });
    for (const part of [data.subarray(0, chunkSize), data.subarray(chunkSize)]) {
      phone.send({ type: "file_chunk", id, data: part.toString("base64") });
      assert.deepEqual(await phone.next(), { type: "ack", id });
    }
    phone.send({ type: "file_end", id, size: data.length });
    assert.deepEqual(await phone.next(), { type: "done", id });
    assert.deepEqual(await readFile(join(downloads, expected)), data);
  }

  phone.send({ type: "file_start", id: "6", name: "short.bin" });
  phone.send({ type: "file_end", id: "6", size: 5 });
  assert.deepEqual(await phone.next(), { type: "failed", id: "6" });
  phone.send({ type: "file_start", id: "7", name: "dropped.bin" });
  phone.send({ type: "file_chunk", id: "7", data: "AAAA" });
  await phone.next();
  const closed = once(phone.socket, "close");
  phone.socket.close();
  await closed;
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual((await readdir(downloads)).sort(), ["photo (1).jpg", "photo.jpg"]);
});

test("sends links, the clipboard and files to the phone", async (t) => {
  const { api, connect } = await fixture(t);
  assert.equal((await api("/api/send/link", JSON.stringify({ url: "https://example.com/" }))).status, 409);
  assert.equal((await api("/api/send/file?name=a", new Uint8Array(400_000))).status, 409);
  const phone = await connect();
  assert.equal((await api("/api/send/link", JSON.stringify({ url: "ftp://example.com/" }))).status, 400);
  assert.equal((await api("/api/send/clipboard", undefined, { Origin: "https://other.example" })).status, 403);

  for (const [path, body, expected] of [
    ["/api/send/link", JSON.stringify({ url: "https://example.com/" }), { type: "link", url: "https://example.com/" }],
    ["/api/send/clipboard", undefined, { type: "clipboard", text: "from the Mac" }],
  ] as const) {
    const response = api(path, body);
    const { id, ...message } = await phone.next();
    assert.deepEqual(message, expected);
    phone.send({ type: "done", id });
    assert.equal((await response).status, 200);
  }

  const data = new Uint8Array(randomBytes(chunkSize * 6 + 10));
  const response = api("/api/send/file?name=report.pdf", data);
  const start = await phone.next();
  assert.equal(start.name, "report.pdf");
  // No more than four chunks may be outstanding before the phone acknowledges.
  const chunks = [await phone.next(), await phone.next(), await phone.next(), await phone.next()];
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(phone.inbox.length, 0);
  for (const _ of chunks) phone.send({ type: "ack", id: start.id });
  for (let index = 4; index < 7; index++) {
    chunks.push(await phone.next());
    phone.send({ type: "ack", id: start.id });
  }
  assert.deepEqual(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.data as string, "base64"))), Buffer.from(data));
  assert.deepEqual(await phone.next(), { type: "file_end", id: start.id, size: data.length });
  phone.send({ type: "done", id: start.id });
  assert.equal((await response).status, 200);

  const refused = api("/api/send/file?name=x", "x");
  const { id } = await phone.next();
  await phone.next();
  phone.send({ type: "failed", id });
  assert.equal((await refused).status, 502);

  // Refused while most of a large upload is still unread.
  const cut = api("/api/send/file?name=big", new Uint8Array(8 * 1024 * 1024));
  while ((await phone.next()).type !== "file_start");
  phone.send({ type: "failed", id: (await phone.next()).id });
  assert.equal((await cut).status, 502);
});

test("mirrors Mac copies to the phone only while it is wanted and the screen is on", async (t) => {
  const { api, connect, clipboard } = await fixture(t);
  assert.equal(clipboard.copy, undefined);
  const phone = await connect();
  clipboard.copy!("first");
  const first = await phone.next();
  assert.deepEqual([first.type, first.text], ["clipboard", "first"]);
  phone.send({ type: "done", id: first.id });

  phone.send({ type: "screen", on: false });
  phone.send({ type: "ping" });
  assert.deepEqual(await phone.next(), { type: "pong" });
  clipboard.copy!("while off");
  clipboard.copy!("latest while off");
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(phone.inbox.length, 0);
  phone.send({ type: "screen", on: true });
  const latest = await phone.next();
  assert.equal(latest.text, "latest while off");
  phone.send({ type: "done", id: latest.id });

  phone.send({ type: "screen", on: false });
  phone.send({ type: "ping" });
  assert.deepEqual(await phone.next(), { type: "pong" });
  clipboard.copy!("held for later");
  const manual = api("/api/send/clipboard");
  const sent = await phone.next();
  phone.send({ type: "done", id: sent.id });
  assert.equal((await manual).status, 200);
  phone.send({ type: "screen", on: true });
  phone.send({ type: "ping" });
  assert.deepEqual(await phone.next(), { type: "pong" });

  await api("/api/settings", JSON.stringify({ autoSendClipboard: false }));
  assert.equal(clipboard.copy, undefined);
  phone.send({ type: "clipboard", id: "while-disabled", text: "copied again" });
  assert.deepEqual(await phone.next(), { type: "done", id: "while-disabled" });
  await api("/api/settings", JSON.stringify({ autoSendClipboard: true }));
  clipboard.copy!("copied again");
  const again = await phone.next();
  assert.equal(again.text, "copied again");
  phone.send({ type: "done", id: again.id });
  const closed = once(phone.socket, "close");
  phone.socket.close();
  await closed;
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(clipboard.copy, undefined);
});

test("reads each copy the Mac watcher reports, even split across writes", async (t) => {
  const bin = await mkdtemp(join(homedir(), ".lithus-bin-"));
  await writeFile(join(bin, "osascript"), `#!/bin/sh
printf '"fir'; sleep 0.1; printf 'st"\\n"second \\342\\234\\223"\\n'; exec sleep 5
`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  t.after(() => { process.env.PATH = path; return rm(bin, { recursive: true, force: true }); });
  const seen: string[] = [];
  let stop = () => {};
  await new Promise<void>((resolve) => {
    stop = createClipboard("darwin").watch((text) => { if (seen.push(text) === 2) resolve(); });
  });
  stop();
  assert.deepEqual(seen, ["first", "second \u2713"]);
});
