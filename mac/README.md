# Lithus for Mac

The Lithus companion shows Android phone notifications in a local dashboard and in
macOS Notification Center. OTPs can be copied to the clipboard automatically.
It also sends files, links and clipboard text to and from the phone.

## Try it

1. Install Node.js 20 or newer on the Mac, make sure `openssl` is available,
   and clone this repository.
2. Open `mac/start-mac.command` in Finder, or run `./mac/start-mac.command` from
   Terminal. It installs the dependencies and compiles the companion on first run.
3. In the dashboard at `http://127.0.0.1:8766`, click **Send Test OTP** or
   **Send Test Missed Call**. If macOS prompts you about notifications, allow them.
4. To pair a phone, connect it to the same trusted Wi-Fi network and use the QR
   code or the manual connection details in the Android app.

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
