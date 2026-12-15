// 寄給「顧客」的交易通知信（目前只有：訂單確認＝付款成功後寄出）。
// 設定沿用 ERP「訊息中心 → 通知設定」存的 erp_settings.notificationEvents.order_created：
//   { enabled, channels:["line","email"], subject, template }
// 只有 enabled===true 且 channels 含 "email" 才會寄；預設關閉（ERP 預設值 enabled:false，資料庫沒這筆也視為關閉）。
// 收件人＝訂單上的 customer_email（不要求一定是會員）。寄信用 Resend（mail.tata-style.com 已驗證）。
import { loadBrandColors } from "./_notify.js";

const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

export const DEFAULT_ORDER_TEMPLATE = "親愛的 {{顧客姓名}}，感謝您的訂購！\n訂單編號：{{訂單編號}}\n我們會盡快為您出貨。";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const money = (n) => "NT$ " + Number(n || 0).toLocaleString("en-US");
export const isEmail = (x) => typeof x === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.trim());

export const EVENT_META = {
  order_created: { title: "訂單已成立", subject: "訂單成立", template: DEFAULT_ORDER_TEMPLATE },
  order_cancelled: { title: "您的訂單已取消", subject: "訂單已取消", template: "親愛的 {{顧客姓名}}，您的訂單 {{訂單編號}} 已取消。\n如有任何疑問，歡迎與我們聯繫。" },
  refund_completed: { title: "退款已處理完成", subject: "退款已處理完成", template: "親愛的 {{顧客姓名}}，您的訂單 {{訂單編號}} 退貨退款已處理完成，退款金額 {{退款金額}}。\n實際入帳時間依您的付款方式與銀行作業而定。" },
  shipped: { title: "您的訂單已出貨", subject: "已出貨", template: "親愛的 {{顧客姓名}}，您的訂單 {{訂單編號}} 已出貨！\n物流單號：{{物流單號}}" },
};

export async function loadOrderCreatedEvent(eventKey = "order_created") {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/erp_settings?key=eq.notificationEvents&select=value`, { headers: { apikey: KEY, Authorization: "Bearer " + KEY } });
    const v = r.ok ? (await r.json())?.[0]?.value : null;
    return v?.[eventKey] || null;
  } catch (e) { return null; }
}

// 套用變數（與 ERP fillNotifyVars 同一組）
export function fillVars(str, order) {
  return String(str || "")
    .replaceAll("{{顧客姓名}}", order.recipient_name || order.member_name || "")
    .replaceAll("{{訂單編號}}", order.id || "")
    .replaceAll("{{物流單號}}", order.tracking_no || "")
    .replaceAll("{{追蹤連結}}", "")
    .replaceAll("{{訂單金額}}", order.total != null ? money(order.total).replace("NT$ ", "NT$") : "")
    .replaceAll("{{退款金額}}", order.refund_amount != null ? "NT$" + Number(order.refund_amount).toLocaleString("en-US") : "")
    .replaceAll("{{收件人}}", order.recipient_name || order.member_name || "");
}

// 信件 HTML（純 inline style，相容 Gmail/Outlook/手機）。顏色跟隨 ERP「品牌設定」。
export function renderOrderMailHtml({ order, intro, brand, brandName = "TATA", title = "訂單已成立", lookupUrl = "" }) {
  const td = "padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#1a202c;vertical-align:top;";
  const items = Array.isArray(order.items) ? order.items : [];
  const rows = items.map((i) => {
    const name = esc(i.name || "") + (i.variant ? `<div style="font-size:12px;color:#718096;margin-top:2px">${esc(i.variant)}</div>` : "");
    return `<tr><td style="${td}">${name}</td><td align="center" style="${td}white-space:nowrap">${esc(i.qty)}</td><td align="right" style="${td}white-space:nowrap">${money((i.price || 0) * (i.qty || 0))}</td></tr>`;
  }).join("");
  const sumRow = (k, v, bold) => `<tr><td colspan="2" align="right" style="padding:6px 12px;font-size:13px;color:#718096">${esc(k)}</td><td align="right" style="padding:6px 12px;font-size:13px;color:#1a202c;${bold ? "font-weight:700;font-size:15px;" : ""}white-space:nowrap">${esc(v)}</td></tr>`;
  const discount = Number(order.discount) || 0;
  const ship = Math.max(0, Number(order.total || 0) - Number(order.subtotal || 0) + discount);
  const paragraphs = String(intro || "").split(/\n+/).filter(Boolean).map((l) => `<div style="font-size:14px;color:#2d3748;line-height:1.8">${esc(l)}</div>`).join("");
  const table = items.length
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-collapse:separate;margin:18px 0 6px"><tr>
<th align="left" style="padding:9px 12px;background:#f7fafc;color:#718096;font-size:12px;border-bottom:1px solid #e2e8f0">商品</th>
<th align="center" style="padding:9px 12px;background:#f7fafc;color:#718096;font-size:12px;border-bottom:1px solid #e2e8f0">數量</th>
<th align="right" style="padding:9px 12px;background:#f7fafc;color:#718096;font-size:12px;border-bottom:1px solid #e2e8f0">小計</th></tr>${rows}
${sumRow("商品小計", money(order.subtotal))}${discount > 0 ? sumRow("折扣", "- " + money(discount)) : ""}${ship > 0 ? sumRow("運費", money(ship)) : ""}${sumRow("訂單總額", money(order.total), true)}</table>`
    : "";
  const ship2 = [order.recipient_name && ["收件人", order.recipient_name], order.ship_address && ["配送資訊", order.ship_address]].filter(Boolean);
  const kv = ship2.length
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:10px 0 0">${ship2.map(([k, v]) => `<tr><td style="padding:4px 0;font-size:12px;color:#718096;width:22%;vertical-align:top">${esc(k)}</td><td style="padding:4px 0;font-size:13px;color:#1a202c">${esc(v)}</td></tr>`).join("")}</table>`
    : "";
  return `<!doctype html><html><body style="margin:0;padding:0;background:#edf2f7;font-family:-apple-system,'Segoe UI','Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#edf2f7"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="background:${brand.primary};padding:18px 24px;color:${brand.accent};font-size:20px;font-weight:700;letter-spacing:3px">${esc(brandName)}</td></tr>
<tr><td style="padding:24px">
<div style="font-size:18px;font-weight:700;color:#1a202c;margin:0 0 10px">${esc(title)}</div>
${paragraphs}${table}${kv}
${lookupUrl ? `<div style="margin:20px 0 4px"><a href="${esc(lookupUrl)}" style="display:inline-block;background:${brand.accent};color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;padding:11px 22px;border-radius:8px">查詢訂單進度</a></div><div style="font-size:12px;color:#718096;margin-top:6px">查詢時需輸入訂單編號與下單時填寫的 Email。</div>` : ""}
</td></tr>
<tr><td style="padding:14px 24px;background:#f7fafc;color:#718096;font-size:12px;line-height:1.6;border-top:1px solid #e2e8f0">此信為系統自動發送，請勿直接回覆。訂單編號：${esc(order.id)}</td></tr>
</table></td></tr></table></body></html>`;
}

function plainText(intro, order, lookupUrl = "") {
  const lines = [intro, ""];
  (order.items || []).forEach((i) => lines.push(`${i.name || ""}${i.variant ? "（" + i.variant + "）" : ""} x ${i.qty}　${money((i.price || 0) * (i.qty || 0))}`));
  lines.push("", "訂單總額：" + money(order.total));
  if (lookupUrl) lines.push("", "查詢訂單進度（需輸入訂單編號與下單 Email）：" + lookupUrl);
  return lines.join("\n");
}

// 組出信件內容（預覽與寄送共用）。ev 可含 subject / template，缺的用預設。
// 官網網址：優先用 ERP 設定的 site_domain（自訂網域），沒設定就用預設官網網址
async function loadSiteBase() {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/erp_settings?key=eq.site_domain&select=value`, { headers: { apikey: KEY, Authorization: "Bearer " + KEY } });
    let v = r.ok ? (await r.json())?.[0]?.value : "";
    v = typeof v === "string" ? v.trim().replace(/\/+$/, "") : "";
    if (v) return /^https?:\/\//i.test(v) ? v : "https://" + v;
  } catch (e) {}
  return "https://tata-shop-eta.vercel.app";
}

export async function buildOrderMail(order, ev, eventKey = "order_created") {
  const meta = EVENT_META[eventKey] || EVENT_META.order_created;
  const brand = await loadBrandColors();
  const lookupUrl = order.id ? `${await loadSiteBase()}/order-lookup?o=${encodeURIComponent(order.id)}` : "";
  const intro = fillVars(ev?.template || meta.template, order);
  const subject = fillVars(ev?.subject || meta.subject, order) || meta.subject;
  return { subject, html: renderOrderMailHtml({ order, intro, brand, title: meta.title, lookupUrl }), text: plainText(intro, order, lookupUrl) };
}

async function resendSend(to, mail) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { sent: false, error: "尚未設定 RESEND_API_KEY" };
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: "TATA <noreply@mail.tata-style.com>", to: [to], subject: mail.subject, html: mail.html, text: mail.text }),
    });
    if (!r.ok) { const e = await r.json().catch(() => ({})); return { sent: false, error: e?.message || "寄送失敗(" + r.status + ")" }; }
    return { sent: true };
  } catch (e) { return { sent: false, error: e.message }; }
}

// 付款成功後呼叫：沒開啟／沒填 Email／沒金鑰都只回報，不影響付款流程
export async function sendOrderConfirmation(order) {
  const ev = await loadOrderCreatedEvent();
  if (!ev || ev.enabled !== true || !(ev.channels || []).includes("email")) return { sent: false, skipped: "未開啟" };
  const to = String(order.customer_email || "").trim();
  if (!isEmail(to)) return { sent: false, skipped: "訂單沒有有效的 Email" };
  return resendSend(to, await buildOrderMail(order, ev));
}

// 後台「寄測試信」：用範例訂單與編輯中的內容，寄給指定信箱
export async function sendTestOrderMail(to, ev, eventKey = "order_created") {
  const mail = await buildOrderMail({ ...SAMPLE_ORDER, tracking_no: eventKey === "shipped" ? "1234567890" : "", refund_amount: 2430 }, ev, eventKey);
  return resendSend(to, { ...mail, subject: "【測試】" + mail.subject });
}

export const SAMPLE_ORDER = {
  id: "W20260101001", recipient_name: "王小美", member_name: "王小美", subtotal: 2580, discount: 200, total: 2430, ship_address: "7-ELEVEN 範例門市（店號 123456）",
  items: [
    { name: "經典針織外套", variant: "米白 / M", qty: 1, price: 1680 },
    { name: "棉質圓領上衣", variant: "黑 / L", qty: 2, price: 450 },
  ],
};

// 後台儲存出貨（或其他事件）後呼叫：依訂單上的 Email 寄信。收件人一律取自資料庫的訂單，不接受前端指定。
export async function sendOrderEventMail(orderId, eventKey, trackingNo, refundAmount) {
  if (!EVENT_META[eventKey]) return { sent: false, skipped: "不支援的事件" };
  const ev = await loadOrderCreatedEvent(eventKey);
  if (!ev || ev.enabled !== true || !(ev.channels || []).includes("email")) return { sent: false, skipped: "未開啟" };
  const r = await fetch(`${SUPABASE_URL}/rest/v1/pos_orders?id=eq.${encodeURIComponent(orderId)}&select=id,items,subtotal,discount,total,customer_email,recipient_name,member_name,ship_address,tracking_no`, { headers: { apikey: KEY, Authorization: "Bearer " + KEY } });
  const order = r.ok ? (await r.json())?.[0] : null;
  if (!order) return { sent: false, skipped: "找不到訂單" };
  if (trackingNo) order.tracking_no = String(trackingNo).slice(0, 60);
  if (refundAmount != null && Number.isFinite(Number(refundAmount))) order.refund_amount = Number(refundAmount);
  const to = String(order.customer_email || "").trim();
  if (!isEmail(to)) return { sent: false, skipped: "訂單沒有有效的 Email" };
  return resendSend(to, await buildOrderMail(order, ev, eventKey));
}
