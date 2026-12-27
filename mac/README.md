# Lithus for Mac

The Lithus companion shows Android phone notifications in a local dashboard and in
macOS Notification Center. OTPs can be copied to the clipboard automatically.

## Try it

1. Install Node.js 20 or newer on the Mac and clone this repository.
2. Open `mac/start-mac.command` in Finder, or run `./mac/start-mac.command` from
   Terminal. It installs the dependencies and compiles the companion on first run.
3. In the dashboard at `http://localhost:8765`, click **Send Test OTP** or
   **Send Test Missed Call**. If macOS prompts you about notifications, allow them.
4. To pair a phone, connect it to the same trusted Wi-Fi network and use the QR
   code or the manual connection details in the Android app.

Run `npm run build`, `npm start`, or `npm test` from `mac/`. Run
`npm start -- --no-open` to skip opening the browser. Set `PORT` to override the
port or `LITHUS_CONFIG_DIR` to override the configuration directory
(`~/.lithus`). On Linux, the dashboard works and `notify-send` is used when
available; macOS clipboard and Notification Center features require a Mac.

The dashboard is accessible only from the Mac itself. Pairing grants the phone
permission to send notifications; keep the token private and regenerate it to
disconnect paired phones. Device traffic is not encrypted in this version. Use
Lithus only on a trusted private network and do not expose its port to the
internet. The feed is kept in memory and is discarded when Lithus stops.
