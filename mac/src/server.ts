import { randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import QRCode from "qrcode";
import { WebSocket, WebSocketServer } from "ws";
import { classifyNotification, type IncomingNotification } from "./classifier.js";
import { defaultConfigDir, getLanIp, loadConfig, regenerateToken, saveConfig, type Settings } from "./config.js";
import { createNotifier, type DisplayNotification, type Notifier } from "./notifier.js";

interface ServerOptions {
  configDir?: string;
  port?: number;
  lanIp?: string;
  notifier?: Notifier;
}

interface ConnectedDevice {
  id: string;
  name: string;
}

type FeedEntry = DisplayNotification & { id: string; timestamp: number; muted: boolean };
const limit = 16 * 1024;
const version: string = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
const dashboard = readFileSync(new URL("../../public/index.html", import.meta.url));

class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseNotification(value: unknown): IncomingNotification {
  if (isRecord(value)) {
    const { appName, packageName, title, text, timestamp } = value;
    if (typeof appName === "string" && appName.length > 0 && appName.length <= 200 &&
        typeof packageName === "string" && packageName.length > 0 && packageName.length <= 255 &&
        typeof title === "string" && title.length <= 1000 &&
        typeof text === "string" && text.length <= 4000 &&
        (timestamp === undefined || (typeof timestamp === "number" && Number.isSafeInteger(timestamp) &&
          timestamp >= 0 && timestamp <= 8.64e15))) {
      return { appName, packageName, title, text, timestamp };
    }
  }
  throw new RequestError(400, "Invalid notification");
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length <= limit) chunks.push(chunk);
  }
  if (length > limit) throw new RequestError(413, "Request body too large");
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RequestError(400, "Invalid JSON");
  }
}

function isLocal(request: IncomingMessage): boolean {
  const address = request.socket.remoteAddress;
  const host = request.headers.host;
  return (address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1") &&
    typeof host === "string" && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) &&
    (request.headers.origin === undefined || request.headers.origin === `http://${host}`);
}

export function createLithusServer({
  configDir = defaultConfigDir(),
  port,
  lanIp = getLanIp(),
  notifier = createNotifier(),
}: ServerOptions = {}) {
  let config = loadConfig(configDir);
  const listeningPort = port ?? config.port;
  const feed: FeedEntry[] = [];
  const devices = new Map<WebSocket, ConnectedDevice>();
  const dashboards = new WebSocketServer({ noServer: true, maxPayload: limit });
  const phones = new WebSocketServer({ noServer: true, maxPayload: limit });
  let qrCache: { uri: string; svg: Promise<string> } | undefined;

  function settings(): Settings {
    const { autoCopyOtp, soundEnabled, mutedApps } = config;
    return { autoCopyOtp, soundEnabled, mutedApps };
  }

  function connectionList(): ConnectedDevice[] {
    return [...devices.values()];
  }

  async function status() {
    const address = server.address();
    const activePort = typeof address === "object" && address ? address.port : listeningPort;
    const { token } = config;
    const pairingUri = `lithus://${lanIp}:${activePort}?token=${token}`;
    if (qrCache?.uri !== pairingUri) {
      qrCache = { uri: pairingUri, svg: QRCode.toString(pairingUri, { type: "svg" }) };
    }
    return {
      name: "Lithus", version, lanIp, port: activePort, pairingUri, token,
      qrSvg: await qrCache.svg, connectedDevices: connectionList(), settings: settings(),
    };
  }

  function validToken(token: string | null | undefined): boolean {
    return typeof token === "string" && /^[0-9a-f]{32}$/.test(token) &&
      timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(config.token, "hex"));
  }

  function send(socket: WebSocket, message: object): void {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  function broadcast(message: object): void {
    for (const socket of dashboards.clients) send(socket, message);
  }

  function ingest(input: IncomingNotification): FeedEntry {
    const currentSettings = settings();
    const muted = currentSettings.mutedApps.includes(input.packageName);
    const entry: FeedEntry = {
      ...input, ...classifyNotification(input), id: randomUUID(), timestamp: input.timestamp ?? Date.now(), muted,
    };
    feed.unshift(entry);
    if (feed.length > 200) feed.pop();
    broadcast({ type: "notification", payload: entry });
    if (!muted) {
      void Promise.resolve().then(() => notifier(entry, currentSettings)).catch(() => {
        console.warn("Lithus could not deliver a desktop notification.");
      });
    }
    return entry;
  }

  function updateSettings(body: unknown): void {
    if (!isRecord(body)) throw new RequestError(400, "Invalid settings");
    const next = { ...config };
    for (const key of ["autoCopyOtp", "soundEnabled"] as const) {
      if (!Object.hasOwn(body, key)) continue;
      const value = body[key];
      if (typeof value !== "boolean") throw new RequestError(400, `Invalid ${key}`);
      next[key] = value;
    }
    if (Object.hasOwn(body, "mutedApps")) {
      const value = body.mutedApps;
      if (!Array.isArray(value) || value.length > 200 ||
          value.some((app) => typeof app !== "string" || app.length === 0 || app.length > 255)) {
        throw new RequestError(400, "Invalid mutedApps");
      }
      next.mutedApps = [...new Set<string>(value)];
    }
    saveConfig(next, configDir);
    config = next;
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const url = new URL(request.url ?? "/", "http://localhost");
    const route = `${request.method} ${url.pathname}`;
    if (route !== "POST /api/notify" && !isLocal(request)) throw new RequestError(403, "Local dashboard only");
    switch (route) {
      case "GET /":
        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self' ws://localhost:* ws://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          "Referrer-Policy": "no-referrer",
        });
        response.end(dashboard);
        break;
      case "GET /api/status":
        json(response, 200, await status());
        break;
      case "POST /api/settings": {
        updateSettings(await readJson(request));
        const updated = await status();
        broadcast({ type: "status", payload: updated });
        json(response, 200, updated.settings);
        break;
      }
      case "POST /api/token/regenerate": {
        const next = { ...config, token: regenerateToken() };
        saveConfig(next, configDir);
        config = next;
        for (const device of devices.keys()) device.close(4001, "Pairing token regenerated");
        devices.clear();
        broadcast({ type: "devices", payload: connectionList() });
        const updated = await status();
        broadcast({ type: "status", payload: updated });
        json(response, 200, updated);
        break;
      }
      case "GET /api/notifications":
        json(response, 200, feed);
        break;
      case "DELETE /api/notifications":
        feed.length = 0;
        broadcast({ type: "cleared" });
        json(response, 200, []);
        break;
      case "POST /api/notify": {
        const token = request.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1] ?? url.searchParams.get("token");
        const test = isLocal(request) && request.headers["x-lithus-test"] === "true";
        if (!test && !validToken(token)) throw new RequestError(401, "Invalid pairing token");
        const payload = parseNotification(await readJson(request));
        if (!test && !validToken(token)) throw new RequestError(401, "Invalid pairing token");
        json(response, 200, ingest(payload));
        break;
      }
      case "POST /api/test": {
        const body = await readJson(request);
        if (!isRecord(body) || (body.type !== "otp" && body.type !== "missed_call")) {
          throw new RequestError(400, "Choose otp or missed_call");
        }
        const sample = body.type === "otp" ?
          { appName: "Lithus Test", packageName: "lithus.test", title: "Test OTP", text: "Your verification code is 482716." } :
          { appName: "Lithus Test", packageName: "lithus.test", title: "Test Missed Call", text: "Missed call from Lithus." };
        json(response, 200, ingest(sample));
        break;
      }
      default:
        throw new RequestError(404, "Not found");
    }
  }

  const server = createServer({ requestTimeout: 15_000 }, (request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (response.headersSent || response.destroyed) return;
      if (error instanceof RequestError) json(response, error.status, { error: error.message });
      else {
        console.warn("Lithus could not complete a request.");
        json(response, 500, { error: "Internal server error" });
      }
    });
  });

  server.on("upgrade", (request, socket, head) => {
    const reject = (statusLine: string) => socket.end(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    let url: URL;
    try {
      url = new URL(request.url ?? "/", "http://localhost");
    } catch {
      reject("400 Bad Request");
      return;
    }
    if (url.pathname === "/ws/dashboard") {
      if (!isLocal(request)) { reject("403 Forbidden"); return; }
      dashboards.handleUpgrade(request, socket, head, (client) => {
        client.on("error", () => client.terminate());
        send(client, { type: "devices", payload: connectionList() });
      });
    } else if (url.pathname === "/ws/device") {
      if (!validToken(url.searchParams.get("token"))) {
        reject("401 Unauthorized");
        return;
      }
      const name = url.searchParams.get("deviceName")?.trim().slice(0, 80) || "Android phone";
      phones.handleUpgrade(request, socket, head, (client) => {
        devices.set(client, { id: randomUUID(), name });
        broadcast({ type: "devices", payload: connectionList() });
        client.on("error", () => client.terminate());
        client.on("close", () => {
          if (devices.delete(client)) broadcast({ type: "devices", payload: connectionList() });
        });
        client.on("message", (raw, binary) => {
          if (!devices.has(client)) return;
          try {
            if (binary) throw new Error("Expected JSON text");
            const body: unknown = JSON.parse(raw.toString());
            if (!isRecord(body)) throw new Error("Expected JSON object");
            if (body.type === "ping") send(client, { type: "pong" });
            else if (body.type === "notification") ingest(parseNotification(body.payload));
            else throw new Error("Unknown message type");
          } catch {
            send(client, { type: "error", error: "Invalid device message" });
          }
        });
      });
    } else reject("404 Not Found");
  });

  return {
    start: () => new Promise<Awaited<ReturnType<typeof status>>>((resolve, reject) => {
      const startupError = (error: Error) => reject(error);
      server.once("error", startupError);
      server.listen(listeningPort, "0.0.0.0", () => {
        server.off("error", startupError);
        void status().then(resolve, reject);
      });
    }),
    close: () => new Promise<void>((resolve, reject) => {
      for (const manager of [dashboards, phones]) {
        for (const client of manager.clients) client.terminate();
        manager.close();
      }
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}
