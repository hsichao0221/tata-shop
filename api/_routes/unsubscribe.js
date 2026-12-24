// 行銷信「取消訂閱」：信裡每位收件人各有一條簽章連結。
// GET：顯示確認頁（避免收信軟體預先掃描連結就誤退訂）；POST：真的取消（也支援信件標頭 List-Unsubscribe 的一鍵退訂）。
import { verifyUnsubToken } from "../_unsubToken.js";

const SUPABASE_URL = process.env.SUPABASE_URL || "https://vsqdzntwavegnwctzzgx.supabase.co";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const maskEmail = (e) => { const i = e.indexOf("@"); return i < 2 ? "***" + e.slice(i) : e[0] + "***" + e.slice(i); };

function page(res, status, title, body) {
  res.status(status).setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>body{font-family:-apple-system,"Noto Sans TC",sans-serif;background:#faf8f5;color:#333;margin:0;padding:48px 20px;text-align:center}.c{max-width:420px;margin:0 auto;background:#fff;border-radius:12px;padding:32px 24px;box-shadow:0 2px 12px rgba(0,0,0,.06)}h1{font-size:20px;margin:0 0 12px}p{font-size:14px;line-height:1.7;color:#666}button{margin-top:16px;background:#333;color:#fff;border:0;border-radius:8px;padding:12px 28px;font-size:15px;cursor:pointer}</style></head><body><div class="c">${body}</div></body></html>`);
}

export default async function handler(req, res) {
  const q = req.query || {};
  let email = String(q.e || "").trim().toLowerCase();
  let token = String(q.t || "");
  if (req.method === "POST" && req.body && typeof req.body === "object") {
    email = String(req.body.e || email).trim().toLowerCase();
    token = String(req.body.t || token);
  }
  if (!email || !verifyUnsubToken(email, token)) {
    return page(res, 400, "連結無效", "<h1>連結無效</h1><p>這個取消訂閱連結已失效或不完整。請使用信件最下方的連結重新操作，或直接回信告訴我們。</p>");
  }
  if (req.method === "GET") {
    return page(res, 200, "取消訂閱", `<h1>取消訂閱優惠通知</h1><p>確定不再收到 TATA 的優惠通知信嗎？<br>（${esc(maskEmail(email))}）<br>訂單、出貨等交易通知不受影響。</p><form method="POST" action="/api/unsubscribe?e=${encodeURIComponent(email)}&t=${encodeURIComponent(token)}"><button type="submit">確定取消訂閱</button></form>`);
  }
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!KEY) return page(res, 500, "暫時無法處理", "<h1>暫時無法處理</h1><p>系統忙碌中，請稍後再試。</p>");
  try {
    // ilike 的 _ % \ 是萬用字元，要跳脫，避免誤傷長得像的其他信箱
    const pattern = email.replace(/[\\%_]/g, "\\$&");
    const r = await fetch(`${SUPABASE_URL}/rest/v1/pos_members?email=ilike.${encodeURIComponent(pattern)}`, {
      method: "PATCH",
      headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ email_subscribe: false }),
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return page(res, 200, "已取消訂閱", "<h1>已取消訂閱</h1><p>之後不會再寄優惠通知信給你。<br>訂單、出貨等交易通知仍會正常寄送。</p>");
  } catch (e) {
    console.error("unsubscribe error:", e);
    return page(res, 500, "暫時無法處理", "<h1>暫時無法處理</h1><p>系統忙碌中，請稍後再試，或直接回信告訴我們。</p>");
  }
}
