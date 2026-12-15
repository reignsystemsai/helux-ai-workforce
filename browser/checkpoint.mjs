import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { BrowserError } from "./browser.mjs";

export const checkpointLimit = 100_000;
const prefix = "helix-browser-checkpoint-v1";

export function checkpointCodec(secret) {
  const key = createHash("sha256").update(prefix + "\0").update(secret).digest();
  const aad = jobId => Buffer.from(prefix + ":" + jobId);
  return {
    seal(jobId, state) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(aad(jobId));
      const data = Buffer.concat([cipher.update(JSON.stringify(state), "utf8"), cipher.final()]);
      const encoded = Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
      if (encoded.length > checkpointLimit) throw new BrowserError("The paused browser draft exceeded its recovery limit.", 422);
      return encoded;
    },
    open(jobId, encoded) {
      if (typeof encoded !== "string" || !/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length > checkpointLimit) {
        throw new BrowserError("This browser job has no recoverable checkpoint.", 410);
      }
      try {
        const data = Buffer.from(encoded, "base64url");
        const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
        decipher.setAAD(aad(jobId));
        decipher.setAuthTag(data.subarray(12, 28));
        const state = JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]));
        if (state.version !== 1) throw new Error("Unknown checkpoint version");
        return state;
      } catch {
        throw new BrowserError("The browser checkpoint could not be verified.", 410);
      }
    },
  };
}
