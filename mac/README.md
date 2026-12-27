# Lithus for Mac

The Lithus companion shows Android phone notifications in a local dashboard and in
macOS Notification Center. OTPs can be copied to the clipboard automatically.
It also sends files, links and clipboard text to and from the phone.
The dashboard can also reply to messages and decline incoming calls on the
connected phone.

## Try it

1. Install Node.js 20 or newer on the Mac, make sure `openssl` is available,
   and clone this repository.
2. Open `mac/start-mac.command` in Finder, or run `./mac/start-mac.command` from
   Terminal. It installs the dependencies and compiles the companion on first run.
3. In the dashboard at `http://127.0.0.1:8766`, click **Send Test OTP** or
   **Send Test Missed Call**. If macOS prompts you about notifications, allow them.
4. To pair a phone, connect it to the same trusted Wi-Fi network and use the QR
   code or the manual connection details in the Android app.

## App windows

The universal Mac DMG bundles adb and scrcpy for Apple silicon and Intel,
so no separate installation is needed. When running from source, install
both tools on your `PATH`, for example with `brew install scrcpy android-platform-tools`.

App-specific virtual displays require Android 10+ and scrcpy 3.0+. Enable Android
**Developer Options** once, then turn on **USB debugging** and authorize the
Mac over a data cable, or set up **Wireless debugging** on Android 11 or
newer using the dashboard's pairing and connection controls.

In **App windows**, click **Check phone** and choose an authorized device.
Search for an app to open it, use **Open app** from a notification, or choose
**Mirror phone screen** for the main display. Closing a window stops its
stream and releases its virtual display. Lithus adds no background app-sharing
work when no window is open: it does not poll or keep a mirroring process
running. Android's debugging settings are separate; turn them off when not
needed.

See the [loopback-only app-sharing API](../README.md#architecture-and-protocol)
for `/api/apps/status`, `/api/apps/list`, `/api/apps/pair`, `/api/apps/connect`,
`/api/apps/open` and `/api/apps/close`.

## Measure phone battery use

In the native Mac app, select **Battery** under **Phone apps**. Connect an
authorized Android device, select it under **Android Device** and choose
**Start Measurement**. This clears Android's battery statistics, but does not
change Lithus pairing or settings. Unplug the phone, use it normally without
charging it and reconnect the same phone when ready. Choose **Read Result**.
Reading does not end the measurement; you can keep going and check again later.

Lithus shows Android's estimated mAh for the app, battery capacity, time on
battery and the estimated percentage of capacity used per 24 hours against the
0.5% goal. The app needs at least 15 minutes on battery to calculate a rate; a
full day is more representative. If Android reports time on external power,
Lithus shows that time separately and leaves it out of the daily rate, but
plugged-in activity can still add to Android's estimated mAh. If Android resets
its stats after a start on the charger, Lithus identifies any reading that only
covers time after that reset. A detected restart or change in Lithus's Android
UID requires a new measurement. Lithus doesn't poll the phone or add any work
to the Android app while the measurement runs.

Run `npm run build`, `npm start`, or `npm test` from `mac/`. Run
`npm start -- --no-open` to skip opening the browser. Set `PORT` to override the
TLS LAN port (default 8765), `DASHBOARD_PORT` to override the loopback port
(default 8766), or `LITHUS_CONFIG_DIR` to override the configuration directory
(`~/.lithus`). On Linux, the dashboard works and `notify-send` is used when
available; macOS clipboard and Notification Center features require a Mac.

Use **Send to phone** in the dashboard for links, files and the clipboard. Text
copied on the Mac also reaches the connected phone unless you turn off **Send
what I copy to the phone**. Files from the phone are saved in `~/Downloads`.
macOS may ask to let Lithus read the clipboard or use that folder.

The dashboard is accessible only from the Mac itself. Android pins the Mac's
locally generated TLS certificate and proves possession of the pairing key.
The key and certificate identity are stored in the local config directory.
Keep the pairing details private; regenerating the pairing key disconnects
paired phones. Existing token-based pairings must pair again. See the
[root README](../README.md) for the encrypted LAN protocol. The feed is kept
in memory and is discarded when Lithus stops.
