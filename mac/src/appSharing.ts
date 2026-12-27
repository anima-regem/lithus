import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { promisify } from "node:util";

export interface AdbDevice {
  serial: string;
  state: string;
  model?: string;
  transport?: string;
}

export interface AndroidApp {
  packageName: string;
  label: string;
}

interface OpenWindowOptions {
  serial: string;
  packageName?: string;
  appName?: string;
  displaySize?: string;
}

export interface AppWindow {
  id: string;
  serial: string;
  packageName?: string;
  appName: string;
  startedAt: number;
  pid: number;
}

export interface AppSharingStatus {
  adbAvailable: boolean;
  scrcpyAvailable: boolean;
  scrcpyVersion?: string;
  supportsAppWindows: boolean;
  devices: AdbDevice[];
  windows: AppWindow[];
}

export interface AppSharingController {
  getStatus(): Promise<AppSharingStatus>;
  listApps(serial: string): Promise<AndroidApp[]>;
  pairWireless(hostPort: string, code: string): Promise<string>;
  connectWireless(hostPort: string): Promise<string>;
  openWindow(options: OpenWindowOptions): Promise<AppWindow>;
  listWindows(): AppWindow[];
  onWindowsChange(listener: (windows: AppWindow[]) => void): void;
  closeWindow(id: string): void;
  closeAll(): void;
}

interface MirrorProcess {
  readonly pid?: number;
  once(event: "exit", listener: () => void): unknown;
  on(event: "error", listener: () => void): unknown;
  kill(signal: "SIGTERM"): boolean;
}

export interface AppSharingRunner {
  execFile(file: string, args: string[], input?: string): Promise<string>;
  spawn(file: string, args: string[]): MirrorProcess;
}

export class AppSharingError extends Error {
  constructor(readonly status: 400 | 404 | 503, message: string) { super(message); }
}

const exec = promisify(execFile);
const defaultRunner: AppSharingRunner = {
  execFile: async (file, args, input) => {
    const pending = exec(file, args, { timeout: 12_000 });
    if (input !== undefined) {
      const stdin = pending.child.stdin;
      stdin?.on("error", () => {});
      stdin?.end(input);
    }
    return (await pending).stdout;
  },
  spawn: (file, args) => spawn(file, args, { stdio: "ignore" }),
};

const serialPattern = /^[a-zA-Z0-9._:-]{1,128}$/;
const packagePattern = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/;
const sizePattern = /^\d{3,4}x\d{3,4}(?:\/\d{2,3})?$/;

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === "string" && pattern.exec(value)?.[0] === value;
}

function isHostPort(value: string): boolean {
  const parts = typeof value === "string" && /^(?:\[([^\]]+)\]|([a-zA-Z0-9.-]+)):(\d{1,5})$/.exec(value);
  if (parts && parts[0] === value && Number(parts[3]) >= 1 && Number(parts[3]) <= 65535) {
    const [, ipv6, host] = parts;
    if (ipv6 && !ipv6.includes("%") && isIP(ipv6) === 6) return true;
    if (host && (isIP(host) === 4 ||
        (host.length <= 253 && !/^[\d.]+$/.test(host) && host.replace(/\.$/, "").split(".").every((label) =>
          /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label))))) return true;
  }
  return false;
}

function validateHostPort(value: string): void {
  if (!isHostPort(value)) throw new AppSharingError(400, "Enter a valid host:port (use brackets for IPv6).");
}

export function validateSerial(value: string): void {
  if ((typeof value === "string" && value.length <= 128 && value.startsWith("[") && isHostPort(value)) ||
      matches(value, serialPattern)) return;
  throw new AppSharingError(400, "Invalid device serial.");
}

export function parseDevices(output: string): AdbDevice[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const match = /^(\S+)\s+(device|offline|unauthorized|recovery|rescue|sideload|bootloader|host|authorizing|connecting|detached|no permissions)(?:\s|$)/.exec(line);
    if (!match) return [];
    const [, serial, state] = match;
    const model = /\bmodel:(\S+)/.exec(line)?.[1];
    const transport = /\btransport_id:(\S+)/.exec(line)?.[1];
    return [{ serial, state, ...(model ? { model } : {}), ...(transport ? { transport } : {}) }];
  });
}

function appLabel(packageName: string): string {
  const segment = packageName.slice(packageName.lastIndexOf(".") + 1);
  const label = segment.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_+/g, " ").trim() || segment;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function parseApps(output: string, launcher: boolean): AndroidApp[] {
  const packages = new Set<string>();
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    const packageName = (launcher ? /^([^/]+)\/[\w.$]+$/.exec(line) : /^package:(\S+)$/.exec(line))?.[1];
    if (matches(packageName, packagePattern)) packages.add(packageName);
  }
  return [...packages].map((packageName) => ({ packageName, label: appLabel(packageName) }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.packageName.localeCompare(b.packageName));
}

export function createAppSharing(runner: AppSharingRunner = defaultRunner): AppSharingController {
  const active = new Map<string, { window: AppWindow; child: MirrorProcess }>();
  let listener: ((windows: AppWindow[]) => void) | undefined;
  let generation = 0;

  const listWindows = () => [...active.values()].map(({ window }) => window);
  const changed = () => listener?.(listWindows());
  const remove = (id: string) => { if (active.delete(id)) changed(); };

  async function scrcpyStatus() {
    try {
      const output = await runner.execFile("scrcpy", ["--version"]);
      const version = /^scrcpy\s+(\d+\.\d+(?:\.\d+)?(?:[-+][a-zA-Z0-9.-]+)?)(?=\s|$)/m.exec(output)?.[1];
      return { scrcpyAvailable: true, scrcpyVersion: version, supportsAppWindows: Number(version?.split(".")[0]) >= 3 };
    } catch {
      return { scrcpyAvailable: false, supportsAppWindows: false };
    }
  }

  async function adbCommand(args: string[], message: string, input?: string): Promise<string> {
    try {
      return await runner.execFile("adb", args, input);
    } catch {
      throw new AppSharingError(503, message);
    }
  }

  return {
    async getStatus() {
      const [adbAvailable, scrcpy] = await Promise.all([
        Promise.resolve().then(() => runner.execFile("adb", ["version"])).then(() => true, () => false),
        scrcpyStatus(),
      ]);
      const devices = adbAvailable ? parseDevices(await adbCommand(["devices", "-l"], "ADB could not check connected phones.")) : [];
      return { adbAvailable, ...scrcpy, devices, windows: listWindows() };
    },
    async listApps(serial) {
      validateSerial(serial);
      try {
        const output = await runner.execFile("adb", ["-s", serial, "shell", "cmd", "package", "query-activities",
          "--brief", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER"]);
        const apps = parseApps(output, true);
        if (apps.length) return apps;
      } catch {
        // Older Android versions may not support query-activities.
      }
      return parseApps(await adbCommand(["-s", serial, "shell", "pm", "list", "packages", "-3"],
        "ADB could not list apps. Check that the phone is connected and has authorized debugging."), false);
    },
    async pairWireless(hostPort, code) {
      validateHostPort(hostPort);
      if (!matches(code, /^\d{6}$/)) throw new AppSharingError(400, "Enter the six-digit pairing code.");
      const message = "ADB could not pair. Check the phone's pairing address and code.";
      const output = await adbCommand(["pair", hostPort], message, `${code}\n`);
      if (!/^(?:Enter pairing code: )?Successfully paired to /m.test(output)) throw new AppSharingError(503, message);
      return "Phone paired.";
    },
    async connectWireless(hostPort) {
      validateHostPort(hostPort);
      const message = "ADB could not connect. Check the phone's wireless debugging address.";
      const output = await adbCommand(["connect", hostPort], message);
      if (!/^(?:already )?connected to /m.test(output)) throw new AppSharingError(503, message);
      return "Phone connected.";
    },
    async openWindow({ serial, packageName, appName, displaySize }) {
      validateSerial(serial);
      if (packageName !== undefined && !matches(packageName, packagePattern)) throw new AppSharingError(400, "Invalid package name.");
      if (displaySize !== undefined && !matches(displaySize, sizePattern)) throw new AppSharingError(400, "Invalid display size.");
      if (appName !== undefined && typeof appName !== "string") throw new AppSharingError(400, "Invalid app name.");
      const startedIn = generation;
      const { scrcpyAvailable, supportsAppWindows } = await scrcpyStatus();
      if (generation !== startedIn) throw new AppSharingError(503, "App windows are closing.");
      if (!scrcpyAvailable) throw new AppSharingError(503, "Install scrcpy to open a phone window.");
      if (packageName && !supportsAppWindows) throw new AppSharingError(503, "App windows require scrcpy 3.0 or newer.");
      if (packageName) {
        const message = "Could not check the Android version. Check that the phone is connected and has authorized debugging.";
        const sdk = (await adbCommand(["-s", serial, "shell", "getprop", "ro.build.version.sdk"], message)).trim();
        if (generation !== startedIn) throw new AppSharingError(503, "App windows are closing.");
        if (!/^\d+$/.test(sdk)) throw new AppSharingError(503, message);
        if (Number(sdk) < 29) throw new AppSharingError(503, "App windows require Android 10 or newer. You can still mirror the phone screen.");
      }
      const name = appName?.trim() || (packageName ? appLabel(packageName) : "Phone screen");
      const title = `--window-title=${name}`;
      const args = packageName ?
        ["-s", serial, displaySize ? `--new-display=${displaySize}` : "--new-display",
          `--start-app=${packageName}`, title] :
        ["-s", serial, title];
      const id = randomUUID();
      try {
        const child = runner.spawn("scrcpy", args);
        child.once("exit", () => remove(id));
        child.on("error", () => remove(id));
        if (child.pid === undefined) throw new Error("scrcpy did not start");
        const window = { id, serial, packageName, appName: name, startedAt: Date.now(), pid: child.pid };
        active.set(id, { window, child });
        changed();
        return window;
      } catch {
        throw new AppSharingError(503, "Could not start scrcpy.");
      }
    },
    listWindows,
    onWindowsChange(next) { listener = next; },
    closeWindow(id) {
      const tracked = active.get(id);
      if (!tracked) throw new AppSharingError(404, "App window not found.");
      tracked.child.kill("SIGTERM");
      remove(id);
    },
    closeAll() {
      generation++;
      const children = [...active.values()];
      active.clear();
      for (const { child } of children) child.kill("SIGTERM");
      if (children.length) changed();
    },
  };
}
