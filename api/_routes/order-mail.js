// ERP 後台：訂單狀態改變時，通知顧客（寄到訂單上的 Email）。body: { session, orderId, event, trackingNo }
import { requireInvoiceAuth } from "../_authGuard.js";
import { sendOrderEventMail } from "../_customerMail.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-internal-key");
  if (req.method === "OPTIONS") { res.status(200).end(); return; }
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  if (!(await requireInvoiceAuth(req, res))) return;
  const orderId = String(req.body?.orderId || "");
  const event = String(req.body?.event || "");
  if (!orderId || !event) { res.status(400).json({ error: "缺少參數" }); return; }
  const r = await sendOrderEventMail(orderId, event, req.body?.trackingNo, req.body?.refundAmount);
  res.status(200).json({ success: !!r.sent, skipped: r.skipped || null, error: r.error || null });
}
