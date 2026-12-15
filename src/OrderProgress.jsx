// 顧客端「訂單進度」：會員中心訂單與免登入查詢頁共用。
// 進度判斷依 ERP「訂單狀態設定」(shop_orderStatusRules，ERP 儲存時同步一份給官網讀)，
// 白話說明文字可在 ERP 設定(shop_orderProgressText)，沒設定就用下面的預設。
import { useEffect, useState } from "react";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase.js";

// 與 ERP DEFAULT_ORDER_STATUS_RULES 一致；官網讀不到設定時的備援
export const DEFAULT_RULES = {
  orderStatuses: ["待確認", "已確認", "已完成", "已取消"],
  shippingStatuses: ["備貨中", "發貨中", "已取貨", "已到達", "已提交"],
  meaning: { cancelledOrderLabel: "已取消", shippedLabel: "發貨中", deliveredShippingLabel: "已取貨" },
};
export const DEFAULT_TEXT = {
  pending: "尚未收到付款，完成付款後我們才會開始處理訂單。",
  preparing: "我們已收到您的付款，正在準備商品。",
  shipped: "商品已交給物流，請留意收貨通知。",
  delivered: "商品已送達，感謝您的購買。",
  cancelled: "這筆訂單已取消。",
  returned: "這筆訂單已辦理退貨。",
};
export const STEPS = ["訂單成立", "已付款", "備貨中", "已出貨", "已送達"];

let cache = null;
export function useProgressConfig() {
  const [cfg, setCfg] = useState(cache || { rules: DEFAULT_RULES, text: DEFAULT_TEXT });
  useEffect(() => {
    if (cache) return;
    fetch(`${SUPABASE_URL}/rest/v1/erp_settings?key=in.(shop_orderStatusRules,shop_orderProgressText)&select=key,value`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => {
        const get = (k) => (Array.isArray(rows) ? rows.find((x) => x.key === k)?.value : null);
        const r = get("shop_orderStatusRules"), t = get("shop_orderProgressText");
        cache = {
          rules: { ...DEFAULT_RULES, ...(r || {}), meaning: { ...DEFAULT_RULES.meaning, ...((r && r.meaning) || {}) } },
          text: { ...DEFAULT_TEXT, ...Object.fromEntries(Object.entries(t || {}).filter(([, v]) => typeof v === "string" && v.trim())) },
        };
        setCfg(cache);
      })
      .catch(() => {});
  }, []);
  return cfg;
}

// 回傳 { terminal: null|"cancelled"|"returned", idx: 0~4, key, label, color, text }
export function computeProgress(order, cfg) {
  const { rules, text } = cfg || { rules: DEFAULT_RULES, text: DEFAULT_TEXT };
  const M = rules.meaning || DEFAULT_RULES.meaning;
  const type = order?.type, os = order?.order_status;
  if (type === "void" || type === "cancelled" || os === M.cancelledOrderLabel || os === "已取消") {
    return { terminal: "cancelled", idx: -1, label: "已取消", color: "#999", text: text.cancelled };
  }
  if (type === "return") return { terminal: "returned", idx: -1, label: "已退貨", color: "#c0392b", text: text.returned };
  if (type === "pending") return { terminal: null, idx: 0, label: "待付款", color: "#e67e22", text: text.pending };
  const list = rules.shippingStatuses || [];
  const iShip = list.indexOf(M.shippedLabel), iCur = list.indexOf(order?.shipping_status);
  if (order?.shipping_status === M.deliveredShippingLabel || order?.delivered_at) {
    return { terminal: null, idx: 4, label: "已送達", color: "#27ae60", text: text.delivered };
  }
  if (iShip >= 0 && iCur >= iShip) return { terminal: null, idx: 3, label: "已出貨", color: "#2980b9", text: text.shipped };
  return { terminal: null, idx: 2, label: "已付款・備貨中", color: "#27ae60", text: text.preparing };
}

export default function OrderProgress({ order, cfg }) {
  const p = computeProgress(order, cfg);
  const showTrack = p.idx >= 3 && order?.tracking_no;
  return (
    <div style={{ marginBottom: 16, padding: "14px 12px", background: "#fff", border: "1px solid #eee", borderRadius: 8 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: "#666", marginBottom: 12 }}>訂單進度</div>
      {p.terminal ? (
        <div style={{ fontSize: 14, fontWeight: 700, color: p.color }}>{p.label}</div>
      ) : (
        <div style={{ display: "flex", alignItems: "flex-start" }}>
          {STEPS.map((label, i) => {
            const done = i < p.idx || (p.idx === 4 && i === 4);
            const cur = i === p.idx && !done;
            const dot = done ? "#27ae60" : cur ? "#222" : "#ddd";
            return (
              <div key={label} style={{ flex: 1, minWidth: 0, textAlign: "center", position: "relative" }}>
                {i > 0 && <div style={{ position: "absolute", top: 9, left: "-50%", width: "100%", height: 2, background: i <= p.idx ? "#27ae60" : "#ddd" }} />}
                <div style={{ position: "relative", width: 20, height: 20, borderRadius: "50%", background: dot, color: "#fff", fontSize: 11, lineHeight: "20px", margin: "0 auto" }}>{done ? "✓" : ""}</div>
                <div style={{ marginTop: 6, fontSize: 11, color: done || cur ? "#222" : "#aaa", fontWeight: cur ? 700 : 400 }}>{label}</div>
              </div>
            );
          })}
        </div>
      )}
      <div style={{ marginTop: 12, fontSize: 12, color: "#666", lineHeight: 1.7 }}>{p.text}</div>
      {showTrack && (
        <div style={{ marginTop: 8, fontSize: 12, color: "#666" }}>
          物流單號：<b style={{ color: "#222" }}>{[order.tracking_co, order.tracking_no].filter(Boolean).join(" ")}</b>
        </div>
      )}
    </div>
  );
}
