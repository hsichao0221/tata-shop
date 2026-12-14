import { verifyBarcode, verifyLoveCode, verifyTaxId } from "./_einvoiceVerify.js";
import { generateCheckMacValue } from "./_ecpayUtils.js";

// ECPay 測試環境設定（官方公開測試值，任何開發者都能用來測試串接流程）
// 這組僅作為「後台尚未設定金流」時的 fallback，確保沒設定時行為跟現在完全一致。
const DEFAULT_MERCHANT_ID = "2000132";
const DEFAULT_HASH_KEY = "5294y06JbISpM5x9";
const DEFAULT_HASH_IV = "v77hoKGq4kWxNNIS";
const ECPAY_URL_TEST = "https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5";
const ECPAY_URL_PROD = "https://payment.ecpay.com.tw/Cashier/AioCheckOut/V5";

// 共用 fashion-erp 同一個 Supabase 專案
import { attachTaxTypes } from "./_tax.js";
const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
// 伺服器端一律優先使用service role金鑰(不受資料庫公開存取限制影響)；沒設定時才退回公開金鑰，維持相容。
const SUPABASE_ANON_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZzcWR6bnR3YXZlZ253Y3R6emd4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzgyMjEyOTMsImV4cCI6MjA5Mzc5NzI5M30.vkZTXD-XnDH07AYrYTA0k8quTWInwLN_s4oMr70u7nY";

// 讀取後台「金流設定」頁存的租戶自訂設定；讀不到、格式不對、或MerchantID沒填，
// 就回傳null，呼叫端會fallback用上面的官方測試金鑰，確保沒設定時行為完全不變。
async function loadEcpayConfig() {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/erp_settings?key=eq.ecpayConfig&select=value`, {
      headers: { "apikey": SUPABASE_ANON_KEY, "Authorization": "Bearer " + SUPABASE_ANON_KEY },
    });
    if (!r.ok) return null;
    const rows = await r.json();
    const cfg = rows && rows[0] && rows[0].value;
    if (cfg && typeof cfg === "object" && cfg.merchantId && cfg.hashKey && cfg.hashIV) return cfg;
    return null;
  } catch (e) {
    console.warn("讀取金流設定失敗，改用預設測試金鑰:", e);
    return null;
  }
}

function formatDate(d) {
  const pad = (n) => String(n).padStart(2, "0");
  // 用 getUTC* 讀取欄位，搭配下面建立 now 時已手動加上8小時的偏移量，
  // 這樣不管 Vercel 伺服器本身設定的時區是什麼，算出來的都一定是台灣時間，不會再有誤差。
  return `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

// 取得台灣時間（UTC+8）的Date物件：Vercel伺服器跑在UTC時區，
// 直接用 new Date() 會讓訂單時間比實際台灣時間晚8小時，
// 所以要先把當下時間戳記手動加上8小時，後面再搭配 formatDate 的 getUTC* 讀取，才會顯示正確的台灣時間。
function nowInTaipei() {
  return new Date(Date.now() + 8 * 60 * 60 * 1000);
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  try {
    const {
      items, totalAmount, discountAmount, couponIds, shippingFee, orderId,
      customerName, customerPhone, customerEmail, memberEmail, memberId,
      shipMethod, shipMethodType, shipAddress,
      cvsStoreId, cvsStoreName, cvsStoreAddress,
      invoiceInfo,
    } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: "購物車是空的" });
      return;
    }
    if (!totalAmount || totalAmount <= 0) {
      res.status(400).json({ error: "金額不正確" });
      return;
    }
    if (!customerName || !customerName.trim()) {
      res.status(400).json({ error: "請填寫訂購人姓名" });
      return;
    }
    if (!customerPhone || !customerPhone.trim()) {
      res.status(400).json({ error: "請填寫聯絡電話" });
      return;
    }
    if (shipMethodType === "cvs" && !cvsStoreId) {
      res.status(400).json({ error: "請選擇取貨門市" });
      return;
    }
    if (shipMethodType === "home_delivery" && (!shipAddress || !shipAddress.trim())) {
      res.status(400).json({ error: "請填寫收件地址" });
      return;
    }

    // 真正要收的金額 = 商品小計 + 運費 - 折扣，後端重新算一次，不直接信任前端傳來的總額，
    // 避免前端漏算運費或被竄改（運費本身則是前端依「目前後台設定」算好傳過來的，
    // 因為這支API本身沒有另外查shop_shipping_methods，先用這個方式維持單一資料來源在前端）
    const itemsSubtotal = Math.round(totalAmount);
    const finalShippingFee = Math.round(Number(shippingFee) || 0);
    // 折扣金額防呆：不能是負數、也不能超過商品小計本身，避免被竄改成不合理的折扣金額
    // (真正合不合法的疊加規則計算在前端couponUtils.js做過一次，這裡只做基本的金額邊界防護，
    // 不重新驗證疊加規則本身，因為驗證需要查詢優惠券資料，這裡先以「不能超過小計」做基本保護)
    const finalDiscount = Math.max(0, Math.min(Math.round(Number(discountAmount) || 0), itemsSubtotal));
    const orderTotal = itemsSubtotal + finalShippingFee - finalDiscount;
    const usedCouponIds = Array.isArray(couponIds) ? couponIds.filter(Boolean) : [];

    // 依配送類型組成要存進pos_orders.ship_address的文字：
    // 宅配存自由輸入地址；超商取貨存「門市名稱（代號）地址」方便ERP端直接看懂，不用再查門市代號對照表
    const finalShipAddress =
      shipMethodType === "cvs"
        ? `${cvsStoreName || ""}（門市代號:${cvsStoreId || ""}）${cvsStoreAddress || ""}`.trim()
        : (shipAddress || null);

    // 發票資訊後端再驗證一次(前端可被繞過)，不合法的直接退回，避免之後開票被綠界退件
    const inv = invoiceInfo && typeof invoiceInfo === "object" ? invoiceInfo : { type: "email" };
    const invType = ["email", "carrier", "donate", "company"].includes(inv.type) ? inv.type : "email";
    const cleanInvoice = { type: invType };
    if (invType === "carrier") {
      const c = String(inv.carrierNum || "").trim().toUpperCase();
      if (!/^\/[0-9A-Z.+-]{7}$/.test(c)) { res.status(400).json({ error: "手機條碼格式不正確" }); return; }
      cleanInvoice.carrierNum = c;
    } else if (invType === "donate") {
      const l = String(inv.loveCode || "").trim();
      if (!/^[0-9]{3,7}$/.test(l)) { res.status(400).json({ error: "愛心碼格式不正確" }); return; }
      cleanInvoice.loveCode = l;
    } else if (invType === "company") {
      const t = String(inv.taxId || "").trim(), n = String(inv.companyName || "").trim();
      if (!/^[0-9]{8}$/.test(t) || !n) { res.status(400).json({ error: "統一編號或公司抬頭不正確" }); return; }
      cleanInvoice.taxId = t; cleanInvoice.companyName = n.slice(0, 60);
    }
    // 向綠界/財政部驗證條碼、愛心碼、統編(只在「明確查無」時擋下；財政部維修或查無資料則放行)
    if (invType === "carrier") { const v = await verifyBarcode(cleanInvoice.carrierNum); if (!v.ok) { res.status(400).json({ error: v.error }); return; } }
    if (invType === "donate") { const v = await verifyLoveCode(cleanInvoice.loveCode); if (!v.ok) { res.status(400).json({ error: v.error }); return; } }
    if (invType === "company") {
      const v = await verifyTaxId(cleanInvoice.taxId);
      if (!v.ok) { res.status(400).json({ error: v.error }); return; }
      if (v.companyName) cleanInvoice.companyName = v.companyName; // 抬頭以財政部登記的營業人名稱為準
    }
    if ((invType === "email" || invType === "company") && !String(customerEmail || memberEmail || "").trim()) {
      res.status(400).json({ error: "電子發票需要Email" }); return;
    }

    const now = nowInTaipei();

    // 讀取租戶自訂金流設定；沒設定就用預設測試金鑰(行為與改動前完全一致)
    const cfg = await loadEcpayConfig();
    const MERCHANT_ID = cfg?.merchantId || DEFAULT_MERCHANT_ID;
    const HASH_KEY = cfg?.hashKey || DEFAULT_HASH_KEY;
    const HASH_IV = cfg?.hashIV || DEFAULT_HASH_IV;
    const ECPAY_CHECKOUT_URL = (cfg?.env === "prod") ? ECPAY_URL_PROD : ECPAY_URL_TEST;

    // 先把完整訂單明細（含商品清單）以「待付款」狀態寫入 pos_orders，
    // 因為 ECPay 之後通知付款結果時，只會帶回訂單編號、金額，不會帶回購物車明細，
    // 所以要先在這裡保留完整資料，等 ecpay-notify 收到付款成功通知時，
    // 用同一個訂單編號去更新這筆訂單的狀態即可，不需要重新組裝商品明細。
    try {
      await fetch(`${SUPABASE_URL}/rest/v1/pos_orders`, {
        method: "POST",
        headers: {
          "apikey": SUPABASE_ANON_KEY,
          "Authorization": "Bearer " + SUPABASE_ANON_KEY,
          "Content-Type": "application/json",
          "Prefer": "resolution=merge-duplicates",
        },
        body: JSON.stringify({
          id: orderId,
          date: formatDate(now).split(" ")[0],
          time: formatDate(now).split(" ")[1],
          store_id: "web",
          store_name: "TATA 官網",
          staff: "線上訂單",
          items: (await attachTaxTypes(items)).map((i) => ({ name: i.name, qty: i.qty, sku: i.sku || "", variant: i.variant || "", price: i.price || 0, image: i.image || "", taxType: i.taxType })),
          subtotal: itemsSubtotal,
          discount: finalDiscount,
          total: orderTotal,
          disc_mode: finalDiscount > 0 ? "coupon" : "none",
          disc_pct: 100,
          disc_amt: finalDiscount,
          promo_code: usedCouponIds.length > 0 ? usedCouponIds.join(",") : null,
          pay_method: "credit",
          pay_slots: null,
          deposit_used: 0,
          cash_input: 0,
          change_amount: 0,
          member_id: memberId || null,
          member_name: customerName || memberEmail || null,
          customer_phone: customerPhone || null,
          customer_email: customerEmail || memberEmail || null,
          ship_method: shipMethod || null,
          ship_address: finalShipAddress,
          recipient_name: customerName || null,
          recipient_phone: customerPhone || null,
          invoice_info: cleanInvoice,
          note: "ECPay待付款",
          type: "pending", // 待付款狀態，收到ecpay-notify確認付款成功後才會更新成 sale
        }),
      });
    } catch (e) {
      // 寫入暫存訂單失敗不應該阻擋顧客結帳，記錄log即可，
      // 之後若notify收到付款成功通知時找不到對應訂單，會在那裡另外處理
      console.warn("寫入待付款訂單失敗:", e);
    }

    // 補齊會員電話 + 偵測跨系統(官網/POS)疑似重複會員。這整段完全獨立、失敗也絕對不會
    // 影響結帳流程(結帳是正式營運中最重要的路徑，任何新增邏輯都不能有機會擋住顧客付款)。
    // 只有電話號碼精確相符時才自動判定為同一人，做法是：
    // 1. 幫這個官網會員補上電話(如果原本是空的，例如第一次結帳前只有Email)
    // 2. 檢查有沒有另一筆(例如POS建立的)會員資料電話完全相同，有的話記錄一筆待審核的
    //    合併候選，不會自動合併金額/購物金這些敏感資料，需要在ERP後台人工確認才會執行
    if (memberId && customerPhone && customerPhone.trim()) {
      try {
        await fetch(`${SUPABASE_URL}/rest/v1/pos_members?id=eq.${encodeURIComponent(memberId)}&phone=is.null`, {
          method: "PATCH",
          headers: {
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": "Bearer " + SUPABASE_ANON_KEY,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ phone: customerPhone.trim() }),
        });

        await fetch(`${SUPABASE_URL}/rest/v1/rpc/flag_potential_duplicate`, {
          method: "POST",
          headers: {
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": "Bearer " + SUPABASE_ANON_KEY,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_member_id: memberId, p_phone: customerPhone.trim() }),
        });
      } catch (e) {
        console.warn("補齊電話/偵測疑似重複會員失敗(不影響結帳):", e);
      }
    }

    // 商品名稱用 # 分隔（ECPay 規定的多商品顯示格式）
    const itemName = items.map((i) => `${i.name} x${i.qty}`).join("#");

    const baseUrl = `https://${req.headers.host}`;

    const params = {
      MerchantID: MERCHANT_ID,
      MerchantTradeNo: orderId, // 訂單編號，須為英數字、20字以內、不可重複
      MerchantTradeDate: formatDate(now),
      PaymentType: "aio",
      TotalAmount: orderTotal,
      TradeDesc: "TATA線上商店訂單",
      ItemName: itemName,
      ReturnURL: `${baseUrl}/api/ecpay-notify`, // ECPay 背景通知付款結果
      ChoosePayment: "Credit", // 先只開信用卡，之後可視需要開放其他付款方式
      EncryptType: 1, // 1 = SHA256
      OrderResultURL: `${baseUrl}/api/order-result`, // 顧客付款完成後，ECPay會用POST方式回傳到這個後端API，
      // 不能直接指向前端頁面（會收到405錯誤），這個API會再轉導向真正的成功頁面
    };

    const checkMacValue = generateCheckMacValue(params, HASH_KEY, HASH_IV);

    res.status(200).json({
      checkoutUrl: ECPAY_CHECKOUT_URL,
      params: { ...params, CheckMacValue: checkMacValue },
    });
  } catch (e) {
    console.error("ECPay checkout error:", e);
    res.status(500).json({ error: "建立訂單失敗，請稍後再試" });
  }
}
