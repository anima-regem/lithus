# Lithus

Lithus relays notifications from your Android phone to your MacBook over local
Wi-Fi. See missed calls and app notifications in macOS Notification Center and
in a local dashboard, and optionally copy detected one-time codes to your
clipboard. Send files, links and copied text between the two in either direction,
and reply to messages or decline incoming calls from the dashboard.
No cloud service or account is required.

## Quickstart

**On the Mac**, install Node.js 20 or newer, make sure `openssl` is available,
and run `./mac/start-mac.command`
from the repository root. Alternatively:

```sh
cd mac
npm install
npm run build
npm start
```

The dashboard opens at <http://127.0.0.1:8766> by default. Click **Send Test OTP**
or **Send Test Missed Call** to try it without a phone.

**On Android**, open `android/` in Android Studio with JDK 17 and Android SDK
35, then run the `app` configuration on your phone. From a configured SDK
environment you can instead run `cd android && ./gradlew assembleDebug` and
install `app/build/outputs/apk/debug/app-debug.apk` on your device. Lithus
requires Android 8.0 or newer.

Put both devices on the same trusted Wi-Fi network. In Lithus on Android, tap
**Scan QR** and point the camera at the pairing QR code on the Mac
dashboard. Lithus connects automatically. Without a camera, tap **Enter details
manually**, then paste the dashboard's pairing URI or enter the IP, port, pairing key, and certificate pin manually,
then tap **Connect**. Use **Send test alert** on the Android screen to try the connection.

**For OTPs on Android 15 or newer**, open Bluetooth settings on your Mac and
tap **Link** next to **Companion association** in Lithus. In Android's system device chooser,
select the same Mac you paired over Wi-Fi and approve the association. Then grant
Lithus **Notification Access** and enable forwarding. If Notification Access was
already on, turn it off and back on after association so Android refreshes the
listener. On earlier versions, skip the Bluetooth association. Notification
traffic still uses the encrypted Wi-Fi connection, not Bluetooth.

The Android debug APK built on Linux and installed and opened on an Android 15
(API 35) emulator. Test SMS notifications from Google Messages arrived with the
OTP redacted before association and with the full code afterward. The test used
a second emulator as the Bluetooth companion and a Linux-hosted relay. Physical
phone and Mac Bluetooth pairing have not been verified. The built-in test OTP
bypasses Notification Access and does not verify Android's redaction behavior.

## Files, links and clipboard

| | How |
| --- | --- |
| Phone to Mac: files, links, text | **Share** in any app, then **Send to Mac**. |
| Phone to Mac: clipboard | Tap **Send clipboard to Mac** in Lithus or add its Quick Settings tile. Android only lets the app on screen read the clipboard, so this cannot be automatic. |
| Mac to phone: clipboard | Automatic for text you copy while the phone is connected (turn off in the dashboard), or **Send Clipboard**. |
| Mac to phone: files, links | **Send to phone** in the dashboard. |

Files land in `~/Downloads` on the Mac and in Downloads on Android 10 or newer
(Lithus's own download folder on older versions). Existing files are never
overwritten. Links shared from the phone open in the Mac's browser; links and
files from the Mac arrive as phone notifications that open on tap. Shared text
that is not a single web link goes to the Mac clipboard. Clipboard sharing is
text only, up to 100,000 characters. Copies marked concealed or transient, as
password managers do, are not sent automatically.

The phone receives from the Mac only while it is connected. Grant Lithus
**Notification Access** to keep that connection while the app is in the
background. Sharing to the Mac reconnects by itself.

Sharing adds no timers, polling or services on the phone. The Mac watches its
clipboard only while a phone is connected, and while the phone's screen is off
it holds the latest copy until the screen turns on. Battery use has not been
measured.

## Reply and decline from the Mac

With forwarding enabled, the dashboard shows a reply box under notifications
that offer an inline reply on the phone, and **Decline call** on an incoming
call. Lithus runs the phone app's own notification action, so it needs no SMS
or phone permissions. A sent reply means the phone handed the text to that
app, not that it was delivered. Answering calls on the Mac is not supported,
and macOS Notification Center alerts have no reply or decline buttons.

On Android 12 and newer, a reply whose action requires authentication is
refused while the phone is locked.

Declining works for apps whose call notification uses Android's call style,
or otherwise has a full-screen call notification with an action labelled
**Decline** or **Reject** (English only). Lithus adds no timers, polling, or
wake locks for these features.

## App sharing to Mac

The universal Lithus Mac DMG includes adb and scrcpy for Apple silicon and
Intel. There are no extra tools to install. If you're running Lithus from
source, install adb and scrcpy on your `PATH`, for example with Homebrew:

```sh
brew install scrcpy android-platform-tools
```

Enable **Developer Options** once on your Android phone (usually by tapping
**Build number** seven times in **About phone**). Turn on **USB debugging**,
plug in a data cable, and accept the authorization prompt. Alternatively, on
Android 11 or newer, enable **Wireless debugging** on a trusted network and
use the dashboard's **Wireless debugging setup**. Enter the pairing address
and six-digit code, then connect to the separate address on the main Wireless
debugging screen.

In **App windows**, click **Check phone**, select the authorized device, then
search for an Android app and choose **Open in window**. With Android 10+
and scrcpy 3.0+, the app opens on its own virtual display and you can use it with the
Mac keyboard and mouse. You can also open an app from a notification on the
selected phone, or choose **Mirror phone screen** to control its main display.
Some Android apps and devices restrict what can appear on a virtual display.

Close the native window or use **Close** in the dashboard to stop mirroring.
Lithus does not poll ADB or run any app-sharing workload when no window is
open. Android's own debugging settings and any separate ADB connection are
independent of Lithus; disable debugging when you no longer need it.

## Architecture and protocol

The Android notification listener forwards new notifications while forwarding
is enabled. Ongoing, foreground-service, group
summary, and Lithus notifications are excluded, except incoming calls. Updates
that only add your own message to a conversation are also skipped. Until the Mac
acknowledges them, up to 200 notifications are kept in app-private storage and
resent in order; turning forwarding off or disconnecting discards them. A queued call is dropped once it can no
longer be declined, including after an app restart, which also removes queued reply offers. The companion classifies notifications,
keeps the latest 200 in memory, and updates the local dashboard in real time.
Muting an app by package name suppresses its native alert and clipboard
effects, but leaves its notifications in the feed.

**Pairing URI:** `lithus://<ip>:<port>?key=<key>&pin=<pin>`. Both parameters
are 43-character unpadded base64url values: a random 32-byte pairing key and
the SHA-256 fingerprint of the Mac's TLS certificate in DER encoding. Get
the QR or URI directly from the dashboard on your Mac and keep the key
private. Existing installations using a token must pair again.

**Listeners:** The LAN listener uses TLS 1.2 or newer on `8765` by default
(`PORT`). Android authenticates the Mac by enforcing the certificate pin
from pairing before sending application data. The plain HTTP dashboard
listens only on `127.0.0.1:8766` by default (`DASHBOARD_PORT`). The TLS
listener rejects dashboard/admin routes; the dashboard listener rejects
device traffic.

**WebSocket paths:**

- `wss://<ip>:<port>/ws/device?deviceName=<urlEncodedName>` accepts Android
  clients on the TLS listener. The key is never sent in the URL or headers.
- `/ws/dashboard` is loopback-only. It receives
  `{"type":"notification","payload":<feed entry>}`,
  `{"type":"devices","payload":<array of {id,name}>}`,
  `{"type":"status","payload":<status>}`, `{"type":"cleared"}`, and
  `{"type":"closed","id":"…"}` when a reply or call ID stops being usable.
  `{"type":"app_icon","packageName":"…"}` signals that clients can reload
  the icon. Feed entries add `id`, `category`, `muted`, `iconUrl`, and, for
  OTPs, `otpCode` to the incoming payload.

The device handshake is `{"type":"challenge","nonce":"…"}` (Mac to phone),
`{"type":"auth","proof":"…"}` (phone to Mac), then `{"type":"auth_ok"}`.
The nonce is 16 random bytes in standard base64; the proof is standard
base64 HMAC-SHA256 of those raw nonce bytes using the pairing key. The Mac
allows 10 seconds to authenticate and uses close code `4001` for rejected
auth, timeout, or key rotation.

After auth, both peers send
`{"type":"enc","seq":1,"iv":"…","ct":"…"}`. Each direction starts
its own counter at 1; recipients reject a sequence that does not
strictly increase. AES-256-GCM uses a fresh random 12-byte IV and the
UTF-8 decimal sequence as additional authenticated data. `iv` and `ct`
use standard base64; `ct` appends the 16-byte tag to the ciphertext.
Cleartext, tampered, and replayed frames are rejected with `4003`.

Example plaintext inside the encrypted frame:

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

A notification may also carry `replyId` or `callId`, an opaque ID the phone
assigns when it can be replied to or declined. The Mac sends the following,
only as encrypted WebSocket frames:

| Direction | Plaintext inside the frame |
| --- | --- |
| Mac to phone | `{"type":"reply","requestId":"…","id":"<replyId>","text":"…"}` (up to 1000 characters) |
| Mac to phone | `{"type":"decline","requestId":"…","id":"<callId>"}` |
| Phone to Mac | `{"type":"hello","deviceId":"…"}` after authentication; commands go only to the phone with the originating ID |
| Phone to Mac | `{"type":"app_icon","packageName":"…","mime":"image/png","data":"<base64>"}` sent when an `ack` asks for it with `needIcon`, once per app each time the Mac companion runs |
| Phone to Mac | `{"type":"result","requestId":"…","ok":true}`, or `"ok":false` with `"reason":"locked"` when the reply action requires unlocking or `"reason":"gone"` when the notification can no longer be acted on |
| Phone to Mac | `{"type":"closed","id":"…"}` when the notification is removed or the call stops ringing |

Nothing is queued for a disconnected phone. The Mac waits 10 seconds for a
result; without one, the action may or may not have happened.

`timestamp` is Unix epoch milliseconds; the server uses the receipt time if it
is absent. A notification message also carries a unique `id` and `ageMs`,
the time it has waited on the phone. The server replies
`{"type":"ack","id":"…"}` (with `"needIcon":true` if it wants that app's icon), ignores a repeated `id`, and does not auto-copy a
code older than 10 minutes. Android sends `{"type":"ping"}` once to check the
connection when the phone's screen turns on, the app is opened, something is shared or
Wi-Fi returns, and the server responds
with `{"type":"pong"}`. Invalid device messages receive
`{"type":"error","error":"Invalid device message","id":"…"}` and are not resent.

Sharing uses the same encrypted frames. Each item has an `id` of up to 64
characters:

| Plaintext | Direction |
| --- | --- |
| `{type:"clipboard",id,text}` | Both |
| `{type:"link",id,url}` (`http` or `https`) | Both |
| `{type:"file_start",id,name}`, `{type:"file_chunk",id,data}`, `{type:"file_end",id,size}` | Both; `data` is up to 128 KiB in standard base64 |
| `{type:"file_abort",id}` | Both; discard the partial file |
| `{type:"ack",id}` | Receiver, after each chunk; at most 4 chunks are unacknowledged |
| `{type:"done",id}` or `{type:"failed",id}` | Receiver, once the item is stored or refused |
| `{type:"screen",on}` | Phone to Mac |

Senders give up after 30 seconds without a reply. The device socket accepts
frames up to 1 MiB.

**HTTP endpoints** (loopback-only except `POST /api/notify`):

| Method and path | Purpose |
| --- | --- |
| `GET /` | Serve the offline dashboard. |
| `GET /api/status` | Get `name`, `version`, `lanIp`, `port`, `dashboardPort`, `pairingUri`, `key`, `pin`, `qrSvg`, `connectedDevices`, and `settings`. |
| `POST /api/settings` | Update any of `autoCopyOtp`, `autoSendClipboard`, `soundEnabled`, or `mutedApps` (array of package names). |
| `POST /api/send/link` | Send `{"url":"https://…"}` to connected phones. |
| `POST /api/send/clipboard` | Send the Mac's clipboard text to connected phones. |
| `POST /api/send/file?name=<name>` | Stream the request body to connected phones as a file. |
| `POST /api/key/regenerate` | Reset the pairing key, disconnect phones, and return the new status. |
| `GET /api/notifications` | Read the recent feed, newest received first. |
| `GET /api/icons/:packageName` | Get the cached phone PNG or an SVG fallback. Pass `?name=…` to label a fallback when no built-in icon exists. |
| `DELETE /api/notifications` | Clear the feed. |
| `POST /api/notify` | TLS LAN only. Ingest an encrypted notification payload with `{ts, nonce, iv, ct}` (below). |
| `POST /api/reply` | Reply with `{"id":"<replyId>","text":"…"}`. |
| `POST /api/decline` | Decline with `{"id":"<callId>"}`. |
| `POST /api/test` | Generate a sample with `{"type":"otp"}` or `{"type":"missed_call"}`. |
| `GET /api/apps/status` | Check ADB and scrcpy availability, devices and open windows on demand. |
| `GET /api/apps/list?serial=…` | List launchable Android apps on the selected ADB device. |
| `POST /api/apps/pair` | Pair wireless debugging with `{hostPort, code}`. |
| `POST /api/apps/connect` | Connect to a paired device's debugging address with `{hostPort}`. |
| `POST /api/apps/open` | Open a window with `{serial, packageName?, appName?, displaySize?}`. Omit `packageName` to mirror the phone. |
| `POST /api/apps/close` | Stop a window with `{id}`. |

The local dashboard WebSocket sends `app_windows` with the current window list
on connect and whenever a window opens or closes.

For HTTPS ingestion, `ts` is epoch milliseconds and `nonce` is 16 random
bytes in standard base64. Encrypt only the notification payload object
with AES-256-GCM, using UTF-8 `${ts}:${nonce}` as AAD and the same
IV, ciphertext, and tag format as WebSocket frames. The Mac rejects
requests outside a 60-second clock window, recently reused nonces, and
failed authentication with HTTP `401`. Clients must verify the pinned Mac
certificate before sending.

Classification checks OTPs first: a 4–8 digit code in login, verification,
one-time code, PIN, or similar context (excluding likely currency, year,
and phone numbers). Next it checks missed calls by known Android dialer
package or “missed call” text, then checks common messaging apps. Categories
are `otp`, `missed_call`, `message`, and `other`.

## Battery

Lithus sends no periodic traffic: an idle connection costs no packets or
wakeups. The phone checks the connection when its screen turns on, you open
the app or share something, so a connection that died while it slept is replaced then;
until then, items sent from the Mac may fail. While the Mac is unreachable and notifications are waiting, the
phone retries with an inexact alarm that backs off from 1 to 15 minutes, so
delivery after the Mac returns can take that long (longer in deep Doze) unless
a new notification or a Wi-Fi reconnect triggers it sooner. Update the Mac
companion and the Android app together.

## Privacy and local network

Android Notification Access is broad: relay only from your own phone to a
Mac you control. Android 15+ [redacts detected OTPs from untrusted notification
listeners](https://developer.android.com/about/versions/15/behavior-changes-all)
and exempts apps with a Companion Device Manager association. If you cannot
associate your Mac, expect detected OTPs to be redacted; Lithus cannot recover
content Android withholds. The Mac dashboard and
settings are available only on loopback. Pinned TLS protects the LAN traffic
and authenticates the Mac; the pairing key authenticates notification senders.
Never share the pairing URI or QR: anyone holding the key can send
notifications, files, links the Mac opens, and clipboard text, and can receive
what you copy on the Mac. Anyone who can use the Mac
dashboard can reply as you and decline calls while the phone is connected.
Regenerate the key if it was exposed and pair your
phones again. Lithus is designed for local networks, not internet exposure.
The OTP clipboard setting is on by default and can be disabled in the dashboard.

MIT licensed. See [LICENSE](LICENSE).
