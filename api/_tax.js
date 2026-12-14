// 稅別判定（伺服器端）：依後台「稅別設定」與商品資料決定每個品項是應稅("1")還是免稅("3")。
// 設定 erp_settings.shop_taxConfig = { mode: "all_taxable" | "per_product" }；沒設定＝全部應稅(舊行為)。
const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
async function getSetting(key) {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/erp_settings?key=eq.${key}&select=value`, { headers: { apikey: KEY, Authorization: "Bearer " + KEY } });
    const j = r.ok ? await r.json() : [];
    return j && j[0] ? j[0].value : null;
  } catch { return null; }
}
// items: [{sku,name,...}] → 回傳每個品項加上 taxType
export async function attachTaxTypes(items) {
  const cfg = await getSetting("shop_taxConfig");
  if (!cfg || cfg.mode !== "per_product") return items.map((i) => ({ ...i, taxType: "1" }));
  const n = Number(await getSetting("shop_products_batches")) || 0;
  const map = {};
  for (let b = 0; b < n; b++) {
    const list = await getSetting(`shop_products_${b}`);
    (Array.isArray(list) ? list : []).forEach((p) => {
      if (p && p.taxType === "3") {
        if (p.sku) map[p.sku] = "3";
        (p.variants || []).forEach((v) => { if (v && v.sku) map[v.sku] = "3"; });
      }
    });
  }
  return items.map((i) => ({ ...i, taxType: i.sku && map[i.sku] === "3" ? "3" : "1" }));
}
