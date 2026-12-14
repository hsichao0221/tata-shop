// 官網訂單「漏開發票」的清單與補開。
// 為什麼需要：付款成功通知(ecpay-notify)只會在「第一次付款確認」時開一次票，綠界當下若暫時失敗、
// 或設定還沒完成，那筆訂單就永遠沒發票。這裡找出這類訂單，讓後台看得到並一鍵補開。
//
// 只認「我們自己的綠界付款成功」的官網訂單(note 以「ECPay付款成功」開頭)，並排除：
//  - SL- 開頭：從 SHOPLINE 匯入的舊訂單(發票當時由 SHOPLINE 開立，補開會重複)
//  - 已有發票號碼、已有任何發票紀錄(含已作廢：作廢是人為決定，不自動重開)、已取消、金額為 0
//  - 付款超過 30 天
// body: { session, mode: "list" | "run", orderIds?: string[] }
import { requireInvoiceAuth, internalKey } from "../_authGuard.js";
import { buildWebIssueBody, markInvoiceError } from "../_webInvoice.js";
import { loadNotifyConfig, sendNotify, ERP_URL } from "../_notify.js";

const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const H = { apikey: KEY, Authorization: "Bearer " + KEY };

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-internal-key");
}

async function findMissing() {
  const sel = "id,date,total,items,invoice_info,customer_email,customer_phone,member_name,invoice_error,created_at";
  const r = await fetch(
    `${SUPABASE_URL}/rest/v1/pos_orders?store_id=eq.web&type=eq.sale&invoice_no=is.null&order_status=is.null&id=not.like.SL-*&note=like.${encodeURIComponent("ECPay付款成功*")}&total=gt.0&select=${sel}&order=date.desc&limit=200`,
    { headers: H }
  );
  const rows = r.ok ? await r.json() : [];
  const cutoff = Date.now() - 30 * 86400000;
  const recent = rows.filter((o) => {
    const t = Date.parse(String(o.date || "").replace(/\//g, "-"));
    return !isNaN(t) ? t >= cutoff : true;
  });
  if (!recent.length) return [];
  const ids = recent.map((o) => `"${o.id}"`).join(",");
  const ir = await fetch(`${SUPABASE_URL}/rest/v1/pos_invoices?order_id=in.(${encodeURIComponent(ids)})&select=order_id`, { headers: H });
  const had = new Set((ir.ok ? await ir.json() : []).map((x) => x.order_id));
  return recent.filter((o) => !had.has(o.id));
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === "OPTIONS") { res.status(200).end(); return; }
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  if (!(await requireInvoiceAuth(req, res))) return;

  try {
    const { mode, orderIds } = req.body || {};
    const missing = await findMissing();
    if (mode !== "run") {
      res.status(200).json({ success: true, count: missing.length, orders: missing.map((o) => ({ id: o.id, date: o.date, total: o.total, error: o.invoice_error || "" })) });
      return;
    }
    const want = Array.isArray(orderIds) && orderIds.length ? new Set(orderIds) : null;
    const base = "https://" + req.headers.host;
    const results = [];
    for (const o of missing) {
      if (want && !want.has(o.id)) continue;
      try {
        const ir = await fetch(`${base}/api/einvoice-issue`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-internal-key": internalKey() },
          body: JSON.stringify(buildWebIssueBody(o, o.id)),
        });
        const d = await ir.json();
        if (d.success) {
          await fetch(`${SUPABASE_URL}/rest/v1/pos_orders?id=eq.${encodeURIComponent(o.id)}`, {
            method: "PATCH",
            headers: { ...H, "Content-Type": "application/json" },
            body: JSON.stringify({ invoice_no: d.invoiceNo, invoice_date: d.invoiceDate, invoice_error: null }),
          });
          results.push({ id: o.id, ok: true, invoiceNo: d.invoiceNo });
        } else {
          await markInvoiceError(o.id, d.error || "未知錯誤");
          results.push({ id: o.id, ok: false, error: d.error || "未知錯誤" });
        }
      } catch (e) {
        await markInvoiceError(o.id, "補開時發生錯誤：" + e.message);
        results.push({ id: o.id, ok: false, error: e.message });
      }
    }
    const failedList = results.filter((x) => !x.ok);
    // 補開後仍有失敗的，彙整成「一封」通知信(不是每筆一封)
    let notified = false;
    if (failedList.length) {
      const ncfg = await loadNotifyConfig();
      if (ncfg.invoiceNotifyEnabled !== false) {
        const r = await sendNotify("invoice_error", `【TATA ERP】補開發票後仍有 ${failedList.length} 筆失敗`, {
          title: `補開發票：${failedList.length} 筆仍失敗`,
          level: "error",
          intro: `本次補開共處理 ${results.length} 筆，成功 ${results.length - failedList.length} 筆，失敗 ${failedList.length} 筆。`,
          table: { headers: ["訂單編號", "失敗原因"], rows: failedList.slice(0, 20).map((x) => [x.id, x.error]) },
          actionLabel: "前往查看",
          actionUrl: ERP_URL,
          footnote: failedList.length > 20 ? `僅列出前 20 筆，共 ${failedList.length} 筆失敗。` : "",
        }, ncfg);
        notified = r.sent;
      }
    }
    res.status(200).json({ success: true, results, issued: results.length - failedList.length, failed: failedList.length, notified });
  } catch (e) {
    console.error("einvoice-retry error:", e);
    res.status(500).json({ error: "處理漏開發票時發生錯誤：" + e.message });
  }
}
