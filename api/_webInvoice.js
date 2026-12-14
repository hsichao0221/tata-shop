// 官網訂單開發票：把「訂單 → 傳給 /api/einvoice-issue 的參數」集中在這裡，
// 付款成功通知(ecpay-notify)與漏開補開(einvoice-retry)共用同一套，避免兩邊規則不一致。
export function buildWebIssueBody(order, orderId) {
  const ii = order.invoice_info || {};
  // 發票明細合計必須等於客人實付金額(綠界會檢查)：有運費或優惠時商品加總會對不上，
  // 這時改開一行「線上訂單商品合計」，確保發票金額＝實付金額
  const lines = (order.items || []).map((i) => ({ name: i.name, qty: i.qty, unit: "件", price: i.price, amount: i.price * i.qty }));
  const sum = lines.reduce((a, x) => a + x.amount, 0);
  const total = Math.round(order.total);
  const items = sum === total ? lines : [{ name: "線上訂單商品合計", qty: 1, unit: "式", price: total, amount: total }];
  let kind;
  if (ii.type === "carrier") kind = { invoiceType: "carrier", carrierType: "3", carrierNum: ii.carrierNum };
  else if (ii.type === "donate") kind = { invoiceType: "donation", loveCode: ii.loveCode };
  else if (ii.type === "company") kind = { invoiceType: "carrier", carrierType: "1", buyerIdentifier: ii.taxId, buyerName: ii.companyName }; // 統編發票存綠界載具(Print=0)，電子寄送
  else if (ii.type === "email") kind = { invoiceType: "carrier", carrierType: "1" }; // 綠界會員載具，發票寄Email
  else kind = { invoiceType: "print" }; // 沒選的舊訂單維持原本：列印
  return {
    orderId,
    source: "web",
    items,
    totalAmount: order.total,
    ...kind,
    buyerEmail: order.customer_email || "",
    buyerPhone: order.customer_phone || "",
    buyerName: ii.type === "company" ? ii.companyName : (order.member_name || ""),
    productServiceId: process.env.ECPAY_EINVOICE_ONLINE_PRODUCT_SERVICE_ID || "",
  };
}

// 開票失敗時記錄原因在訂單上(pos_orders.invoice_error)，ERP「發票管理」的「待補開」清單會顯示，
// 開成功後會清掉。這個欄位不影響任何其他功能。
const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
const SERVER_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
export async function markInvoiceError(orderId, msg) {
  if (!SERVER_KEY) return;
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/pos_orders?id=eq.${encodeURIComponent(orderId)}`, {
      method: "PATCH",
      headers: { apikey: SERVER_KEY, Authorization: "Bearer " + SERVER_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ invoice_error: String(msg).slice(0, 300) }),
    });
  } catch (e) { console.warn("記錄開票失敗原因時出錯:", e); }
}
