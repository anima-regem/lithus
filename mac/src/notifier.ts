import { execFile } from "node:child_process";
import type { Classification, IncomingNotification } from "./classifier.js";
import type { Settings } from "./config.js";

export type DisplayNotification = IncomingNotification & Classification;
export type Notifier = (notification: DisplayNotification, settings: Settings) => Promise<void>;
export type CommandRunner = (file: string, args: string[], input?: string) => Promise<void>;

const runCommand: CommandRunner = (file, args, input) => new Promise((resolve, reject) => {
  const child = execFile(file, args, { timeout: 5000 }, (error) => error ? reject(error) : resolve());
  child.stdin?.on("error", reject);
  child.stdin?.end(input);
});

function appleString(value: string): string {
  return '"' + value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

export function createNotifier({ platform = process.platform, runner = runCommand,
  log = console.warn, nativeNotifications = process.env.LITHUS_NATIVE_NOTIFICATIONS === "1" }: {
  platform?: NodeJS.Platform;
  runner?: CommandRunner;
  log?: (message: string) => void;
  nativeNotifications?: boolean;
} = {}): Notifier {
  return async (notification, settings) => {
    const title = `Lithus · ${notification.appName}`;
    const hint = notification.callId ? "Decline it in the Lithus dashboard" : "";
    const body = [notification.title, notification.text, hint].filter(Boolean).join(" — ");
    if (platform === "darwin") {
      const effects: Promise<void>[] = [];
      if (!nativeNotifications) {
        const sound = settings.soundEnabled ? ' sound name "default"' : "";
        const script = `display notification ${appleString(body)} with title ${appleString(title)}${sound}`;
        effects.push(runner("osascript", ["-e", script]));
      }
      if (notification.otpCode && settings.autoCopyOtp) {
        effects.push(runner("pbcopy", [], notification.otpCode));
      }
      const results = await Promise.allSettled(effects);
      if (results.some((result) => result.status === "rejected")) log("Lithus could not deliver a macOS notification or update the clipboard.");
    } else if (platform === "linux") {
      try {
        const plain = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        await runner("notify-send", ["--app-name=Lithus", "--", plain(title), plain(body)]);
      } catch {
        log("Lithus could not deliver a desktop notification; it is available in the dashboard.");
      }
    }
  };
}
