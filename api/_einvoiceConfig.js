// 電子發票(綠界B2C)的帳號設定來源：
// 1) 後台「金流與發票設定 → 電子發票」存的 erp_settings.einvoiceConfig(特店編號/HashKey/HashIV 都填完整才採用，
//    env = "test" → 綠界測試站、"prod" → 正式站)，讓每個客戶可以在後台填自己的綠界帳號；
// 2) 沒填或不完整時，退回Vercel環境變數(原本的做法)，所以沒設定時行為完全不變。
const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
const SERVER_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

export async function loadEinvoiceCreds() {
  // 金鑰屬於機密，只有service role金鑰才讀得到這筆設定；沒有service role金鑰就直接走環境變數
  if (SERVER_KEY) {
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/erp_settings?key=eq.einvoiceConfig&select=value`, {
        headers: { apikey: SERVER_KEY, Authorization: "Bearer " + SERVER_KEY },
      });
      if (r.ok) {
        const rows = await r.json();
        const c = rows && rows[0] && rows[0].value;
        if (c && typeof c === "object" && c.merchantId && c.hashKey && c.hashIV) {
          return {
            MERCHANT_ID: String(c.merchantId).trim(),
            HASH_KEY: String(c.hashKey).trim(),
            HASH_IV: String(c.hashIV).trim(),
            ENV: c.env === "prod" ? "prod" : "stage",
            source: "erp_settings",
          };
        }
      }
    } catch (e) {
      console.warn("讀取電子發票設定失敗，改用環境變數:", e);
    }
  }
  return {
    MERCHANT_ID: process.env.ECPAY_EINVOICE_MERCHANT_ID,
    HASH_KEY: process.env.ECPAY_EINVOICE_HASHKEY,
    HASH_IV: process.env.ECPAY_EINVOICE_HASHIV,
    ENV: process.env.ECPAY_EINVOICE_ENV || "stage",
    source: "env",
  };
}
