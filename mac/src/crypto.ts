import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function decodeBase64(value: unknown, length?: number, encoding: "base64" | "base64url" = "base64"): Buffer | undefined {
  if (typeof value !== "string") return;
  const bytes = Buffer.from(value, encoding);
  if ((length === undefined || bytes.length === length) && bytes.toString(encoding) === value) return bytes;
}

export function validProof(key: Buffer, nonce: Buffer, proof: unknown): boolean {
  const received = decodeBase64(proof, 32);
  return received !== undefined && timingSafeEqual(received, createHmac("sha256", key).update(nonce).digest());
}

export function seal(key: Buffer, plaintext: object, aad: string): { iv: string; ct: string } {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(plaintext), "utf8"), cipher.final(), cipher.getAuthTag()]);
  return { iv: iv.toString("base64"), ct: ciphertext.toString("base64") };
}

export function open(key: Buffer, iv: unknown, ct: unknown, aad: string): unknown {
  const nonce = decodeBase64(iv, 12);
  const bytes = decodeBase64(ct);
  if (!nonce || !bytes || bytes.length < 16) throw new Error("Invalid encrypted payload");
  const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(bytes.subarray(-16));
  const plaintext = Buffer.concat([decipher.update(bytes.subarray(0, -16)), decipher.final()]);
  return JSON.parse(plaintext.toString("utf8"));
}
