// 電子發票「作廢折讓」：串接綠界B2C /B2CInvoice/AllowanceInvalid。
// 用途：發票已有折讓時，要先把折讓單作廢，才能作廢原發票(綠界規定)，或是折讓開錯要撤銷。
// 作廢成功後把該筆折讓從pos_invoices.allowances標成已作廢，並扣回allowance_amount、重算發票狀態。

import crypto from "crypto";
import { loadEinvoiceCreds } from "../_einvoiceConfig.js";
import { requireInvoiceAuth } from "../_authGuard.js";

const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
const SUPABASE_ANON_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZzcWR6bnR3YXZlZ253Y3R6emd4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzgyMjEyOTMsImV4cCI6MjA5Mzc5NzI5M30.vkZTXD-XnDH07AYrYTA0k8quTWInwLN_s4oMr70u7nY";

const PROD_URL = "https://einvoice.ecpay.com.tw/B2CInvoice/AllowanceInvalid";
const STAGE_URL = "https://einvoice-stage.ecpay.com.tw/B2CInvoice/AllowanceInvalid";

function aesEncrypt(plainObj, hashKey, hashIV) {
  const cipher = crypto.createCipheriv("aes-128-cbc", Buffer.from(hashKey, "utf8"), Buffer.from(hashIV, "utf8"));
  let encrypted = cipher.update(encodeURIComponent(JSON.stringify(plainObj)), "utf8", "base64");
  encrypted += cipher.final("base64");
  return encrypted;
}
function aesDecrypt(encryptedData, hashKey, hashIV) {
  const decipher = crypto.createDecipheriv("aes-128-cbc", Buffer.from(hashKey, "utf8"), Buffer.from(hashIV, "utf8"));
  let decrypted = decipher.update(encryptedData, "base64", "utf8");
  decrypted += decipher.final("utf8");
  return JSON.parse(decodeURIComponent(decrypted));
}
function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === "OPTIONS") { res.status(200).end(); return; }
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }

  if (!(await requireInvoiceAuth(req, res))) return;

  const { MERCHANT_ID, HASH_KEY, HASH_IV, ENV } = await loadEinvoiceCreds();
  if (!MERCHANT_ID || !HASH_KEY || !HASH_IV) { res.status(500).json({ error: "尚未設定綠界電子發票" }); return; }

  try {
    const { invoiceId, invoiceNo, allowanceNo, reason } = req.body || {};
    if (!invoiceNo || !allowanceNo) { res.status(400).json({ error: "缺少發票號碼或折讓單號" }); return; }
    if (!reason || !reason.trim()) { res.status(400).json({ error: "請填寫作廢原因" }); return; }

    const encryptedData = aesEncrypt({ MerchantID: MERCHANT_ID, InvoiceNo: invoiceNo, AllowanceNo: allowanceNo, Reason: reason.trim().slice(0, 20) }, HASH_KEY, HASH_IV);
    const ecpayRes = await fetch(ENV === "prod" ? PROD_URL : STAGE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ MerchantID: MERCHANT_ID, RqHeader: { Timestamp: Math.floor(Date.now() / 1000) }, Data: encryptedData }),
    });
    const ecpayJson = await ecpayRes.json();
    if (ecpayJson.TransCode !== 1) { res.status(500).json({ error: "呼叫綠界作廢折讓API失敗：" + (ecpayJson.TransMsg || "未知錯誤") }); return; }
    const resultData = aesDecrypt(ecpayJson.Data, HASH_KEY, HASH_IV);
    if (resultData.RtnCode !== 1) { res.status(200).json({ success: false, error: resultData.RtnMsg || "作廢折讓失敗" }); return; }

    if (invoiceId) {
      try {
        const g = await fetch(`${SUPABASE_URL}/rest/v1/pos_invoices?id=eq.${invoiceId}&select=allowances`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY } });
        const rows = g.ok ? await g.json() : [];
        const list = (rows?.[0]?.allowances || []).map((a) => (a.no === allowanceNo ? { ...a, voided: true, voided_at: new Date().toISOString() } : a));
        const remain = list.filter((a) => !a.voided).reduce((s, a) => s + (a.amount || 0), 0);
        await fetch(`${SUPABASE_URL}/rest/v1/pos_invoices?id=eq.${invoiceId}`, {
          method: "PATCH",
          headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ allowances: list, allowance_amount: remain, status: remain > 0 ? "partial_allowance" : "issued", updated_at: new Date().toISOString() }),
        });
      } catch (e) { console.warn("更新折讓作廢狀態失敗:", e); }
    }
    res.status(200).json({ success: true });
  } catch (e) {
    console.error("einvoice-allowance-void error:", e);
    res.status(500).json({ error: "作廢折讓時發生錯誤：" + e.message });
  }
}
