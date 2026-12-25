// 促銷活動計算共用邏輯（官網 tata-shop 與 ERP POS 兩邊放同一份，測試案例 tests/promoCases.json 也相同）。
// 修改這支檔案時，兩個專案要一起改，並兩邊都跑 tests/promoCalc.test.mjs，結果必須完全一致。
//
// 向下相容：promotions 新欄位 start_date / store_ids / scope 全部可為空，空值＝原本行為
// （立即生效、全部門市、全館商品）。舊活動不用改，算出來的折扣跟以前一樣。
//
// ctx（可省略）：{ items:[{sku,name,category,tags,price,qty}], storeId, channel:"online"|"store", now }
//   - items：購物車明細。活動有「商品範圍」時，門檻與折扣只算範圍內的商品（price 要用實際單價，已扣單品折扣）
//   - items 的 noDiscount：商品被標成「不適用折扣」時，門檻與折扣都不計入這個商品（ctx.excludeNoDiscount===false 才會關閉，預設開啟）
//   - 標籤比對不分大小寫
//   - storeId：POS 目前門市；活動有指定門市時，只在這些門市生效（官網 channel==="online" 不受 store_ids 限制）

const toArr = (v) => (Array.isArray(v) ? v : []);

// 商品群組：規則可選「符合全部／符合任一」，另有獨立「排除」規則（符合排除就一律不算）
// 規則 {t, v}：tag 標籤是／notTag 標籤不是／cat 分類是／line 產品線(女裝、童裝，比對 tags)／price_gt 價格大於／price_lt 價格小於／name 名稱包含
// 價格優先用 item.listPrice(原價)，沒有就用 item.price
function ruleHit(item, r) {
  const v = r && r.v;
  const tags = toArr(item.tags).map((t) => String(t).trim().toLowerCase());
  const price = Number(item.listPrice != null ? item.listPrice : item.price) || 0;
  switch (r && r.t) {
    case "tag": return tags.includes(String(v).trim().toLowerCase());
    case "notTag": return !tags.includes(String(v).trim().toLowerCase());
    case "line": return tags.includes(String(v).trim().toLowerCase());
    case "cat": return item.category === v;
    case "price_gt": return price > Number(v);
    case "price_lt": return price < Number(v);
    case "name": return !!v && String(item.name || "").includes(v);
    default: return false;
  }
}
export function matchGroup(item, g) {
  if (!g) return false;
  const rules = toArr(g.rules).filter((r) => r && r.v !== "" && r.v != null);
  if (!rules.length) return false;
  const exc = toArr(g.exclude).filter((r) => r && r.v !== "" && r.v != null);
  if (exc.some((r) => ruleHit(item, r))) return false;
  return g.mode === "all" ? rules.every((r) => ruleHit(item, r)) : rules.some((r) => ruleHit(item, r));
}

export function itemMatchesList(item, lst) {
  const l = lst || {};
  const skus = toArr(l.skus), cats = toArr(l.categories), tags = toArr(l.tags), kws = toArr(l.name_keywords), groups = toArr(l.groups);
  if (skus.length && (skus.includes(item.sku) || skus.includes(item.variantSku))) return true;
  if (cats.length && cats.includes(item.category)) return true;
  if (tags.length) {
    const want = tags.map((t) => String(t).trim().toLowerCase());
    if (toArr(item.tags).some((t) => want.includes(String(t).trim().toLowerCase()))) return true;
  }
  if (kws.length && kws.some((k) => k && String(item.name || "").includes(k))) return true;
  if (groups.length && groups.some((g) => matchGroup(item, g))) return true;
  return false;
}

function listIsEmpty(l) {
  const x = l || {};
  return !toArr(x.skus).length && !toArr(x.categories).length && !toArr(x.tags).length && !toArr(x.name_keywords).length && !toArr(x.groups).length;
}

export function hasScope(promo) {
  const s = promo && promo.scope;
  return !!s && (!listIsEmpty(s.include) || !listIsEmpty(s.exclude));
}

// 活動範圍內的小計與件數；沒有範圍或沒有明細時，沿用整張單的小計與件數
export function scopedTotals(promo, subtotal, qty, ctx) {
  const hasItems = !!ctx && Array.isArray(ctx.items);
  const skipND = hasItems && ctx.excludeNoDiscount !== false && ctx.items.some((it) => it.noDiscount);
  if (!hasItems || (!hasScope(promo) && !skipND)) return { subtotal, qty };
  const sc = promo.scope || {};
  const inc = sc.include, exc = sc.exclude;
  let s = 0, q = 0;
  ctx.items.forEach((it) => {
    if (skipND && it.noDiscount) return;
    const inInclude = listIsEmpty(inc) ? true : itemMatchesList(it, inc);
    const inExclude = listIsEmpty(exc) ? false : itemMatchesList(it, exc);
    if (inInclude && !inExclude) {
      const n = Number(it.qty) || 0;
      s += (Number(it.price) || 0) * n;
      q += n;
    }
  });
  return { subtotal: s, qty: q };
}

// 這個活動「現在、在這個門市／通路」能不能用（啟用、開始與結束時間、指定門市）
export function promoInWindow(promo, ctx) {
  if (!promo || !promo.active) return false;
  const now = ctx && ctx.now ? new Date(ctx.now) : new Date();
  if (promo.start_date && new Date(promo.start_date) > now) return false;
  if (promo.expire_date && new Date(promo.expire_date) < now) return false;
  const stores = toArr(promo.store_ids);
  if (stores.length && ctx && ctx.channel !== "online" && ctx.storeId != null && !stores.includes(ctx.storeId)) return false;
  return true;
}

export function isPromotionEligible(promo, subtotal, qty, ctx) {
  if (!promoInWindow(promo, ctx)) return false;
  const t = scopedTotals(promo, subtotal, qty, ctx);
  if (promo.type === "spend_threshold") return t.subtotal > 0 && t.subtotal >= (promo.condition_value || 0);
  if (promo.type === "qty_threshold") return t.qty > 0 && t.qty >= (promo.condition_value || 0);
  if (promo.type === "qty_tiered") return Array.isArray(promo.tiers) && promo.tiers.some((x) => t.qty >= x.qty);
  return false;
}

function applyOne(discountType, value, base) {
  if (discountType === "percent") {
    // value 是折數（9＝9折）：打完折剩多少，原價減剩餘就是折扣金額
    // 折數必須在 0～10 之間；資料填錯（例如 500）時視為無折扣，避免算出負數折扣
    const v = Number(value) || 10;
    if (!(v > 0 && v <= 10)) return 0;
    const remaining = base * (v / 10);
    return Math.max(0, Math.min(Math.round(base - remaining), base));
  }
  return Math.max(0, Math.min(Math.round(Number(value) || 0), base));
}

export function calcPromotionDiscount(promo, subtotal, qty, ctx) {
  if (!isPromotionEligible(promo, subtotal, qty, ctx)) return 0;
  const t = scopedTotals(promo, subtotal, qty, ctx);
  if (promo.type === "spend_threshold" || promo.type === "qty_threshold") return applyOne(promo.discount_type, promo.discount_value, t.subtotal);
  if (promo.type === "qty_tiered") {
    const tier = promo.tiers.filter((x) => t.qty >= x.qty).sort((a, b) => b.qty - a.qty)[0];
    if (!tier) return 0;
    return applyOne(tier.discount_type, tier.discount_value, t.subtotal);
  }
  return 0;
}

export function filterByChannel(promotions, channel) {
  const key = channel === "online" ? "channel_online" : "channel_store";
  return (promotions || []).filter((p) => p[key] !== false);
}

// 可疊加的全部加總 vs 不可疊加的取單一最高，兩者取較優；總折扣不超過整張單小計
export function combinePromotionDiscounts(promotions, subtotal, qty, ctx) {
  const eligible = (promotions || []).filter((p) => isPromotionEligible(p, subtotal, qty, ctx));
  const stackableTotal = eligible.filter((p) => p.stackable).reduce((sum, p) => sum + calcPromotionDiscount(p, subtotal, qty, ctx), 0);
  const nonStackableBest = Math.max(0, ...eligible.filter((p) => !p.stackable).map((p) => calcPromotionDiscount(p, subtotal, qty, ctx)));
  return Math.min(Math.max(stackableTotal, nonStackableBest), subtotal);
}

export function getAppliedPromotions(promotions, subtotal, qty, ctx) {
  const eligible = (promotions || []).filter((p) => isPromotionEligible(p, subtotal, qty, ctx));
  const stackable = eligible.filter((p) => p.stackable);
  const stackableTotal = stackable.reduce((sum, p) => sum + calcPromotionDiscount(p, subtotal, qty, ctx), 0);
  let best = null, bestD = 0;
  eligible.filter((p) => !p.stackable).forEach((p) => {
    const d = calcPromotionDiscount(p, subtotal, qty, ctx);
    if (d > bestD) { best = p; bestD = d; }
  });
  if (stackableTotal >= bestD) return stackable.filter((p) => calcPromotionDiscount(p, subtotal, qty, ctx) > 0);
  return best ? [best] : [];
}
