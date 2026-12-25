import { createHash, createHmac } from "node:crypto";
import nacl from "tweetnacl";

const KEY = process.env.REGISTRY_KEY ?? "dev-registry-key";

export const digits = (s?: string | null) => (s ?? "").toString().replace(/\D/g, "");

/** +92 300 1234567 and 0300-1234567 become 03001234567. */
export function normPhone(s?: string | null): string {
  let d = digits(s);
  if (d.startsWith("0092")) d = d.slice(2);
  if (d.startsWith("92") && d.length === 12) d = "0" + d.slice(2);
  if (d.length === 10 && d.startsWith("3")) d = "0" + d;
  return d;
}

/**
 * Keyed hash of an identifier. A plain SHA-256 of a 13-digit CNIC can be
 * brute-forced in minutes; the secret key is what makes the token safe to share.
 */
export function token(value?: string | null): string | null {
  const d = digits(value);
  if (d.length < 7) return null;
  return createHmac("sha256", KEY).update(d).digest("hex");
}

// ---- Khidmat Pass: a signed token the phone can verify with no network ----

const seed = createHash("sha256").update(KEY + ":pass").digest();
const keyPair = nacl.sign.keyPair.fromSeed(new Uint8Array(seed));
const b64u = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");

export const passPublicKey = b64u(keyPair.publicKey);

export function signPass(payload: Record<string, any>): string {
  const msg = Buffer.from(JSON.stringify(payload));
  const sig = nacl.sign.detached(new Uint8Array(msg), keyPair.secretKey);
  return b64u(msg) + "." + b64u(sig);
}

export function verifyPass(t: string): Record<string, any> | null {
  const [m, s] = (t ?? "").split(".");
  if (!m || !s) return null;
  try {
    const msg = Buffer.from(m, "base64url");
    const ok = nacl.sign.detached.verify(
      new Uint8Array(msg),
      new Uint8Array(Buffer.from(s, "base64url")),
      keyPair.publicKey,
    );
    return ok ? JSON.parse(msg.toString()) : null;
  } catch {
    return null;
  }
}

// ---- Witness signatures ----
// The API only VERIFIES. The witness's secret key lives on the witness's own machine (see /witness).

export function witnessVerify(message: string, signature: string, publicKey: string): boolean {
  try {
    return nacl.sign.detached.verify(
      new Uint8Array(Buffer.from(message)),
      new Uint8Array(Buffer.from(signature, "base64url")),
      new Uint8Array(Buffer.from(publicKey, "base64url")),
    );
  } catch {
    return false;
  }
}

export const witnessMessage = (root: string) => `khidmat-root|${root}`;
