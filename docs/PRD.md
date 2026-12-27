# Lithus — Product Requirements Document (PRD)

**Version:** 0.1  
**Status:** Draft (aligned with v0.1 implementation)  
**Repository:** https://github.com/anima-regem/lithus  
**License:** Open Source  

---

## 1. Overview & Vision

**Lithus** is an open-source, local-first utility that mirrors Android phone notifications—especially one-time passwords (OTPs), missed calls, and messages—directly to a MacBook over the local Wi-Fi network.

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

**Lithus** fills the gap: a lightweight, open-source, LAN-only notification bridge built around the highest-value desktop interruptions (OTPs and missed calls) with automatic OTP clipboard copy and a minimal local dashboard.

## 3. Target Users & Core Use Cases

**Primary User:** Developers and knowledge workers using an Android phone and a MacBook on the same Wi-Fi network.

**Core Use Cases:**
1. **Instant OTP entry:** An OTP arrives via SMS, WhatsApp, or an authenticator/banking app. Lithus detects the code, displays a macOS Notification Center alert, and automatically copies the code to the Mac clipboard so the user can press `Cmd+V`.
2. **Missed call awareness:** A call is missed while the phone is face-down or in another room. Lithus surfaces a missed-call alert on the MacBook immediately.
3. **Message & general notification triage:** Incoming messages (WhatsApp, Signal, Telegram, Messages, Slack, Discord, Teams, etc.) and other app notifications appear in a live local feed, with per-app mute controls to silence noisy apps.
4. **Fast, private setup:** Pair a phone by scanning a QR code on the Mac's local dashboard—no accounts, no cloud servers, no persistent notification history on disk.

## 4. Functional Requirements (v0.1 MVP)

### 4.1 Mac Companion (`mac/`)
- **One-click launch:** Double-clicking `mac/start-mac.command` (or running from Terminal) installs dependencies, compiles, starts the local server on port `8765`, and opens the local dashboard at `http://localhost:8765`.
- **Native macOS notifications:** Deliver incoming notifications to macOS Notification Center with optional default notification sound.
- **Automatic OTP extraction & clipboard copy:** Detect 4–8 digit OTP codes in notifications containing verification context (excluding years, currency amounts, and phone numbers) and copy the code to the macOS clipboard when `autoCopyOtp` is enabled.
- **Notification categorization:** Classify notifications into four categories—`otp`, `missed_call`, `message`, and `other`—for clear visual treatment in the dashboard.
- **Local web dashboard:**
  - Display live notification feed (in-memory, up to 200 most recent entries, clearable).
  - Show pairing QR code (`lithus://<lanIp>:<port>?token=<token>`) and manual connection details.
  - Show currently connected Android devices.
  - Provide controls for `autoCopyOtp`, `soundEnabled`, per-app muting (`mutedApps`), and pairing token regeneration.
  - Provide built-in **Send Test OTP** and **Send Test Missed Call** actions so users can verify notifications and clipboard copy without a phone.
- **Linux fallback:** Run the same local dashboard and deliver desktop notifications via `notify-send` when available (macOS clipboard and Notification Center features require macOS).

### 4.2 Android Companion (`android/`)
- **Notification capture:** Use Android's `NotificationListenerService` to read incoming notifications (app name, package name, title, text, timestamp) after explicit user permission.
- **Pairing:** Scan the Mac dashboard's QR code (`lithus://` URI) or enter host, port, and token manually.
- **Reliable LAN delivery:** Maintain a persistent WebSocket connection (`/ws/device`) with heartbeat (`ping`/`pong`) and support HTTP fallback (`POST /api/notify`) when needed.
- **Local filtering:** Allow users to choose which apps forward notifications to the Mac.

## 5. Non-Functional Requirements

- **Latency:** Sub-second notification delivery from Android to Mac on a local Wi-Fi network.
- **Privacy & Local-First:**
  - Zero cloud relay, zero telemetry, zero user accounts.
  - Notification feed is stored strictly in memory and discarded when the Mac companion stops.
  - Dashboard and management APIs are bound to loopback-only access (`localhost` / `127.0.0.1` / `::1`) with Host/Origin validation and a strict Content Security Policy.
- **Security (v0.1 baseline):**
  - 128-bit random hex pairing token stored in `~/.lithus/config.json` (`0600` file permissions, `0700` directory).
  - Constant-time token comparison (`timingSafeEqual`); regenerating the token immediately disconnects all paired devices.
  - **Phone-to-Mac LAN encryption (in progress for v0.1):** Encryption between the Android phone and Mac companion is in scope for v0.1 and currently being implemented; exact protocol details will be documented once finalized. Until it lands, use Lithus only on trusted private networks and do not expose its port to the internet.
- **Compatibility:**
  - Mac Companion: macOS with Node.js 20+ (Linux supported for dashboard + `notify-send`).
  - Android Companion: Android 8.0 (API 26) or newer.

## 6. Non-Goals (v0.1)

- Cloud relay or notification forwarding over cellular / remote networks.
- iOS support.
- Two-way actions (replying to messages, dismissing phone notifications from Mac).
- File transfer, media controls, or remote mouse/keyboard input.
- Persistent notification history or search across restarts.

## 7. Roadmap

| Phase | Scope |
|---|---|
| **v0.1 (Current)** | LAN WebSocket + HTTP ingest, phone-to-Mac LAN encryption *(in progress)*, OTP extraction & auto-copy, missed call / message / other classification, Mac local dashboard + Notification Center, QR pairing, Android `NotificationListenerService` app. |
| **v0.2** | mDNS/Bonjour auto-discovery, native macOS menu bar app (no browser tab required). |
| **v0.3** | Two-way notification dismissal, inline quick reply for messaging apps, customizable OTP rules and per-category sound/mute preferences. |

## 8. Success Criteria (v0.1)

- A user can start the Mac companion in under 2 minutes and verify Test OTP + Test Missed Call alerts locally.
- Pairing an Android phone via QR code takes under 15 seconds on the same Wi-Fi network.
- Real OTPs from SMS/apps are detected accurately without false positives on years, prices, or phone numbers, and are immediately pasteable on Mac.
- All Mac companion unit and integration tests (`npm test`) pass cleanly.
