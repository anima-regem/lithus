# Lithus for Android

Requires Android 8.0 or newer. To build, use Android Studio with JDK 17 and the
Android SDK 35, open this directory, and run the `app` configuration. From a
terminal with the SDK configured:

```sh
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
./gradlew testDebugUnitTest lintDebug
```

The debug APK was built on Linux and installed and opened on an Android 15
(API 35) emulator. An injected SMS generated a Google Messages notification that
Android redacted before association. After approving a second emulator as the
Bluetooth companion and toggling Notification Access, a fresh SMS notification
reached the encrypted Linux-hosted relay with its full OTP. Physical phone and
Mac Bluetooth pairing have not been verified.

## Share with the Mac

Use **Share**, then **Send to Mac** for files, links and text. To send what you
copied, tap **Send clipboard to Mac** or its Quick Settings tile. Items from the
Mac arrive while Lithus is connected; grant Notification Access to stay
connected in the background. Allow notifications so links and files from the
Mac can be shown.

Sharing was checked on an Android 15 (API 35) emulator against the Mac server
running on Linux: links, text and a file to the Mac; clipboard both ways; files
and links to the phone; the Quick Settings tile; and holding Mac copies while
the screen was off. It has not been run on a physical phone or against macOS.

Replying to an SMS in Google Messages and declining a simulated call in Google
Phone, including with the screen locked, were also verified only on an Android 15
emulator. The reply and a decline were also checked after companion association and
the Notification Access toggle, with the full SMS text reaching the relay.
Other messaging, dialer, and calling apps are untested.

## Try pairing and forwarding

1. Start the Mac companion and connect both devices to the same trusted Wi-Fi.
2. In Lithus on Android, tap **Scan QR** in **Pair your Mac**. Allow camera
   access when prompted, then point the camera at the pairing QR code on the Mac
   dashboard. Lithus fills in the pairing details and connects automatically.
   If camera access is unavailable, tap **Enter details manually**, then paste
   the dashboard's pairing URI and tap **Use Pairing URI**, or enter the Mac IP, port, pairing key, and certificate
   pin manually, then tap **Connect**.
3. Once connected, tap **Send test alert**, choose **Send Test OTP** or
   **Send Test Missed Call**, and confirm the test reaches the Mac dashboard. These tests do not require Notification
   Access.
4. On Android 15 or newer, open Bluetooth settings on your Mac, then tap
   **Link** next to **Companion association** in Lithus. In Android's device chooser, select
   the same Mac as your Wi-Fi pairing and approve the association. If Android
   prompts you, turn on Bluetooth and Location for discovery. Bluetooth is only
   for Android's system association; Lithus still relays over encrypted Wi-Fi.
   Android 14 and older do not need this step.
5. Tap **Allow** next to **Notification access** and turn on access for Lithus, then return
   to the app and enable **Forward notifications**. Verify a new, ordinary
   notification shows on the Mac. Turning forwarding off stops relaying real
   notifications without disconnecting the paired Mac. If access was already
   enabled before association, turn it off and back on in Android Settings.
6. Stop and restart the Mac companion and check that Android reconnects. If you
   regenerate the pairing key, disconnect in the app and pair again.

### Verify Android 15+ OTP delivery

On an Android 15+ phone, after associating the Mac and granting Notification
Access, generate a fresh OTP notification in an SMS or authenticator app you
control. Confirm the source notification visibly contains the code and that the
Mac dashboard independently shows the same code with an OTP badge. The built-in
**Send Test OTP** action does not go through Android's notification listener, so
it cannot verify this behavior.

Android's [OTP-redaction rules](https://developer.android.com/about/versions/15/behavior-changes-all)
exempt apps with a Companion Device Manager association. Lithus uses a
user-approved, system-managed Bluetooth association, not the
privileged computer profile. If Android cannot discover your Mac or the system
association is unavailable, OTPs may still be redacted.

To check replies and declines, send the phone a message and reply from the
dashboard, then call it and click **Decline call**.

Notifications posted while the Mac is unreachable are queued and delivered
later (see [Battery](../README.md#battery)). Apart from incoming calls, the app skips ongoing
notifications, foreground-service notifications, group summaries, and
notifications from Lithus itself. See the [root README](../README.md) for the protocol and
local-network limitations. Android checks the Mac certificate pin before
sending any application data and never falls back to a cleartext connection.
