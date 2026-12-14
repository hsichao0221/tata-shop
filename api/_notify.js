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

const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

// 寄通知。回傳 { sent, to, error }；沒設收件人／沒金鑰都只回報、不丟錯，不影響主流程
export async function sendNotify(type, subject, lines, cfgIn) {
  const cfg = cfgIn || (await loadNotifyConfig());
  const to = resolveRecipients(cfg, type);
  if (!to.length) return { sent: false, to: [], error: "尚未設定收件人" };
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { sent: false, to, error: "尚未設定 RESEND_API_KEY" };
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "TATA ERP 通知 <noreply@mail.tata-style.com>",
        to,
        subject,
        html: `<div style="font-family:sans-serif;font-size:14px;line-height:1.7">${lines.map((l) => `<div>${esc(l)}</div>`).join("")}</div>`,
      }),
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
