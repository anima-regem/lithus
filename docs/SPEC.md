# Lithus — Technical Specification Sheet

**Version:** 0.1.0  
**Repository:** https://github.com/anima-regem/lithus  
**Protocol Status:** Implemented in `mac/` and `android/` (encrypted traffic verified on macOS via a simulated phone client at `dcd1d61`; Android 15 OTP delivery verified on an emulator against a Linux-hosted relay; real-phone pairing and delivery unverified)

---

## 1. System Architecture

```text
+-----------------------------------+     Pinned TLS 1.2+ (LAN)      +-----------------------------------------+
|        Android Companion          |     + AES-256-GCM frames       |           Mac Companion (mac/)          |
|                                   |                                |  Node.js >= 20 · TypeScript · openssl   |
|  NotificationListenerService      |  WSS :8765 /ws/device          |                                         |
|  QR / URI Pairing (lithus://)     +------------------------------->|  TLS LAN Listener (0.0.0.0:8765)        |
|  Cert Pinning + HMAC + AES-GCM    |  HTTPS :8765 POST /api/notify  |  - Cert Identity (~/.lithus/identity.pem)|
|                                   |  (no plaintext fallback)       |  - HMAC Auth & Replay Protection        |
+-----------------------------------+                                |  - Classifier & OTP (classifier.ts)     |
                                                                     |  - In-Memory Feed (max 200 entries)     |
                                                                     |  - Config (~/.lithus/config.json)       |
                                                                     +--------+----------------------+---------+
                                                                              |                      |
                                                                  osascript + pbcopy         Loopback HTTP Listener
                                                                  (notify-send on Linux)     (127.0.0.1:8766 only)
                                                                              |              HTTP / + WS /ws/dashboard
                                                                              v                      v
                                                                     +------------------+   +------------------+
                                                                     | macOS Notif Ctr  |   | Local Dashboard  |
                                                                     | & Clipboard      |   | (Browser UI)     |
                                                                     +------------------+   +------------------+
```

## 2. Tech Stack & Runtime

| Component | Stack | Details |
|---|---|---|
| **Mac Companion (`mac/`)** | Node.js `>=20`, TypeScript `5.9.x`, ESM, `openssl` | Core `node:https`, `node:http`, `node:crypto`, `ws` (`^8.21.0`), `qrcode` (`^1.5.4`). Zero-framework vanilla HTML/JS/CSS dashboard (`mac/public/index.html`). |
| **Mac Launcher** | `mac/start-mac.command` | Double-clickable Finder/Terminal script; runs `npm install`, `npm run build`, and `npm start`. |
| **Mac Tests** | `node:test` | `npm test` builds TypeScript and runs `dist/test/*.test.js` (`classifier`, `config`, `crypto`, `notifier`, `server`). |
| **Android Companion (`android/`)** | Kotlin, JDK 17, Android SDK 35 (min API 26 / Android 8.0) | `NotificationListenerService`, pinned TLS WebSocket client (`LithusRelayClient.kt`), AES-256-GCM + HMAC-SHA256 (`LithusCrypto.kt`), `lithus://` URI parser (`PairingInfo.kt`). |

## 3. Listeners, Configuration & Identity

### 3.1 Listeners
- **TLS LAN Listener:** Binds `0.0.0.0:8765` by default (`PORT`), TLS 1.2 or newer. Accepts only `/ws/device` and `POST /api/notify`; rejects dashboard/admin routes.
- **Loopback Dashboard Listener:** Binds `127.0.0.1:8766` by default (`DASHBOARD_PORT`), plain HTTP. Accepts dashboard HTML, `/ws/dashboard`, and local admin `/api/*` routes; rejects device traffic.

### 3.2 Files & Environment
- **Config directory:** `process.env.LITHUS_CONFIG_DIR` or `~/.lithus` (created with mode `0700`).
- **Config file:** `<configDir>/config.json` (written atomically via temporary file + rename, mode `0600`).
- **TLS identity:** `<configDir>/identity.pem` (mode `0600`), combined self-signed RSA-2048 X.509 certificate (`CN=Lithus`, SHA-256, 3650-day validity) and private key generated via `openssl` on first start.
- **CLI & Env overrides:**
  - `PORT`: Integer `1..65535` (TLS LAN port, overrides `config.port`, default `8765`).
  - `DASHBOARD_PORT`: Integer `1..65535` (loopback dashboard port, default `8766`).
  - `LITHUS_CONFIG_DIR`: Overrides `~/.lithus`.
  - `--no-open`: Prevents automatically opening `http://127.0.0.1:<dashboardPort>` on macOS startup.
- **Feed persistence:** None. The notification feed is held in memory (capped at 200 entries, newest first) and discarded on process exit. Android keeps up to 200 unacknowledged notifications in app-private storage, resends them in order, and discards them when forwarding is turned off or the phone is disconnected.

### 3.3 `config.json` Schema

```json
{
  "port": 8765,
  "key": "43-character-unpadded-base64url-256-bit-key",
  "autoCopyOtp": true,
  "soundEnabled": true,
  "mutedApps": ["com.example.noisyapp"]
}
```

| Field | Type | Default | Constraints |
|---|---|---|---|
| `port` | `number` | `8765` | Integer `1..65535` |
| `key` | `string` | Auto-generated (`randomBytes(32).toString("base64url")`) | 43-char unpadded base64url (32 raw bytes); regenerated and saved if missing/invalid (legacy `token` configs are migrated and must re-pair) |
| `autoCopyOtp` | `boolean` | `true` | Auto-copies extracted OTP to macOS clipboard via `pbcopy` |
| `autoSendClipboard` | `boolean` | `true` | Sends text copied on macOS to connected phones |
| `soundEnabled` | `boolean` | `true` | Appends `sound name "default"` to macOS notification |
| `mutedApps` | `string[]` | `[]` | Deduplicated list of Android `packageName`s; max 200 entries, each `1..255` chars |

## 4. Pairing, Authentication & Encryption

### 4.1 Pairing URI
- **Format:** `lithus://<lanIp>:<port>?key=<key>&pin=<pin>`
  - `lanIp`: First non-internal IPv4 address from `os.networkInterfaces()` (falls back to `127.0.0.1`).
  - `key`: 43-character unpadded base64url encoding of the 32-byte (256-bit) pairing key.
  - `pin`: 43-character unpadded base64url encoding of `SHA-256(cert.raw)` (DER-encoded Mac TLS certificate).
  - Rendered as an SVG QR code (`qrSvg`) in `GET /api/status`.
- **Certificate pinning:** Android enforces the `pin` against the Mac's TLS certificate before sending any application data.
- **Key confidentiality & revocation:** The pairing key is never sent in URLs or HTTP headers. `POST /api/key/regenerate` rotates the 256-bit key, persists `config.json`, closes all active `/ws/device` sockets with close code `4001`, and broadcasts updated `devices` and `status` events to dashboards.

### 4.2 WebSocket Device Handshake & Encrypted Frames
- **Endpoint:** `wss://<lanIp>:<port>/ws/device?deviceName=<urlEncodedName>` (TLS LAN listener only; `deviceName` trimmed, max 80 chars, default `"Android phone"`).
- **Challenge-response handshake (10-second timeout; close code `4001` on failure, timeout, or key rotation):**
  1. Mac → Phone: `{"type":"challenge","nonce":"<16 random bytes, standard base64>"}`
  2. Phone → Mac: `{"type":"auth","proof":"<32-byte HMAC-SHA256(key, rawNonce), standard base64>"}` (verified with `crypto.timingSafeEqual`)
  3. Mac → Phone: `{"type":"auth_ok"}`
- **Encrypted frame envelope (no plaintext fallback):**
  ```json
  {"type":"enc","seq":1,"iv":"<12-byte IV, std base64>","ct":"<ciphertext || 16-byte tag, std base64>"}
  ```
  - Each direction maintains an independent sequence counter starting at `1`; recipients reject any `seq` that does not strictly increase.
  - Cipher: **AES-256-GCM** using the 256-bit pairing key, a fresh random 12-byte IV per message, a 16-byte authentication tag appended to `ct`, and UTF-8 decimal `String(seq)` as Additional Authenticated Data (AAD).
  - Cleartext, tampered, or replayed frames are rejected with WebSocket close code `4003`.
- **Plaintext messages inside encrypted frames:**
  - Phone → Mac: `{"type":"notification","id":"<unique>","ageMs":<milliseconds queued>,"payload":IncomingNotification}` or `{"type":"ping"}` (sent once when the phone's screen turns on, the app is opened, something is shared or Wi-Fi returns, never periodically)
  - Phone → Mac, after an `ack` with `needIcon`: `{"type":"app_icon",…}`
  - Mac → Phone: `{"type":"ack","id":"…","needIcon":true?}`, `{"type":"pong"}` or `{"type":"error","error":"Invalid device message","id":"…"}`
  - The Mac ignores a repeated `id` and does not auto-copy a code whose `ageMs` exceeds 10 minutes.

### 4.3 HTTPS Notification Ingest (`POST /api/notify`)
- **Endpoint:** `https://<lanIp>:<port>/api/notify` (TLS LAN listener only; clients must verify the pinned Mac certificate).
- **Request body:**
  ```json
  {"ts":1712345678900,"nonce":"<16 random bytes, std base64>","iv":"<12-byte IV, std base64>","ct":"<ciphertext || 16-byte tag, std base64>"}
  ```
  - `ts`: Unix epoch milliseconds.
  - Encrypts only the `IncomingNotification` JSON object with AES-256-GCM using the 256-bit pairing key and UTF-8 `${ts}:${nonce}` as AAD.
- **Replay & auth enforcement:** Requests outside a **60-second** clock window, with recently reused nonces, or failing AES-GCM authentication are rejected with HTTP `401`.

### 4.4 Loopback Enforcement (`isLocal`)
All dashboard/admin HTTP routes and `/ws/dashboard` listen on `127.0.0.1:<dashboardPort>` and additionally enforce:
1. Remote address in `{"127.0.0.1", "::1", "::ffff:127.0.0.1"}`
2. `Host` header matching `/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i`
3. `Origin` header absent or strictly equal to `http://<host>`

## 5. HTTP & Dashboard WebSocket API Reference

- **Payload limit:** `32 KiB` (`32768` bytes) for HTTP JSON bodies (`413` and connection close on overflow) and dashboard WebSocket frames; `1 MiB` for device WebSocket frames. File uploads are streamed without a size limit.
- **HTTP request timeout:** `15000ms` on the TLS LAN listener; none on the loopback listener, so large file sends can finish.
- **Default security headers:** `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.

### 5.1 HTTP Endpoints

| Method & Path | Listener | Request Body | Response (`200 OK`) |
|---|---|---|---|
| `GET /` | Dashboard (`127.0.0.1:8766`) | — | Offline dashboard HTML with `Referrer-Policy: no-referrer` and strict CSP (`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self' ws://localhost:* ws://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`). |
| `GET /api/status` | Dashboard | — | `{ name, version, lanIp, port, dashboardPort, pairingUri, key, pin, qrSvg, connectedDevices, settings }`; refreshes the advertised LAN address and pairing QR when the address changes. |
| `POST /api/settings` | Dashboard | Partial `{ autoCopyOtp?, autoSendClipboard?, soundEnabled?, mutedApps? }` | Updated `Settings` object; broadcasts `{ type: "status", payload }` to dashboards. |
| `POST /api/key/regenerate` | Dashboard | — | Updated `Status` object; disconnects all phones with close code `4001`. |
| `GET /api/notifications` | Dashboard | — | `FeedEntry[]` (newest first, max 200). |
| `DELETE /api/notifications` | Dashboard | — | `[]`; clears feed and broadcasts `{ type: "cleared" }`. |
| `POST /api/send/link` | Dashboard | `{ url }` | `{}` (`409` no phone, `502` not received). |
| `POST /api/send/clipboard` | Dashboard | — | `{}` (same errors). |
| `POST /api/send/file?name=` | Dashboard | Raw file bytes | `{}` (same errors). |
| `POST /api/test` | Dashboard | `{ "type": "otp" \| "missed_call" }` | Created sample `FeedEntry`. |
| `POST /api/notify` | TLS LAN (`0.0.0.0:8765`) | `{ ts, nonce, iv, ct }` (AES-256-GCM encrypted `IncomingNotification`) | Created `FeedEntry` (`401` on invalid/replayed/expired auth, `400` on invalid payload, `413` and connection close if > 32 KiB). |

### 5.2 Dashboard WebSocket (`ws://127.0.0.1:<dashboardPort>/ws/dashboard`)
- **Access:** Loopback dashboard listener only (`isLocal`; `403` otherwise).
- **Server → Client messages:**
  - On connect & device join/leave: `{ "type": "devices", "payload": ConnectedDevice[] }`
  - On notification ingest: `{ "type": "notification", "payload": FeedEntry }`
  - On settings/key change: `{ "type": "status", "payload": Status }`
  - On feed clear: `{ "type": "cleared" }`
  - On an item from a phone: `{ "type": "received", "payload": { title, text } }`

## 6. Data Models

### `IncomingNotification`

| Field | Type | Required | Validation |
|---|---|---|---|
| `appName` | `string` | Yes | Length `1..200` |
| `packageName` | `string` | Yes | Length `1..255` |
| `title` | `string` | Yes | Length `0..1000` |
| `text` | `string` | Yes | Length `0..4000` |
| `timestamp` | `number` | No | Safe integer `0..8.64e15` (Unix ms); defaults to receipt time (`Date.now()`) |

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
   - Excludes year-shaped numbers (`19xx`/`20xx`) in date or copyright context, phone numbers and masked phone suffixes (such as `ending in 1234` or `****1234`), and currency amounts (`$`, `€`, `£`, `₹`, `¥`, `USD`, `EUR`, `GBP`, `INR`, `CAD`, `AUD`). A year-shaped verification code remains eligible outside date or copyright context.
   - Selects the candidate with the smallest character distance to a context keyword.
2. **`missed_call`:**
   - `packageName` (lowercased) is in known dialers (`com.google.android.dialer`, `com.android.server.telecom`, `com.samsung.android.dialer`, `com.android.incallui`, `com.oneplus.dialer`), **or** `title` + `text` matches `/\bmissed\s+calls?\b/i`.
3. **`message`:**
   - `packageName` (lowercased) is in known messengers (`com.whatsapp`, `com.whatsapp.w4b`, `com.google.android.apps.messaging`, `com.android.messaging`, `com.samsung.android.messaging`, `org.thoughtcrime.securesms`, `org.telegram.messenger`, `com.slack`, `com.facebook.orca`, `com.discord`, `com.microsoft.teams`), **or** `appName` matches known messenger names.
4. **`other`:** Fallback category.

## 8. Desktop Delivery (`mac/src/notifier.ts`)

- Skipped when `entry.muted === true` (still recorded in the in-memory feed and broadcast to the dashboard).
- **Formatting:** Title `Lithus · <appName>`, body `<title> — <text>` (empty segments omitted).
- **macOS (`darwin`):**
  - Runs `osascript -e 'display notification "<body>" with title "<title>"[ sound name "default"]'` with control-character stripping and quote/backslash escaping.
  - When `category === "otp"` and `settings.autoCopyOtp === true`, runs `pbcopy` in parallel with `otpCode` on stdin.
  - Both subprocesses use `execFile` (no shell interpolation) with a `5000ms` timeout.
- **Linux (`linux`):**
  - Runs `notify-send --app-name=Lithus -- <title> <body>` with XML entity escaping (`&`, `<`, `>`). Clipboard auto-copy is not performed on Linux.

## Sharing

Files, links and clipboard text travel both ways inside the encrypted WebSocket frames; see the [root README](../README.md#files-links-and-clipboard) for behaviour and message types.

## 9. Security Model & Current Caveats

- **Protections implemented (v0.1):**
  - Pinned TLS 1.2+ on port `8765` authenticates the Mac and encrypts transport; no plaintext fallback.
  - 256-bit pairing key + HMAC-SHA256 challenge-response authenticates Android clients without sending the key in URLs or headers.
  - AES-256-GCM application framing with per-direction monotonic sequence numbers (WebSocket) and 60s window + nonce replay protection (HTTPS).
  - Separate loopback-only dashboard listener (`127.0.0.1:8766`) with Host/Origin checks and CSP.
  - Strict input validation, payload caps, `execFile` subprocess calls, `0600` permissions on `config.json` and `identity.pem`, and in-memory-only feed.
- **Current caveats:**
  - Designed for local networks; do not expose port `8765` to the public internet.
  - Encrypted LAN traffic at `dcd1d61` has been verified on macOS using a simulated phone client (OTP and missed call notifications, clipboard copy, and refusal of unencrypted or wrongly keyed messages); real-phone testing is still pending.
  - On Android 15+, Lithus uses a user-approved Bluetooth Companion Device Manager association to qualify for unredacted OTP access. An API 35 emulator relayed a full Google Messages OTP over encrypted Wi-Fi after association with a second emulator and a Notification Access refresh; Android redacted the pre-association control. Bluetooth discovery of a real Mac remains unverified.
