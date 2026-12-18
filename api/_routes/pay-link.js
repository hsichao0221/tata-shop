// ERP 後台「催款／付款連結」：由後端用員工身分代為產生綠界付款表單，
// 綠界的 HashKey／HashIV 只在伺服器端使用，不再經過瀏覽器。
// - 金額一律用資料庫裡這筆訂單的合計，不信任前端傳來的數字
// - 只有「待付款（type=pending）」的訂單可以產生
// - 每次產生都換一個新的 MerchantTradeNo（訂單號＋R＋1碼），因為綠界不接受同一個編號重複建立；
//   付款通知回來時，ecpay-notify 會把尾巴的 R? 去掉，對回原本的訂單。
import crypto from "crypto";
import { requireInvoiceAuth } from "../_authGuard.js";
import { generateCheckMacValue } from "../_ecpayUtils.js";

const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const ECPAY_URL_TEST = "https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5";
const ECPAY_URL_PROD = "https://payment.ecpay.com.tw/Cashier/AioCheckOut/V5";
const DEFAULT_MERCHANT_ID = "2000132";
const DEFAULT_HASH_KEY = "5294y06JbISpM5x9";
const DEFAULT_HASH_IV = "v77hoKGq4kWxNNIS";
const ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

const H = () => ({ apikey: SERVICE_KEY, Authorization: "Bearer " + SERVICE_KEY });

function taipeiNow() {
  const d = new Date(Date.now() + 8 * 3600 * 1000), p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  if (!(await requireInvoiceAuth(req, res))) return;
  try {
    const orderId = String((req.body || {}).orderId || "");
    if (!/^[A-Za-z0-9]{1,18}$/.test(orderId)) { res.status(400).json({ error: "訂單編號格式不正確，或超過可產生連結的長度" }); return; }

    const [oRes, cRes] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/pos_orders?id=eq.${encodeURIComponent(orderId)}&select=id,type,total,items`, { headers: H() }),
      fetch(`${SUPABASE_URL}/rest/v1/erp_settings?key=eq.ecpayConfig&select=value`, { headers: H() }),
    ]);
    const order = (oRes.ok ? await oRes.json() : [])[0];
    if (!order) { res.status(404).json({ error: "找不到這筆訂單" }); return; }
    if (order.type !== "pending") { res.status(409).json({ error: "這筆訂單不是待付款狀態，不能產生付款連結" }); return; }
    const total = Math.round(Number(order.total) || 0);
    if (total <= 0) { res.status(409).json({ error: "訂單金額不正確" }); return; }

    const cfg = (cRes.ok ? await cRes.json() : [])[0]?.value;
    const hasCfg = cfg && typeof cfg === "object" && cfg.merchantId && cfg.hashKey && cfg.hashIV;
    if (hasCfg && cfg.enableERP === false) { res.status(409).json({ error: "金流設定未開啟「ERP 補單」" }); return; }
    const MERCHANT_ID = hasCfg ? cfg.merchantId : DEFAULT_MERCHANT_ID;
    const HASH_KEY = hasCfg ? cfg.hashKey : DEFAULT_HASH_KEY;
    const HASH_IV = hasCfg ? cfg.hashIV : DEFAULT_HASH_IV;
    const url = hasCfg && cfg.env === "prod" ? ECPAY_URL_PROD : ECPAY_URL_TEST;

    const suffix = "R" + ALNUM[crypto.randomInt(ALNUM.length)];
    const itemName = (Array.isArray(order.items) ? order.items : []).map((i) => `${i.name || i.sku || "商品"} x${i.qty || 1}`).join("#").slice(0, 200) || "TATA訂單";
    const baseUrl = `https://${req.headers.host}`;
    const params = {
      MerchantID: MERCHANT_ID,
      MerchantTradeNo: orderId + suffix,
      MerchantTradeDate: taipeiNow(),
      PaymentType: "aio",
      TotalAmount: total,
      TradeDesc: "TATA線上商店訂單",
      ItemName: itemName,
      ReturnURL: `${baseUrl}/api/ecpay-notify`,
      ChoosePayment: "Credit",
      EncryptType: 1,
      OrderResultURL: `${baseUrl}/api/order-result`,
    };
    res.status(200).json({ checkoutUrl: url, params: { ...params, CheckMacValue: generateCheckMacValue(params, HASH_KEY, HASH_IV) } });
  } catch (e) {
    console.error("pay-link error:", e);
    res.status(500).json({ error: "產生付款連結失敗，請稍後再試" });
  }
}
