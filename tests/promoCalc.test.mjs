// 跑法：node tests/promoCalc.test.mjs   （官網 tata-shop 與 ERP 兩邊用同一份案例，結果必須全數通過）
import fs from "node:fs";
import { combinePromotionDiscounts, getAppliedPromotions, filterByChannel } from "../src/shared/promoCalc.js";
const cases = JSON.parse(fs.readFileSync(new URL("./promoCases.json", import.meta.url), "utf8"));
let ok = 0, bad = 0;
for (const c of cases) {
  let promos = c.promotions;
  const ctx = { ...c.ctx, items: c.items };
  if (c.ctx.filterChannel) promos = filterByChannel(promos, c.ctx.channel);
  let subtotal = c.items.reduce((a, i) => a + i.price * i.qty, 0), qty = c.items.reduce((a, i) => a + i.qty, 0);
  if (c.ctx.noItems) { subtotal = c.ctx.subtotal; qty = c.ctx.qty; delete ctx.items; }
  const got = combinePromotionDiscounts(promos, subtotal, qty, ctx);
  let pass = got === c.expected;
  if (c.applied) pass = pass && JSON.stringify(getAppliedPromotions(promos, subtotal, qty, ctx).map((p) => p.id)) === JSON.stringify(c.applied);
  if (pass) ok++; else { bad++; console.log("FAIL", c.name, "期望", c.expected, "實際", got); }
}
console.log(`通過 ${ok} / ${ok + bad}`);
process.exit(bad ? 1 : 0);
