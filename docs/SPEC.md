# Lithus — Technical Specification Sheet

**Version:** 0.1.0  
**Repository:** https://github.com/anima-regem/lithus  
**Protocol Status:** Implemented in `mac/` (Node.js/TypeScript)  

---

## 1. System Architecture

```text
+-----------------------------------+          LAN (Wi-Fi)           +-----------------------------------------+
|        Android Companion          |                                |           Mac Companion (mac/)          |
|                                   |   WS  /ws/device?token=...     |  Node.js >= 20 · TypeScript · port 8765 |
|  NotificationListenerService      +------------------------------->|                                         |
|  QR Scanner (lithus:// URI)       |   HTTP POST /api/notify        |  - Auth & Validation (server.ts)        |
|  Per-app filter                   |   (Bearer / ?token= fallback)  |  - Classifier & OTP (classifier.ts)     |
+-----------------------------------+                                |  - In-Memory Feed (max 200 entries)     |
                                                                     |  - Config (~/.lithus/config.json)       |
                                                                     +--------+----------------------+---------+
                                                                              |                      |
                                                                  osascript + pbcopy         Loopback only (127.0.0.1)
                                                                  (notify-send on Linux)     HTTP / + WS /ws/dashboard
                                                                              |                      |
                                                                              v                      v
                                                                     +------------------+   +------------------+
                                                                     | macOS Notif Ctr  |   | Local Dashboard  |
                                                                     | & Clipboard      |   | (Browser UI)     |
                                                                     +------------------+   +------------------+
```

## 2. Tech Stack & Runtime

| Component | Stack | Details |
|---|---|---|
| **Mac Companion (`mac/`)** | Node.js `>=20`, TypeScript `5.9.x`, ESM | Core `node:http`, `ws` (`^8.21.0`), `qrcode` (`^1.5.4`). Zero-framework vanilla HTML/JS/CSS dashboard (`mac/public/index.html`). |
| **Mac Launcher** | `mac/start-mac.command` | Double-clickable Finder/Terminal script; runs `npm install`, `npm run build`, and `npm start`. |
| **Mac Tests** | `node:test` | `npm test` builds TypeScript and runs `dist/test/*.test.js` (`classifier`, `notifier`, `server`). |
| **Android Companion (`android/`)** | Kotlin, Android SDK (API 26+) | `NotificationListenerService`, WebSocket client with `ping`/`pong` keepalive, HTTP `POST /api/notify` fallback, QR scanner for `lithus://` URIs. |

## 3. Configuration & Environment

- **Config directory:** `process.env.LITHUS_CONFIG_DIR` or `~/.lithus` (created with mode `0700`).
- **Config file:** `<configDir>/config.json` (written atomically via temporary file + rename, mode `0600`).
- **CLI & Env overrides:**
  - `PORT`: Integer `1..65535` (overrides `config.port`, default `8765`).
  - `LITHUS_CONFIG_DIR`: Overrides `~/.lithus`.
  - `--no-open`: Prevents automatically opening `http://localhost:<port>` on macOS startup.
- **Feed persistence:** None. The notification feed is held in memory (capped at 200 entries, newest first) and discarded on process exit.

### `config.json` Schema

```json
{
  "port": 8765,
  "token": "32-character-lowercase-hex-string",
  "autoCopyOtp": true,
  "soundEnabled": true,
  "mutedApps": ["com.example.noisyapp"]
}
```

| Field | Type | Default | Constraints |
|---|---|---|---|
| `port` | `number` | `8765` | Integer `1..65535` |
| `token` | `string` | Auto-generated (`randomBytes(16).toString("hex")`) | Must match `/^[0-9a-f]{32}$/`; regenerated and saved if missing/invalid |
| `autoCopyOtp` | `boolean` | `true` | Auto-copies extracted OTP to macOS clipboard via `pbcopy` |
| `soundEnabled` | `boolean` | `true` | Appends `sound name "default"` to macOS notification |
| `mutedApps` | `string[]` | `[]` | Deduplicated list of Android `packageName`s; max 200 entries, each `1..255` chars |

## 4. Pairing & Authentication

- **Pairing URI format:** `lithus://<lanIp>:<port>?token=<32-hex-token>`
  - `lanIp` is the first non-internal IPv4 address from `os.networkInterfaces()` (falls back to `127.0.0.1`).
  - Rendered as an SVG QR code (`qrSvg`) in `GET /api/status`.
- **Token validation:** Verified against `config.token` using `crypto.timingSafeEqual` on the 16-byte decoded hex buffers.
- **Token revocation:** `POST /api/token/regenerate` generates a new 128-bit token, persists `config.json`, closes all active `/ws/device` connections with WebSocket close code `4001` (`"Pairing token regenerated"`), and broadcasts updated `devices` and `status` events to dashboards.
- **Loopback enforcement (`isLocal`):** All routes except `POST /api/notify` and `/ws/device` require:
  1. Remote address in `{"127.0.0.1", "::1", "::ffff:127.0.0.1"}`
  2. `Host` header matching `/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i`
  3. `Origin` header absent or strictly equal to `http://<host>`

## 5. Wire Protocol & API Reference

- **Bind address:** `0.0.0.0:<port>` (default `8765`), HTTP request timeout `15000ms`.
- **Payload limit:** `16 KiB` (`16384` bytes) for both HTTP JSON bodies (`413` on overflow) and WebSocket frames (`maxPayload`).
- **Default security headers:** `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.

### 5.1 HTTP Endpoints

| Method & Path | Access | Request Body / Auth | Response (`200 OK`) |
|---|---|---|---|
| `GET /` | Local only | — | Dashboard HTML with `Referrer-Policy: no-referrer` and strict CSP (`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self' ws://localhost:* ws://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`). |
| `GET /api/status` | Local only | — | `{ name, version, lanIp, port, pairingUri, token, qrSvg, connectedDevices, settings }` |
| `POST /api/settings` | Local only | Partial `{ autoCopyOtp?, soundEnabled?, mutedApps? }` | Updated `Settings` object; broadcasts `{ type: "status", payload }` to dashboards. |
| `POST /api/token/regenerate` | Local only | — | Updated `Status` object; disconnects all phones with close code `4001`. |
| `GET /api/notifications` | Local only | — | `FeedEntry[]` (newest first, max 200). |
| `DELETE /api/notifications` | Local only | — | `[]`; clears feed and broadcasts `{ type: "cleared" }`. |
| `POST /api/notify` | LAN (token) or Local (`X-Lithus-Test: true`) | Auth: `Authorization: Bearer <token>` or `?token=<token>`. Body: `IncomingNotification`. | Created `FeedEntry` (`401` on invalid token, `400` on invalid payload, `413` if > 16 KiB). |
| `POST /api/test` | Local only | `{ "type": "otp" \| "missed_call" }` | Created sample `FeedEntry`. |

### 5.2 WebSocket Endpoints

#### Device Channel: `ws://<lanIp>:<port>/ws/device?token=<token>&deviceName=<name>`
- **Auth:** `token` query parameter validated via `validToken`; invalid token rejected with `HTTP/1.1 401 Unauthorized`.
- **`deviceName`:** Optional query parameter, trimmed, max 80 chars, defaults to `"Android phone"`.
- **Client → Server messages (JSON text only; binary frames rejected):**
  - Heartbeat: `{ "type": "ping" }` → Server responds `{ "type": "pong" }`.
  - Notification: `{ "type": "notification", "payload": IncomingNotification }` → Server ingests, broadcasts to dashboards, and delivers desktop notification.
- **Error response:** `{ "type": "error", "error": "Invalid device message" }`.

#### Dashboard Channel: `ws://localhost:<port>/ws/dashboard`
- **Auth:** Local only (`isLocal`); non-local connections rejected with `HTTP/1.1 403 Forbidden`.
- **Server → Client messages:**
  - On connect & device join/leave: `{ "type": "devices", "payload": ConnectedDevice[] }`
  - On notification ingest: `{ "type": "notification", "payload": FeedEntry }`
  - On settings/token change: `{ "type": "status", "payload": Status }`
  - On feed clear: `{ "type": "cleared" }`

## 6. Data Models

### `IncomingNotification`

| Field | Type | Required | Validation |
|---|---|---|---|
| `appName` | `string` | Yes | Length `1..200` |
| `packageName` | `string` | Yes | Length `1..255` |
| `title` | `string` | Yes | Length `0..1000` |
| `text` | `string` | Yes | Length `0..4000` |
| `timestamp` | `number` | No | Safe integer `0..8.64e15` (Unix ms); defaults to `Date.now()` |

### `FeedEntry`

```ts
type Category = "otp" | "missed_call" | "message" | "other";

interface FeedEntry extends IncomingNotification {
  id: string;           // UUID v4
  timestamp: number;    // Unix ms
  category: Category;
  otpCode?: string;     // Present only when category === "otp"
  muted: boolean;       // true if packageName is in settings.mutedApps
}
```

### `ConnectedDevice`

```ts
interface ConnectedDevice {
  id: string;   // UUID v4 assigned per WebSocket connection
  name: string; // From deviceName query param (max 80 chars, default "Android phone")
}
```

## 7. Classification & OTP Extraction (`mac/src/classifier.ts`)

Notifications are classified in strict priority order:

1. **`otp`:**
   - Requires at least one context keyword in `title` or `text`: `otp`, `code`, `verification`, `verify`, `passcode`, `pin`, `2fa`, `one-time`, `login`, `sign-in`, `security code`, `auth` (case-insensitive word boundaries).
   - Extracts standalone 4–8 digit sequences (`/(?<![\p{L}\p{N}])\d{4,8}(?![\p{L}\p{N}])/gu`).
   - Excludes:
     - 4-digit years (`19xx` / `20xx`).
     - Numbers immediately preceded by `call`, `phone`, `phone number`, `mobile`, `mobile number`, or `tel`.
     - Currency amounts (`$`, `€`, `£`, `₹`, `¥`, `USD`, `EUR`, `GBP`, `INR`, `CAD`, `AUD`) and international phone numbers (`+...`).
   - When multiple candidates remain, selects the one with the smallest character distance to a context keyword.
2. **`missed_call`:**
   - `packageName` (lowercased) is in known dialers (`com.google.android.dialer`, `com.android.server.telecom`, `com.samsung.android.dialer`, `com.android.incallui`, `com.oneplus.dialer`), **or** `title` + `text` matches `/\bmissed\s+call/i`.
3. **`message`:**
   - `packageName` (lowercased) is in known messengers (`com.whatsapp`, `com.whatsapp.w4b`, `com.google.android.apps.messaging`, `com.android.messaging`, `com.samsung.android.messaging`, `org.thoughtcrime.securesms`, `org.telegram.messenger`, `com.slack`, `com.facebook.orca`, `com.discord`, `com.microsoft.teams`), **or** `appName` matches known messenger names.
4. **`other`:** Fallback category.

## 8. Desktop Delivery (`mac/src/notifier.ts`)

- Skipped when `entry.muted === true` (still recorded in the in-memory feed and broadcast to the dashboard).
- **Formatting:**
  - Title: `Lithus · <appName>`
  - Body: `<title> — <text>` (empty segments omitted).
- **macOS (`darwin`):**
  - Runs `osascript -e 'display notification "<body>" with title "<title>"[ sound name "default"]'` with control-character stripping and quote/backslash escaping.
  - When `category === "otp"` and `settings.autoCopyOtp === true`, runs `pbcopy` in parallel with `otpCode` on stdin.
  - Both subprocesses have a `5000ms` timeout and are executed via `execFile` (no shell interpolation).
- **Linux (`linux`):**
  - Runs `notify-send --app-name=Lithus -- <title> <body>` with XML entity escaping (`&`, `<`, `>`). Clipboard auto-copy is not performed on Linux.

## 9. Security Model & v0.1 Encryption Status

- **Threat model (v0.1):** LAN-only communication between paired Android phone and MacBook.
- **Protections implemented:**
  - Dashboard and settings/token endpoints are strictly loopback-only with Host/Origin checks and CSP.
  - 128-bit pairing token with constant-time validation and instant revocation.
  - Strict input validation and 16 KiB payload caps on all HTTP and WebSocket inputs.
  - `execFile` used for `osascript`, `pbcopy`, and `notify-send` to prevent shell injection.
  - Config file stored with `0600` permissions in a `0700` directory; no notification content written to disk.
- **Phone-to-Mac LAN encryption (in progress for v0.1):**
  - Transport/payload encryption between the Android app and Mac companion is in scope for v0.1 and currently being implemented (not yet finalized). Protocol, key-exchange, and cipher details will be filled in here once settled.
  - Until encryption lands, do not expose port `8765` to the public internet or use on untrusted public Wi-Fi.
