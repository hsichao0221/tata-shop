// 取消訂閱連結的簽章：用伺服器端既有的密鑰對「小寫 Email」做 HMAC，不用另外存表、也無法被別人偽造別人的連結。
import crypto from "node:crypto";

function secret() { return process.env.SUPABASE_SERVICE_ROLE_KEY || ""; }

export function unsubToken(email) {
  const key = secret();
  if (!key) return "";
  return crypto.createHmac("sha256", key).update("unsub:" + String(email || "").trim().toLowerCase()).digest("hex").slice(0, 32);
}

export function verifyUnsubToken(email, token) {
  const good = unsubToken(email);
  const t = String(token || "");
  if (!good || good.length !== t.length) return false;
  return crypto.timingSafeEqual(Buffer.from(good), Buffer.from(t));
}

export function unsubUrl(base, email) {
  const e = String(email || "").trim().toLowerCase();
  return `${base}/api/unsubscribe?e=${encodeURIComponent(e)}&t=${unsubToken(e)}`;
}
