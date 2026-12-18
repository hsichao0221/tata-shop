// ERP 異常事件通知：員工匯出「完整未匿名」或「大量」資料時，寄信給管理員(收件人用「通知設定」)。
// - 需員工登入憑證；身分(誰操作)由伺服器依憑證查出，不信任前端傳的名字
// - 只收固定幾種事件類型，內容只含筆數／報表名稱／理由，不含任何個資
// - 同一人 1 小時內最多寄 5 封，避免被拿來洗信
import { requireInvoiceAuth, verifySession } from "../_authGuard.js";
import { sendNotify } from "../_notify.js";

const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const H = () => ({ apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY, "Content-Type": "application/json" });
const KINDS = {
  export_full: "匯出完整未匿名資料",
  export_mass: "大量匯出資料",
};

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  if (!(await requireInvoiceAuth(req, res))) return;
  try {
    const b = req.body || {};
    const sess = verifySession(b.session);
    if (!sess) { res.status(401).json({ error: "需要員工登入" }); return; }
    const kind = String(b.kind || "");
    if (!KINDS[kind]) { res.status(400).json({ error: "不支援的事件類型" }); return; }
    const uRes = await fetch(`${SUPABASE_URL}/rest/v1/pos_users?id=eq.${encodeURIComponent(sess.uid)}&select=name,email,role`, { headers: H() });
    const u = (uRes.ok ? await uRes.json() : [])[0];
    if (!u) { res.status(401).json({ error: "找不到帳號" }); return; }
    const who = `${u.name || u.email}（${u.role}）`;

    const since = new Date(Date.now() - 3600 * 1000).toISOString();
    const cRes = await fetch(`${SUPABASE_URL}/rest/v1/audit_logs?action=eq.${encodeURIComponent("安全通知")}&user_name=eq.${encodeURIComponent(u.name || u.email)}&created_at=gte.${since}&select=id`, { headers: H() });
    const recent = cRes.ok ? (await cRes.json()).length : 0;
    if (recent >= 5) { res.status(200).json({ success: true, sent: false, skipped: "rate-limited" }); return; }

    const clip = (s, n) => String(s == null ? "" : s).replace(/[\r\n]+/g, " ").slice(0, n);
    const rows = [
      ["操作人", who],
      ["事件", KINDS[kind]],
      ["報表", clip(b.report, 40) || "-"],
      ["筆數", String(Math.max(0, Number(b.rows) || 0))],
      ["日期範圍", clip(b.range, 40) || "-"],
      ["填寫的理由", clip(b.reason, 120) || "（未填）"],
    ];
    const r = await sendNotify("security", `【TATA ERP 安全通知】${KINDS[kind]}`, {
      title: `🔒 ${KINDS[kind]}`,
      intro: "這是系統自動通知。若這次操作不是你預期的，請立即到「帳號管理→操作紀錄」查看，必要時停用該帳號。",
      rows,
    });
    await fetch(`${SUPABASE_URL}/rest/v1/audit_logs`, { method: "POST", headers: H(), body: JSON.stringify({
      action: "安全通知", detail: JSON.stringify({ kind, report: clip(b.report, 40), rows: Number(b.rows) || 0, sent: r.sent, error: r.error || null }),
      user_name: u.name || u.email, user_role: u.role, created_at: new Date().toISOString() }) }).catch(() => {});
    res.status(200).json({ success: true, sent: r.sent, error: r.error || null });
  } catch (e) {
    console.error("security-alert error:", e);
    res.status(500).json({ error: "通知失敗" });
  }
}
