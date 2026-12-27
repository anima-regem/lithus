import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeBase64 } from "./crypto.js";

const maxIconBytes = 24 * 1024;
const maxCacheEntries = 500;
const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");
const pngIhdr = Buffer.from("0000000d49484452", "hex");
const maxIconDimension = 256;

const bubble = '<path d="M5 6h14v10H10l-4 3v-3H5z"/>';
const handset = '<path d="M6 5l3-1 2 5-2 1c1 2 3 4 5 5l1-2 5 2-1 3c0 4-6 2-10-2S3 5 6 5z"/>';
const builtIns = new Map<string, [string, string]>([
  ["com.whatsapp", ["#168344", '<path d="M5 19l1-3a8 8 0 1 1 3 3z" fill="none" stroke="white" stroke-width="1.5"/><path d="M9 8l2 2-1 1 3 3 1-1 2 1c0 3-4 2-6 0S7 8 9 8z"/>']],
  ["com.whatsapp.w4b", ["#168344", bubble + '<path d="M9 9h3a1.5 1.5 0 0 1 0 3H9h4a1.5 1.5 0 0 1 0 3H9z" fill="none" stroke="#168344"/>']],
  ["com.google.android.apps.messaging", ["#1763d0", bubble]],
  ["com.android.messaging", ["#1763d0", bubble]],
  ["com.samsung.android.messaging", ["#3479d7", bubble]],
  ["org.thoughtcrime.securesms", ["#3a63db", '<path d="M5 19l1-4a7 7 0 1 1 3 3z" fill="none" stroke="white" stroke-width="2" stroke-dasharray="2 1"/>']],
  ["org.telegram.messenger", ["#187ba8", '<path d="M4 11l16-6-3 14-5-4-3 2 1-5 6-4-8 5z"/>']],
  ["com.Slack", ["#4a154b", '<path d="M9 5v8m6-2v8M5 15h8m-2-6h8" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round"/>']],
  ["com.facebook.orca", ["#0866ff", bubble + '<path d="M7 13l4-4 3 2 3-2-3 4-3-2z" fill="#0866ff"/>']],
  ["com.discord", ["#5057cf", '<path d="M7 7l3-1 1 2h2l1-2 3 1 3 9-4 2-1-2H9l-1 2-4-2z"/><circle cx="9" cy="12" r="1.2" fill="#5057cf"/><circle cx="15" cy="12" r="1.2" fill="#5057cf"/>']],
  ["com.microsoft.teams", ["#5558ad", '<circle cx="16" cy="7" r="2"/><path d="M13 10h6v4a3 3 0 0 1-6 0zM5 9h9v9H5z"/><path d="M7 11h5v1h-2v4H9v-4H7z" fill="#5558ad"/>']],
  ["com.google.android.gm", ["#b53931", '<path d="M5 17V7l7 5 7-5v10" fill="none" stroke="white" stroke-width="2.5" stroke-linejoin="round"/>']],
  ["com.google.android.dialer", ["#1763d0", handset]],
  ["com.android.dialer", ["#1763d0", handset]],
  ["com.android.phone", ["#1763d0", handset]],
  ["com.samsung.android.dialer", ["#168344", handset]],
  ["com.instagram.android", ["#ad2866", '<rect x="5" y="5" width="14" height="14" rx="4" fill="none" stroke="white" stroke-width="1.8"/><circle cx="12" cy="12" r="3" fill="none" stroke="white" stroke-width="1.8"/><circle cx="16" cy="8" r="1"/>']],
  ["lithus.test", ["#3b465e", '<path d="M9 4h6v2h-1v5l5 7c1 2-1 2-2 2H7c-1 0-3 0-2-2l5-7V6H9zm1 10-3 4h10l-3-4z" fill-rule="evenodd"/>']],
]);

export function validIconPackage(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 255;
}

function isPng(data: Buffer): boolean {
  if (data.length < 24 || data.length > maxIconBytes ||
      !data.subarray(0, 8).equals(pngSignature) || !data.subarray(8, 16).equals(pngIhdr)) return false;
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  return width >= 1 && width <= maxIconDimension && height >= 1 && height <= maxIconDimension;
}

function svg(color: string, glyph: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="white"><rect width="24" height="24" rx="5" fill="${color}"/>${glyph}</svg>`;
}

function fallback(packageName: string, appName?: string): string {
  const builtIn = builtIns.get(packageName);
  if (builtIn) return svg(...builtIn);
  const name = appName?.trim() || packageName.split(".").filter(Boolean).at(-1) || packageName;
  const initials = Array.from(name.match(/[\p{L}\p{N}]/u)?.[0]?.toUpperCase() ?? "?").slice(0, 2).join("");
  const hue = createHash("sha256").update(packageName).digest().readUInt16BE() % 360;
  return svg(`hsl(${hue}, 48%, 37%)`,
    `<text x="12" y="12.5" dominant-baseline="central" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="bold">${initials}</text>`);
}

export function createIconStore(configDir: string) {
  const dir = join(configDir, "icons");
  const cache = new Map<string, Buffer>();
  const file = (packageName: string) => join(dir, createHash("sha256").update(packageName, "utf16le").digest("hex") + ".png");
  function remember(packageName: string, png: Buffer): void {
    cache.delete(packageName);
    cache.set(packageName, png);
    if (cache.size > maxCacheEntries) cache.delete(cache.keys().next().value!);
  }
  return {
    save(packageName: unknown, mime: unknown, data: unknown): boolean {
      if (!validIconPackage(packageName) || mime !== "image/png" ||
          typeof data !== "string" || data.length > Math.ceil(maxIconBytes / 3) * 4) return false;
      const png = decodeBase64(data);
      if (!png || !isPng(png)) return false;
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const temporary = join(dir, randomBytes(16).toString("hex") + ".tmp");
      try {
        writeFileSync(temporary, png, { mode: 0o600, flag: "wx" });
        renameSync(temporary, file(packageName));
      } finally {
        rmSync(temporary, { force: true });
      }
      remember(packageName, png);
      return true;
    },
    resolve(packageName: string, appName?: string): { mime: string; body: Buffer | string } {
      let png = cache.get(packageName);
      if (!png) {
        try {
          const saved = readFileSync(file(packageName));
          if (isPng(saved)) png = saved;
        } catch {
          // A missing or unreadable cached icon does not block the fallback.
        }
      }
      if (png) {
        remember(packageName, png);
        return { mime: "image/png", body: png };
      }
      return { mime: "image/svg+xml; charset=utf-8", body: fallback(packageName, appName) };
    },
  };
}
