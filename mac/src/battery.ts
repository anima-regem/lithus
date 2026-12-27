import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { parseDevices, validateSerial, type AdbDevice, type AppSharingRunner } from "./appSharing.js";

const packageName = "com.lithus.app";
const charged = ["dumpsys", "batterystats", "--charged", packageName];
const unknownPackage = /^[ \t]*Unknown package:[ \t]+com\.lithus\.app[ \t]*\r?$/m;
const dayMs = 86_400_000;
const defaultMinimum = 15 * 60_000;
const exec = promisify(execFile);
const durationUnits: Record<string, number> = { d: dayMs, h: 3_600_000, m: 60_000, s: 1000, ms: 1 };

type BatteryReading = {
  estimatedMah?: number;
  capacityMah?: number;
  timeOnBatteryMs?: number;
  timeOnExternalPowerMs?: number;
  statsResetAtMs?: number;
  uid?: string;
  startClockTime?: string;
  currentlyOnBattery?: boolean;
  minDurationMs: number;
};

type BatteryStats = BatteryReading & (
  { status: "ok"; percentOfCapacity: number; percentPer24Hours: number; meetsGoal?: boolean } |
  { status: "too_short" | "reset" | "missing_data" | "missing_app"; reason: string }
);

type BatteryResult = BatteryStats & { serial: string; measuredAt: number };
type BatterySession = {
  serial: string;
  startedAt: number;
  deviceId?: string;
  statsStartMs?: number;
  mayResetOnUnplug?: boolean;
  statsResetAtMs?: number;
  systemStarts?: number;
  uids?: number[];
  invalidatedReason?: string;
};
type BatteryState = { session: BatterySession | null; lastResult: BatteryResult | null };

export interface BatteryMonitor {
  getStatus(): Promise<BatteryState & { adbAvailable: boolean; devices: AdbDevice[] }>;
  start(serial: string): Promise<{ session: BatterySession }>;
  measure(serial?: string): Promise<{ session: BatterySession | null; result: BatteryResult }>;
  cancel(): Promise<BatteryState>;
}

export class BatteryError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 503, message: string) { super(message); }
}

function clockTime(output: string): string | undefined {
  return /^\s*Start clock time:[ \t]+(\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2})[ \t]*\r?$/m.exec(output)?.[1];
}

function systemStarts(output: string): number | undefined {
  const count = Number(/^[ \t]*System starts:[ \t]+(\d+)\b/m.exec(output)?.[1]);
  return Number.isSafeInteger(count) ? count : undefined;
}

function number(value: string | undefined): number | undefined {
  if (value === undefined || !/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function realtime(output: string, label: string): number | undefined {
  const duration = new RegExp(`^[ \\t]*${label}:[ \\t]+([^\\r\\n]*?)(?:[ \\t]+\\([^\\r\\n()]*\\))?[ \\t]+realtime\\b`, "m")
    .exec(output)?.[1].trim();
  if (!duration || !/^(?:\d+(?:ms|[dhms])(?:[ \t]+|$))+$/.test(duration)) return undefined;
  const ms = [...duration.matchAll(/(\d+)(ms|[dhms])/g)]
    .reduce((sum, [, amount, unit]) => sum + Number(amount) * durationUnits[unit], 0);
  return Number.isSafeInteger(ms) ? ms : undefined;
}

export function parseBatteryStats(output: string, {
  appInstalled, uid, uids = uid === undefined ? [] : [uid], statsStartMs, baselineStatsStartMs,
  mayResetOnUnplug = false, minDurationMs = defaultMinimum, statsResetAtMs, invalidatedReason, continuityMissing,
}: {
  appInstalled?: boolean;
  uid?: number;
  uids?: number[];
  statsStartMs?: number;
  baselineStatsStartMs?: number;
  mayResetOnUnplug?: boolean;
  minDurationMs?: number;
  statsResetAtMs?: number;
  invalidatedReason?: string;
  continuityMissing?: string;
} = {}): BatteryStats {
  const timeOnBatteryMs = realtime(output, "Time on battery");
  const totalRuntimeMs = realtime(output, "Total run time");
  const timeOnExternalPowerMs = totalRuntimeMs !== undefined && timeOnBatteryMs !== undefined && totalRuntimeMs >= timeOnBatteryMs
    ? totalRuntimeMs - timeOnBatteryMs : undefined;
  const startClockTime = clockTime(output);
  const onBattery = /\bcurrently on battery:[ \t]+(true|false)\b/m.exec(output)?.[1];

  let capacityMah: number | undefined;
  const consumers = new Map(uids.map((uid) => [uid.toString(), uid]));
  for (const uid of uids) {
    if (uid >= 10_000) {
      const appId = uid % 100_000;
      consumers.set(`u${Math.floor(uid / 100_000)}${appId >= 10_000 ? `a${appId - 10_000}` : `s${appId}`}`, uid);
    }
  }
  const estimates = new Map<number, { label: string; mah?: number }>();
  let powerIndent: number | undefined;
  for (const line of output.split(/\r?\n/)) {
    const content = line.trim();
    if (content === "Estimated power use (mAh):") {
      powerIndent = line.length - line.trimStart().length;
    } else if (powerIndent !== undefined) {
      const capacity = /^Capacity:[ \t]+([^,\s]+)/.exec(content);
      const consumer = /^Uid[ \t]+(\w+):[ \t]+([^,\s(]+)/i.exec(content);
      const indent = line.length - line.trimStart().length;
      if (!content || indent < powerIndent || (indent === powerIndent && !capacity && !consumer)) break;
      if (capacity) capacityMah = number(capacity[1]);
      if (consumer) {
        const uid = consumers.get(consumer[1]);
        if (uid !== undefined) estimates.set(uid, { label: consumer[1], mah: number(consumer[2]) });
      }
    }
  }

  const values = [...estimates.values()];
  const estimatedMah = values.length && values.every(({ mah }) => mah !== undefined && mah >= 0)
    ? values.reduce((sum, { mah }) => sum + (mah ?? 0), 0) : undefined;
  const raw = { estimatedMah, capacityMah, timeOnBatteryMs,
    ...(timeOnExternalPowerMs === undefined ? {} : { timeOnExternalPowerMs }),
    uid: uids.map((uid) => estimates.get(uid)?.label ?? uid.toString()).join(", ") || undefined, startClockTime, minDurationMs,
    currentlyOnBattery: onBattery === undefined ? undefined : onBattery === "true" };
  if (appInstalled === false || (appInstalled === undefined && unknownPackage.test(output))) {
    return { ...raw, status: "missing_app", reason: "Lithus is not installed on this Android device." };
  }
  if (invalidatedReason) return { ...raw, status: "reset", reason: invalidatedReason };
  if (timeOnBatteryMs === 0 || (baselineStatsStartMs !== undefined && statsStartMs !== undefined &&
      (statsStartMs < baselineStatsStartMs || (!mayResetOnUnplug && statsStartMs > baselineStatsStartMs)))) {
    return { ...raw, status: "reset", reason: timeOnBatteryMs === 0
      ? "Android recorded no time on battery. Unplug the phone before reading again."
      : "Android’s battery stats start time changed during the measurement. Cancel and start a new measurement." };
  }
  if (timeOnBatteryMs !== undefined && timeOnBatteryMs < minDurationMs) {
    return { ...raw, status: "too_short", reason: "Keep using the phone unplugged before reading again." };
  }
  if (continuityMissing) return { ...raw, status: "missing_data", reason: continuityMissing };
  if (timeOnBatteryMs !== undefined && capacityMah !== undefined && capacityMah > 0 &&
      estimatedMah !== undefined && estimatedMah >= 0) {
    const percentOfCapacity = (estimatedMah / capacityMah) * 100;
    const percentPer24Hours = percentOfCapacity * (dayMs / timeOnBatteryMs);
    if (Number.isFinite(percentPer24Hours)) {
      return { ...raw, status: "ok", percentOfCapacity, percentPer24Hours,
        ...(statsResetAtMs === undefined ? { meetsGoal: percentPer24Hours <= 0.5 } : { statsResetAtMs }) };
    }
  }
  return { ...raw, status: "missing_data", reason: "Android did not report all the figures needed for a Lithus estimate." };
}

export function createBatteryMonitor({
  configDir,
  runner = { execFile: async (file, args) => (await exec(file, args, { timeout: 12_000, maxBuffer: 4 * 1024 * 1024 })).stdout },
  minDurationMs = defaultMinimum,
  now = Date.now,
}: {
  configDir: string;
  runner?: Pick<AppSharingRunner, "execFile">;
  minDurationMs?: number;
  now?: () => number;
}): BatteryMonitor {
  const file = join(configDir, "battery-measurement.json");
  let busy = false;

  async function load(): Promise<BatteryState> {
    try {
      const state = JSON.parse(await readFile(file, "utf8")) as BatteryState;
      if (state.lastResult?.status === "ok" && state.lastResult.statsResetAtMs !== undefined) {
        delete state.lastResult.meetsGoal;
      }
      return state;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return { session: null, lastResult: null };
    }
  }

  async function save(state: BatteryState): Promise<void> {
    await mkdir(configDir, { recursive: true, mode: 0o700 });
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(state, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      await rename(temporary, file);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }

  async function mutate<T>(action: (state: BatteryState) => Promise<T>): Promise<T> {
    if (busy) throw new BatteryError(409, "A battery request is already running.");
    busy = true;
    try {
      return await action(await load());
    } finally {
      busy = false;
    }
  }

  async function adb(args: string[], message: string): Promise<string> {
    try {
      return await runner.execFile("adb", args);
    } catch {
      throw new BatteryError(503, message);
    }
  }

  const list = async () => parseDevices(await adb(["devices", "-l"], "ADB could not check connected phones."));
  const shell = (serial: string, args: string[]) => adb(["-s", serial, "shell", ...args],
    "ADB could not read phone battery stats. Reconnect the phone and authorize Android debugging.");
  async function app(serial: string) {
    const args = ["pm", "list", "packages", "-U"];
    async function packages(user: string[]) {
      const output = (await shell(serial, [...args, ...user, packageName])).trim();
      if (output && !output.startsWith("package:")) {
        throw new BatteryError(503, "ADB could not check whether Lithus is installed.");
      }
      const lines = [...output.matchAll(/^package:com\.lithus\.app(?=[ \t\r\n]|$)([^\r\n]*)/gm)];
      const uids = lines.flatMap(([, suffix]) => /\buid:(\d+(?:,\d+)*)\b/.exec(suffix)?.[1].split(",").map(Number) ?? []);
      return { appInstalled: lines.length > 0, uids: [...new Set(uids)] };
    }
    try {
      return await packages(["--user", "all"]);
    } catch {
      return packages([]);
    }
  }

  async function readStats(serial: string, uids: number[]) {
    const output = await shell(serial, charged);
    // The filter resolves the package in the shell user's profile, but the power table covers all UIDs.
    if (unknownPackage.test(output) && uids.some((uid) => uid >= 100_000)) {
      return shell(serial, charged.slice(0, -1));
    }
    return output;
  }

  async function readStatsStart(serial: string): Promise<number | undefined> {
    // Read the live epoch timestamp without sending retained battery history over ADB.
    const output = await shell(serial, [
      "{ dumpsys batterystats -c --charged || printf '\\nLITHUS_CHECKIN_FAILED\\n'; }" +
        " | sed -n -e '/^[0-9][0-9]*,0,l,bt,/p' -e '/^LITHUS_CHECKIN_FAILED$/p'",
    ]);
    if (/^LITHUS_CHECKIN_FAILED\r?$/m.test(output)) {
      throw new BatteryError(503, "Android could not read the battery summary. Reconnect the phone and try again.");
    }
    const start = Number(/^\d+,0,l,bt,(?:\d+,){5}(\d+)(?:,|\r?$)/m.exec(output)?.[1]);
    return Number.isSafeInteger(start) && start > 0 ? start : undefined;
  }

  async function isFirstUnplug(serial: string, baselineMs: number, resetMs: number): Promise<boolean> {
    // An automatic reset also clears batterystats history. The events buffer is independent.
    if (!Number.isSafeInteger(baselineMs)) return false;
    const script = `
      /^ *[0-9]+[.][0-9]+ / {
        ms = $1 * 1000
        if (!seen++) covered = (ms <= baseline)
        if (ms < previous) unreliable = 1
        previous = ms
        if (ms < baseline || ms >= reset + 1 || $0 !~ /^ *[0-9.]+ +[0-9]+ +[0-9]+ +[A-Z] +battery_status[[:space:]]*:/) next
        sub(/^.* battery_status[[:space:]]*:[[:space:]]*/, "")
        if ($0 !~ /^\\[[0-9]+,[0-9]+,[01],[0-9]+,/) { unreliable = 1; next }
        split($0, state, ",")
        if (state[4] == 0) unplugged = 1
        else if (unplugged) replugged = 1
      }
      /^LITHUS_EVENTS_FAILED$/ { unreliable = 1 }
      END { if (covered && unplugged && !replugged && !unreliable) print "first-unplug" }
    `;
    try {
      const summary = await shell(serial, [
        "{ logcat -b events -d -v threadtime -v epoch -v usec || printf '\\nLITHUS_EVENTS_FAILED\\n'; }" +
          ` | awk -v baseline=${baselineMs} -v reset=${resetMs} '${script}'`,
      ]);
      return summary.trim() === "first-unplug";
    } catch {
      return false;
    }
  }

  return {
    async getStatus() {
      const state = await load();
      try {
        await runner.execFile("adb", ["version"]);
      } catch {
        return { ...state, adbAvailable: false, devices: [] };
      }
      return { ...state, adbAvailable: true, devices: await list() };
    },
    start(serial) {
      return mutate(async (state) => {
        validateSerial(serial);
        if (state.session) throw new BatteryError(409, "Cancel the active measurement before starting another.");
        if (!(await list()).some((device) => device.serial === serial && device.state === "device")) {
          throw new BatteryError(404, "Choose a connected Android device that has authorized debugging.");
        }
        const options = await app(serial);
        if (!options.appInstalled) throw new BatteryError(404, "Lithus is not installed on this Android device.");
        const deviceId = (await shell(serial, ["getprop", "ro.serialno"])).trim() || undefined;
        const reset = await shell(serial, ["dumpsys", "batterystats", "--reset"]);
        if (!/^[ \t]*Battery stats reset\.[ \t]*\r?$/m.test(reset)) throw new BatteryError(503, "Android did not confirm the battery stats reset.");
        const startedAt = now();
        const output = await readStats(serial, options.uids);
        const baseline = parseBatteryStats(output);
        const statsStartMs = await readStatsStart(serial);
        const session = { serial, startedAt, deviceId, statsStartMs, systemStarts: systemStarts(output), uids: options.uids,
          mayResetOnUnplug: baseline.currentlyOnBattery === false && baseline.timeOnBatteryMs === 0 };
        await save({ session, lastResult: null });
        return { session };
      });
    },
    measure(requestedSerial) {
      return mutate(async ({ session }) => {
        if (!session) throw new BatteryError(409, "Start a battery measurement first.");
        const serial = requestedSerial ?? session.serial;
        validateSerial(serial);
        if (session.deviceId) {
          if ((await shell(serial, ["getprop", "ro.serialno"])).trim() !== session.deviceId) {
            throw new BatteryError(409, "Reconnect the same Android device you started measuring.");
          }
        } else if (serial !== session.serial) {
          throw new BatteryError(409, "Reconnect the Android device using the original debugging connection.");
        }
        const options = await app(serial);
        const output = await readStats(serial, options.uids);
        const statsStartMs = options.appInstalled ? await readStatsStart(serial) : undefined;
        const starts = systemStarts(output);
        const baselineStatsStartMs = session.statsResetAtMs ?? session.statsStartMs;
        const rebooted = starts !== undefined && session.systemStarts !== undefined &&
          (starts > session.systemStarts || (starts !== session.systemStarts && statsStartMs === baselineStatsStartMs));
        const changedUids = session.uids?.length && options.uids.length &&
          (session.uids.length !== options.uids.length || session.uids.some((uid) => !options.uids.includes(uid)));
        const invalidatedReason = session.invalidatedReason ?? (rebooted
          ? "Android restarted during this measurement. Earlier battery use may be missing. Cancel and start a new measurement."
          : changedUids || !options.appInstalled
            ? "Lithus was removed or its Android UID changed. This reading cannot include usage from the previous install. Cancel and start a new measurement."
            : undefined);
        const rebased = !invalidatedReason && session.mayResetOnUnplug && baselineStatsStartMs !== undefined &&
          statsStartMs !== undefined && statsStartMs > baselineStatsStartMs;
        const firstUnplug = rebased && await isFirstUnplug(serial, baselineStatsStartMs, statsStartMs);
        const statsResetAtMs = rebased && !firstUnplug ? statsStartMs : session.statsResetAtMs;
        const continuityMissing = session.statsStartMs === undefined || session.systemStarts === undefined || !session.uids?.length
          ? "The start of this measurement could not be verified. Cancel and start a new measurement."
          : statsStartMs === undefined || starts === undefined || !options.uids.length
            ? "Android did not report enough information to verify that this reading covers the measurement. Try reading again."
            : undefined;
        const result = { ...parseBatteryStats(output, { ...options, statsStartMs,
          mayResetOnUnplug: session.mayResetOnUnplug, minDurationMs, statsResetAtMs,
          invalidatedReason, continuityMissing, baselineStatsStartMs }), serial, measuredAt: now() };
        const active = { ...session, ...(invalidatedReason ? { invalidatedReason } : {}) };
        if (!invalidatedReason && result.status !== "reset" && !continuityMissing && result.timeOnBatteryMs) {
          if (rebased) {
            active.statsStartMs = statsStartMs;
            active.systemStarts = starts;
            if (statsResetAtMs !== undefined) active.statsResetAtMs = statsResetAtMs;
          }
          active.mayResetOnUnplug = false;
        }
        await save({ session: active, lastResult: result });
        return { session: active, result };
      });
    },
    cancel() {
      return mutate(async ({ lastResult }) => {
        const state = { session: null, lastResult };
        await save(state);
        return state;
      });
    },
  };
}
