# Lithus — Product Requirements Document (PRD)

**Version:** 0.1  
**Status:** Aligned with v0.1 implementation (`dcd1d61`)  
**Repository:** https://github.com/anima-regem/lithus  
**License:** MIT  

---

## 1. Overview & Vision

**Lithus** is an open-source, local-first utility that mirrors Android phone notifications—especially one-time passwords (OTPs), missed calls, and messages—directly to a MacBook over encrypted local Wi-Fi.

The goal is zero-friction visibility into time-sensitive phone events while working on a Mac, without relying on cloud relays, third-party accounts, or heavy multi-purpose device suites.

## 2. Problem Statement

People who use an Android phone alongside a MacBook miss out on Apple's Continuity ecosystem. When a 2FA code arrives or a call is missed, they have to unlock their phone, read the code, and type it manually on their Mac.

Existing alternatives each carry trade-offs:

| Tool | Trade-off |
|---|---|
| **KDE Connect / Soduto** | Broad feature suites with heavier setup and macOS packaging friction; not OTP-focused. |
| **ntfy** | General pub/sub push service; requires topic/server setup and does not natively mirror Android notifications out of the box. |
| **AirDroid / Pushbullet** | Proprietary, account-gated, cloud-relayed, and freemium-limited. |
| **Google Messages for Web** | Limited to SMS/RCS only; misses WhatsApp, banking apps, dialer missed calls, and other app notifications. |

**Lithus** fills the gap: a lightweight, open-source, LAN-only encrypted notification bridge built around the highest-value desktop interruptions (OTPs and missed calls) with automatic OTP clipboard copy and a minimal local dashboard.

## 3. Target Users & Core Use Cases

**Primary User:** Developers and knowledge workers using an Android phone and a MacBook on the same Wi-Fi network.

**Core Use Cases:**
1. **Instant OTP entry:** An OTP arrives via SMS, WhatsApp, or an authenticator/banking app. Lithus detects the code, displays a macOS Notification Center alert, and automatically copies the code to the Mac clipboard so the user can press `Cmd+V`.
2. **Missed call awareness:** A call is missed while the phone is face-down or in another room. Lithus surfaces a missed-call alert on the MacBook immediately.
3. **Message & general notification triage:** Incoming messages (WhatsApp, Signal, Telegram, Messages, Slack, Discord, Teams, etc.) and other app notifications appear in a live local feed, with per-app mute controls to silence noisy apps.
4. **Fast, private setup:** Pair a phone by scanning a QR code (or pasting the pairing URI) from the Mac's local dashboard—no accounts, no cloud servers, no persistent notification history on disk (only unacknowledged notifications are queued on the phone).

## 4. Functional Requirements (v0.1 MVP)

### 4.1 Mac Companion (`mac/`)
- **One-click launch:** Double-clicking `mac/start-mac.command` (or running from Terminal) installs dependencies, compiles, starts the TLS LAN listener (`:8765`) and loopback dashboard (`127.0.0.1:8766`), and opens the dashboard at `http://127.0.0.1:8766`.
- **Native macOS notifications:** Deliver incoming notifications to macOS Notification Center with optional default notification sound.
- **Automatic OTP extraction & clipboard copy:** Detect 4–8 digit OTP codes in notifications containing verification context (excluding numbers in date or copyright context, currency amounts, and phone numbers) and copy the code to the macOS clipboard when `autoCopyOtp` is enabled.
- **Notification categorization:** Classify notifications into four categories—`otp`, `missed_call`, `message`, and `other`—for clear visual treatment in the dashboard.
- **Local web dashboard (`127.0.0.1:8766`):**
  - Display live notification feed (in-memory, up to 200 most recent entries, clearable).
  - Show pairing QR code (`lithus://<lanIp>:<port>?key=<key>&pin=<pin>`) and manual connection details.
  - Show currently connected Android devices.
  - Provide controls for `autoCopyOtp`, `soundEnabled`, per-app muting (`mutedApps`), and pairing key regeneration.
  - Provide built-in **Send Test OTP** and **Send Test Missed Call** actions so users can verify notifications and clipboard copy without a phone.
- **Linux fallback:** Run the same local dashboard and deliver desktop notifications via `notify-send` when available (macOS clipboard and Notification Center features require macOS).

### 4.2 Android Companion (`android/`)
- **Notification capture:** Use Android's `NotificationListenerService` to read incoming notifications (app name, package name, title, text, timestamp) after explicit user permission, excluding ongoing, foreground-service, group summary, and Lithus notifications.
- **Pairing:** Open the Mac dashboard's QR code (`lithus://` URI), paste the URI, or enter IP, port, pairing key, and certificate pin manually.
- **Encrypted LAN delivery:** Verify the pinned Mac TLS certificate, authenticate via HMAC-SHA256 challenge-response, and send AES-256-GCM encrypted WebSocket frames (`/ws/device`) with acknowledged delivery, no periodic keepalive, and encrypted HTTPS fallback (`POST /api/notify`). No plaintext fallback.
- **Local filtering & test controls:** Allow users to toggle forwarding and send test notifications to verify the paired connection.

## 5. Non-Functional Requirements

- **Latency:** Sub-second notification delivery from Android to Mac on a local Wi-Fi network.
- **Privacy & Local-First:**
  - Zero cloud relay, zero telemetry, zero user accounts.
  - Notification feed is stored strictly in memory and discarded when the Mac companion stops; the phone queues up to 200 unacknowledged notifications in app-private storage and delivers them when the Mac is reachable.
  - Dashboard and management APIs listen strictly on loopback (`127.0.0.1:8766`) with Host/Origin validation and a strict Content Security Policy.
- **Security (v0.1):**
  - **Pinned TLS 1.2+:** LAN listener on port `8765` uses a locally generated RSA-2048 X.509 certificate (`~/.lithus/identity.pem`, mode `0600`); Android enforces the SHA-256 DER certificate pin from pairing before sending application data.
  - **Mutual authentication & replay-protected encryption:** 256-bit random pairing key (`~/.lithus/config.json`, mode `0600`, dir `0700`), never sent in URLs or headers; HMAC-SHA256 challenge-response handshake; AES-256-GCM encrypted frames with strictly increasing sequence counters (WebSocket) or 60-second clock window + nonce deduplication (HTTPS); no plaintext fallback.
  - **Instant revocation:** Regenerating the pairing key immediately disconnects all paired devices (`4001`).
  - Designed for local networks, not public internet exposure.
- **Compatibility:**
  - Mac Companion: macOS with Node.js 20+ and `openssl` (Linux supported for dashboard + `notify-send`).
  - Android Companion: Android 8.0 (API 26) or newer (built with JDK 17 / Android SDK 35).

## 6. Known Gaps & Verification Status (v0.1)

- **macOS encrypted traffic verification:** Verified on macOS at `dcd1d61` using a simulated phone client (OTP and missed call notifications, clipboard copy, and refusal of unencrypted or wrongly keyed messages); end-to-end testing with a real Android phone is still pending.
- **Android 15+ OTP access:** The Android debug APK installed and opened on an API 35 emulator. A fresh Google Messages notification from a test SMS retained its OTP after a user-approved Bluetooth association with a second emulator and a Notification Access refresh; Android redacted the pre-association control. Physical phone and Mac Bluetooth pairing are still unverified.

## 7. Non-Goals (v0.1)

- Cloud relay or notification forwarding over cellular / remote networks.
- iOS support.
- Two-way actions (replying to messages, dismissing phone notifications from Mac).
- File transfer, media controls, or remote mouse/keyboard input.
- Persistent notification history or search across restarts.

## 8. Roadmap

| Phase | Scope |
|---|---|
| **v0.1 (Current)** | Pinned TLS + AES-256-GCM encrypted LAN WebSocket & HTTPS ingest, HMAC-SHA256 challenge-response, OTP extraction & auto-copy, missed call / message / other classification, loopback Mac dashboard (`127.0.0.1:8766`) + Notification Center, QR pairing, Android `NotificationListenerService` app (Android 15+ OTP access in progress). |
| **v0.2** | mDNS/Bonjour auto-discovery, native macOS menu bar app (no browser tab required). |
| **v0.3** | Two-way notification dismissal, inline quick reply for messaging apps, customizable OTP rules and per-category sound/mute preferences. |

## 9. Success Criteria (v0.1)

- A user can start the Mac companion in under 2 minutes and verify Test OTP + Test Missed Call alerts locally.
- Pairing an Android phone via QR code or pairing URI takes under 15 seconds on the same Wi-Fi network.
- All phone-to-Mac traffic is encrypted with pinned TLS and AES-256-GCM; unauthenticated, cleartext, tampered, or replayed traffic is rejected.
- Real OTPs from SMS/apps are detected accurately without false positives on years, prices, or phone numbers, and are immediately pasteable on Mac.
- All Mac companion (`npm test`) and Android unit tests pass cleanly.
