import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import OrderProgress, { useProgressConfig } from "../OrderProgress.jsx";

const inputStyle = { padding: "10px 12px", border: "1px solid #ddd", borderRadius: 6, fontSize: 14, width: "100%", boxSizing: "border-box" };

// 免登入訂單查詢：訂單編號 + 下單時填的 Email。信件裡的連結會帶 ?o=訂單編號，只需再輸入 Email。
export default function OrderLookupPage() {
  const [params] = useSearchParams();
  const [orderId, setOrderId] = useState(params.get("o") || "");
  const [email, setEmail] = useState("");
  const [order, setOrder] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const cfg = useProgressConfig();

  async function submit(e) {
    e.preventDefault();
    setErr(""); setOrder(null); setBusy(true);
    try {
      const r = await fetch("/api/order-lookup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId, email }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setErr(d.error || "查詢失敗，請稍後再試");
      else setOrder(d.order);
    } catch (e2) { setErr("查詢失敗，請稍後再試"); }
    setBusy(false);
  }

  return (
    <div style={{ maxWidth: 560, margin: "0 auto", padding: "40px 16px" }}>
      <div style={{ fontSize: 20, fontWeight: 700, marginBottom: 6 }}>訂單查詢</div>
      <div style={{ color: "#999", fontSize: 13, marginBottom: 20 }}>輸入訂單編號與下單時填寫的 Email，即可查看訂單進度。</div>
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 20 }}>
        <input style={inputStyle} placeholder="訂單編號（例如 SHOP…）" value={orderId} onChange={(e) => setOrderId(e.target.value)} required />
        <input style={inputStyle} type="email" placeholder="下單時填寫的 Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <button type="submit" disabled={busy} style={{ padding: "11px 20px", background: "#222", color: "#fff", border: "none", borderRadius: 6, fontSize: 14, fontWeight: 700, cursor: "pointer", opacity: busy ? 0.6 : 1 }}>{busy ? "查詢中..." : "查詢"}</button>
      </form>
      {err && <div style={{ color: "#c0392b", fontSize: 13, marginBottom: 16 }}>{err}</div>}
      {order && (
        <div>
          <div style={{ fontSize: 12, color: "#999", marginBottom: 10 }}>訂單編號 <span style={{ fontFamily: "monospace", color: "#666" }}>{order.id}</span>　{order.date} {order.time}</div>
          <OrderProgress order={order} cfg={cfg} />
          <div style={{ border: "1px solid #eee", borderRadius: 8, padding: 14, fontSize: 13 }}>
            {(order.items || []).map((i, k) => (
              <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "6px 0", borderBottom: "1px solid #f3f3f3" }}>
                <div style={{ minWidth: 0 }}>{i.name}{i.variant && <div style={{ color: "#999", fontSize: 11 }}>{i.variant}</div>}</div>
                <div style={{ whiteSpace: "nowrap", color: "#666" }}>NT${i.price || 0} × {i.qty}</div>
              </div>
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, marginTop: 10 }}><span>訂單總額</span><span>NT${order.total}</span></div>
          </div>
          <div style={{ marginTop: 14, fontSize: 12, color: "#999" }}>想看退貨、與客服對話？請 <Link to="/login" style={{ color: "#222" }}>登入會員</Link> 後到「訂單」查看。</div>
        </div>
      )}
    </div>
  );
}
