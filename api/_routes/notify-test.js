// 「寄測試信」：ERP 通知設定頁的按鈕呼叫。依該類型目前「已儲存」的收件人寄一封測試信。
// body: { session, type }  type 目前支援 invoice_error
import { requireInvoiceAuth } from "../_authGuard.js";
import { sendNotify, ERP_URL } from "../_notify.js";
import { EVENT_META, buildOrderMail, sendTestOrderMail, SAMPLE_ORDER, isEmail } from "../_customerMail.js";

const LABELS = { invoice_error: "發票異常" };

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-internal-key");
  if (req.method === "OPTIONS") { res.status(200).end(); return; }
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  if (!(await requireInvoiceAuth(req, res))) return;
  const type = String(req.body?.type || "");
  // 顧客訂單確認信：preview=true 只回傳 HTML 供預覽；否則寄範例訂單的測試信到 to（用編輯中、尚未儲存的標題與內容）
  if (EVENT_META[type]) {
    const ev = { subject: String(req.body?.subject || "").slice(0, 80), template: String(req.body?.template || "").slice(0, 2000) };
    if (req.body?.preview) {
      const mail = await buildOrderMail({ ...SAMPLE_ORDER, tracking_no: "1234567890", refund_amount: 2430 }, ev, type);
      res.status(200).json({ success: true, subject: mail.subject, html: mail.html });
      return;
    }
    const to = String(req.body?.to || "").trim();
    if (!isEmail(to)) { res.status(400).json({ success: false, error: "請輸入有效的 Email" }); return; }
    const r = await sendTestOrderMail(to, ev, type);
    res.status(200).json(r.sent ? { success: true, to: [to] } : { success: false, error: r.error, to: [to] });
    return;
  }
  if (!LABELS[type]) { res.status(400).json({ error: "不支援的通知類型" }); return; }
  const r = await sendNotify(type, `【測試】TATA ERP ${LABELS[type]}通知`, {
    title: "這是一封測試通知信",
    intro: "收到這封信，代表此類型的通知收件人設定正確。",
    rows: [["通知類型", LABELS[type]], ["寄送時間", new Date().toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false })], ["寄件網域", "mail.tata-style.com"]],
    actionLabel: "前往 ERP",
    actionUrl: ERP_URL,
  });
  if (!r.sent) { res.status(200).json({ success: false, error: r.error, to: r.to }); return; }
  res.status(200).json({ success: true, to: r.to });
}
