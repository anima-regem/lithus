import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function loadIdentity(dir: string) {
  const path = join(dir, "identity.pem");
  let pem: Buffer;
  try {
    pem = readFileSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const temporary = mkdtempSync(join(dir, "identity-"));
    try {
      const cert = join(temporary, "cert.pem");
      const key = join(temporary, "key.pem");
      execFileSync("openssl", [
        "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "3650",
        "-subj", "/CN=Lithus", "-keyout", key, "-out", cert,
      ], { stdio: "ignore", timeout: 15_000 });
      pem = Buffer.concat([readFileSync(cert), readFileSync(key)]);
      const combined = join(temporary, "identity.pem");
      writeFileSync(combined, pem, { mode: 0o600, flag: "wx" });
      renameSync(combined, path);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }
  const cert = new X509Certificate(pem);
  return { pem, cert: cert.toString(), pin: createHash("sha256").update(cert.raw).digest("base64url") };
}
