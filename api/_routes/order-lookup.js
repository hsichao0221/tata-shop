// 免登入訂單查詢：輸入「訂單編號 + 下單時填的 Email」才回傳，兩者要同時符合。
// 只回傳進度與商品資訊，不回傳姓名、電話、地址、付款資料(比照 Shopify 未登入只看到商品、金額與狀態)。
// 找不到與 Email 不符一律回同樣的訊息，避免被拿來試探哪些訂單編號存在。
const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

// 簡易防暴力試探：同一個 IP 每分鐘最多 8 次（單一伺服器實例內計算，只是基本防護）
const hits = new Map();
function limited(ip) {
  const now = Date.now(), arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 2000) hits.clear();
  return arr.length > 8;
}

// 跨伺服器實例共用的計數(存在資料庫 rpc_rate_hits，函式 rate_hit 只有 service_role 能呼叫)，
// 伺服器重啟或同時跑多個實例都不會讓額度被重置。資料庫讀寫失敗時回傳 null，改用上面的記憶體計數，不讓查詢整個壞掉。
async function limitedShared(ip) {
  if (!KEY || ip === "unknown") return null;
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/rate_hit`, {
      method: "POST",
      headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ p_key: "order-lookup|" + ip, p_max: 8 }),
    });
    if (!r.ok) return null;
    const v = await r.json();
    return typeof v === "boolean" ? v : null;
  } catch (e) { return null; }
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") { res.status(200).end(); return; }
  if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (await limitedShared(ip) ?? limited(ip)) { res.status(429).json({ error: "查詢太頻繁，請稍後再試" }); return; }
  const orderId = String(req.body?.orderId || "").trim().slice(0, 40);
  const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 120);
  const NOT_FOUND = { error: "找不到符合的訂單，請確認訂單編號與下單時填寫的 Email" };
  if (!orderId || !email) { res.status(400).json({ error: "請輸入訂單編號與 Email" }); return; }
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/pos_orders?id=eq.${encodeURIComponent(orderId)}&store_id=eq.web&select=id,date,time,type,order_status,shipping_status,tracking_co,tracking_no,delivered_at,ship_method,items,subtotal,discount,total,customer_email`, { headers: { apikey: KEY, Authorization: "Bearer " + KEY } });
    const o = r.ok ? (await r.json())?.[0] : null;
    if (!o || String(o.customer_email || "").trim().toLowerCase() !== email) { res.status(404).json(NOT_FOUND); return; }
    delete o.customer_email;
    o.items = (Array.isArray(o.items) ? o.items : []).map((i) => ({ name: i.name, variant: i.variant || "", qty: i.qty, price: i.price, image: i.image || "" }));
    res.status(200).json({ order: o });
  } catch (e) {
    res.status(500).json({ error: "查詢失敗，請稍後再試" });
  }
}
