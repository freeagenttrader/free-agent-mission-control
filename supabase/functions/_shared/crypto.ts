// AES-256-GCM credential encryption + constant-time compare + hashing.
// Uses WebCrypto only — works in Deno edge functions with zero dependencies.
// CREDENTIALS_ENCRYPTION_KEY must be a 64-char hex string (32 bytes).

const te = new TextEncoder();
const td = new TextDecoder();

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function b64encode(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function b64decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getKey(): Promise<CryptoKey> {
  const hex = Deno.env.get("CREDENTIALS_ENCRYPTION_KEY");
  if (!hex || hex.length !== 64) throw new Error("CREDENTIALS_ENCRYPTION_KEY missing or not 32 bytes hex");
  return crypto.subtle.importKey("raw", hexToBytes(hex), "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Encrypt any JSON-serializable payload → base64(iv || ciphertext). */
export async function encryptJson(payload: unknown): Promise<string> {
  const key = await getKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, te.encode(JSON.stringify(payload)));
  const joined = new Uint8Array(iv.length + ct.byteLength);
  joined.set(iv, 0);
  joined.set(new Uint8Array(ct), iv.length);
  return b64encode(joined);
}

export async function decryptJson<T = Record<string, string>>(ciphertext: string): Promise<T> {
  const key = await getKey();
  const joined = b64decode(ciphertext);
  const iv = joined.slice(0, 12);
  const ct = joined.slice(12);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return JSON.parse(td.decode(pt)) as T;
}

/** Constant-time string comparison — webhook secrets must never leak timing. */
export function constantTimeEqual(a: string, b: string): boolean {
  const ab = te.encode(a);
  const bb = te.encode(b);
  if (ab.length !== bb.length) {
    // still burn comparable time
    let x = 0;
    for (let i = 0; i < Math.max(ab.length, bb.length); i++) x |= (ab[i % ab.length] ?? 0) ^ (bb[i % bb.length] ?? 1);
    return false;
  }
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", te.encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Redact obvious secrets from objects before logging. */
export function redact<T>(obj: T): T {
  const SECRET_KEYS = /key|secret|token|password|auth|credential/i;
  if (obj && typeof obj === "object") {
    const out: Record<string, unknown> = Array.isArray(obj) ? {} : {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? "[redacted]" : (typeof v === "object" && v !== null ? redact(v) : v);
    }
    return out as T;
  }
  return obj;
}
