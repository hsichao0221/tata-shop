// 取得電子發票證明聯列印所需資料：呼叫綠界 /B2CInvoice/GetIssue。
// 回傳 QRCode_Left / QRCode_Right 需要先向綠界申請(POS廠商權限)並設定加密種子碼，
// 沒開通時這兩個欄位是空的，前端就維持原本只印文字的收據(不會壞)。
import crypto from "crypto";
import { loadEinvoiceCreds } from "../_einvoiceConfig.js";
import { requireInvoiceAuth } from "../_authGuard.js";

function aes(obj, key, iv) {
  const c = crypto.createCipheriv("aes-128-cbc", Buffer.from(key, "utf8"), Buffer.from(iv, "utf8"));
  return c.update(encodeURIComponent(JSON.stringify(obj)), "utf8", "base64") + c.final("base64");
}
function unaes(s, key, iv) {
  const d = crypto.createDecipheriv("aes-128-cbc", Buffer.from(key, "utf8"), Buffer.from(iv, "utf8"));
  return JSON.parse(decodeURIComponent(d.update(s, "base64", "utf8") + d.final("utf8")));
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
    const { invoiceNo, invoiceDate } = req.body || {};
    if (!invoiceNo || !invoiceDate) { res.status(400).json({ error: "缺少發票號碼或開立日期" }); return; }
    const base = ENV === "prod" ? "https://einvoice.ecpay.com.tw" : "https://einvoice-stage.ecpay.com.tw";
    const r = await fetch(`${base}/B2CInvoice/GetIssue`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ MerchantID: MERCHANT_ID, RqHeader: { Timestamp: Math.floor(Date.now() / 1000) }, Data: aes({ MerchantID: MERCHANT_ID, InvoiceNo: invoiceNo, InvoiceDate: String(invoiceDate).slice(0, 10) }, HASH_KEY, HASH_IV) }),
    });
    const j = await r.json();
    if (j.TransCode !== 1 || !j.Data) { res.status(500).json({ error: "呼叫綠界查詢失敗：" + (j.TransMsg || "未知錯誤") }); return; }
    const d = unaes(j.Data, HASH_KEY, HASH_IV);
    if (d.RtnCode !== 1) { res.status(200).json({ success: false, error: d.RtnMsg || "查詢失敗" }); return; }
    res.status(200).json({
      success: true,
      invoiceNo: d.IIS_Number, randomNumber: d.IIS_Random_Number, createDate: d.IIS_Create_Date,
      salesAmount: d.IIS_Sales_Amount, taxAmount: d.IIS_Tax_Amount, buyerIdentifier: d.IIS_Identifier,
      printFlag: d.IIS_Print_Flag,
      qrLeft: d.QRCode_Left || "", qrRight: d.QRCode_Right || "", posBarCode: d.PosBarCode || "",
    });
  } catch (e) {
    res.status(500).json({ error: "查詢發票時發生錯誤：" + e.message });
  }
}
