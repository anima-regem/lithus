import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir, networkInterfaces } from "node:os";
import { join } from "node:path";
import { decodeBase64 } from "./crypto.js";

export interface Settings {
  autoCopyOtp: boolean;
  soundEnabled: boolean;
  autoSendClipboard: boolean;
  mutedApps: string[];
}

export interface Config extends Settings {
  port: number;
  key: string;
}

export function regenerateKey(): string {
  return randomBytes(32).toString("base64url");
}

export function defaultConfigDir(): string {
  return process.env.LITHUS_CONFIG_DIR || join(homedir(), ".lithus");
}

export function saveConfig(config: Config, dir = defaultConfigDir()): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temporary = join(dir, `config-${randomBytes(8).toString("hex")}.tmp`);
  writeFileSync(temporary, JSON.stringify(config, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  renameSync(temporary, join(dir, "config.json"));
}

export function loadConfig(dir = defaultConfigDir()): Config {
  let data: Partial<Config> = {};
  try {
    const saved: unknown = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) {
      throw new Error("Lithus configuration must be a JSON object");
    }
    data = saved;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const validKey = decodeBase64(data.key, 32, "base64url") !== undefined;
  const config: Config = {
    port: typeof data.port === "number" && Number.isInteger(data.port) &&
      data.port > 0 && data.port <= 65535 ? data.port : 8765,
    key: validKey ? data.key! : regenerateKey(),
    autoCopyOtp: typeof data.autoCopyOtp === "boolean" ? data.autoCopyOtp : true,
    soundEnabled: typeof data.soundEnabled === "boolean" ? data.soundEnabled : true,
    autoSendClipboard: typeof data.autoSendClipboard === "boolean" ? data.autoSendClipboard : true,
    mutedApps: Array.isArray(data.mutedApps)
      ? data.mutedApps.filter((app): app is string => typeof app === "string") : [],
  };
  if (!validKey || Object.hasOwn(data, "token")) saveConfig(config, dir);
  return config;
}

export function getLanIp(): string {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (!address.internal && address.family === "IPv4") return address.address;
    }
  }
  return "127.0.0.1";
}
