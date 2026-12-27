import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { get } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { WebSocket } from "ws";
import { createLithusServer } from "../src/server.js";
import type { DisplayNotification } from "../src/notifier.js";

const sample = {
  appName: "Bank SMS", packageName: "com.example.bank", title: "Login",
  text: "Your verification code is 064321.", timestamp: 1712345678900,
};

async function fixture(t: TestContext) {
  const configDir = await mkdtemp(join(homedir(), ".lithus-test-"));
  t.after(() => rm(configDir, { recursive: true, force: true }));
  const effects: DisplayNotification[] = [];
  const server = createLithusServer({ port: 0, configDir, lanIp: "192.0.2.5",
    notifier: async (entry) => { effects.push(entry); } });
  const { port, token } = await server.start();
  t.after(server.close);
  const http = `http://127.0.0.1:${port}`;
  const ws = `ws://127.0.0.1:${port}`;
  const api = (path: string, method = "GET", body?: unknown, headers = {}) =>
    fetch(http + path, {
      method,
      ...(body === undefined ? { headers } : {
        headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
      }),
    });
  const device = (key = token) => new WebSocket(`${ws}/ws/device?token=${key}&deviceName=Pixel%208`);
  return { api, ws, port, token, effects, device };
}

function nextMessage(socket: WebSocket, type: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`No ${type} WebSocket message received`));
    }, 2000);
    const receive = (raw: Buffer) => {
      const message = JSON.parse(raw.toString());
      if (message.type !== type) return;
      cleanup();
      resolve(message.payload);
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("message", receive);
    };
    socket.on("message", receive);
  });
}

test("serves the local dashboard, status, real pairing QR and an empty feed", async (t) => {
  const { api, port, token } = await fixture(t);
  const dashboard = await api("/");
  assert.equal(dashboard.status, 200);
  assert.match(await dashboard.text(), /<title>Lithus/);
  const response = await api("/api/status");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const status = await response.json();
  assert.equal(status.name, "Lithus");
  assert.match(status.version, /^\d+\.\d+\.\d+$/);
  assert.equal(status.lanIp, "192.0.2.5");
  assert.equal(status.port, port);
  assert.match(token, /^[a-f0-9]{32}$/);
  assert.equal(status.token, token);
  assert.equal(status.pairingUri, `lithus://192.0.2.5:${port}?token=${token}`);
  assert.match(status.qrSvg, /<svg[\s\S]+<path/);
  assert.deepEqual(status.connectedDevices, []);
  assert.deepEqual(status.settings, { autoCopyOtp: true, soundEnabled: true, mutedApps: [] });
  assert.deepEqual(await (await api("/api/notifications")).json(), []);
  assert.equal((await api("/unknown")).status, 404);
});

test("device authentication, ping, and live OTP delivery from a paired phone", async (t) => {
  const { api, ws, device, effects } = await fixture(t);
  const denied = device("bad-token");
  const rejection = await new Promise<number | undefined>((resolve, reject) => {
    denied.once("unexpected-response", (_request, response) => {
      response.resume();
      resolve(response.statusCode);
      denied.terminate();
    });
    denied.once("error", reject);
  });
  assert.equal(rejection, 401);

  const dashboard = new WebSocket(ws + "/ws/dashboard");
  await once(dashboard, "open");
  const devices = nextMessage(dashboard, "devices");
  const phone = device();
  await once(phone, "open");
  assert.deepEqual((await devices as { name: string }[]).map((entry) => entry.name), ["Pixel 8"]);

  const pong = nextMessage(phone, "pong");
  phone.send(JSON.stringify({ type: "ping" }));
  await pong;
  const error = nextMessage(phone, "error");
  phone.send(JSON.stringify({ type: "notification", payload: null }));
  await error;
  assert.deepEqual(await (await api("/api/notifications")).json(), []);
  assert.deepEqual(effects, []);

  const live = nextMessage(dashboard, "notification");
  phone.send(JSON.stringify({ type: "notification", payload: sample }));
  const entry = await live;
  assert.deepEqual(entry, {
    ...sample, id: (entry as { id: string }).id, category: "otp", otpCode: "064321", muted: false,
  });
  assert.deepEqual(await (await api("/api/notifications")).json(), [entry]);
  assert.deepEqual(effects, [entry]);

  const cleared = nextMessage(dashboard, "cleared");
  assert.equal((await api("/api/notifications", "DELETE")).status, 200);
  await cleared;
  assert.deepEqual(await (await api("/api/notifications")).json(), []);
});

test("HTTP ingestion accepts Bearer, query, or a loopback test flag and rejects bad payloads", async (t) => {
  const { api, token } = await fixture(t);
  assert.equal((await api("/api/notify", "POST", sample)).status, 401);
  assert.equal((await api("/api/notify", "POST", {}, { Authorization: `Bearer ${token}` })).status, 400);
  assert.equal((await api("/api/notify", "POST", sample, { Authorization: `Bearer ${token}` })).status, 200);
  assert.equal((await api(`/api/notify?token=${token}`, "POST", sample)).status, 200);
  assert.equal((await api("/api/notify", "POST", sample, { "X-Lithus-Test": "true" })).status, 200);
  assert.equal((await api("/api/notify", "POST", sample, {
    "X-Lithus-Test": "true", Origin: "https://other.example",
  })).status, 401);
  assert.equal((await (await api("/api/notifications")).json()).length, 3);
});

test("quick tests populate a newest-first feed and muted apps do not alert", async (t) => {
  const { api, effects } = await fixture(t);
  assert.equal((await api("/api/test", "POST", { type: "unknown" })).status, 400);
  const otp = await (await api("/api/test", "POST", { type: "otp" })).json();
  assert.equal(otp.category, "otp");
  assert.equal(otp.otpCode, "482716");
  assert.equal((await api("/api/settings", "POST", { mutedApps: "lithus.test" })).status, 400);
  const settings = await (await api("/api/settings", "POST", {
    mutedApps: ["lithus.test"], autoCopyOtp: false, soundEnabled: false,
  })).json();
  assert.deepEqual(settings, { mutedApps: ["lithus.test"], autoCopyOtp: false, soundEnabled: false });
  const missed = await (await api("/api/test", "POST", { type: "missed_call" })).json();
  assert.equal(missed.category, "missed_call");
  assert.equal(missed.muted, true);
  assert.deepEqual(effects, [otp]);
  assert.deepEqual(await (await api("/api/notifications")).json(), [missed, otp]);
});

test("protects dashboard routes and socket against nonlocal origins and host rebinding", async (t) => {
  const { api, port, ws } = await fixture(t);
  const status = await new Promise<number | undefined>((resolve, reject) => {
    get({
      hostname: "127.0.0.1", port, path: "/api/status", headers: { Host: "other.example" },
    }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).once("error", reject);
  });
  assert.equal(status, 403);
  assert.equal((await api("/api/test", "POST", { type: "otp" }, { Origin: "https://other.example" })).status, 403);
  const socket = new WebSocket(ws + "/ws/dashboard", { origin: "https://other.example" });
  const [error] = await once(socket, "error");
  assert.match(error.message, /403/);
});

test("rotating the token sends a status update and invalidates paired devices", async (t) => {
  const { api, ws, token, device } = await fixture(t);
  const dashboard = new WebSocket(ws + "/ws/dashboard");
  await once(dashboard, "open");
  const phone = device();
  await once(phone, "open");
  const closed = once(phone, "close");
  const status = nextMessage(dashboard, "status");
  const response = await api("/api/token/regenerate", "POST");
  assert.equal(response.status, 200);
  const updated = await response.json();
  assert.notEqual(updated.token, token);
  assert.deepEqual(updated.connectedDevices, []);
  assert.deepEqual(await status, updated);
  assert.equal((await closed)[0], 4001);
  assert.equal((await api(`/api/notify?token=${token}`, "POST", sample)).status, 401);
  const newPhone = device(updated.token);
  await once(newPhone, "open");
});
