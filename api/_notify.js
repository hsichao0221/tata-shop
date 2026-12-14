// 內部通知（寄給店長／內勤的系統通知信，不是寄給顧客的）。
// 設定存在 erp_settings.notifyConfig，由 ERP「帳號管理 → 通知設定」頁面編輯：
//   { recipients: { default:"a@x.com, b@x.com", invoice_error:"" },   // 各類型收件人，空白就回退到 default
//     invoiceRetryCount: 2,       // 官網開票失敗時，立即自動重試幾次（0~3）
//     invoiceRetryDelaySec: 3,    // 每次重試之間等幾秒（1~5）
//     invoiceNotifyEnabled: true } // 開票最終失敗時是否寄通知
// 寄信用 Resend（RESEND_API_KEY、寄件網域 mail.tata-style.com 已驗證）。
const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

export const NOTIFY_DEFAULTS = { recipients: { default: "", invoice_error: "" }, invoiceRetryCount: 2, invoiceRetryDelaySec: 3, invoiceNotifyEnabled: true };

export async function loadNotifyConfig() {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/erp_settings?key=eq.notifyConfig&select=value`, { headers: { apikey: KEY, Authorization: "Bearer " + KEY } });
    const v = r.ok ? (await r.json())?.[0]?.value : null;
    return { ...NOTIFY_DEFAULTS, ...(v || {}), recipients: { ...NOTIFY_DEFAULTS.recipients, ...((v && v.recipients) || {}) } };
  } catch (e) {
    return { ...NOTIFY_DEFAULTS };
  }
}

const clamp = (n, lo, hi, d) => { n = Number(n); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
export const retryCount = (cfg) => clamp(cfg.invoiceRetryCount, 0, 3, 2);
export const retryDelayMs = (cfg) => clamp(cfg.invoiceRetryDelaySec, 1, 5, 3) * 1000;

// 把「a@x.com, b@x.com;c@x.com」拆成陣列，只留長得像 Email 的
export function parseEmails(s) {
  return String(s || "").split(/[,;\s，；]+/).map((x) => x.trim()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0, 10);
}

// 某類型的收件人：該類型有填就用，沒填回退到預設收件人
export function resolveRecipients(cfg, type) {
  const own = parseEmails(cfg.recipients?.[type]);
  return own.length ? own : parseEmails(cfg.recipients?.default);
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ERP_URL = "https://fashion-erp-ten.vercel.app";

// 通知信版型（純 inline style，相容 Gmail/Outlook/手機）。
// opts: { title, level:"error"|"info", intro, rows:[[名稱,內容]], table:{headers:[], rows:[[]]}, actionLabel, actionUrl, footnote }
// 品牌色：讀 ERP「品牌設定」(erp_settings.brandTheme: primary/accent)，白牌客戶換色後通知信會跟著換；
// 狀態色固定（紅=需處理、灰=一般），與 ERP 配色規則一致，不隨品牌色變動。
export async function loadBrandColors() {
  const d = { primary: "#151820", accent: "#e8a020" };
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/erp_settings?key=eq.brandTheme&select=value`, { headers: { apikey: KEY, Authorization: "Bearer " + KEY } });
    const v = r.ok ? (await r.json())?.[0]?.value : null;
    const ok = (c) => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c);
    return { primary: ok(v?.primary) ? v.primary : d.primary, accent: ok(v?.accent) ? v.accent : d.accent };
  } catch (e) { return d; }
}

export function renderNotifyHtml(opts) {
  const brand = opts?.brand || { primary: "#151820", accent: "#e8a020" };
  const { title = "", level = "info", intro = "", rows = [], table = null, actionLabel = "", actionUrl = "", footnote = "" } = opts || {};
  const badge = level === "error" ? { bg: "#fdeaea", fg: "#e53e3e", text: "需要處理" } : { bg: "#edf2f7", fg: "#718096", text: "通知" };
  const td = "padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#1a202c;vertical-align:top;";
  const kv = rows.length
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate;overflow:hidden;margin:16px 0">${rows
        .map(([k, v]) => `<tr><td style="${td}width:30%;background:#f7fafc;color:#718096;font-weight:600">${esc(k)}</td><td style="${td}">${esc(v)}</td></tr>`)
        .join("")}</table>`
    : "";
  const tbl = table && table.rows && table.rows.length
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-collapse:separate;margin:16px 0"><tr>${table.headers
        .map((h) => `<th align="left" style="padding:9px 12px;background:#f7fafc;color:#718096;font-size:12px;border-bottom:1px solid #e2e8f0">${esc(h)}</th>`)
        .join("")}</tr>${table.rows.map((r) => `<tr>${r.map((c) => `<td style="${td}">${esc(c)}</td>`).join("")}</tr>`).join("")}</table>`
    : "";
  const btn = actionUrl
    ? `<div style="margin:20px 0 4px"><a href="${esc(actionUrl)}" style="display:inline-block;background:${brand.accent};color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;padding:11px 22px;border-radius:8px">${esc(actionLabel || "前往 ERP")}</a></div>`
    : "";
  return `<!doctype html><html><body style="margin:0;padding:0;background:#edf2f7;font-family:-apple-system,'Segoe UI','Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#edf2f7"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="background:${brand.primary};padding:16px 24px;color:#ffffff;font-size:16px;font-weight:700;letter-spacing:2px"><span style="color:${brand.accent}">TATA</span> <span style="font-weight:400;font-size:12px;letter-spacing:1px;color:#e2e8f0">ERP 系統通知</span></td></tr>
<tr><td style="padding:24px">
<span style="display:inline-block;background:${badge.bg};color:${badge.fg};font-size:12px;font-weight:700;padding:3px 10px;border-radius:12px">${badge.text}</span>
<div style="font-size:18px;font-weight:700;color:#1a202c;margin:12px 0 6px;line-height:1.4">${esc(title)}</div>
${intro ? `<div style="font-size:14px;color:#4a5568;line-height:1.7">${esc(intro)}</div>` : ""}
${kv}${tbl}${btn}
</td></tr>
<tr><td style="padding:14px 24px;background:#f7fafc;color:#718096;font-size:12px;line-height:1.6;border-top:1px solid #e2e8f0">${esc(footnote || "這是系統自動發送的通知信，請勿直接回覆。收件人可在 ERP「帳號管理 → 通知設定」調整。")}</td></tr>
</table></td></tr></table></body></html>`;
}

// 寄通知。content 可以是舊格式的文字陣列(lines)，或 renderNotifyHtml 的選項物件。
// 回傳 { sent, to, error }；沒設收件人／沒金鑰都只回報、不丟錯，不影響主流程
export async function sendNotify(type, subject, content, cfgIn) {
  const cfg = cfgIn || (await loadNotifyConfig());
  const to = resolveRecipients(cfg, type);
  if (!to.length) return { sent: false, to: [], error: "尚未設定收件人" };
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { sent: false, to, error: "尚未設定 RESEND_API_KEY" };
  const brand = await loadBrandColors();
  const html = Array.isArray(content) ? renderNotifyHtml({ title: subject, intro: content.join("\n"), brand }) : renderNotifyHtml({ ...content, brand });
  const text = Array.isArray(content) ? content.join("\n") : [content.title, content.intro, ...(content.rows || []).map(([k, v]) => `${k}：${v}`), content.actionUrl || ""].filter(Boolean).join("\n");
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: "TATA ERP 通知 <noreply@mail.tata-style.com>", to, subject, html, text }),
    });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      return { sent: false, to, error: e?.message || "寄送失敗(" + r.status + ")" };
    }
    return { sent: true, to };
  } catch (e) {
    return { sent: false, to, error: e.message };
  }
}

export { ERP_URL };
