# Lithus for Android

Requires Android 8.0 or newer. To build, use Android Studio with JDK 17 and the
Android SDK 35, open this directory, and run the `app` configuration. From a
terminal with the SDK configured:

```sh
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
./gradlew testDebugUnitTest lintDebug
```

Android compilation has not been run on the Linux development VM, which does not
have the Android SDK installed. The app has not been run on an emulator or phone.

## Try pairing and forwarding

1. Start the Mac companion and connect both devices to the same trusted Wi-Fi.
2. In Lithus on Android, paste the Mac dashboard's pairing URI and tap **Use
   Pairing URI**, or enter the Mac IP, port, pairing key, and certificate pin
   manually. A scanner that
   opens `lithus://` links can also load the pairing details. Lithus will not
   connect until you tap **Connect**.
3. Once connected, tap **Send Test OTP** or **Send Test Missed Call** and confirm
   the test reaches the Mac dashboard. These tests do not require Notification
   Access.
4. Tap **Grant Notification Access** and turn on access for Lithus, then return
   to the app and enable **Forward phone notifications**. Verify a new, ordinary
   notification shows on the Mac. Turning forwarding off stops relaying real
   notifications without disconnecting the paired Mac.
5. Stop and restart the Mac companion and check that Android reconnects. If you
   regenerate the pairing key, disconnect in the app and pair again.

The Android app sends new notifications only while connected. It skips ongoing
notifications, foreground-service notifications, group summaries, and
notifications from Lithus itself. Android may redact sensitive notification
contents, including some OTPs. Lithus does not store or backfill notifications
while offline. See the [root README](../README.md) for the protocol and
local-network limitations. Android checks the Mac certificate pin before
sending any application data and never falls back to a cleartext connection.
