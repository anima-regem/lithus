import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { BatteryError, createBatteryMonitor, parseBatteryStats } from "../src/battery.js";

const serial = "emulator-5554";
const startClockTime = "2026-12-27-13-01-39";
const report = `Statistics since last charge:
  System starts: 0, currently on battery: false
  Time on battery: 2d 3h 4m 5s 678ms (98.2%) realtime, 8h 5m 15ms (16.5%) uptime
  Start clock time: ${startClockTime}

  Estimated power use (mAh):
    Capacity: 4800, Computed drain: 213, actual drain: 125-250
    Global
      cpu: 29.6 apps: 9.44 duration: 26m 49s 657ms
    UID 1000: 100 ( cpu=45 )
    UID u0a173: 20.3 ( cpu=1.27 wifi=0.024 )
    UID u0a174: 11.8 ( cpu=0.0351 )

  All kernel wake locks:
    Uid u0a173: 2262
`;

test("uses Android on-battery realtime and only Lithus's UID in the power section", () => {
  const measured = parseBatteryStats(report.replaceAll("\n", "\r\n"), { uid: 10173 });
  const expectedMs = 183_845_678;
  const expectedPercent = 20.3 / 4800 * 100;
  assert.deepEqual(measured, {
    estimatedMah: 20.3, capacityMah: 4800, timeOnBatteryMs: expectedMs, uid: "u0a173", startClockTime,
    currentlyOnBattery: false, minDurationMs: 900_000, status: "ok",
    percentOfCapacity: expectedPercent, percentPer24Hours: expectedPercent * (86_400_000 / expectedMs), meetsGoal: true,
  });
  const numeric = parseBatteryStats(report.replace("UID u0a173: 20.3", "Uid 10173: 200"), { uid: 10173 });
  assert.ok(numeric.status === "ok");
  assert.equal(numeric.meetsGoal, false);
});

test("reads Android 16 power rows aligned with the section heading", () => {
  const output = report.replace(/^    (Capacity:|UID )/gm, "  $1")
    .replace("\n\n  All kernel wake locks:", "\n  All kernel wake locks:");
  const reading = parseBatteryStats(output, { uid: 10173 });
  assert.equal(reading.status, "ok");
  assert.equal(reading.capacityMah, 4800);
  assert.equal(reading.estimatedMah, 20.3);
  const withoutEstimate = output.replace(/^  UID u0a173:.*\n/m, "");
  assert.equal(parseBatteryStats(withoutEstimate, { uid: 10173 }).status, "missing_data");
});

test("short, reset and missing readings never have a percentage", () => {
  const cases = [
    [report.replace("2d 3h 4m 5s 678ms", "14m 59s 999ms"), { uid: 10173 }, "too_short"],
    [report.replace("2d 3h 4m 5s 678ms", "0ms"), { uid: 10173 }, "reset"],
    [report, { uid: 10173, baselineStatsStartMs: 1798372899000, statsStartMs: 1798376499000 }, "reset"],
    [report, { uid: 10174, appInstalled: false }, "missing_app"],
    ["Unknown package: com.lithus.app\n", {}, "missing_app"],
    ["", { uid: 10173 }, "missing_data"],
    [report, {}, "missing_data"],
    [report.replace("Capacity: 4800", "Capacity: 0"), { uid: 10173 }, "missing_data"],
    [report.replace("Capacity: 4800", "Capacity: 4800oops"), { uid: 10173 }, "missing_data"],
    [report.replace("2d 3h 4m 5s 678ms", "about 24h"), { uid: 10173 }, "missing_data"],
    [report.replace("    UID u0a173: 20.3 ( cpu=1.27 wifi=0.024 )\n", ""), { uid: 10173 }, "missing_data"],
  ] as const;
  for (const [output, options, expected] of cases) {
    const measured = parseBatteryStats(output, options);
    assert.equal(measured.status, expected);
    assert.ok(!("percentPer24Hours" in measured));
  }
  const justEnough = report.replace("2d 3h 4m 5s 678ms", "15m 0ms");
  assert.equal(parseBatteryStats(justEnough, { uid: 10173, baselineStatsStartMs: 1798376499000,
    statsStartMs: 1798376499000 }).status, "ok");
  assert.equal(parseBatteryStats(justEnough.replace("15m 0ms", "500ms"), { uid: 10173, minDurationMs: 500 }).status, "ok");
});

async function fixture(t: TestContext) {
  const configDir = await mkdtemp(join(tmpdir(), "lithus-battery-"));
  t.after(() => rm(configDir, { recursive: true, force: true }));
  const configFile = join(configDir, "config.json");
  const config = '{"autoCopyOtp":false,"mutedApps":["com.example.app"]}\n';
  await writeFile(configFile, config);
  const calls: string[][] = [];
  const outputs = {
    devices: `${serial} device model:sdk_gphone64_arm64 transport_id:2\n`,
    app: "package:com.lithus.app uid:10173\n",
    allUsers: undefined as string | Error | undefined,
    reset: "Battery stats reset.\n",
    charged: report,
    checkin: "9,0,l,bt,0,183845678,20000000,187200000,30000000,1798376499000,0,0,4800",
    checkinHistory: false,
    checkinExitCode: 0,
    events: "",
  };
  const create = () => createBatteryMonitor({ configDir, now: () => 1798347699000, runner: {
    async execFile(file, args) {
      assert.equal(file, "adb");
      calls.push(args);
      if (args[0] === "version") return "Android Debug Bridge";
      if (args[0] === "devices") return outputs.devices;
      assert.equal(args[0], "-s");
      assert.equal(args[2], "shell");
      if (args[3] === "getprop") return args[1] === "other-device" ? "other_device_id" : "same_device_id";
      if (args[3] === "pm") {
        if (args.includes("all")) {
          if (outputs.allUsers instanceof Error) throw outputs.allUsers;
          return outputs.allUsers ?? outputs.app;
        }
        return outputs.app;
      }
      if (args[5] === "--reset") return outputs.reset;
      if (args[3].includes("logcat -b events ")) {
        const script = `events=$1
          logcat() { printf '%s\\n' "$events"; }
          ${args[3]}`;
        return (await promisify(execFile)("sh", ["-c", script, "sh", outputs.events])).stdout;
      }
      if (args[3].includes("dumpsys batterystats -c ") || args[5] === "-c") {
        if (!outputs.checkinHistory) return outputs.checkin;
        const script = `summary=$1
          exit_code=$2
          dumpsys() {
            yes '9,h,0,+running,+screen,+wake_lock=retained-history-entry' | head -n 100000
            printf '%s\\n' "$summary"
            return "$exit_code"
          }
          ${args.slice(3).join(" ")}`;
        return (await promisify(execFile)("sh", ["-c", script, "sh", outputs.checkin, String(outputs.checkinExitCode)], {
          maxBuffer: 4 * 1024 * 1024,
        })).stdout;
      }
      if (args[5] === "--charged" && args[6] === "com.lithus.app" && outputs.allUsers === "package:com.lithus.app uid:1010195") {
        return "Unknown package: com.lithus.app\n";
      }
      if (args[5] === "--charged") return outputs.charged;
      throw new Error("Unexpected ADB command");
    },
  } });
  return { create, calls, outputs, config, configFile, stateFile: join(configDir, "battery-measurement.json") };
}

test("persists start, retry, and reading across restarts without modifying pairing settings", async (t) => {
  const { create, calls, outputs, config, configFile, stateFile } = await fixture(t);
  assert.deepEqual(calls, []);
  const { session } = await create().start(serial);
  assert.deepEqual(await create().getStatus(), {
    adbAvailable: true, devices: [{ serial, state: "device", model: "sdk_gphone64_arm64", transport: "2" }],
    session, lastResult: null,
  });
  assert.deepEqual(calls.slice(0, 5), [
    ["devices", "-l"],
    ["-s", serial, "shell", "pm", "list", "packages", "-U", "--user", "all", "com.lithus.app"],
    ["-s", serial, "shell", "getprop", "ro.serialno"],
    ["-s", serial, "shell", "dumpsys", "batterystats", "--reset"],
    ["-s", serial, "shell", "dumpsys", "batterystats", "--charged", "com.lithus.app"],
  ]);

  outputs.charged = report.replace("2d 3h 4m 5s 678ms", "30s 30ms");
  const short = await create().measure();
  assert.deepEqual(short.session, session);
  assert.equal(short.result.status, "too_short");
  assert.deepEqual(JSON.parse(await readFile(stateFile, "utf8")), { session, lastResult: short.result });
  outputs.charged = report;
  const { result, session: finished } = await create().measure("192.0.2.5:37939");
  assert.equal(result.status, "ok");
  assert.deepEqual(finished, session);
  outputs.charged = report.replace("2d 3h 4m 5s 678ms", "3d 0ms");
  const later = await create().measure();
  assert.equal(later.result.status, "ok");
  assert.equal(later.result.timeOnBatteryMs, 3 * 86_400_000);
  assert.deepEqual(later.session, session);
  assert.deepEqual(await create().cancel(), { session: null, lastResult: later.result });
  assert.deepEqual(JSON.parse(await readFile(stateFile, "utf8")), { session: null, lastResult: later.result });
  assert.equal(await readFile(configFile, "utf8"), config);
});

test("does not reset the phone if app checks fail and blocks mismatched devices", async (t) => {
  const { create, calls, outputs, stateFile } = await fixture(t);
  const controller = create();
  const error = (status: number) => (value: unknown) => value instanceof BatteryError && value.status === status;
  outputs.app = "package:com.lithus.app.debug uid:10174";
  await assert.rejects(controller.start(serial), error(404));
  assert.ok(!calls.some((args) => args.includes("--reset")));
  outputs.app = "package:com.lithus.app uid:10173";
  outputs.reset = "Permission Denial";
  await assert.rejects(controller.start(serial), error(503));
  await assert.rejects(readFile(stateFile), { code: "ENOENT" });
  outputs.reset = "Battery stats reset.";
  await controller.start(serial);
  await assert.rejects(controller.start(serial), error(409));
  await assert.rejects(controller.measure("other-device"), error(409));
  assert.deepEqual(await controller.cancel(), { session: null, lastResult: null });
  await assert.rejects(controller.measure(), error(409));
});

test("accepts Android's initial reset on unplugging a charged phone", async (t) => {
  const { create, outputs } = await fixture(t);
  outputs.charged = report.replace("2d 3h 4m 5s 678ms", "0ms");
  await create().start(serial);
  outputs.charged = report.replace(startClockTime, "2026-12-27-13-02-00");
  outputs.checkin = outputs.checkin.replace("1798376499000", "1798376520000");
  outputs.events = `--------- beginning of events
         1798376498.990000  1000  1001 I battery_status: [5,2,1,2,Li-ion]
         1798376519.990000  1000  1001 I battery_status: [3,2,1,0,Li-ion]
         1798377499.990000  1000  1001 I battery_status: [2,2,1,2,Li-ion]`;
  const initial = await create().measure();
  assert.equal(initial.result.status, "ok");
  assert.ok(!("statsResetAtMs" in initial.result));
  assert.equal(initial.result.meetsGoal, true);
  const continued = await create().measure();
  assert.equal(continued.result.status, "ok");
  assert.ok(!("statsResetAtMs" in continued.result));
  assert.equal(continued.result.meetsGoal, true);
  outputs.checkin = outputs.checkin.replace("1798376520000", "1798379100000");
  const reset = await create().measure();
  assert.equal(reset.result.status, "reset");
  assert.ok(!("percentPer24Hours" in reset.result));
  assert.equal(reset.result.statsResetAtMs, undefined);
});

test("warns when a charge reset hides an earlier unplugged stretch before the first read", async (t) => {
  const { create, outputs } = await fixture(t);
  outputs.charged = report.replace("2d 3h 4m 5s 678ms", "0ms");
  await create().start(serial);
  outputs.charged = report.replace("2d 3h 4m 5s 678ms", "16m 8s 690ms");
  outputs.checkin = outputs.checkin.replace("1798376499000", "1798379100000");
  outputs.events = `         1798376498.990000  1000  1001 I battery_status: [5,2,1,2,Li-ion]
         1798376519.990000  1000  1001 I battery_status: [3,2,1,0,Li-ion]
         1798376819.990000  1000  1001 I battery_status: [2,2,1,2,Li-ion]
         1798379099.990000  1000  1001 I battery_status: [3,2,1,0,Li-ion]`;
  const { result } = await create().measure();
  assert.equal(result.status, "ok");
  assert.equal(result.statsResetAtMs, 1798379100000);
  assert.equal(result.timeOnBatteryMs, 968_690);
  assert.ok(!("meetsGoal" in result));
  assert.ok(!("meetsGoal" in (await create().measure()).result));
});

test("keeps the partial warning when the event buffer does not cover the start", async (t) => {
  const { create, outputs } = await fixture(t);
  outputs.charged = report.replace("2d 3h 4m 5s 678ms", "0ms");
  await create().start(serial);
  outputs.charged = report;
  outputs.checkin = outputs.checkin.replace("1798376499000", "1798376520000");
  outputs.events = "         1798376519.990000  1000  1001 I battery_status: [3,2,1,0,Li-ion]";
  const { result } = await create().measure();
  assert.equal(result.status, "ok");
  assert.equal(result.statsResetAtMs, 1798376520000);
  assert.ok(!("meetsGoal" in result));
});

test("omits the goal verdict from a previously saved partial reading", async (t) => {
  const { create, stateFile } = await fixture(t);
  await writeFile(stateFile, JSON.stringify({
    session: null, lastResult: { status: "ok", statsResetAtMs: 1798376520000, meetsGoal: true },
  }));
  assert.ok(!("meetsGoal" in (await create().getStatus()).lastResult!));
  assert.ok(!("meetsGoal" in (await create().cancel()).lastResult!));
});

test("rejects a reboot without a start-clock change and a reinstall with a different UID", async (t) => {
  const { create, outputs } = await fixture(t);
  await create().start(serial);
  outputs.charged = report.replace("System starts: 0", "System starts: 1")
    .replace("2d 3h 4m 5s 678ms", "22s 0ms");
  const reboot = await create().measure();
  assert.equal(reboot.result.status, "reset");
  assert.match(reboot.result.reason!, /Android restarted/);
  assert.ok(!("percentPer24Hours" in reboot.result));
  await create().cancel();

  outputs.charged = report;
  await create().start(serial);
  outputs.app = "package:com.lithus.app uid:10174";
  const reinstall = await create().measure();
  assert.equal(reinstall.result.status, "reset");
  assert.match(reinstall.result.reason!, /previous install/);
  assert.ok(!("percentPer24Hours" in reinstall.result));
  outputs.app = "package:com.lithus.app uid:10173";
  assert.equal((await create().measure()).result.status, "reset");
});

test("accepts a timezone shift but detects a real reset in the check-in clock", async (t) => {
  const { create, outputs } = await fixture(t);
  outputs.charged = report.replace("currently on battery: false", "currently on battery: true");
  await create().start(serial);
  outputs.charged = report.replace(startClockTime, "2026-12-27-21-01-39");
  outputs.checkin = outputs.checkin.replace("1798376499000", "1798380099000");
  assert.equal((await create().measure()).result.status, "reset");
  outputs.checkin = outputs.checkin.replace("1798380099000", "1798376499000");
  assert.equal((await create().measure()).result.status, "ok");
});

test("reports time on external power without changing the daily estimate", () => {
  const output = report.replace(`  Start clock time: ${startClockTime}`,
    `  Total run time: 2d 3h 34m 5s 678ms realtime, 9h 15ms uptime\n  Start clock time: ${startClockTime}`);
  const result = parseBatteryStats(output, { uid: 10173 });
  assert.ok(result.status === "ok");
  assert.equal(result.timeOnExternalPowerMs, 30 * 60_000);
  assert.equal(result.percentPer24Hours, (20.3 / 4800) * 100 * (86_400_000 / 183_845_678));
  const entirelyUnplugged = output.replace("2d 3h 34m 5s 678ms realtime", "2d 3h 4m 5s 678ms realtime");
  assert.equal(parseBatteryStats(entirelyUnplugged).timeOnExternalPowerMs, 0);
  assert.equal(parseBatteryStats(report).timeOnExternalPowerMs, undefined);
});

test("reads the live summary after more than 4 MiB of battery history", async (t) => {
  const { create, outputs } = await fixture(t);
  outputs.checkinHistory = true;
  await create().start(serial);
  const baseline = outputs.checkin;

  outputs.checkin = baseline.replace("1798376499000", "1798380099000");
  assert.equal((await create().measure()).result.status, "reset");
  outputs.checkin = baseline;
  assert.equal((await create().measure()).result.status, "ok");
});

test("does not show a daily rate if check-in output has no battery summary", async (t) => {
  const { create, outputs } = await fixture(t);
  await create().start(serial);
  outputs.checkinHistory = true;
  outputs.checkin = "";
  const { result } = await create().measure();
  assert.equal(result.status, "missing_data");
  assert.ok(!("percentPer24Hours" in result));
});

test("asks for a fresh measurement if a saved session predates continuity checks", async (t) => {
  const { create, stateFile } = await fixture(t);
  const { session } = await create().start(serial);
  await writeFile(stateFile, JSON.stringify({
    session: { ...session, systemStarts: undefined, uids: undefined }, lastResult: null,
  }));
  const { result } = await create().measure();
  assert.equal(result.status, "missing_data");
  assert.match(result.reason!, /Cancel and start a new measurement/);
  assert.ok(!("percentPer24Hours" in result));
});

test("keeps the measurement active if the check-in command fails", async (t) => {
  const { create, outputs } = await fixture(t);
  const { session } = await create().start(serial);
  outputs.checkinHistory = true;
  outputs.checkinExitCode = 1;
  await assert.rejects(create().measure(), (error) => error instanceof BatteryError && error.status === 503);
  assert.deepEqual((await create().getStatus()).session, session);
});

test("detects a reset after an unplugged baseline or after a short reading", async (t) => {
  const { create, outputs } = await fixture(t);
  const chargedReset = report.replace(startClockTime, "2026-12-27-13-02-00");
  const laterReset = report.replace(startClockTime, "2026-12-27-13-45-00");

  outputs.charged = report.replace("currently on battery: false", "currently on battery: true");
  await create().start(serial);
  outputs.charged = chargedReset;
  outputs.checkin = outputs.checkin.replace("1798376499000", "1798376520000");
  assert.equal((await create().measure()).result.status, "reset");
  await create().cancel();

  outputs.charged = report.replace("2d 3h 4m 5s 678ms", "0ms");
  outputs.checkin = outputs.checkin.replace("1798376520000", "1798376499000");
  await create().start(serial);
  outputs.charged = chargedReset.replace("2d 3h 4m 5s 678ms", "30s 0ms");
  outputs.checkin = outputs.checkin.replace("1798376499000", "1798376520000");
  assert.equal((await create().measure()).result.status, "too_short");
  outputs.charged = laterReset;
  outputs.checkin = outputs.checkin.replace("1798376520000", "1798379100000");
  assert.equal((await create().measure()).result.status, "reset");
});

test("rejects a battery start time earlier than the plugged-in baseline", async (t) => {
  const { create, outputs } = await fixture(t);
  await create().start(serial);
  outputs.charged = report.replace(startClockTime, "2026-12-26-13-01-39");
  outputs.checkin = outputs.checkin.replace("1798376499000", "1798290099000");
  assert.equal((await create().measure()).result.status, "reset");
});

test("status preserves empty state and reports when ADB is unavailable", async (t) => {
  const { stateFile } = await fixture(t);
  const monitor = createBatteryMonitor({
    configDir: join(stateFile, ".."),
    runner: { async execFile() { throw new Error("ADB unavailable"); } },
  });
  assert.deepEqual(await monitor.getStatus(), { adbAvailable: false, devices: [], session: null, lastResult: null });
});

test("reads Lithus in a secondary profile when filtered batterystats cannot resolve it", async (t) => {
  const { create, outputs, calls } = await fixture(t);
  outputs.app = "";
  outputs.allUsers = "package:com.lithus.app uid:1010195";
  outputs.charged = report.replace("u0a173", "u10a195");
  const controller = create();
  await controller.start(serial);
  const { result } = await controller.measure();
  assert.equal(result.status, "ok");
  assert.equal(result.uid, "u10a195");
  assert.equal(result.estimatedMah, 20.3);
  assert.deepEqual(calls.at(-2), ["-s", serial, "shell", "dumpsys", "batterystats", "--charged"]);
});

test("reads all installed Lithus UIDs rather than attributing usage to unrelated apps", async (t) => {
  const { create, outputs } = await fixture(t);
  outputs.allUsers = "package:com.lithus.app uid:10173,1010195";
  outputs.charged = report.replace("    UID u0a174", "    UID u10a195: 3.2\n    UID u0a174");
  const controller = create();
  await controller.start(serial);
  const { result } = await controller.measure();
  assert.equal(result.status, "ok");
  assert.equal(result.uid, "u0a173, u10a195");
  assert.equal(result.estimatedMah, 23.5);
});

test("falls back to the default package query when all-user listing is unsupported", async (t) => {
  const { create, outputs, calls } = await fixture(t);
  for (const failure of [new Error("Command failed"), "Error: Unsupported user all"]) {
    outputs.allUsers = failure;
    const controller = create();
    await controller.start(serial);
    assert.equal((await controller.measure()).result.status, "ok");
    await controller.cancel();
  }
  assert.ok(calls.some((args) => args.slice(3).join(" ") === "pm list packages -U com.lithus.app"));
});
