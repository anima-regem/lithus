# Lithus

Lithus relays notifications from your Android phone to your MacBook over local
Wi-Fi. See missed calls and app notifications in macOS Notification Center and
in a local dashboard, and optionally copy detected one-time codes to your
clipboard. No cloud service or account is required.

## Quickstart

**On the Mac**, install Node.js 20 or newer and run `./mac/start-mac.command`
from the repository root. Alternatively:

```sh
cd mac
npm install
npm run build
npm start
```

The dashboard opens at <http://localhost:8765> by default. Click **Send Test OTP**
or **Send Test Missed Call** to try it without a phone.

**On Android**, open `android/` in Android Studio with JDK 17 and Android SDK
35, then run the `app` configuration on your phone. From a configured SDK
environment you can instead run `cd android && ./gradlew assembleDebug` and
install `app/build/outputs/apk/debug/app-debug.apk` on your device. Lithus
requires Android 8.0 or newer.

Put both devices on the same trusted Wi-Fi network. Grant Lithus **Notification
Access** in Android settings. Copy and paste the dashboard's pairing URI in
Lithus, or enter the IP, port, and token manually, then tap **Connect** and
enable forwarding. An Android QR scanner that supports custom links can also
open the dashboard QR in Lithus. Use the Android screen's test buttons to try
the paired connection.

## Architecture and protocol

The Android notification listener forwards new notifications while forwarding
is enabled and the Mac is connected. Ongoing, foreground-service, group
summary, and Lithus notifications are excluded. The phone does not backfill
or persist notifications while offline. The companion classifies notifications,
keeps the latest 200 in memory, and updates the local dashboard in real time.
Muting an app by package name suppresses its native alert and clipboard
effects, but leaves its notifications in the feed.

**Pairing URI:** `lithus://<ip>:<port>?token=<token>`. The token is 32 lowercase
hex characters. The default port is `8765`; the Mac launcher honors `PORT`.

**WebSocket paths:**

- `/ws/device?token=<token>&deviceName=<urlEncodedName>` accepts Android
  clients on the LAN. The HTTP upgrade returns `401` for an invalid token.
  Rotating the pairing token disconnects existing clients with close code
  `4001`.
- `/ws/dashboard` is loopback-only. It receives
  `{"type":"notification","payload":<feed entry>}`,
  `{"type":"devices","payload":<array of {id,name}>}`,
  `{"type":"status","payload":<status>}`, and `{"type":"cleared"}`.
  Feed entries add `id`, `category`, `muted`, and, for OTPs, `otpCode` to
  the incoming payload.

Android sends messages such as:

```json
{
  "type": "notification",
  "payload": {
    "appName": "Messages",
    "packageName": "com.google.android.apps.messaging",
    "title": "Example",
    "text": "Your verification code is 482716.",
    "timestamp": 1712345678900
  }
}
```

`timestamp` is Unix epoch milliseconds; the server uses the receipt time if it
is absent. Android sends `{"type":"ping"}` to check the connection, and the
server responds with `{"type":"pong"}`. Invalid device messages receive
`{"type":"error","error":"Invalid device message"}`.

**HTTP endpoints** (loopback-only except `POST /api/notify`):

| Method and path | Purpose |
| --- | --- |
| `GET /` | Serve the offline dashboard. |
| `GET /api/status` | Get `name`, `version`, `lanIp`, `port`, `pairingUri`, `token`, `qrSvg`, `connectedDevices`, and `settings`. |
| `POST /api/settings` | Update any of `autoCopyOtp`, `soundEnabled`, or `mutedApps` (array of package names). |
| `POST /api/token/regenerate` | Reset pairing, disconnect phones, and return the new status. |
| `GET /api/notifications` | Read the recent feed, newest received first. |
| `DELETE /api/notifications` | Clear the feed. |
| `POST /api/notify` | Ingest the notification payload above using `Authorization: Bearer <token>` or `?token=<token>`. A loopback request may use `X-Lithus-Test: true` instead. |
| `POST /api/test` | Generate a sample with `{"type":"otp"}` or `{"type":"missed_call"}`. |

Classification checks OTPs first: a 4–8 digit code in login, verification,
one-time code, PIN, or similar context (excluding likely currency, year,
and phone numbers). Next it checks missed calls by known Android dialer
package or “missed call” text, then checks common messaging apps. Categories
are `otp`, `missed_call`, `message`, and `other`.

## Privacy and local network

Android Notification Access is broad: relay only from your own phone to a
Mac you control. Android may redact sensitive notification content, including
some OTPs, depending on the device and OS version. The Mac dashboard and
settings are available only on loopback. The pairing token authorizes sending
notifications to the Mac; keep it private. Pairing does **not** encrypt Wi-Fi
traffic or authenticate the Mac to the phone. Use a trusted private network
only, and do not expose the server port to the internet. The OTP clipboard
setting is on by default and can be disabled in the dashboard.

MIT licensed. See [LICENSE](LICENSE).
