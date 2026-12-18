// 發票相關API(開立/作廢/折讓/作廢折讓)的身分驗證：
// 1) 瀏覽器端(ERP後台、POS)：body 帶登入時簽發的 session 憑證(與 erp-auth.js 同一套簽章)，並確認帳號仍啟用；
// 2) 伺服器內部(官網付款成功通知→開票)：header 帶 x-internal-key(由service role金鑰衍生，瀏覽器拿不到)。
// 兩者都沒有就拒絕，避免任何人知道發票號碼就能亂作廢/亂開票。
import crypto from "crypto";

const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

function signingKey() {
  return crypto.createHash("sha256").update("erp-session|" + SERVICE_KEY).digest();
}
export function verifySession(token) {
  if (typeof token !== "string" || token.indexOf(".") < 0) return null;
  const [body, sig] = token.split(".");
  const expect = crypto.createHmac("sha256", signingKey()).update(body).digest("base64url");
  const a = Buffer.from(sig || ""), b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const obj = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (obj.p !== "session" || !obj.exp || Date.now() > obj.exp) return null;
    return obj;
  } catch (e) { return null; }
}

export function internalKey() {
  return crypto.createHash("sha256").update("einvoice-internal|" + SERVICE_KEY).digest("hex");
}

// 通過回傳 true；沒通過已經回應 401，呼叫端直接 return
export async function requireInvoiceAuth(req, res) {
  if (!SERVICE_KEY) { res.status(500).json({ error: "伺服器尚未設定SUPABASE_SERVICE_ROLE_KEY，無法驗證身分" }); return false; }
  const ik = req.headers && req.headers["x-internal-key"];
  if (ik && typeof ik === "string") {
    const a = Buffer.from(ik), b = Buffer.from(internalKey());
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  const sess = verifySession((req.body || {}).session);
  if (!sess) { res.status(401).json({ error: "登入已逾時或未登入，請重新整理頁面並重新登入後再試" }); return false; }
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/pos_users?id=eq.${encodeURIComponent(sess.uid)}&select=active`, {
      headers: { apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY },
    });
    const rows = r.ok ? await r.json() : [];
    if (!rows[0] || !rows[0].active) { res.status(401).json({ error: "帳號已停用，請重新登入" }); return false; }
  } catch (e) { res.status(401).json({ error: "無法確認登入身分，請稍後再試" }); return false; }
  return true;
}
