import assert from "node:assert/strict";
import { test } from "node:test";
import { createNotifier, type DisplayNotification } from "../src/notifier.js";

const notification: DisplayNotification = {
  appName: 'App "name"', packageName: "sample.app", title: "Path \\tmp",
  text: 'Code "042716"\nNext line', category: "otp", otpCode: "042716",
};
const settings = { autoCopyOtp: true, soundEnabled: true, autoSendClipboard: true, mutedApps: [] };

test("escapes AppleScript strings and copies an OTP using stdin", async () => {
  const calls: unknown[] = [];
  await createNotifier({ platform: "darwin", runner: async (...args) => { calls.push(args); } })(notification, settings);
  assert.deepEqual(calls, [
    ["osascript", ["-e", 'display notification "Path \\\\tmp — Code \\"042716\\" Next line" with title "Lithus · App \\"name\\"" sound name "default"']],
    ["pbcopy", [], "042716"],
  ]);
});

test("respects sound and auto-copy settings and does not copy non-OTP notifications", async () => {
  const calls: unknown[][] = [];
  const notify = createNotifier({ platform: "darwin", runner: async (...args) => { calls.push(args); } });
  await notify(notification, { ...settings, soundEnabled: false, autoCopyOtp: false });
  await notify({ ...notification, category: "missed_call", otpCode: undefined }, settings);
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], "osascript");
  assert.doesNotMatch((calls[0][1] as string[])[1], /sound name/);
  assert.equal(calls[1][0], "osascript");
});

test("native notifications skip AppleScript while respecting OTP auto-copy", async () => {
  const calls: unknown[] = [];
  const notify = createNotifier({
    platform: "darwin", nativeNotifications: true, runner: async (...args) => { calls.push(args); },
  });
  await notify(notification, settings);
  await notify(notification, { ...settings, autoCopyOtp: false });
  await notify({ ...notification, category: "missed_call", otpCode: undefined }, settings);
  assert.deepEqual(calls, [["pbcopy", [], "042716"]]);
});

test("Linux falls back without throwing or logging notification contents", async () => {
  const messages: string[] = [];
  const calls: unknown[] = [];
  const notify = createNotifier({
    platform: "linux",
    runner: async (...args) => { calls.push(args); throw new Error("notify-send not found"); },
    log: (message) => messages.push(message),
  });
  await notify(notification, settings);
  assert.deepEqual(calls, [["notify-send", ["--app-name=Lithus", "--", 'Lithus · App "name"', 'Path \\tmp — Code "042716"\nNext line']]]);
  assert.equal(messages.length, 1);
  assert.doesNotMatch(messages[0], /042716/);
});

test("an incoming call alert says where to decline it", async () => {
  const calls: unknown[][] = [];
  await createNotifier({ platform: "darwin", runner: async (...args) => { calls.push(args); } })(
    { appName: "Phone", packageName: "dialer", title: "Bob", text: "Incoming call", callId: "c1", category: "incoming_call" },
    settings);
  assert.match((calls[0][1] as string[])[1], /Bob — Incoming call — Decline it in the Lithus dashboard/);
});
