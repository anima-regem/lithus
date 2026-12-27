import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { AppSharingError, createAppSharing, type AppWindow } from "../src/appSharing.js";

class Mirror extends EventEmitter {
  readonly signals: (string | number | undefined)[] = [];
  constructor(readonly pid: number | undefined) { super(); }
  kill(signal?: string | number): boolean {
    this.signals.push(signal);
    return true;
  }
}

function fixture(outputs: Record<string, string | Error> = {}) {
  const execs: string[][] = [];
  const inputs: string[] = [];
  const spawns: string[][] = [];
  const children: Mirror[] = [];
  const controller = createAppSharing({
    async execFile(file, args, input) {
      execs.push([file, ...args]);
      if (input !== undefined) inputs.push(input);
      const result = outputs[[file, ...args].join(" ")];
      if (result instanceof Error) throw result;
      if (result === undefined) throw new Error("Command unavailable");
      return result;
    },
    spawn(file, args) {
      spawns.push([file, ...args]);
      const child = new Mirror(42);
      children.push(child);
      return child;
    },
  });
  const updates: AppWindow[][] = [];
  controller.onWindowsChange((windows) => updates.push(windows));
  return { controller, execs, inputs, spawns, children, updates };
}

const serial = "emulator-5554";
const app = "com.example.note_pad";
const version = "scrcpy --version";
const launcher = `adb -s ${serial} shell cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER`;
const packages = `adb -s ${serial} shell pm list packages -3`;
const sdkVersion = `adb -s ${serial} shell getprop ro.build.version.sdk`;
const errorStatus = (status: number) => (error: unknown) => error instanceof AppSharingError && error.status === status;

test("app sharing does not start tools or poll until explicitly requested", () => {
  const { controller, execs, spawns, updates } = fixture();
  assert.deepEqual(controller.listWindows(), []);
  controller.closeAll();
  assert.deepEqual([execs, spawns, updates], [[], [], []]);
});

test("checks scrcpy version and parses ADB states, model and transport", async () => {
  const { controller } = fixture({
    "adb version": "Android Debug Bridge version 1.0.41",
    [version]: "scrcpy 3.3.4 <https://github.com/Genymobile/scrcpy>\n",
    "adb devices -l": "List of devices attached\r\n" +
      "emulator-5554 device product:sdk model:Pixel_8 transport_id:5\r\n" +
      "123 unauthorized usb:1-1 transport_id:7\r\n" +
      "phone.local:5555 offline transport_id:8\r\n" +
      "456 no permissions (missing udev rules)\r\n\r\n",
  });
  assert.deepEqual(await controller.getStatus(), {
    adbAvailable: true, scrcpyAvailable: true, scrcpyVersion: "3.3.4", supportsAppWindows: true, windows: [],
    devices: [
      { serial, state: "device", model: "Pixel_8", transport: "5" },
      { serial: "123", state: "unauthorized", transport: "7" },
      { serial: "phone.local:5555", state: "offline", transport: "8" },
      { serial: "456", state: "no permissions" },
    ],
  });
});

test("reports unavailable tools, unknown scrcpy versions, and query failures", async () => {
  const { controller, execs } = fixture();
  assert.deepEqual(await controller.getStatus(), {
    adbAvailable: false, scrcpyAvailable: false, supportsAppWindows: false, devices: [], windows: [],
  });
  assert.deepEqual(execs.map((args) => args.join(" ")).sort(), ["adb version", version]);
  assert.equal((await fixture({ [version]: "unknown" }).controller.getStatus()).supportsAppWindows, false);
  await assert.rejects(fixture({ "adb version": "adb" }).controller.getStatus(), errorStatus(503));
});

test("lists sorted unique apps, falling back to third-party packages on empty output or error", async () => {
  const { controller, execs } = fixture({
    [launcher]: "4 activities found:\n" +
      `  ${app}/.Main\n  org.example.alphaBeta/org.example.Main\n  ${app}/.Settings\n  invalid/.Main\n`,
  });
  assert.deepEqual(await controller.listApps(serial), [
    { packageName: "org.example.alphaBeta", label: "Alpha Beta" },
    { packageName: app, label: "Note pad" },
  ]);
  assert.deepEqual(execs, [launcher.split(" ")]);
  for (const first of ["No activities found", new Error("Unsupported")]) {
    const fallback = fixture({ [launcher]: first, [packages]: `package:${app}\npackage:bad-name\npackage:${app}\n` });
    assert.deepEqual(await fallback.controller.listApps(serial), [{ packageName: app, label: "Note pad" }]);
    assert.deepEqual(fallback.execs, [launcher.split(" "), packages.split(" ")]);
  }
  assert.deepEqual(await fixture({ [packages]: "" }).controller.listApps(serial), []);
  await assert.rejects(fixture().controller.listApps(serial), errorStatus(503));
});

test("validates wireless endpoints, pairs via stdin, and treats ADB failure output as an error", async () => {
  const { controller, execs, inputs } = fixture({
    "adb pair [2001:db8::1]:37777": "Enter pairing code: Successfully paired to [2001:db8::1]:37777",
    "adb connect pixel.local:65535": "already connected to pixel.local:65535",
    "adb connect 192.0.2.1:1": "failed to connect to 192.0.2.1:1",
  });
  assert.equal(await controller.pairWireless("[2001:db8::1]:37777", "012345"), "Phone paired.");
  assert.equal(await controller.connectWireless("pixel.local:65535"), "Phone connected.");
  await assert.rejects(controller.connectWireless("192.0.2.1:1"), errorStatus(503));
  for (const endpoint of ["phone:0", "phone:65536", "phone:02\n", "phone.local", "phone;echo:1",
    "::1:123", "[::invalid]:1", "256.0.0.1:3", "-x:2", "phone..local:2", "phone :1"]) {
    await assert.rejects(controller.connectWireless(endpoint), errorStatus(400), endpoint);
  }
  for (const code of ["12345", "1234567", "123456\n", "abcdef"]) {
    await assert.rejects(controller.pairWireless("pixel.local:1", code), errorStatus(400));
  }
  assert.deepEqual(execs, [
    ["adb", "pair", "[2001:db8::1]:37777"], ["adb", "connect", "pixel.local:65535"],
    ["adb", "connect", "192.0.2.1:1"],
  ]);
  assert.deepEqual(inputs, ["012345\n"]);
});

test("rejects invalid window options before executing tools", async () => {
  const { controller, execs } = fixture();
  for (const invalid of ["", "shell && echo", "device\n", "a".repeat(129), "[fake]:5555", "[::1]:99999"]) {
    await assert.rejects(controller.listApps(invalid), errorStatus(400));
    await assert.rejects(controller.openWindow({ serial: invalid }), errorStatus(400));
  }
  for (const packageName of ["nosuffix", "com.\nexample", "com.example\n", "com.test;echo", "1com.app"]) {
    await assert.rejects(controller.openWindow({ serial, packageName }), errorStatus(400));
  }
  for (const displaySize of ["30x300", "300x300/5", "400x400 ", "1000x20001", "1000x1000\n"]) {
    await assert.rejects(controller.openWindow({ serial, packageName: app, displaySize }), errorStatus(400));
  }
  assert.deepEqual(execs, []);
});

test("opens separate app and mirror windows, then handles close, exit and process error", async () => {
  const { controller, spawns, children, updates } = fixture({ [version]: "scrcpy 3.0", [sdkVersion]: "35\n" });
  const name = "My notes; not a shell command";
  const first = await controller.openWindow({ serial, packageName: app, appName: name, displaySize: "800x1200/240" });
  const mirror = await controller.openWindow({ serial });
  const fallback = await controller.openWindow({ serial, packageName: app });
  assert.deepEqual(spawns, [
    ["scrcpy", "-s", serial, "--new-display=800x1200/240", `--start-app=${app}`, `--window-title=${name}`],
    ["scrcpy", "-s", serial, "--window-title=Phone screen"],
    ["scrcpy", "-s", serial, "--new-display", `--start-app=${app}`, "--window-title=Note pad"],
  ]);
  assert.equal(first.pid, 42);
  assert.equal(first.packageName, app);
  assert.equal(first.appName, name);
  assert.ok(first.startedAt > 0);
  assert.notEqual(first.id, mirror.id);
  controller.closeWindow(first.id);
  assert.throws(() => controller.closeWindow(first.id), errorStatus(404));
  assert.deepEqual(children[0].signals, ["SIGTERM"]);
  children[0].emit("exit", 0);
  children[1].emit("exit", 0);
  children[2].emit("error", new Error("Mirror failed"));
  assert.deepEqual(controller.listWindows(), []);
  assert.deepEqual(updates, [[first], [first, mirror], [first, mirror, fallback], [mirror, fallback], [fallback], []]);
});

test("requires scrcpy 3+ for app windows but supports older full-screen mirroring", async () => {
  const { controller, children } = fixture({ [version]: "scrcpy 2.7" });
  await assert.rejects(controller.openWindow({ serial, packageName: app }), /3\.0 or newer/);
  await controller.openWindow({ serial });
  await controller.openWindow({ serial });
  controller.closeAll();
  controller.closeAll();
  assert.deepEqual(children.map((child) => child.signals), [["SIGTERM"], ["SIGTERM"]]);
  assert.deepEqual(controller.listWindows(), []);
  await assert.rejects(fixture().controller.openWindow({ serial }), /Install scrcpy/);
});

test("supports bracketed IPv6 device serials for listing and both types of windows", async () => {
  const ipv6 = "[fe80::1]:5555";
  const { controller, spawns } = fixture({
    [version]: "scrcpy 5.2",
    [launcher.replace(serial, ipv6)]: `${app}/.Main`,
    [sdkVersion.replace(serial, ipv6)]: "29",
  });
  assert.deepEqual(await controller.listApps(ipv6), [{ packageName: app, label: "Note pad" }]);
  await controller.openWindow({ serial: ipv6, packageName: app });
  await controller.openWindow({ serial: ipv6 });
  assert.deepEqual(spawns.map((args) => args.slice(0, 3)), [["scrcpy", "-s", ipv6], ["scrcpy", "-s", ipv6]]);
});

test("checks Android API level for app windows only and preserves full mirroring on older devices", async () => {
  const { controller, execs, spawns } = fixture({ [version]: "scrcpy 5.2", [sdkVersion]: "28" });
  await assert.rejects(controller.openWindow({ serial, packageName: app }), /Android 10 or newer/);
  assert.deepEqual(spawns, []);
  await controller.openWindow({ serial });
  assert.deepEqual(execs.map((args) => args.join(" ")), [version, sdkVersion, version]);
  for (const response of ["", "unknown", new Error("ADB disconnected")]) {
    const check = fixture({ [version]: "scrcpy 5.2", [sdkVersion]: response });
    await assert.rejects(check.controller.openWindow({ serial, packageName: app }), /Could not check the Android version/);
    assert.deepEqual(check.spawns, []);
  }
});

test("does not track failed or in-flight spawns during shutdown", async () => {
  const failed = createAppSharing({
    execFile: async () => "scrcpy 3.3.4",
    spawn: () => new Mirror(undefined),
  });
  await assert.rejects(failed.openWindow({ serial }), errorStatus(503));
  assert.deepEqual(failed.listWindows(), []);
  let versionReady: (version: string) => void = () => {};
  const controller = createAppSharing({
    execFile: () => new Promise((resolve) => { versionReady = resolve; }),
    spawn: () => assert.fail("a closing controller must not spawn scrcpy"),
  });
  const opening = controller.openWindow({ serial });
  controller.closeAll();
  versionReady("scrcpy 3.3.4");
  await assert.rejects(opening, /closing/);

  let beginCheck: (version: string) => void = () => {};
  let sdkReady: () => void = () => {};
  const checking = new Promise<void>((resolve) => { sdkReady = resolve; });
  const interrupted = createAppSharing({
    execFile: (tool) => tool === "scrcpy" ? Promise.resolve("scrcpy 5.2") : new Promise((resolve) => {
      beginCheck = resolve;
      sdkReady();
    }),
    spawn: () => assert.fail("a closing controller must not spawn scrcpy"),
  });
  const appOpening = interrupted.openWindow({ serial, packageName: app });
  await checking;
  interrupted.closeAll();
  beginCheck("35");
  await assert.rejects(appOpening, /closing/);
});
