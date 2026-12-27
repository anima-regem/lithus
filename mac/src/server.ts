import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { homedir } from "node:os";
import { join } from "node:path";
import QRCode from "qrcode";
import { WebSocket, WebSocketServer } from "ws";
import { AppSharingError, createAppSharing, type AppSharingController } from "./appSharing.js";
import { BatteryError, createBatteryMonitor, type BatteryMonitor } from "./battery.js";
import { classifyNotification, type IncomingNotification } from "./classifier.js";
import { defaultConfigDir, getLanIp, loadConfig, regenerateKey, saveConfig, type Settings } from "./config.js";
import { decodeBase64, open, seal, validProof } from "./crypto.js";
import { loadIdentity } from "./identity.js";
import { createIconStore, validIconPackage } from "./icons.js";
import { createNotifier, type DisplayNotification, type Notifier } from "./notifier.js";
import {
  chunkSize, createClipboard, Delivery, IncomingFile, maxTextLength, openLink, safeFileName, webLink,
  type MacClipboard,
} from "./share.js";

interface ServerOptions {
  configDir?: string;
  port?: number;
  dashboardPort?: number;
  lanIp?: string;
  notifier?: Notifier;
  downloadDir?: string;
  clipboard?: MacClipboard;
  openUrl?: (url: string) => Promise<void>;
  commandTimeout?: number;
  appSharing?: AppSharingController;
  battery?: BatteryMonitor;
}

interface ConnectedDevice {
  id: string;
  name: string;
}

interface Phone extends ConnectedDevice {
  send: (message: object) => void;
  phoneId?: string;
  screenOn: boolean;
  pendingClipboard?: string;
  incoming: Map<string, IncomingFile>;
  deliveries: Map<string, Delivery>;
}

type ActionKind = "replyId" | "callId";

interface PhoneAction {
  kind: ActionKind;
  socket: WebSocket;
  phoneId?: string;
}

interface CommandResult {
  ok: boolean;
  reason?: unknown;
}

type FeedEntry = DisplayNotification & { id: string; timestamp: number; muted: boolean; iconUrl: string };
const limit = 32 * 1024;
const phoneLimit = 1024 * 1024;
const replayWindow = 60_000;
const staleAfter = 10 * 60_000;
const maxReplyLength = 1000;
const unconfirmed = "The phone did not confirm. Check the phone before trying again.";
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

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64;
}

async function readAppRequest(request: IncomingMessage): Promise<Record<string, unknown>> {
  const body = await readJson(request);
  if (!isRecord(body)) throw new RequestError(400, "Invalid app request");
  return body;
}

function appField(body: Record<string, unknown>, field: string): string {
  const value = body[field];
  if (typeof value !== "string") throw new RequestError(400, `Invalid ${field}`);
  return value;
}

function optionalAppField(body: Record<string, unknown>, field: string): string | undefined {
  return Object.hasOwn(body, field) ? appField(body, field) : undefined;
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
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) {
      request.pause();
      throw new RequestError(413, "Request body too large");
    }
    chunks.push(chunk);
  }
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
  dashboardPort = 8766,
  lanIp: lanIpOverride,
  notifier = createNotifier(),
  downloadDir = join(homedir(), "Downloads"),
  clipboard = createClipboard(),
  openUrl = openLink,
  commandTimeout = 10_000,
  appSharing = createAppSharing(),
  battery = createBatteryMonitor({ configDir }),
}: ServerOptions = {}) {
  let config = loadConfig(configDir);
  const identity = loadIdentity(configDir);
  const icons = createIconStore(configDir);
  let keyBytes = Buffer.from(config.key, "base64url");
  const listeningPort = port ?? config.port;
  const feed: FeedEntry[] = [];
  const devices = new Map<WebSocket, Phone>();
  const echoes = new Set<string>();
  let stopWatching: (() => void) | undefined;
  const actions = new Map<string, PhoneAction>();
  const pending = new Map<string, { socket: WebSocket; resolve: (result: CommandResult | undefined) => void }>();
  const dashboards = new WebSocketServer({ noServer: true, maxPayload: limit });
  const phones = new WebSocketServer({ noServer: true, maxPayload: phoneLimit });
  const seenNonces = new Map<string, number>();
  const seenIds = new Set<string>();
  const iconsReceived = new Set<string>();
  let qrCache: { uri: string; svg: Promise<string> } | undefined;
  let closing = false;
  appSharing.onWindowsChange((windows) => broadcast({ type: "app_windows", payload: windows }));

  function settings(): Settings {
    const { autoCopyOtp, soundEnabled, autoSendClipboard, mutedApps } = config;
    return { autoCopyOtp, soundEnabled, autoSendClipboard, mutedApps };
  }

  function connectionList(): ConnectedDevice[] {
    return [...devices.values()].map(({ id, name }) => ({ id, name }));
  }

  async function status() {
    const address = lanServer.address();
    const activePort = typeof address === "object" && address ? address.port : listeningPort;
    const localAddress = server.address();
    const localPort = typeof localAddress === "object" && localAddress ? localAddress.port : dashboardPort;
    const lanIp = lanIpOverride ?? getLanIp();
    const { key } = config;
    const pin = identity.pin;
    const pairingUri = `lithus://${lanIp}:${activePort}?key=${key}&pin=${pin}`;
    if (qrCache?.uri !== pairingUri) {
      qrCache = { uri: pairingUri, svg: QRCode.toString(pairingUri, { type: "svg" }) };
    }
    return {
      name: "Lithus", version, lanIp, port: activePort, dashboardPort: localPort, pairingUri, key, pin,
      qrSvg: await qrCache.svg, connectedDevices: connectionList(), settings: settings(),
    };
  }

  function send(socket: WebSocket, message: object): void {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  function broadcast(message: object): void {
    for (const socket of dashboards.clients) send(socket, message);
  }

  function announce(title: string, text: string): void {
    broadcast({ type: "received", payload: { title, text } });
    const entry: DisplayNotification = {
      appName: "Phone", packageName: "lithus.share", title, text, category: "other",
    };
    void Promise.resolve().then(() => notifier(entry, settings())).catch(() => {
      console.warn("Lithus could not deliver a desktop notification.");
    });
  }

  function deliver(phone: Phone, message: { type: string; [field: string]: unknown }): Promise<void> {
    const id = randomUUID();
    const delivery = new Delivery();
    phone.deliveries.set(id, delivery);
    phone.send({ ...message, id });
    return delivery.completed().finally(() => phone.deliveries.delete(id));
  }

  async function sendToPhones(message: { type: string; [field: string]: unknown }): Promise<void> {
    if (!devices.size) throw new RequestError(409, "No phone is connected");
    // A copy held for a sleeping phone is older than what is being sent now.
    if (message.type === "clipboard") for (const phone of devices.values()) phone.pendingClipboard = undefined;
    const results = await Promise.allSettled([...devices.values()].map((phone) => deliver(phone, message)));
    if (!results.some((result) => result.status === "fulfilled")) {
      throw new RequestError(502, "The phone did not receive the item");
    }
  }

  async function sendFile(name: string, source: AsyncIterable<Buffer>): Promise<void> {
    const id = randomUUID();
    let targets = [...devices.values()].map((phone) => ({ phone, delivery: new Delivery() }));
    if (!targets.length) throw new RequestError(409, "No phone is connected");
    // A phone that fails is dropped so the others still get the file.
    const each = async (step: (target: typeof targets[number]) => Promise<void> | void) => {
      const results = await Promise.allSettled(targets.map(async (target) => step(target)));
      targets = targets.filter((_, index) => results[index].status === "fulfilled");
      if (!targets.length) throw new RequestError(502, "The phone did not receive the file");
    };
    const started = [...targets];
    for (const { phone, delivery } of started) {
      phone.deliveries.set(id, delivery);
      phone.send({ type: "file_start", id, name: safeFileName(name) });
    }
    let size = 0;
    const sendChunk = (chunk: Buffer) => each(({ phone, delivery }) => {
      phone.send({ type: "file_chunk", id, data: chunk.toString("base64") });
      return delivery.chunkSent();
    });
    try {
      let pending = Buffer.alloc(0);
      for await (const data of source) {
        size += data.length;
        pending = Buffer.concat([pending, data]);
        while (pending.length >= chunkSize) {
          await sendChunk(pending.subarray(0, chunkSize));
          pending = pending.subarray(chunkSize);
        }
      }
      if (pending.length) await sendChunk(pending);
      await each(({ phone, delivery }) => {
        phone.send({ type: "file_end", id, size });
        return delivery.completed();
      });
    } catch (error) {
      for (const { phone } of started) phone.send({ type: "file_abort", id });
      throw error;
    } finally {
      for (const { phone } of started) phone.deliveries.delete(id);
    }
  }

  function copiedOnMac(text: string): void {
    if (echoes.delete(text)) return;
    echoes.clear();
    if (!text || text.length > maxTextLength) return;
    for (const phone of devices.values()) {
      if (phone.screenOn) void deliver(phone, { type: "clipboard", text }).catch(() => {});
      else phone.pendingClipboard = text;
    }
  }

  function watchClipboard(): void {
    const wanted = devices.size > 0 && config.autoSendClipboard;
    if (wanted && !stopWatching) stopWatching = clipboard.watch(copiedOnMac);
    else if (!wanted && stopWatching) {
      stopWatching();
      stopWatching = undefined;
      echoes.clear();
      for (const phone of devices.values()) phone.pendingClipboard = undefined;
    }
  }

  async function receiveShare(phone: Phone, message: Record<string, unknown>): Promise<void> {
    const { type, id } = message;
    if (type === "screen" && typeof message.on === "boolean") {
      phone.screenOn = message.on;
      const text = phone.pendingClipboard;
      if (message.on && text !== undefined) {
        phone.pendingClipboard = undefined;
        void deliver(phone, { type: "clipboard", text }).catch(() => {});
      }
      return;
    }
    if (typeof id !== "string" || id.length === 0 || id.length > 64) throw new Error("Invalid transfer id");
    if (type === "ack" || type === "done" || type === "failed") {
      phone.deliveries.get(id)?.reply(type);
      return;
    }
    try {
      if (type === "clipboard") {
        const { text } = message;
        if (typeof text !== "string" || !text || text.length > maxTextLength) throw new Error("Invalid clipboard");
        if (stopWatching) echoes.add(text);
        await clipboard.write(text);
        phone.pendingClipboard = undefined;
        announce("Clipboard from phone", "Ready to paste on this Mac.");
        phone.send({ type: "done", id });
      } else if (type === "link") {
        const url = webLink(message.url);
        if (!url) throw new Error("Invalid link");
        await openUrl(url);
        announce("Link from phone", url);
        phone.send({ type: "done", id });
      } else if (type === "file_start") {
        if (typeof message.name !== "string" || phone.incoming.has(id) || phone.incoming.size >= 4) {
          throw new Error("Invalid file");
        }
        phone.incoming.set(id, new IncomingFile(downloadDir, message.name));
      } else if (type === "file_abort") {
        phone.incoming.get(id)?.discard();
        phone.incoming.delete(id);
      } else {
        const file = phone.incoming.get(id);
        if (!file) throw new Error("Unknown file or message type");
        if (type === "file_chunk") {
          const data = decodeBase64(message.data);
          if (!data) throw new Error("Invalid file data");
          file.write(data);
          phone.send({ type: "ack", id });
        } else if (type === "file_end") {
          const path = file.finish(message.size);
          phone.incoming.delete(id);
          announce("File from phone", path);
          phone.send({ type: "done", id });
        } else throw new Error("Unknown message type");
      }
    } catch {
      phone.incoming.get(id)?.discard();
      phone.incoming.delete(id);
      phone.send({ type: "failed", id });
    }
  }

  function ingest(input: IncomingNotification, stale = false): FeedEntry {
    // A code delivered late must not replace whatever is on the clipboard now.
    const currentSettings = stale ? { ...settings(), autoCopyOtp: false } : settings();
    const muted = currentSettings.mutedApps.includes(input.packageName);
    const packagePath = encodeURIComponent(Buffer.from(input.packageName).toString("utf8"));
    const iconUrl = `/api/icons/${packagePath}?${new URLSearchParams({ name: input.appName })}`;
    const entry: FeedEntry = {
      ...input, ...classifyNotification(input), id: randomUUID(), timestamp: input.timestamp ?? Date.now(), muted, iconUrl,
    };
    if (!muted && entry.otpCode && currentSettings.autoCopyOtp && stopWatching) echoes.add(entry.otpCode);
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

  function closeAction(id: string): void {
    const action = actions.get(id);
    if (!action) return;
    actions.delete(id);
    for (const entry of feed) if (entry[action.kind] === id) delete entry[action.kind];
    broadcast({ type: "closed", id });
  }

  function receive(socket: WebSocket, input: IncomingNotification, payload: unknown, stale: boolean): void {
    const { replyId, callId } = payload as Record<string, unknown>;
    const kind: ActionKind | undefined = isId(callId) ? "callId" : isId(replyId) ? "replyId" : undefined;
    if (kind) {
      const id = (kind === "callId" ? callId : replyId) as string;
      actions.delete(id);
      actions.set(id, { kind, socket, phoneId: devices.get(socket)?.phoneId });
      if (actions.size > 500) closeAction(actions.keys().next().value!);
      input[kind] = id;
    }
    ingest(input, stale);
  }

  async function command(kind: ActionKind, id: unknown, message: object): Promise<void> {
    const action = isId(id) ? actions.get(id) : undefined;
    if (action?.kind !== kind) throw new RequestError(409, "This notification is no longer open on the phone");
    // Device names are not unique: only the phone that sent the notification may receive the command.
    const socket = [...devices].reverse().find(([candidate, device]) =>
      action.phoneId ? device.phoneId === action.phoneId : candidate === action.socket)?.[0];
    const device = socket && devices.get(socket);
    if (!socket || !device || socket.readyState !== WebSocket.OPEN) {
      throw new RequestError(409, "The phone is not connected");
    }
    const requestId = randomUUID();
    let timer: NodeJS.Timeout | undefined;
    const response = new Promise<CommandResult | undefined>((resolve) => {
      pending.set(requestId, { socket, resolve });
      timer = setTimeout(resolve, commandTimeout, undefined);
    });
    device.send({ ...message, requestId, id });
    const result = await response;
    clearTimeout(timer);
    pending.delete(requestId);
    if (result === undefined) throw new RequestError(504, unconfirmed);
    if (result.reason === "locked") throw new RequestError(409, "Unlock your phone to reply");
    if (result.reason === "gone") {
      closeAction(id as string);
      throw new RequestError(409, "This notification is no longer open on the phone");
    }
    if (!result.ok) throw new RequestError(409, "The phone could not do that. Check the notification on the phone.");
  }

  function updateSettings(body: unknown): void {
    if (!isRecord(body)) throw new RequestError(400, "Invalid settings");
    const next = { ...config };
    for (const key of ["autoCopyOtp", "soundEnabled", "autoSendClipboard"] as const) {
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
    watchClipboard();
  }

  async function handle(request: IncomingMessage, response: ServerResponse, lan: boolean): Promise<void> {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const url = new URL(request.url ?? "/", "http://localhost");
    const route = `${request.method} ${url.pathname}`;
    if (lan ? route !== "POST /api/notify" : !isLocal(request) || route === "POST /api/notify") {
      throw new RequestError(403, "Use the TLS LAN listener for ingestion and the local listener for administration");
    }
    if (request.method === "GET" && (url.pathname === "/api/icons" || url.pathname.startsWith("/api/icons/"))) {
      let packageName: string;
      try {
        packageName = decodeURIComponent(url.pathname.slice("/api/icons/".length));
      } catch {
        throw new RequestError(400, "Invalid package name");
      }
      if (!validIconPackage(packageName)) throw new RequestError(400, "Invalid package name");
      const icon = icons.resolve(packageName, url.searchParams.get("name") ?? undefined);
      response.writeHead(200, { "Content-Type": icon.mime });
      response.end(icon.body);
      return;
    }
    switch (route) {
      case "GET /":
        response.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self' ws://localhost:* ws://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          "Referrer-Policy": "no-referrer",
        });
        response.end(dashboard);
        break;
      case "GET /api/status":
        json(response, 200, await status());
        break;
      case "GET /api/apps/status":
        json(response, 200, await appSharing.getStatus());
        break;
      case "GET /api/apps/list":
        json(response, 200, await appSharing.listApps(appField({ serial: url.searchParams.get("serial") }, "serial")));
        break;
      case "POST /api/apps/pair": {
        const body = await readAppRequest(request);
        json(response, 200, { message: await appSharing.pairWireless(appField(body, "hostPort"), appField(body, "code")) });
        break;
      }
      case "POST /api/apps/connect": {
        const body = await readAppRequest(request);
        json(response, 200, { message: await appSharing.connectWireless(appField(body, "hostPort")) });
        break;
      }
      case "POST /api/apps/open": {
        const body = await readAppRequest(request);
        if (closing) throw new RequestError(503, "App windows are closing.");
        json(response, 200, await appSharing.openWindow({
          serial: appField(body, "serial"),
          packageName: optionalAppField(body, "packageName"),
          appName: optionalAppField(body, "appName"),
          displaySize: optionalAppField(body, "displaySize"),
        }));
        break;
      }
      case "POST /api/apps/close": {
        const body = await readAppRequest(request);
        const id = appField(body, "id");
        if (!id.trim()) throw new RequestError(400, "Invalid id");
        appSharing.closeWindow(id);
        json(response, 200, { closed: true });
        break;
      }
      case "GET /api/battery/status":
        json(response, 200, await battery.getStatus());
        break;
      case "POST /api/battery/start":
        json(response, 200, await battery.start(appField(await readAppRequest(request), "serial")));
        break;
      case "POST /api/battery/measure":
        json(response, 200, await battery.measure(optionalAppField(await readAppRequest(request), "serial")));
        break;
      case "POST /api/battery/cancel":
        await readAppRequest(request);
        json(response, 200, await battery.cancel());
        break;
      case "POST /api/settings": {
        updateSettings(await readJson(request));
        const updated = await status();
        broadcast({ type: "status", payload: updated });
        json(response, 200, updated.settings);
        break;
      }
      case "POST /api/key/regenerate": {
        const next = { ...config, key: regenerateKey() };
        saveConfig(next, configDir);
        config = next;
        keyBytes = Buffer.from(next.key, "base64url");
        for (const device of phones.clients) device.close(4001, "Pairing key regenerated");
        for (const id of [...actions.keys()]) closeAction(id);
        seenNonces.clear();
        devices.clear();
        watchClipboard();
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
        actions.clear();
        broadcast({ type: "cleared" });
        json(response, 200, []);
        break;
      case "POST /api/notify": {
        const body = await readJson(request);
        const now = Date.now();
        for (const [nonce, expiry] of seenNonces) if (expiry < now) seenNonces.delete(nonce);
        if (!isRecord(body) || typeof body.ts !== "number" || !Number.isSafeInteger(body.ts) ||
            Math.abs(now - body.ts) > replayWindow || typeof body.nonce !== "string" ||
            !decodeBase64(body.nonce, 16) || seenNonces.has(body.nonce)) {
          throw new RequestError(401, "Invalid or expired encrypted request");
        }
        let payload: unknown;
        try {
          payload = open(keyBytes, body.iv, body.ct, `${body.ts}:${body.nonce}`);
        } catch {
          throw new RequestError(401, "Invalid or expired encrypted request");
        }
        if (seenNonces.size >= 10_000) throw new RequestError(429, "Too many notifications");
        // Replies and declines need a live phone socket, so HTTPS notifications offer neither.
        const notification = parseNotification(payload);
        seenNonces.set(body.nonce, body.ts + replayWindow);
        json(response, 200, ingest(notification));
        break;
      }
      case "POST /api/send/link": {
        const body = await readJson(request);
        const url = isRecord(body) ? webLink(body.url) : undefined;
        if (!url) throw new RequestError(400, "Enter an http or https link");
        await sendToPhones({ type: "link", url });
        json(response, 200, {});
        break;
      }
      case "POST /api/send/clipboard": {
        let text: string;
        try {
          text = await clipboard.read();
        } catch {
          throw new RequestError(500, "Could not read the Mac clipboard");
        }
        if (!text || text.length > maxTextLength) {
          throw new RequestError(400, "The Mac clipboard has no text, or more than 100,000 characters");
        }
        await sendToPhones({ type: "clipboard", text });
        json(response, 200, {});
        break;
      }
      case "POST /api/send/file": {
        const name = url.searchParams.get("name");
        if (!name) throw new RequestError(400, "Missing file name");
        await sendFile(name, request.iterator({ destroyOnReturn: false }));
        json(response, 200, {});
        break;
      }
      case "POST /api/reply": {
        const body = await readJson(request);
        if (!isRecord(body) || typeof body.text !== "string" || !body.text.trim() || body.text.length > maxReplyLength) {
          throw new RequestError(400, `Enter a reply of up to ${maxReplyLength} characters`);
        }
        await command("replyId", body.id, { type: "reply", text: body.text });
        json(response, 200, {});
        break;
      }
      case "POST /api/decline": {
        const body = await readJson(request);
        if (!isRecord(body)) throw new RequestError(400, "Invalid decline request");
        await command("callId", body.id, { type: "decline" });
        closeAction(body.id as string);
        json(response, 200, {});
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

  const respond = (lan: boolean) => (request: IncomingMessage, response: ServerResponse) => {
    void handle(request, response, lan).catch((error: unknown) => {
      if (response.headersSent || response.destroyed) return;
      if (error instanceof RequestError || error instanceof AppSharingError || error instanceof BatteryError) {
        if (error.status === 413) response.setHeader("Connection", "close");
        else request.resume();
        json(response, error.status, { error: error.message });
      } else {
        request.resume();
        console.warn("Lithus could not complete a request.");
        json(response, 500, { error: "Internal server error" });
      }
    });
  };
  const server = createServer({ requestTimeout: 0 }, respond(false));
  const lanServer = createSecureServer({
    key: identity.pem, cert: identity.cert, minVersion: "TLSv1.2", requestTimeout: 15_000,
    ciphers: "TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-RSA-AES128-GCM-SHA256",
  }, respond(true));

  const upgrade = (lan: boolean) => (request: IncomingMessage, socket: import("node:stream").Duplex, head: Buffer) => {
    const reject = (statusLine: string) => socket.end(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    let url: URL;
    try {
      url = new URL(request.url ?? "/", "http://localhost");
    } catch {
      reject("400 Bad Request");
      return;
    }
    if (url.pathname === "/ws/dashboard") {
      if (lan || !isLocal(request)) { reject("403 Forbidden"); return; }
      dashboards.handleUpgrade(request, socket, head, (client) => {
        client.on("error", () => client.terminate());
        send(client, { type: "devices", payload: connectionList() });
        send(client, { type: "app_windows", payload: appSharing.listWindows() });
      });
    } else if (url.pathname === "/ws/device") {
      if (!lan) { reject("403 Forbidden"); return; }
      const name = url.searchParams.get("deviceName")?.trim().slice(0, 80) || "Android phone";
      phones.handleUpgrade(request, socket, head, (client) => {
        const nonce = randomBytes(16);
        let incoming = 0;
        let outgoing = 0;
        const authenticateBy = setTimeout(() => client.close(4001, "Authentication timed out"), 10_000);
        const sendEncrypted = (message: object) => {
          const seq = ++outgoing;
          send(client, { type: "enc", seq, ...seal(keyBytes, message, String(seq)) });
        };
        send(client, { type: "challenge", nonce: nonce.toString("base64") });
        client.on("error", () => client.terminate());
        const phone: Phone = {
          id: randomUUID(), name, send: sendEncrypted, screenOn: true, incoming: new Map(), deliveries: new Map(),
        };
        client.on("close", () => {
          clearTimeout(authenticateBy);
          for (const file of phone.incoming.values()) file.discard();
          phone.incoming.clear();
          for (const delivery of phone.deliveries.values()) delivery.reply("failed");
          for (const request of pending.values()) if (request.socket === client) request.resolve(undefined);
          // A phone that reconnects does not resend ringing calls, so they cannot be tracked further.
          for (const [id, action] of actions) if (action.kind === "callId" && action.socket === client) closeAction(id);
          if (devices.delete(client)) broadcast({ type: "devices", payload: connectionList() });
          watchClipboard();
        });
        client.on("message", (raw, binary) => {
          if (client.readyState !== WebSocket.OPEN) return;
          const authenticated = devices.has(client);
          let body: unknown;
          try {
            if (binary) throw new Error("Expected JSON text");
            body = JSON.parse(raw.toString());
          } catch {
            client.close(authenticated ? 4003 : 4001, "Invalid device frame");
            return;
          }
          if (!authenticated) {
            if (!isRecord(body) || body.type !== "auth" || !validProof(keyBytes, nonce, body.proof)) {
              client.close(4001, "Invalid pairing proof");
              return;
            }
            clearTimeout(authenticateBy);
            devices.set(client, phone);
            send(client, { type: "auth_ok" });
            broadcast({ type: "devices", payload: connectionList() });
            watchClipboard();
            return;
          }
          if (!isRecord(body) || body.type !== "enc" || typeof body.seq !== "number" ||
              !Number.isSafeInteger(body.seq) || body.seq <= incoming) {
            client.close(4003, "Invalid encrypted frame");
            return;
          }
          let plaintext: unknown;
          try {
            plaintext = open(keyBytes, body.iv, body.ct, String(body.seq));
            incoming = body.seq;
          } catch {
            client.close(4003, "Invalid encrypted frame");
            return;
          }
          const id = isRecord(plaintext) && typeof plaintext.id === "string" && plaintext.id.length <= 64
            ? plaintext.id : undefined;
          const invalid = () => sendEncrypted({ type: "error", error: "Invalid device message", id });
          try {
            if (!isRecord(plaintext)) throw new Error("Expected JSON object");
            if (plaintext.type === "ping") sendEncrypted({ type: "pong" });
            else if (plaintext.type === "notification") {
              // The phone resends until acknowledged, so the same id can arrive twice.
              const notification = parseNotification(plaintext.payload);
              if (id === undefined || !seenIds.has(id)) {
                receive(client, notification, plaintext.payload,
                  typeof plaintext.ageMs === "number" && plaintext.ageMs > staleAfter);
              }
              if (id !== undefined) {
                seenIds.add(id);
                if (seenIds.size > 1000) seenIds.delete(seenIds.values().next().value!);
                sendEncrypted({ type: "ack", id, needIcon: !iconsReceived.has(notification.packageName) || undefined });
              }
            } else if (plaintext.type === "app_icon") {
              const { packageName, mime, data } = plaintext;
              if (!icons.save(packageName, mime, data)) throw new Error("Invalid app icon");
              iconsReceived.add(packageName as string);
              broadcast({ type: "app_icon", packageName });
            } else if (plaintext.type === "hello" && isId(plaintext.deviceId)) {
              devices.get(client)!.phoneId ??= plaintext.deviceId;
            } else if (plaintext.type === "closed" && isId(plaintext.id)) {
              const action = actions.get(plaintext.id);
              const phoneId = devices.get(client)?.phoneId;
              if (action?.socket === client || (phoneId && action?.phoneId === phoneId)) closeAction(plaintext.id);
            } else if (plaintext.type === "result" && isId(plaintext.requestId) && typeof plaintext.ok === "boolean") {
              const request = pending.get(plaintext.requestId);
              if (request?.socket === client) request.resolve({ ok: plaintext.ok, reason: plaintext.reason });
            }
            else void receiveShare(phone, plaintext).catch(invalid);
          } catch {
            invalid();
          }
        });
      });
    } else reject("404 Not Found");
  };
  server.on("upgrade", upgrade(false));
  lanServer.on("upgrade", upgrade(true));

  const listen = (listener: typeof server | typeof lanServer, port: number, host: string) => new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(port, host, () => {
      listener.off("error", reject);
      resolve();
    });
  });

  return {
    start: async () => {
      await listen(server, dashboardPort, "127.0.0.1");
      try {
        await listen(lanServer, listeningPort, "0.0.0.0");
        return await status();
      } catch (error) {
        server.close();
        lanServer.close();
        throw error;
      }
    },
    close: async () => {
      stopWatching?.();
      stopWatching = undefined;
      for (const phone of devices.values()) {
        for (const file of phone.incoming.values()) file.discard();
        phone.incoming.clear();
      }
      devices.clear();
      closing = true;
      appSharing.closeAll();
      for (const manager of [dashboards, phones]) {
        for (const client of manager.clients) client.terminate();
        manager.close();
      }
      await Promise.all([server, lanServer].map((listener) => new Promise<void>((resolve, reject) => {
        listener.close((error) => error ? reject(error) : resolve());
        listener.closeAllConnections();
      })));
    },
  };
}
