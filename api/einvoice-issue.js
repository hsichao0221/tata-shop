// 電子發票開立：串接綠界B2C電子發票API，POS門市(自行收款門市)、官網結帳成功時都會呼叫這支。
// 加密邏輯已用綠界官方文件提供的測試範例完整驗證正確(AES-128-CBC, PKCS7 padding)。
// 官網跟門市可能各自有獨立的字軌(避免號碼衝突)，用ProductServiceID區分，
// 對應綠界後台「字軌分類管理」設定的產品服務別代號。
// 開立結果(成功跟失敗都會)寫進pos_invoices這張表，是「發票記錄」「作廢/折讓」「對帳報表」
// 這幾個ERP後台功能唯一的資料來源——原本開票完全沒有存下任何紀錄，這是補上的第一步。

import crypto from "crypto";
import { loadEinvoiceCreds } from "./_einvoiceConfig.js";
import { requireInvoiceAuth } from "./_authGuard.js";

const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
// 伺服器端一律優先使用service role金鑰(不受資料庫公開存取限制影響)；沒設定時才退回公開金鑰，維持相容。
const SUPABASE_ANON_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZzcWR6bnR3YXZlZ253Y3R6emd4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzgyMjEyOTMsImV4cCI6MjA5Mzc5NzI5M30.vkZTXD-XnDH07AYrYTA0k8quTWInwLN_s4oMr70u7nY";

const PROD_URL = "https://einvoice.ecpay.com.tw/B2CInvoice/Issue";
const STAGE_URL = "https://einvoice-stage.ecpay.com.tw/B2CInvoice/Issue";

function urlEncode(str) {
  // 綠界官方範例採用JS原生encodeURIComponent的大寫十六進位格式，已用官方測試向量驗證一致
  return encodeURIComponent(str);
}

function aesEncrypt(plainObj, hashKey, hashIV) {
  const json = JSON.stringify(plainObj);
  const encoded = urlEncode(json);
  const cipher = crypto.createCipheriv("aes-128-cbc", Buffer.from(hashKey, "utf8"), Buffer.from(hashIV, "utf8"));
  let encrypted = cipher.update(encoded, "utf8", "base64");
  encrypted += cipher.final("base64");
  return encrypted;
}

function aesDecrypt(encryptedData, hashKey, hashIV) {
  const decipher = crypto.createDecipheriv("aes-128-cbc", Buffer.from(hashKey, "utf8"), Buffer.from(hashIV, "utf8"));
  let decrypted = decipher.update(encryptedData, "base64", "utf8");
  decrypted += decipher.final("utf8");
  return JSON.parse(decodeURIComponent(decrypted));
}

// 把開票結果(不管成功失敗)寫進pos_invoices，失敗也要記錄下來，方便之後在「發票記錄」裡
// 追查「哪些訂單想開票但沒開成功」，不是只存成功的案例。任何寫入失敗都只console.warn、
// 不會讓整支API失敗，避免資料庫寫入問題影響到「發票已經跟綠界成功開立」這個更重要的結果。
async function saveInvoiceRecord(row) {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/pos_invoices`, {
      method: "POST",
      headers: {
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": "Bearer " + SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
        "Prefer": "return=minimal",
      },
      body: JSON.stringify(row),
    });
    if (!r.ok) console.warn("寫入pos_invoices失敗:", await r.text());
  } catch (e) {
    console.warn("寫入pos_invoices發生例外:", e);
  }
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

  const { MERCHANT_ID, HASH_KEY, HASH_IV, ENV, DEFAULTS } = await loadEinvoiceCreds(); // 後台設定優先，沒填退回環境變數

  if (!MERCHANT_ID || !HASH_KEY || !HASH_IV) {
    res.status(500).json({ error: "尚未設定綠界電子發票的環境變數(ECPAY_EINVOICE_MERCHANT_ID / ECPAY_EINVOICE_HASHKEY / ECPAY_EINVOICE_HASHIV)，請先到Vercel環境變數設定" });
    return;
  }

  try {
    const {
      orderId, // 用來組成RelateNumber(唯一值)，也是pos_invoices.order_id
      source, // 'pos' 門市自行收款 / 'web' 官網結帳，沒傳預設當作web(向下相容既有呼叫端)
      storeId,
      storeName,
      items, // [{name, qty, unit, price, amount}]
      totalAmount,
      invoiceType, // "print" | "carrier" | "donation"
      carrierType, // "" | "1" | "2" | "3" (手機條碼載具最常用)
      carrierNum,
      loveCode, // 捐贈碼
      buyerIdentifier, // 統編(選填，有值代表打統編)
      buyerName,
      buyerAddr,
      buyerEmail,
      buyerPhone,
      productServiceId, // 選填，用來區分不同通路各自的字軌(綠界後台「字軌分類管理」設定的代號)
    } = req.body || {};

    if (!items || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: "缺少商品明細" });
      return;
    }
    if (!totalAmount || totalAmount <= 0) {
      res.status(400).json({ error: "金額不正確" });
      return;
    }

    // 依情境(捐贈/統編/一般列印/載具)決定Print/Donation/CarrierType的正確組合，
    // 完全依照綠界官方文件的三種使用情境規則
    let Print = "1", Donation = "0", CarrierTypeFinal = "", CarrierNumFinal = "";
    if (invoiceType === "donation") {
      Print = "0"; Donation = "1";
    } else if (buyerIdentifier) {
      // 統一編號發票(綠界規定)：不可捐贈；無載具→Print=1；載具1/2→Print=0；載具3→Print 0或1皆可(這裡帶0)
      Donation = "0";
      if (carrierType === "1" || carrierType === "2" || carrierType === "3") {
        CarrierTypeFinal = carrierType; CarrierNumFinal = carrierType === "1" ? "" : (carrierNum || ""); Print = "0";
      } else { Print = "1"; }
    } else if (invoiceType === "carrier" && carrierType) {
      Print = "0"; CarrierTypeFinal = carrierType; CarrierNumFinal = carrierType === "1" ? "" : (carrierNum || "");
    } else {
      Print = "1"; // 預設一般列印
    }

    // RelateNumber只需要保證唯一即可，不需要綁死特定品牌名稱(方便未來白牌客戶使用同一套系統時，
    // 不會在交易編號裡出現不屬於他們的品牌字樣)；可透過環境變數客製前綴，沒設定則用通用的ORD
    // 綠界載具(CarrierType=1)會把發票綁在「買受人的Email/手機」上，不能用後台的預設資料頂替，
    // 否則客人的發票會進到店家自己的載具，客人收不到
    if (CarrierTypeFinal === "1" && !buyerEmail && !buyerPhone) {
      res.status(200).json({ success: false, error: "綠界載具需要客人的Email或手機號碼，請填寫後再開立（或改選其他發票方式）" });
      return;
    }

    // 發票明細合計必須等於發票金額(綠界規定)：有整單折扣、運費等造成對不上時，改成單行合計，避免開立失敗
    // 稅別：每個品項可帶 taxType("1"應稅預設 / "3"免稅)；沒帶一律視為應稅(舊行為不變)
    const taxOf = (it) => (String(it.taxType) === "3" ? "3" : "1");
    const amtOf = (it) => (it.amount != null ? it.amount : (it.price || 0) * (it.qty || 1));
    let invItems = items.map((it) => ({ ...it, taxType: taxOf(it) }));
    const itemSum = items.reduce((a, it) => a + amtOf(it), 0);
    if (Math.round(itemSum) !== Math.round(totalAmount)) {
      // 對不上(整單折扣/運費…)：依稅別各併成一行，避免混合稅別時稅額算錯。
      // 差額(折扣或運費)依應稅/免稅商品金額比例分攤；運費視為應稅，故全部歸應稅。
      const exemptSum = invItems.filter((x) => x.taxType === "3").reduce((a, it) => a + amtOf(it), 0);
      const hasExempt = exemptSum > 0;
      if (!hasExempt) {
        invItems = [{ name: "商品合計", qty: 1, unit: "式", price: Math.round(totalAmount), amount: Math.round(totalAmount), taxType: "1" }];
      } else {
        // 免稅行維持原免稅商品金額(上限不超過總額)，其餘歸應稅，確保兩行加總＝發票金額
        const ex = Math.min(Math.round(exemptSum), Math.round(totalAmount));
        const tx = Math.round(totalAmount) - ex;
        invItems = [];
        if (tx > 0) invItems.push({ name: "應稅商品合計", qty: 1, unit: "式", price: tx, amount: tx, taxType: "1" });
        if (ex > 0) invItems.push({ name: "免稅商品合計", qty: 1, unit: "式", price: ex, amount: ex, taxType: "3" });
      }
    }
    const nTax = invItems.filter((x) => x.taxType === "1").length;
    const nExempt = invItems.filter((x) => x.taxType === "3").length;
    const invTaxType = nExempt === 0 ? "1" : nTax === 0 ? "3" : "9"; // 全應稅1 / 全免稅3 / 混合9

    const relatePrefix = process.env.ECPAY_EINVOICE_RELATE_PREFIX || "ORD";
    // 綠界RelateNumber上限30字且不可重複：訂單作廢後重開同一張訂單的發票時，沿用舊編號會被綠界退件，
    // 所以每次開立都加上時間尾碼(6碼)；重複呼叫同一張訂單(網路重送)則由下面「已開立過就直接回傳」擋住，不會開兩張。
    const relateBase = (relatePrefix + (orderId || "").toString().replace(/[^a-zA-Z0-9]/g, "")).slice(0, 22);
    const relateNumber = relateBase + Date.now().toString(36).slice(-6);

    // 冪等：同一個訂單編號已經有「已開立」的發票就直接回傳(例如收銀端網路逾時後重送)；已作廢/折讓的才允許重開
    if (orderId) {
      try {
        const ex = await fetch(`${SUPABASE_URL}/rest/v1/pos_invoices?order_id=eq.${encodeURIComponent(String(orderId))}&status=in.(issued,partial_allowance,allowanced)&select=invoice_no,invoice_date,random_number&limit=1`, {
          headers: { "apikey": SUPABASE_ANON_KEY, "Authorization": "Bearer " + SUPABASE_ANON_KEY },
        });
        const rows = ex.ok ? await ex.json() : [];
        if (rows && rows[0] && rows[0].invoice_no) {
          res.status(200).json({ success: true, invoiceNo: rows[0].invoice_no, invoiceDate: rows[0].invoice_date, randomNumber: rows[0].random_number, duplicate: true });
          return;
        }
      } catch (e) { console.warn("檢查是否已開立失敗，繼續開立:", e); }
    }

    const invoiceData = {
      MerchantID: MERCHANT_ID,
      RelateNumber: relateNumber,
      CustomerIdentifier: buyerIdentifier || "",
      CustomerName: buyerName || DEFAULTS.name || (Print === "1" ? "消費者" : ""),
      // 綠界規則：列印發票地址必填；Email與手機至少要有一個。買受人沒留資料時用後台設定的預設值
      CustomerAddr: buyerAddr || (Print === "1" ? (DEFAULTS.addr || "門市現場列印") : ""),
      CustomerPhone: buyerPhone || (!buyerEmail ? DEFAULTS.phone : ""),
      CustomerEmail: buyerEmail || (!buyerPhone ? DEFAULTS.email : ""),
      Print,
      Donation,
      LoveCode: invoiceType === "donation" ? (loveCode || "") : "",
      CarrierType: CarrierTypeFinal,
      CarrierNum: CarrierNumFinal,
      TaxType: invTaxType, // 1應稅 / 3免稅 / 9混合(每項需帶ItemTaxType)；零稅率、特種稅率暫不支援
      SalesAmount: Math.round(totalAmount),
      InvoiceRemark: "",
      InvType: "07", // 一般稅額
      vat: "1", // 商品單價已含稅
      Items: invItems.map((it, idx) => ({
        ItemSeq: idx + 1,
        ItemName: (it.name || "商品").slice(0, 500),
        ItemCount: it.qty || 1,
        ItemWord: it.unit || "件",
        ItemPrice: it.price || 0,
        ItemTaxType: it.taxType || "1",
        ItemAmount: it.amount != null ? it.amount : (it.price || 0) * (it.qty || 1),
      })),
    };
    if (productServiceId) invoiceData.ProductServiceID = productServiceId;

    const encryptedData = aesEncrypt(invoiceData, HASH_KEY, HASH_IV);
    const timestamp = Math.floor(Date.now() / 1000);

    const apiUrl = ENV === "prod" ? PROD_URL : STAGE_URL;
    const ecpayRes = await fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        MerchantID: MERCHANT_ID,
        RqHeader: { Timestamp: timestamp },
        Data: encryptedData,
      }),
    });

    const ecpayJson = await ecpayRes.json();
    const baseRecord = {
      order_id: (orderId || "").toString(),
      source: source === "pos" ? "pos" : "web",
      store_id: storeId || (source === "pos" ? null : "web"),
      store_name: storeName || (source === "pos" ? null : "官網"),
      total_amount: totalAmount,
      invoice_type: invoiceType || "print",
      carrier_type: CarrierTypeFinal || null,
      carrier_num: CarrierNumFinal || null,
      buyer_name: buyerName || null,
      buyer_identifier: buyerIdentifier || null,
      buyer_email: buyerEmail || null,
      items: invItems,
    };
    if (ecpayJson.TransCode !== 1) {
      const errMsg = "呼叫綠界發票API失敗：" + (ecpayJson.TransMsg || "未知錯誤");
      await saveInvoiceRecord({ ...baseRecord, status: "failed", error_message: errMsg });
      res.status(500).json({ error: errMsg });
      return;
    }

    const resultData = aesDecrypt(ecpayJson.Data, HASH_KEY, HASH_IV);
    if (resultData.InvoiceDate) resultData.InvoiceDate = String(resultData.InvoiceDate).replace(/\+/g, " "); // decodeURIComponent不會把+轉成空白
    if (resultData.RtnCode !== 1) {
      const errMsg = resultData.RtnMsg || "發票開立失敗";
      await saveInvoiceRecord({ ...baseRecord, status: "failed", error_message: errMsg });
      res.status(200).json({ success: false, error: errMsg });
      return;
    }

    await saveInvoiceRecord({
      ...baseRecord,
      status: "issued",
      invoice_no: resultData.InvoiceNo,
      invoice_date: resultData.InvoiceDate,
      random_number: resultData.RandomNumber,
    });

    res.status(200).json({
      success: true,
      invoiceNo: resultData.InvoiceNo,
      invoiceDate: resultData.InvoiceDate,
      randomNumber: resultData.RandomNumber,
    });
  } catch (e) {
    console.error("einvoice-issue error:", e);
    res.status(500).json({ error: "開立發票時發生錯誤：" + e.message });
  }
}
