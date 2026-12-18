import { generateCheckMacValue, baseOrderId } from "./_ecpayUtils.js";
import { internalKey } from "./_authGuard.js";
import { markInvoiceError, issueWebInvoiceWithRetry } from "./_webInvoice.js";
import { sendOrderConfirmation } from "./_customerMail.js";
import { loadNotifyConfig, retryCount, retryDelayMs, sendNotify, ERP_URL } from "./_notify.js";

const DEFAULT_HASH_KEY = "5294y06JbISpM5x9";
const DEFAULT_HASH_IV = "v77hoKGq4kWxNNIS";

const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
// 伺服器端一律優先使用service role金鑰(不受資料庫公開存取限制影響)；沒設定時才退回公開金鑰，維持相容。
const SUPABASE_ANON_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZzcWR6bnR3YXZlZ253Y3R6emd4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzgyMjEyOTMsImV4cCI6MjA5Mzc5NzI5M30.vkZTXD-XnDH07AYrYTA0k8quTWInwLN_s4oMr70u7nY";

// 必須跟 ecpay-checkout.js 讀取同一組設定，否則驗證碼會不一致而被誤判為偽造請求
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

// 官網賣出商品時，扣減真實庫存(pos_inventory_stock)。
// 一定會扣官網(web)自己的庫存；如果後台「總倉庫存同步設定」(hqSyncEnabled)是開啟的，
// 同時也扣總倉(hq)的庫存，讓總倉的數字能反映「這批貨已經被賣掉」，不是只有增加、沒有減少。
// 任何一個貨號扣庫存失敗都只記錄log，不會讓整個付款流程失敗(訂單本身已經成立，庫存問題事後可以用「手動校正」補救)。
async function deductInventoryForOrder(items, orderId) {
  const hdrs = {
    "apikey": SUPABASE_ANON_KEY,
    "Authorization": "Bearer " + SUPABASE_ANON_KEY,
    "Content-Type": "application/json",
    "Prefer": "resolution=merge-duplicates",
  };

  let hqSyncEnabled = false;
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/erp_settings?key=eq.hqSyncEnabled&select=value`, { headers: hdrs });
    const d = r.ok ? await r.json() : [];
    hqSyncEnabled = !!d?.[0]?.value;
  } catch (e) {
    console.warn("讀取總倉庫存同步設定失敗，預設不同步:", e);
  }

  for (const item of items) {
    if (!item.sku || !item.qty) continue;
    // 扣官網庫存
    try {
      const curRes = await fetch(
        `${SUPABASE_URL}/rest/v1/pos_inventory_stock?sku=eq.${encodeURIComponent(item.sku)}&store_id=eq.web&select=qty`,
        { headers: hdrs }
      );
      const curRows = curRes.ok ? await curRes.json() : [];
      const curQty = curRows?.[0]?.qty || 0;
      // 這裡刻意不強制下限在0：允許缺貨時仍能結帳銷售，讓庫存可以正確扣成負數，
      // 等之後進貨點收新貨入庫時，會自動用新進的量去相抵扣掉這筆負數欠帳，回到正確的庫存數字。
      const newQty = curQty - item.qty;
      await fetch(`${SUPABASE_URL}/rest/v1/pos_inventory_stock?on_conflict=sku,store_id`, {
        method: "POST",
        headers: hdrs,
        body: JSON.stringify({
          sku: item.sku, store_id: "web", store_name: "TATA 官網",
          qty: newQty, product_name: item.name || "",
          updated_at: new Date().toISOString(),
        }),
      });
      await fetch(`${SUPABASE_URL}/rest/v1/pos_stock_logs`, {
        method: "POST", headers: hdrs,
        body: JSON.stringify({ store_id: "web", sku: item.sku, type: "web_sale", qty_change: -item.qty, ref_id: orderId, created_at: new Date().toISOString() }),
      });
    } catch (e) {
      console.warn("扣減官網庫存失敗:", item.sku, e);
    }

    // 如果開啟總倉同步，一併扣總倉庫存
    if (hqSyncEnabled) {
      try {
        const curHqRes = await fetch(
          `${SUPABASE_URL}/rest/v1/pos_inventory_stock?sku=eq.${encodeURIComponent(item.sku)}&store_id=eq.hq&select=qty`,
          { headers: hdrs }
        );
        const curHqRows = curHqRes.ok ? await curHqRes.json() : [];
        const curHqQty = curHqRows?.[0]?.qty || 0;
        const newHqQty = curHqQty - item.qty;
        await fetch(`${SUPABASE_URL}/rest/v1/pos_inventory_stock?on_conflict=sku,store_id`, {
          method: "POST",
          headers: hdrs,
          body: JSON.stringify({
            sku: item.sku, store_id: "hq", store_name: "中央倉",
            qty: newHqQty, product_name: item.name || "",
            updated_at: new Date().toISOString(),
          }),
        });
        await fetch(`${SUPABASE_URL}/rest/v1/pos_stock_logs`, {
          method: "POST", headers: hdrs,
          body: JSON.stringify({ store_id: "hq", sku: item.sku, type: "web_sale_sync", qty_change: -item.qty, ref_id: orderId, created_at: new Date().toISOString() }),
        });
      } catch (e) {
        console.warn("同步扣減總倉庫存失敗:", item.sku, e);
      }
    }
  }
}

export default async function handler(req, res) {
  // ECPay 是用 server-to-server 的方式 POST 通知付款結果，
  // 不管驗證成功或失敗，HTTP status 都必須回 200，
  // 這是 ECPay 官方規定的協定，不能用 4xx/5xx 回應，否則 ECPay 會持續重試通知。
  try {
    const data = req.body;
    const receivedCheckMac = data.CheckMacValue;

    const cfg = await loadEcpayConfig();
    const HASH_KEY = cfg?.hashKey || DEFAULT_HASH_KEY;
    const HASH_IV = cfg?.hashIV || DEFAULT_HASH_IV;

    // 驗證檢查碼：把收到的參數（除了 CheckMacValue 本身）重新計算一次，
    // 比對是否跟 ECPay 傳來的一致，確認這個通知真的是 ECPay 發出的，不是偽造的請求
    const paramsToVerify = { ...data };
    delete paramsToVerify.CheckMacValue;
    const expectedCheckMac = generateCheckMacValue(paramsToVerify, HASH_KEY, HASH_IV);

    if (expectedCheckMac !== receivedCheckMac) {
      console.warn("ECPay 通知檢查碼不符，可能是偽造請求:", data.MerchantTradeNo);
      res.status(200).send("0|FAIL");
      return;
    }
    // 檢查碼通過後，才把「後台付款連結」產生的 R? 尾碼還原成原訂單號（後面都用原訂單號查單、更新）
    data.MerchantTradeNo = baseOrderId(data.MerchantTradeNo);

    if (data.RtnCode !== "1") {
      // 付款失敗：訂單在 pos_orders 裡會繼續停留在 pending 狀態，
      // 不更新成 sale，不會被誤計入正式業績統計
      console.warn("ECPay 付款失敗:", data.MerchantTradeNo, data.RtnMsg);
      res.status(200).send("1|OK"); // 即使付款失敗，回應 ECPay 的格式仍要是 1|OK，代表「我方已收到通知」
      return;
    }

    // 付款成功，把之前在 ecpay-checkout 階段已寫入的 pending 訂單，更新成正式的 sale 狀態，
    // 這樣 ERP 那邊的所有銷售分析功能，就會自動把這筆訂單納入計算，不需要額外修改 ERP 任何程式碼。
    try {
      // 先查詢這筆訂單目前的狀態跟商品明細。ECPay官方協定會在沒收到200回應時持續重試通知，
      // 所以同一筆訂單有可能收到不只一次「付款成功」通知——一定要先確認「目前還是pending」
      // 才能扣庫存，避免同一筆訂單被重複扣兩次庫存(這是防重複扣款的關鍵保護)。
      const orderRes = await fetch(
        `${SUPABASE_URL}/rest/v1/pos_orders?id=eq.${data.MerchantTradeNo}&select=type,items,promo_code,member_id,total,subtotal,discount,customer_email,customer_phone,member_name,recipient_name,ship_address,invoice_info`,
        { headers: { "apikey": SUPABASE_ANON_KEY, "Authorization": "Bearer " + SUPABASE_ANON_KEY } }
      );
      const orderRows = orderRes.ok ? await orderRes.json() : [];
      const order = orderRows?.[0];
      const isFirstTimeConfirm = order && order.type === "pending";

      const updateRes = await fetch(
        `${SUPABASE_URL}/rest/v1/pos_orders?id=eq.${data.MerchantTradeNo}`,
        {
          method: "PATCH",
          headers: {
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": "Bearer " + SUPABASE_ANON_KEY,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            type: "sale",
            // 如果這筆待付款訂單剛好已被「逾時未付款自動取消」標記，但顧客其實付款成功了，
            // 要把取消標記清掉，訂單才會正常出貨(庫存、優惠券、發票都在下面照常處理)
            order_status: null,
            payment_status: null,
            note: `ECPay付款成功，交易序號:${data.TradeNo || ""}`,
          }),
        }
      );
      if (!updateRes.ok) {
        console.error("更新訂單狀態失敗:", data.MerchantTradeNo, await updateRes.text());
      } else {
        console.log("ECPay 付款成功，訂單已更新:", data.MerchantTradeNo, data.TradeAmt);
      }

      // 只有「第一次」從pending確認成sale，才扣庫存；如果是ECPay重複通知(訂單已經是sale了)，
      // 這裡就跳過，不會重複扣。
      if (isFirstTimeConfirm && Array.isArray(order.items) && order.items.length > 0) {
        await deductInventoryForOrder(order.items, data.MerchantTradeNo);
      }

      // 付款首次確認成功，才把這筆訂單用到的優惠券標記成「已使用」，連結到這筆訂單。
      // 特意放在付款「成功確認」這一步才標記，不是在ecpay-checkout建立待付款訂單時就標記，
      // 是因為待付款訂單有可能被放棄不付款，若那時候就消耗掉優惠券，客人等於白白損失一張券。
      if (isFirstTimeConfirm && order.promo_code) {
        const usedCouponIds = order.promo_code.split(",").map((s) => s.trim()).filter(Boolean);
        for (const mcId of usedCouponIds) {
          try {
            await fetch(`${SUPABASE_URL}/rest/v1/member_coupons?id=eq.${encodeURIComponent(mcId)}`, {
              method: "PATCH",
              headers: {
                "apikey": SUPABASE_ANON_KEY,
                "Authorization": "Bearer " + SUPABASE_ANON_KEY,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ status: "used", used_at: new Date().toISOString(), used_order_id: data.MerchantTradeNo }),
            });
          } catch (e) {
            console.warn("標記優惠券已使用失敗:", mcId, e);
          }
        }
      }
      // 付款首次確認成功，才觸發電子發票開立。官網固定走綠界(不需要像POS門市那樣判斷是不是
      // 「本店自行收款」，因為官網本來就是TATA自己收款、自己開票，跟百貨專櫃那套完全無關)。
      // 特意放在付款「成功確認」這一步，不是建立待付款訂單時就開票，避免客人棄單卻已經開了發票要作廢。
      if (isFirstTimeConfirm) {
        try {
          // 失敗時依後台「通知設定」自動重試(預設2次、每次間隔3秒)，最終仍失敗才記錄並寄通知信
          const ncfg = await loadNotifyConfig();
          const inv = await issueWebInvoiceWithRetry({
            base: req.headers.origin || "https://" + req.headers.host,
            order, orderId: data.MerchantTradeNo, internalKey: internalKey(),
            retries: retryCount(ncfg), delayMs: retryDelayMs(ncfg),
          });
          if (inv.ok) {
            await fetch(`${SUPABASE_URL}/rest/v1/pos_orders?id=eq.${data.MerchantTradeNo}`, {
              method: "PATCH",
              headers: { "apikey": SUPABASE_ANON_KEY, "Authorization": "Bearer " + SUPABASE_ANON_KEY, "Content-Type": "application/json" },
              body: JSON.stringify({ invoice_no: inv.invoiceNo, invoice_date: inv.invoiceDate, invoice_error: null }),
            });
          } else {
            console.error("官網發票開立失敗:", data.MerchantTradeNo, inv.error);
            await markInvoiceError(data.MerchantTradeNo, inv.error);
            if (ncfg.invoiceNotifyEnabled !== false) {
              await sendNotify("invoice_error", `【TATA ERP】官網訂單 ${data.MerchantTradeNo} 發票開立失敗`, {
                title: "官網訂單發票開立失敗",
                level: "error",
                intro: "顧客已付款成功，但系統開立電子發票失敗。請盡快補開，以免超過開立期限。",
                rows: [
                  ["訂單編號", data.MerchantTradeNo],
                  ["訂單金額", "NT$ " + (data.TradeAmt || order.total)],
                  ["自動嘗試", inv.attempts + " 次，皆失敗"],
                  ["失敗原因", inv.error],
                ],
                actionLabel: "前往補開發票",
                actionUrl: ERP_URL,
              }, ncfg);
            }
          }
        } catch (e) {
          console.error("官網發票開立時發生錯誤:", data.MerchantTradeNo, e);
          await markInvoiceError(data.MerchantTradeNo, "開票時發生錯誤：" + (e && e.message ? e.message : e));
        }
      }
      // 付款首次確認成功，才寄「訂單確認信」給訂單上的 Email（需在 ERP 訊息中心開啟；預設關閉）。
      // 寄信失敗只記 log，不影響付款流程；重複通知不會重寄。
      if (isFirstTimeConfirm) {
        try {
          const m = await sendOrderConfirmation({ ...order, id: data.MerchantTradeNo });
          if (m.sent) console.log("訂單確認信已寄出:", data.MerchantTradeNo);
          else if (!m.skipped) console.warn("訂單確認信寄送失敗:", data.MerchantTradeNo, m.error);
        } catch (e) { console.warn("寄訂單確認信時發生錯誤:", e); }
      }
    } catch (e) {
      console.error("更新訂單狀態時發生錯誤:", e);
    }

    res.status(200).send("1|OK");
  } catch (e) {
    console.error("ECPay notify error:", e);
    // 即使發生錯誤，也要回 200，避免 ECPay 因為收不到正確格式而一直重試
    res.status(200).send("0|FAIL");
  }
}
