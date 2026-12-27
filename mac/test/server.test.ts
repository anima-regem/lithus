import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, X509Certificate } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { get } from "node:http";
import { Agent, request as https } from "node:https";
import { syncBuiltinESMExports } from "node:module";
import os, { homedir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { WebSocket } from "ws";
import { createAppSharing, type AppSharingController } from "../src/appSharing.js";
import { createBatteryMonitor } from "../src/battery.js";
import { createLithusServer } from "../src/server.js";
import type { Settings } from "../src/config.js";
import { open, seal } from "../src/crypto.js";
import type { DisplayNotification } from "../src/notifier.js";

const sample = {
  appName: "Bank SMS", packageName: "com.example.bank", title: "Login",
  text: "Your verification code is 064321.", timestamp: 1712345678900,
};

async function fixture(t: TestContext, appSharing?: AppSharingController, commandTimeout?: number,
  batteryRunner?: Parameters<typeof createBatteryMonitor>[0]["runner"]) {
  const configDir = await mkdtemp(join(homedir(), ".lithus-test-"));
  t.after(() => rm(configDir, { recursive: true, force: true }));
  const effects: DisplayNotification[] = [];
  const settingsSeen: Settings[] = [];
  const server = createLithusServer({ port: 0, dashboardPort: 0, configDir, lanIp: "192.0.2.5", commandTimeout,
    notifier: async (entry, settings) => { effects.push(entry); settingsSeen.push(settings); }, appSharing,
    battery: batteryRunner && createBatteryMonitor({ configDir, runner: batteryRunner }) });
  const { dashboardPort, port, key, pin } = await server.start();
  let closed: Promise<void> | undefined;
  const close = () => closed ??= server.close();
  t.after(close);
  const http = `http://127.0.0.1:${dashboardPort}`;
  const ws = `ws://127.0.0.1:${dashboardPort}`;
  const wss = `wss://127.0.0.1:${port}`;
  const ca = new X509Certificate(await readFile(join(configDir, "identity.pem"))).toString();
  const tlsOptions = (expected = pin) => ({
    ca,
    checkServerIdentity: (_name: string, certificate: { raw: Buffer }) =>
      createHash("sha256").update(certificate.raw).digest("base64url") === expected
        ? undefined : new Error("Certificate pin mismatch"),
  });
  const api = (path: string, method = "GET", body?: unknown, headers = {}) =>
    fetch(http + path, {
      method,
      ...(body === undefined ? { headers } : {
        headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
      }),
    });
  const agent = (expectedPin = pin) => {
    const instance = new Agent(tlsOptions(expectedPin));
    t.after(() => instance.destroy());
    return instance;
  };
  const device = (expectedPin = pin) => new WebSocket(`${wss}/ws/device?deviceName=Pixel%208`, { agent: agent(expectedPin) });
  const lan = (path: string, body?: object) => new Promise<number | undefined>((resolve, reject) => {
    const req = https(`https://127.0.0.1:${port}${path}`, {
      ...tlsOptions(), method: body ? "POST" : "GET",
    }, (response) => { response.resume(); resolve(response.statusCode); });
    req.once("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
  return { api, ws, wss, agent, dashboardPort, port, key, pin, effects, settingsSeen, device, lan, close };
}

function nextFrame(socket: WebSocket, type: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`No ${type} WebSocket message received`));
    }, 2000);
    const receive = (raw: Buffer) => {
      const message = JSON.parse(raw.toString());
      if (message.type !== type) return;
      cleanup();
      resolve(message);
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("message", receive);
    };
    socket.on("message", receive);
  });
}

async function nextMessage(socket: WebSocket, type: string): Promise<unknown> {
  return (await nextFrame(socket, type)).payload;
}

async function prove(phone: WebSocket, key: string) {
  const { nonce } = await nextFrame(phone, "challenge");
  assert.ok(typeof nonce === "string");
  const proof = createHmac("sha256", Buffer.from(key, "base64url")).update(Buffer.from(nonce, "base64")).digest("base64");
  phone.send(JSON.stringify({ type: "auth", proof }));
}

async function authenticate(phone: WebSocket, key: string) {
  const authenticated = nextFrame(phone, "auth_ok");
  await prove(phone, key);
  await authenticated;
}

function frame(key: string, seq: number, message: object) {
  return { type: "enc", seq, ...seal(Buffer.from(key, "base64url"), message, String(seq)) };
}

function packet(key: string, ts = Date.now(), payload: object = sample) {
  const nonce = randomBytes(16).toString("base64");
  return { ts, nonce, ...seal(Buffer.from(key, "base64url"), payload, `${ts}:${nonce}`) };
}

test("serves the local dashboard, status, real pairing QR and an empty feed", async (t) => {
  const { api, port, key, pin, dashboardPort } = await fixture(t);
  const dashboard = await api("/");
  assert.equal(dashboard.status, 200);
  assert.match(dashboard.headers.get("content-security-policy") ?? "", /(?:^|; )img-src 'self';/);
  assert.match(await dashboard.text(), /<title>Lithus/);
  const response = await api("/api/status");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const status = await response.json();
  assert.equal(status.name, "Lithus");
  assert.match(status.version, /^\d+\.\d+\.\d+$/);
  assert.equal(status.lanIp, "192.0.2.5");
  assert.equal(status.port, port);
  assert.equal(status.dashboardPort, dashboardPort);
  assert.match(key, /^[\w-]{43}$/);
  assert.equal(status.key, key);
  assert.match(pin, /^[\w-]{43}$/);
  assert.equal(status.pairingUri, `lithus://192.0.2.5:${port}?key=${key}&pin=${pin}`);
  assert.match(status.qrSvg, /<svg[\s\S]+<path/);
  assert.deepEqual(status.connectedDevices, []);
  assert.deepEqual(status.settings, { autoCopyOtp: true, soundEnabled: true, autoSendClipboard: true, mutedApps: [] });
  assert.deepEqual(await (await api("/api/notifications")).json(), []);
  assert.equal((await api("/unknown")).status, 404);
});

test("refreshes the pairing address and QR when a LAN interface comes online", async (t) => {
  let addresses: ReturnType<typeof os.networkInterfaces> = {};
  const mock = t.mock.method(os, "networkInterfaces", () => addresses);
  syncBuiltinESMExports();
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  const configDir = await mkdtemp(join(homedir(), ".lithus-test-"));
  t.after(() => rm(configDir, { recursive: true, force: true }));
  const server = createLithusServer({ configDir, port: 0, dashboardPort: 0 });
  const offline = await server.start();
  t.after(server.close);
  assert.equal(offline.lanIp, "127.0.0.1");

  addresses = { en0: [{ address: "192.0.2.8", netmask: "255.255.255.0", family: "IPv4",
    mac: "02:00:00:00:00:01", internal: false, cidr: "192.0.2.8/24" }] };
  const response = await fetch(`http://127.0.0.1:${offline.dashboardPort}/api/status`);
  assert.equal(response.status, 200);
  const online = await response.json();
  assert.equal(online.lanIp, "192.0.2.8");
  assert.equal(online.pairingUri, offline.pairingUri.replace("127.0.0.1", "192.0.2.8"));
  assert.notEqual(online.qrSvg, offline.qrSvg);
});

test("device authentication, ping, and live OTP delivery from a paired phone", async (t) => {
  const { api, ws, key, device, effects } = await fixture(t);
  const wrongMac = device("A".repeat(43));
  assert.match((await once(wrongMac, "error"))[0].message, /pin mismatch/i);
  const denied = device();
  const rejection = once(denied, "close");
  await prove(denied, "A".repeat(43));
  assert.equal((await rejection)[0], 4001);

  const dashboard = new WebSocket(ws + "/ws/dashboard");
  await once(dashboard, "open");
  const devices = nextMessage(dashboard, "devices");
  const phone = device();
  await authenticate(phone, key);
  assert.deepEqual((await devices as { name: string }[]).map((entry) => entry.name), ["Pixel 8"]);

  const pong = nextFrame(phone, "enc");
  phone.send(JSON.stringify(frame(key, 1, { type: "ping" })));
  const first = await pong;
  assert.equal(first.seq, 1);
  assert.deepEqual(open(Buffer.from(key, "base64url"), first.iv, first.ct, "1"), { type: "pong" });
  const error = nextFrame(phone, "enc");
  phone.send(JSON.stringify(frame(key, 2, { type: "notification", payload: null })));
  const second = await error;
  assert.equal(second.seq, 2);
  assert.deepEqual(open(Buffer.from(key, "base64url"), second.iv, second.ct, "2"),
    { type: "error", error: "Invalid device message" });
  assert.deepEqual(await (await api("/api/notifications")).json(), []);
  assert.deepEqual(effects, []);

  const live = nextMessage(dashboard, "notification");
  phone.send(JSON.stringify(frame(key, 3, { type: "notification", payload: sample })));
  const entry = await live;
  assert.deepEqual(entry, {
    ...sample, id: (entry as { id: string }).id, category: "otp", otpCode: "064321", muted: false,
    iconUrl: "/api/icons/com.example.bank?name=Bank+SMS",
  });
  assert.deepEqual(await (await api("/api/notifications")).json(), [entry]);
  assert.deepEqual(effects, [entry]);

  const cleared = nextMessage(dashboard, "cleared");
  assert.equal((await api("/api/notifications", "DELETE")).status, 200);
  await cleared;
  assert.deepEqual(await (await api("/api/notifications")).json(), []);
});

test("HTTPS ingestion rejects cleartext, replay, stale timestamps, and tampering", async (t) => {
  const { api, lan, key } = await fixture(t);
  assert.equal((await api("/api/notify", "POST", sample)).status, 403);
  assert.equal(await lan("/api/notify", sample), 401);
  assert.equal(await lan("/api/notify", packet(key, Date.now(), {})), 400);
  assert.equal(await lan("/api/notify", packet(key, Date.now() - 61_000)), 401);
  assert.equal(await lan("/api/notify", packet(key, Date.now() + 61_000)), 401);
  const encrypted = packet(key);
  assert.equal(await lan("/api/notify", { ...encrypted, ts: encrypted.ts + 1 }), 401);
  assert.equal(await lan("/api/notify", encrypted), 200);
  assert.equal(await lan("/api/notify", encrypted), 401);
  assert.equal((await (await api("/api/notifications")).json()).length, 1);
});

test("HTTPS refuses an oversized request before the client finishes sending it", async (t) => {
  const { agent, port } = await fixture(t);
  const { status, connection, body } = await new Promise<{
    status: number | undefined; connection: string | undefined; body: string;
  }>((resolve, reject) => {
    const req = https(`https://127.0.0.1:${port}/api/notify`, {
      agent: agent(), method: "POST", signal: AbortSignal.timeout(2000),
    }, (response) => {
      response.setEncoding("utf8");
      let body = "";
      response.on("data", (chunk) => { body += chunk; });
      response.once("error", reject);
      response.once("end", () => resolve({
        status: response.statusCode, connection: response.headers.connection, body,
      }));
    });
    req.once("error", reject);
    req.write(Buffer.alloc(32 * 1024));
    req.write("x");
  });
  assert.equal(status, 413);
  assert.equal(connection, "close");
  assert.deepEqual(JSON.parse(body), { error: "Request body too large" });
});

test("WebSocket rejects plaintext, tampered and replayed frames after pairing", async (t) => {
  const { device, key } = await fixture(t);
  const encrypted = frame(key, 1, { type: "ping" });
  const bytes = Buffer.from(encrypted.ct, "base64");
  bytes[0] ^= 1;
  for (const message of [{ type: "ping" }, { ...encrypted, ct: bytes.toString("base64") }, encrypted]) {
    const phone = device();
    await authenticate(phone, key);
    if (message === encrypted) {
      const pong = nextFrame(phone, "enc");
      phone.send(JSON.stringify(encrypted));
      await pong;
    }
    const closed = once(phone, "close");
    phone.send(JSON.stringify(message));
    assert.equal((await closed)[0], 4003);
  }
});

test("acknowledges queued notifications once and never copies a stale code", async (t) => {
  const { api, key, device, effects, settingsSeen } = await fixture(t);
  const send = async (phone: WebSocket, seq: number, message: object) => {
    const reply = nextFrame(phone, "enc");
    phone.send(JSON.stringify(frame(key, seq, message)));
    const received = await reply;
    return open(Buffer.from(key, "base64url"), received.iv, received.ct, String(received.seq));
  };
  const first = device();
  await authenticate(first, key);
  const fresh = { type: "notification", id: "a", ageMs: 1000, payload: sample };
  assert.deepEqual(await send(first, 1, fresh), { type: "ack", id: "a", needIcon: true });
  first.terminate();
  const second = device();
  await authenticate(second, key);
  assert.deepEqual(await send(second, 1, fresh), { type: "ack", id: "a", needIcon: true });
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  second.send(JSON.stringify(frame(key, 2, { type: "app_icon", packageName: sample.packageName, mime: "image/png", data: png })));
  assert.deepEqual(await send(second, 3, { ...fresh, id: "b", ageMs: 11 * 60_000 }), { type: "ack", id: "b" });
  assert.deepEqual(await send(second, 4, { type: "notification", id: "c", payload: null }),
    { type: "error", error: "Invalid device message", id: "c" });
  assert.equal(effects.length, 2);
  assert.deepEqual(settingsSeen.map((settings) => settings.autoCopyOtp), [true, false]);
  assert.equal((await (await api("/api/notifications")).json()).length, 2);
});

test("serves fallbacks and replaces them with icons uploaded in encrypted phone frames", async (t) => {
  const { api, device, key, lan, ws } = await fixture(t);
  const packageName = "com.whatsapp";
  const iconPath = "/api/icons/" + packageName;
  const fallback = await api(iconPath);
  assert.equal(fallback.status, 200);
  assert.equal(fallback.headers.get("content-type"), "image/svg+xml; charset=utf-8");
  assert.match(await fallback.text(), /<svg/);
  assert.equal(await lan(iconPath), 403);
  for (const path of ["/api/icons", "/api/icons/", "/api/icons/%ff", "/api/icons/" + "x".repeat(256)]) {
    assert.equal((await api(path)).status, 400);
  }
  assert.match(await (await api("/api/icons/com.example?name=Bank%20%26%20Chat")).text(), />B<\/text>/);

  const dashboard = new WebSocket(ws + "/ws/dashboard");
  t.after(() => dashboard.terminate());
  await once(dashboard, "open");
  const phone = device();
  await authenticate(phone, key);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRdcAAAAASUVORK5CYII=", "base64");
  const message = { type: "app_icon", packageName, mime: "image/png", data: png.toString("base64") };
  const rejected = nextFrame(phone, "enc");
  phone.send(JSON.stringify(frame(key, 1, { ...message, data: "invalid" })));
  const error = await rejected;
  assert.deepEqual(open(Buffer.from(key, "base64url"), error.iv, error.ct, String(error.seq)), {
    type: "error", error: "Invalid device message",
  });

  const notification = nextMessage(dashboard, "notification");
  phone.send(JSON.stringify(frame(key, 2, { type: "notification", payload: {
    ...sample, packageName, appName: "WhatsApp & Chats",
  } })));
  const entry = await notification as { iconUrl: string };
  const url = new URL(entry.iconUrl, "http://localhost");
  assert.equal(url.pathname, iconPath);
  assert.equal(url.searchParams.get("name"), "WhatsApp & Chats");
  assert.deepEqual(await (await api("/api/notifications")).json(), [entry]);
  assert.equal((await api(entry.iconUrl)).headers.get("content-type"), "image/svg+xml; charset=utf-8");

  const updated = nextFrame(dashboard, "app_icon");
  phone.send(JSON.stringify(frame(key, 3, message)));
  assert.deepEqual(await updated, { type: "app_icon", packageName });
  const actual = await api(entry.iconUrl + "&v=1");
  assert.equal(actual.status, 200);
  assert.equal(actual.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await actual.arrayBuffer()), png);

  const closed = once(phone, "close");
  phone.send(JSON.stringify({ ...message, packageName: "com.example.plaintext" }));
  assert.equal((await closed)[0], 4003);
  assert.equal((await api("/api/icons/com.example.plaintext")).headers.get("content-type"), "image/svg+xml; charset=utf-8");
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
  assert.deepEqual(settings, { mutedApps: ["lithus.test"], autoCopyOtp: false, soundEnabled: false, autoSendClipboard: true });
  const missed = await (await api("/api/test", "POST", { type: "missed_call" })).json();
  assert.equal(missed.category, "missed_call");
  assert.equal(missed.muted, true);
  assert.deepEqual(effects, [otp]);
  assert.deepEqual(await (await api("/api/notifications")).json(), [missed, otp]);
});

test("protects dashboard routes and socket against nonlocal origins and host rebinding", async (t) => {
  const { api, lan, dashboardPort, port, ws, wss, agent } = await fixture(t);
  const status = await new Promise<number | undefined>((resolve, reject) => {
    get({
      hostname: "127.0.0.1", port: dashboardPort, path: "/api/status", headers: { Host: "other.example" },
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
  assert.equal(await lan("/api/status"), 403);
  const [dashboardError] = await once(new WebSocket(wss + "/ws/dashboard", { agent: agent() }), "error");
  assert.match(dashboardError.message, /403/);
  await assert.rejects(new Promise((resolve, reject) => {
    get({ hostname: "127.0.0.1", port, path: "/api/status" }, resolve).once("error", reject);
  }));
});

test("battery routes are local, validate input and persist completed readings", async (t) => {
  const serial = "emulator-5554";
  const calls: string[][] = [];
  const { api, lan } = await fixture(t, undefined, undefined, {
    async execFile(file, args) {
      assert.equal(file, "adb");
      calls.push(args);
      if (args[0] === "version") return "Android Debug Bridge";
      if (args[0] === "devices") return `${serial} device model:Pixel_7 transport_id:1`;
      if (args[3] === "pm") return "package:com.lithus.app uid:10173";
      if (args[3] === "getprop") return "device-id";
      if (args[5] === "--reset") return "Battery stats reset.";
      if (args[3].includes("dumpsys batterystats -c ")) {
        return "9,0,l,bt,0,7200000,3600000,8000000,7200000,1798376499000,0,0,4800";
      }
      assert.deepEqual(args, ["-s", serial, "shell", "dumpsys", "batterystats", "--charged", "com.lithus.app"]);
      return "  System starts: 0, currently on battery: false\n" +
        "  Time on battery: 2h 0ms (90.0%) realtime, 1h 0ms (50.0%) uptime\n" +
        "  Total run time: 2h 13m 20s 0ms realtime, 2h 0ms uptime\n" +
        "  Estimated power use (mAh):\n    Capacity: 4800, Computed drain: 230\n    UID u0a173: 2\n";
    },
  });
  const path = "/api/battery/";
  assert.equal(await lan(path + "status"), 403);
  for (const [verb, body] of Object.entries({ start: { serial }, measure: {}, cancel: {} })) {
    assert.equal(await lan(path + verb, body), 403);
    assert.equal((await api(path + verb, "POST", body, { Origin: "https://elsewhere.example" })).status, 403);
  }
  assert.equal((await api(path + "start", "POST", {})).status, 400);
  assert.equal((await api(path + "start", "POST", { serial: "invalid serial" })).status, 400);
  assert.equal((await api(path + "measure", "POST", { serial: 0 })).status, 400);
  assert.equal((await api(path + "measure", "POST", {})).status, 409);
  assert.deepEqual(calls, []);

  assert.deepEqual(await (await api(path + "status")).json(), {
    adbAvailable: true, devices: [{ serial, state: "device", model: "Pixel_7", transport: "1" }],
    session: null, lastResult: null,
  });
  const start = await api(path + "start", "POST", { serial });
  assert.equal(start.status, 200);
  const started = (await start.json()).session;
  assert.equal(started.serial, serial);
  const read = await api(path + "measure", "POST", {});
  assert.equal(read.status, 200);
  const { session, result } = await read.json();
  assert.deepEqual(session, started);
  assert.equal(result.status, "ok");
  assert.equal(result.percentPer24Hours, 0.5);
  assert.equal(result.timeOnExternalPowerMs, 800_000);
  assert.deepEqual(await (await api(path + "cancel", "POST", {})).json(), { session: null, lastResult: result });
});

test("app sharing routes are local and only access ADB on demand", async (t) => {
  const serial = "emulator-5554";
  const calls: string[] = [];
  const controller = createAppSharing({
    async execFile(tool, args) {
      calls.push([tool, ...args].join(" "));
      if (tool === "scrcpy") throw new Error("not installed");
      if (args[0] === "devices") return `${serial} device model:Pixel_7 transport_id:1`;
      if (args[0] === "-s") return "com.example.app/.Main\n";
      if (args[0] === "pair") return "Successfully paired to 192.0.2.1:37777";
      if (args[0] === "connect") return "connected to 192.0.2.1:5555";
      return "Android Debug Bridge";
    },
    spawn: () => assert.fail("scrcpy should not spawn"),
  });
  const { api, lan, ws } = await fixture(t, controller);
  const socket = new WebSocket(ws + "/ws/dashboard");
  assert.deepEqual(await nextMessage(socket, "app_windows"), []);
  const mutations = {
    pair: { hostPort: "192.0.2.1:37777", code: "012345" },
    connect: { hostPort: "192.0.2.1:5555" },
    open: { serial, packageName: "com.example.app" },
    close: { id: "unknown" },
  };
  for (const [verb, body] of Object.entries(mutations)) {
    assert.equal(await lan("/api/apps/" + verb, body), 403);
    assert.equal((await api("/api/apps/" + verb, "POST", body, { Origin: "https://elsewhere.example" })).status, 403);
  }
  assert.equal(await lan("/api/apps/status"), 403);
  assert.equal(await lan("/api/apps/list?serial=" + serial), 403);
  assert.equal((await api("/api/apps/list")).status, 400);
  assert.equal((await api("/api/apps/pair", "POST", { ...mutations.pair, code: 12345 })).status, 400);
  assert.equal((await api("/api/apps/connect", "POST", [])).status, 400);
  assert.equal((await api("/api/apps/open", "POST", { serial, packageName: null })).status, 400);
  assert.equal((await api("/api/apps/close", "POST", { id: "" })).status, 400);
  assert.equal((await api("/api/apps/close", "POST", mutations.close)).status, 404);
  assert.deepEqual(calls, []);
  assert.deepEqual(await (await api("/api/apps/status")).json(), {
    adbAvailable: true, scrcpyAvailable: false, supportsAppWindows: false,
    devices: [{ serial, state: "device", model: "Pixel_7", transport: "1" }], windows: [],
  });
  assert.deepEqual(await (await api("/api/apps/list?serial=" + serial)).json(), [
    { packageName: "com.example.app", label: "App" },
  ]);
  assert.deepEqual(await (await api("/api/apps/pair", "POST", mutations.pair)).json(), { message: "Phone paired." });
  assert.deepEqual(await (await api("/api/apps/connect", "POST", mutations.connect)).json(), { message: "Phone connected." });
  assert.equal((await api("/api/apps/open", "POST", mutations.open)).status, 503);
});

test("broadcasts live app windows, seeds new dashboards, and terminates windows on shutdown", async (t) => {
  const signals: (string | number | undefined)[] = [];
  const controller = createAppSharing({
    execFile: async (tool) => tool === "scrcpy" ? "scrcpy 3.3.4" : "35",
    spawn: () => Object.assign(new EventEmitter(), {
      pid: 1234,
      kill: (signal?: string | number) => { signals.push(signal); return true; },
    }),
  });
  const { api, ws, close } = await fixture(t, controller);
  const dashboard = new WebSocket(ws + "/ws/dashboard");
  assert.deepEqual(await nextMessage(dashboard, "app_windows"), []);

  const opening = nextMessage(dashboard, "app_windows");
  const response = await api("/api/apps/open", "POST", { serial: "emulator-5554", packageName: "com.example.test" });
  assert.equal(response.status, 200);
  const window = await response.json();
  assert.deepEqual(await opening, [window]);
  assert.equal(window.pid, 1234);

  const secondDashboard = new WebSocket(ws + "/ws/dashboard");
  assert.deepEqual(await nextMessage(secondDashboard, "app_windows"), [window]);
  const closing = nextMessage(dashboard, "app_windows");
  assert.deepEqual(await (await api("/api/apps/close", "POST", { id: window.id })).json(), { closed: true });
  assert.deepEqual(await closing, []);
  assert.deepEqual(signals, ["SIGTERM"]);

  assert.equal((await api("/api/apps/open", "POST", { serial: "emulator-5554" })).status, 200);
  await close();
  assert.deepEqual(signals, ["SIGTERM", "SIGTERM"]);
  assert.deepEqual(controller.listWindows(), []);
});

test("rotating the key sends a status update and invalidates paired devices", async (t) => {
  const { api, ws, key, pin, device, lan } = await fixture(t);
  const dashboard = new WebSocket(ws + "/ws/dashboard");
  await once(dashboard, "open");
  const phone = device();
  await authenticate(phone, key);
  const closed = once(phone, "close");
  const status = nextMessage(dashboard, "status");
  const response = await api("/api/key/regenerate", "POST");
  assert.equal(response.status, 200);
  const updated = await response.json();
  assert.notEqual(updated.key, key);
  assert.equal(updated.pin, pin);
  assert.deepEqual(updated.connectedDevices, []);
  assert.deepEqual(await status, updated);
  assert.equal((await closed)[0], 4001);
  assert.equal(await lan("/api/notify", packet(key)), 401);
  await authenticate(device(), updated.key);
});

const message = { ...sample, appName: "Messages", title: "Alice", text: "Are you close?" };

async function pairedPhone({ ws, device, key }: Awaited<ReturnType<typeof fixture>>, deviceId = "phone-a") {
  const dashboard = new WebSocket(ws + "/ws/dashboard");
  await once(dashboard, "open");
  const phone = device();
  await authenticate(phone, key);
  const bytes = Buffer.from(key, "base64url");
  let seq = 0;
  const send = (body: object) => phone.send(JSON.stringify(frame(key, ++seq, body)));
  send({ type: "hello", deviceId });
  const notify = async (extra: object) => {
    const entry = nextMessage(dashboard, "notification");
    send({ type: "notification", payload: { ...message, ...extra } });
    return await entry as Record<string, unknown>;
  };
  const command = async () => {
    const received = await nextFrame(phone, "enc");
    return open(bytes, received.iv, received.ct, String(received.seq)) as Record<string, string>;
  };
  return { dashboard, phone, send, notify, command };
}

test("replies and declines reach the phone only as encrypted frames", async (t) => {
  const context = await fixture(t);
  const { dashboard, phone, send, notify, command } = await pairedPhone(context);
  const frames: string[] = [];
  phone.on("message", (raw) => frames.push(raw.toString()));
  assert.equal((await notify({ replyId: "r1" })).replyId, "r1");

  let response = context.api("/api/reply", "POST", { id: "r1", text: "Five minutes" });
  const reply = await command();
  assert.deepEqual(reply, { type: "reply", text: "Five minutes", requestId: reply.requestId, id: "r1" });
  send({ type: "result", requestId: reply.requestId, ok: true });
  assert.equal((await response).status, 200);

  const call = await notify({ callId: "c1", title: "Bob", text: "Incoming call" });
  assert.equal(call.category, "incoming_call");
  const closed = nextMessage(dashboard, "closed");
  response = context.api("/api/decline", "POST", { id: "c1" });
  const decline = await command();
  assert.deepEqual(decline, { type: "decline", requestId: decline.requestId, id: "c1" });
  send({ type: "result", requestId: decline.requestId, ok: true });
  assert.equal((await response).status, 200);
  await closed;
  assert.equal((await context.api("/api/decline", "POST", { id: "c1" })).status, 409);
  assert.deepEqual(frames.map((raw) => JSON.parse(raw).type), ["enc", "enc"]);
  assert.doesNotMatch(frames.join(""), /Five minutes|decline/);
});

test("closed, refused and unconfirmed actions are reported", async (t) => {
  const context = await fixture(t, undefined, 200);
  const { dashboard, send, notify, command } = await pairedPhone(context);
  const reply = (id: string, text = "Hello") => context.api("/api/reply", "POST", { id, text });
  await notify({ replyId: "r1" });
  assert.equal((await reply("r1", " ")).status, 400);
  assert.equal((await reply("r1", "a".repeat(1001))).status, 400);
  assert.equal((await reply("unknown")).status, 409);
  assert.equal((await context.api("/api/decline", "POST", { id: "r1" })).status, 409);

  const refused = reply("r1");
  send({ type: "result", requestId: (await command()).requestId, ok: false });
  assert.equal((await refused).status, 409);
  const locked = reply("r1");
  send({ type: "result", requestId: (await command()).requestId, ok: false, reason: "locked" });
  assert.deepEqual(await (await locked).json(), { error: "Unlock your phone to reply" });

  await notify({ replyId: "r2" });
  const expired = nextMessage(dashboard, "closed");
  const gone = reply("r2");
  send({ type: "result", requestId: (await command()).requestId, ok: false, reason: "gone" });
  assert.equal((await gone).status, 409);
  await expired;
  const [latest] = await (await context.api("/api/notifications")).json();
  assert.equal("replyId" in latest, false);
  assert.equal((await reply("r1")).status, 504);

  const closed = nextMessage(dashboard, "closed");
  send({ type: "closed", id: "r1" });
  await closed;
  assert.equal((await reply("r1")).status, 409);
  const [entry] = await (await context.api("/api/notifications")).json();
  assert.equal("replyId" in entry, false);
});

test("a disconnect ends ringing calls and replies wait for the phone to return", async (t) => {
  const context = await fixture(t);
  const { dashboard, phone, notify, command } = await pairedPhone(context);
  await notify({ replyId: "r1" });
  await notify({ callId: "c1" });

  const inFlight = context.api("/api/reply", "POST", { id: "r1", text: "Hello" });
  await command();
  const closed = nextMessage(dashboard, "closed");
  phone.terminate();
  assert.equal((await inFlight).status, 504);
  await closed;
  assert.equal((await context.api("/api/decline", "POST", { id: "c1" })).status, 409);
  const offline = await context.api("/api/reply", "POST", { id: "r1", text: "Hello" });
  assert.deepEqual(await offline.json(), { error: "The phone is not connected" });

  const again = await pairedPhone(context);
  const response = context.api("/api/reply", "POST", { id: "r1", text: "Back" });
  const resent = await again.command();
  assert.equal(resent.text, "Back");
  again.send({ type: "result", requestId: resent.requestId, ok: true });
  assert.equal((await response).status, 200);
});

test("another phone with the same name never receives a reply", async (t) => {
  const context = await fixture(t);
  const first = await pairedPhone(context, "phone-a");
  await first.notify({ replyId: "r1" });
  const other = await pairedPhone(context, "phone-b");
  const received: string[] = [];
  other.phone.on("message", (raw) => received.push(raw.toString()));
  first.phone.close();
  await once(first.phone, "close");

  const response = await context.api("/api/reply", "POST", { id: "r1", text: "Private" });
  assert.deepEqual(await response.json(), { error: "The phone is not connected" });
  other.send({ type: "closed", id: "r1" });
  await other.notify({});
  assert.deepEqual(received, []);
  const entries = await (await context.api("/api/notifications")).json();
  assert.equal(entries[1].replyId, "r1");
});

test("the LAN listener and HTTPS ingestion cannot create or use actions", async (t) => {
  const { api, lan, key } = await fixture(t);
  assert.equal(await lan("/api/reply", { id: "r1", text: "Hello" }), 403);
  assert.equal(await lan("/api/decline", { id: "c1" }), 403);
  assert.equal(await lan("/api/notify", packet(key, Date.now(), { ...message, replyId: "r1" })), 200);
  assert.equal((await api("/api/reply", "POST", { id: "r1", text: "Hello" })).status, 409);
  const [entry] = await (await api("/api/notifications")).json();
  assert.equal("replyId" in entry, false);
});
