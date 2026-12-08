import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** Keeps a secret so it can be read back only with the server's key, and only where it was put. */
export interface Sealer {
  /** `context` is `<lab>/<kind>`; a sealed value opens only with the context it was sealed with. */
  seal(text: string, context: string): string;
  open(sealed: string, context: string): string;
}

const PREFIX = "v1.";

/**
 * A sealer from `COMMONS_SECRET_KEY` (32 bytes, base64), or null when the key is missing or isn't
 * that. AES-256-GCM, with the context bound as additional data. Format: `v1.` and the base64url of
 * the 12-byte iv, the 16-byte tag, and the body.
 */
export function sealer(env: Record<string, string | undefined>): Sealer | null {
  const text = env.COMMONS_SECRET_KEY;
  if (!text) return null;
  const key = Buffer.from(text, "base64");
  if (key.length !== 32) return null;
  return {
    seal(plain, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(context, "utf8"));
      const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
      return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
    },
    open(sealed, context) {
      if (!sealed.startsWith(PREFIX)) throw new Error("This isn't a sealed value.");
      const raw = Buffer.from(sealed.slice(PREFIX.length), "base64url");
      if (raw.length < 28) throw new Error("This isn't a sealed value.");
      const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
      decipher.setAAD(Buffer.from(context, "utf8"));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
    },
  };
}
