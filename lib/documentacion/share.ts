import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Temporary link to an original document, so the Office online viewer (which fetches the file from the internet) can
 * show Excel/Word/PowerPoint in the browser. Signed and short-lived: nothing stays published.
 */
const MINUTES = 15;
export const OFFICE = /\.(xlsx|xlsm|xls|docx|doc|pptx|ppt)$/i;

function key() {
  const k = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!k || k.length < 24) throw new Error("AUTH_SECRET no configurado");
  return k;
}
const sign = (payload: string) => createHmac("sha256", key()).update(`documento:${payload}`).digest("base64url");

export function shareToken(fileId: string, now = Date.now()) {
  const payload = `${fileId}.${Math.floor(now / 1000) + MINUTES * 60}`;
  return `${payload}.${sign(payload)}`;
}

/** The file id if the token is valid and not expired. */
export function readShareToken(token: string, now = Date.now()): string | null {
  const [fileId, exp, mac] = token.split(".");
  if (!fileId || !exp || !mac || !/^[0-9a-f-]{36}$/i.test(fileId) || !/^\d+$/.test(exp)) return null;
  const expected = Buffer.from(sign(`${fileId}.${exp}`));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return Number(exp) * 1000 > now ? fileId : null;
}
