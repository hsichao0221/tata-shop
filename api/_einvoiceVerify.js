// 綠界「資料驗證」API：手機條碼 / 捐贈碼 / 統一編號。
// 依綠界文件：這三支依賴財政部系統，只能當輔助，財政部維修(9000001)或查無資料時不能擋住結帳/開票，
// 只有「明確查到不存在」(IsExist=N、統編檢查碼錯誤1200125、長度錯誤2027000)才拒絕。
import crypto from "crypto";
import { loadEinvoiceCreds } from "./_einvoiceConfig.js";

function enc(obj, key, iv) {
  const c = crypto.createCipheriv("aes-128-cbc", Buffer.from(key, "utf8"), Buffer.from(iv, "utf8"));
  return c.update(encodeURIComponent(JSON.stringify(obj)), "utf8", "base64") + c.final("base64");
}
function dec(s, key, iv) {
  const d = crypto.createDecipheriv("aes-128-cbc", Buffer.from(key, "utf8"), Buffer.from(iv, "utf8"));
  return JSON.parse(decodeURIComponent(d.update(s, "base64", "utf8") + d.final("utf8")));
}
async function call(path, data) {
  const { MERCHANT_ID, HASH_KEY, HASH_IV, ENV } = await loadEinvoiceCreds();
  if (!MERCHANT_ID || !HASH_KEY || !HASH_IV) return null; // 沒設定就略過驗證(不擋結帳)
  const base = ENV === "prod" ? "https://einvoice.ecpay.com.tw" : "https://einvoice-stage.ecpay.com.tw";
  try {
    const r = await fetch(`${base}/B2CInvoice/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ MerchantID: MERCHANT_ID, RqHeader: { Timestamp: Math.floor(Date.now() / 1000) }, Data: enc({ MerchantID: MERCHANT_ID, ...data }, HASH_KEY, HASH_IV) }),
    });
    const j = await r.json();
    if (j.TransCode !== 1 || !j.Data) return null;
    return dec(j.Data, HASH_KEY, HASH_IV);
  } catch (e) { console.warn("綠界驗證API失敗(略過驗證):", path, e.message); return null; }
}

// 回傳 {ok:false,error} 才代表要擋；其餘一律放行
export async function verifyBarcode(code) {
  const d = await call("CheckBarcode", { BarCode: code });
  if (d && d.RtnCode === 1 && d.IsExist === "N") return { ok: false, error: "查無這組手機條碼，請確認後再填（條碼錯誤會導致發票無法歸戶）" };
  return { ok: true };
}
export async function verifyLoveCode(code) {
  const d = await call("CheckLoveCode", { LoveCode: code });
  if (d && d.RtnCode === 1 && d.IsExist === "N") return { ok: false, error: "查無這組愛心碼，請確認後再填" };
  return { ok: true, organ: d && d.OrganName };
}
export async function verifyTaxId(taxId) {
  const d = await call("GetCompanyNameByTaxID", { UnifiedBusinessNo: taxId });
  if (d && (d.RtnCode === 1200125 || d.RtnCode === 2027000)) return { ok: false, error: "統一編號檢查碼不正確，請確認" };
  return { ok: true, companyName: d && d.RtnCode === 1 ? d.CompanyName : "" };
}
