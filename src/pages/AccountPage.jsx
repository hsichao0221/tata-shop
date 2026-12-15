import { useEffect, useMemo, useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useAuth } from "../AuthContext.jsx";
import { SUPABASE_URL, SUPABASE_ANON_KEY, fetchRegistrationSettings, missingRequiredFields, REG_FIELD_LABELS } from "../supabase.js";
import { computeCreditStatus } from "../creditLedger.js";
import OrderProgress, { computeProgress, useProgressConfig } from "../OrderProgress.jsx";

const inputStyle = { padding: "10px 12px", border: "1px solid #ddd", borderRadius: 6, fontSize: 14, width: "100%", boxSizing: "border-box" };
const labelStyle = { color: "#999", fontSize: 12, marginBottom: 4 };
const btnPrimary = { padding: "10px 20px", background: "#222", color: "#fff", border: "none", borderRadius: 6, fontSize: 13, fontWeight: 700, cursor: "pointer" };
const btnSecondary = { padding: "9px 16px", background: "none", border: "1px solid #ddd", borderRadius: 6, fontSize: 13, cursor: "pointer", color: "#666" };
const sectionCard = { border: "1px solid #eee", borderRadius: 8, padding: "18px 20px" };

export default function AccountPage() {
  const { user, member, loading: authLoading, signOut, updateEmail, updateMemberProfile } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState("profile");
  const [regCfg, setRegCfg] = useState(null);
  useEffect(() => { fetchRegistrationSettings().then(setRegCfg); }, []);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [levelSettings, setLevelSettings] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [highlightOrderId, setHighlightOrderId] = useState(null);
  const [unreadReplyOrderIds, setUnreadReplyOrderIds] = useState([]);
  const [lineLinkResult, setLineLinkResult] = useState(null); // 從LINE授權導回來後的結果訊息

  // 從LINE Login導回來時，網址會帶?lineLink=success/error，讀取後顯示明確結果，
  // 並清掉網址上的參數，避免重新整理或返回上一頁時又跳出同一個訊息。
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("lineLink");
    if (result) {
      setLineLinkResult(result);
      setTab("profile");
      window.history.replaceState({}, "", window.location.pathname);
      setTimeout(() => setLineLinkResult(null), 5000);
    }
  }, []);

  useEffect(() => {
    if (!authLoading && !user) {
      navigate("/login");
    }
  }, [authLoading, user]);

  // 讀取「客服已回覆、客人還沒看過」的訂單清單，讓「訂單」分頁能顯示未讀提示，
  // 不用客人自己想到要回去翻每一筆訂單才會發現客服回覆了。
  useEffect(() => {
    if (!member?.id) return;
    fetch(
      `${SUPABASE_URL}/rest/v1/pos_order_messages?member_id=eq.${encodeURIComponent(member.id)}&sender=eq.staff&read_by_customer=eq.false&select=order_id`,
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY } }
    )
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setUnreadReplyOrderIds([...new Set((Array.isArray(d) ? d : []).map((x) => x.order_id))]))
      .catch(() => setUnreadReplyOrderIds([]));
  }, [member]);

  // 讀取站內通知：ERP端觸發訂單狀態變化(例如已出貨)時，會把通知寫進pos_notifications，
  // 這裡讀出來顯示給客人看，是這個功能的「接收端」畫面。
  useEffect(() => {
    if (!member?.id) return;
    fetch(`${SUPABASE_URL}/rest/v1/pos_notifications?member_id=eq.${encodeURIComponent(member.id)}&select=*&order=created_at.desc`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setNotifications(Array.isArray(d) ? d : []))
      .catch(() => setNotifications([]));
  }, [member]);

  useEffect(() => {
    if (!user?.email) return;
    const orFilter = member?.id
      ? `or=(member_id.eq.${encodeURIComponent(member.id)},customer_email.eq.${encodeURIComponent(user.email)})`
      : `customer_email=eq.${encodeURIComponent(user.email)}`;
    fetch(
      `${SUPABASE_URL}/rest/v1/pos_orders?store_id=eq.web&${orFilter}&order=date.desc,time.desc&select=*`,
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY } }
    )
      .then((r) => r.json())
      .then((data) => {
        setOrders(Array.isArray(data) ? data : []);
        setLoading(false);
      })
      .catch((e) => {
        console.error("讀取訂單失敗:", e);
        setLoading(false);
      });
  }, [user, member]);

  // 讀取會員分級設定，用來算「距離下一等級還差多少」的升級進度
  useEffect(() => {
    fetch(`${SUPABASE_URL}/rest/v1/pos_member_settings?key=eq.member_levels`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setLevelSettings(Array.isArray(d) && d[0]?.value ? d[0].value : { levels: [] }))
      .catch(() => setLevelSettings({ levels: [] }));
  }, []);

  if (authLoading || !user) {
    return <div style={{ textAlign: "center", padding: 60, color: "#999" }}>載入中...</div>;
  }

  const TABS = [
    { id: "profile", label: "個人資訊" },
    { id: "credit", label: "商店購物金" },
    { id: "coupons", label: "優惠券" },
    { id: "orders", label: "訂單" },
    { id: "notifications", label: "通知" },
    { id: "wishlist", label: "追蹤清單" },
    { id: "addresses", label: "地址簿" },
  ];
  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div style={{ maxWidth: 760, margin: "0 auto", padding: "24px 16px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>{member?.name || user.email}</h1>
          {member?.member_level && (
            <span style={{ background: "#e8a33d", color: "#fff", fontSize: 11, fontWeight: 700, padding: "3px 10px", borderRadius: 12 }}>
              {member.member_level}
            </span>
          )}
        </div>
        <button onClick={signOut} style={btnSecondary}>登出</button>
      </div>

      {(() => {
        const missing = member ? missingRequiredFields(member, regCfg) : [];
        if (missing.length === 0) return null;
        return (
          <div style={{ background: "#fff4e5", color: "#8a5a00", border: "1px solid #f0c36d", borderRadius: 8, padding: "10px 14px", marginBottom: 16, fontSize: 13 }}>
            ⚠ 會員資料尚未填寫完整，缺少：{missing.map((k) => REG_FIELD_LABELS[k]).join("、")}。
            {regCfg?.blockCheckout ? "補齊後才能結帳。" : ""}
            {tab !== "profile" && (
              <button onClick={() => setTab("profile")} style={{ marginLeft: 8, background: "none", border: "none", color: "#c0392b", textDecoration: "underline", cursor: "pointer", fontSize: 13, padding: 0 }}>立即補填</button>
            )}
          </div>
        );
      })()}

      {lineLinkResult && (
        <div style={{
          background: lineLinkResult === "success" ? "#e8f5e9" : "#fdecea",
          color: lineLinkResult === "success" ? "#2e7d32" : "#c0392b",
          border: `1px solid ${lineLinkResult === "success" ? "#2e7d32" : "#c0392b"}33`,
          borderRadius: 8, padding: "10px 14px", marginBottom: 16, fontSize: 13,
        }}>
          {lineLinkResult === "success" ? "✓ LINE 已成功連結，之後可以收到LINE通知了" : "⚠ LINE 連結失敗，請稍後再試一次"}
        </div>
      )}
      <UpgradeBanner member={member} levelSettings={levelSettings} />

      <div style={{ display: "flex", gap: 4, margin: "20px 0", borderBottom: "1px solid #eee", flexWrap: "wrap" }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              padding: "10px 14px",
              background: "none",
              border: "none",
              borderBottom: tab === t.id ? "2px solid #222" : "2px solid transparent",
              fontSize: 13,
              fontWeight: tab === t.id ? 700 : 400,
              color: tab === t.id ? "#222" : "#999",
              cursor: "pointer",
            }}
          >
            {t.label}
            {t.id === "notifications" && unreadCount > 0 && (
              <span style={{ marginLeft: 5, background: "#c0392b", color: "#fff", borderRadius: 10, fontSize: 10, padding: "1px 6px", fontWeight: 700 }}>
                {unreadCount}
              </span>
            )}
            {t.id === "orders" && unreadReplyOrderIds.length > 0 && (
              <span style={{ marginLeft: 5, background: "#c0392b", color: "#fff", borderRadius: 10, fontSize: 10, padding: "1px 6px", fontWeight: 700 }}>
                {unreadReplyOrderIds.length}
              </span>
            )}
          </button>
        ))}
      </div>

      {tab === "profile" && <PersonalInfoTab key={member?.id || "no-member"} user={user} member={member} updateEmail={updateEmail} updateMemberProfile={updateMemberProfile} />}
      {tab === "credit" && <StoreCreditTab member={member} />}
      {tab === "coupons" && <CouponsTab member={member} />}
      {tab === "orders" && (
        <OrdersTab
          orders={orders}
          loading={loading}
          highlightOrderId={highlightOrderId}
          unreadReplyOrderIds={unreadReplyOrderIds}
          onMarkReplyRead={(orderId) => setUnreadReplyOrderIds((prev) => prev.filter((id) => id !== orderId))}
          member={member}
        />
      )}
      {tab === "notifications" && (
        <NotificationsTab
          notifications={notifications}
          setNotifications={setNotifications}
          onGoToOrder={(orderId) => {
            setHighlightOrderId(orderId);
            setTab("orders");
          }}
        />
      )}
      {tab === "wishlist" && <WishlistTab member={member} />}
      {tab === "addresses" && <AddressesTab member={member} />}
    </div>
  );
}

// 升級進度橫幅：算出目前消費距離下一個等級還差多少，找不到設定或已經是最高等級時不顯示
function UpgradeBanner({ member, levelSettings }) {
  if (!member || !levelSettings?.levels?.length) return null;
  const spend = member.total_spend || 0;
  const sorted = [...levelSettings.levels].sort((a, b) => (a.upgrade_amount || 0) - (b.upgrade_amount || 0));
  const next = sorted.find((l) => (l.upgrade_amount || 0) > spend);
  if (!next) return null; // 已經是最高等級，或還沒設定任何門檻
  const diff = (next.upgrade_amount || 0) - spend;
  return (
    <div style={{ background: "#f5f5f5", borderRadius: 8, padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      <div style={{ fontSize: 13, color: "#444" }}>
        🏅 升級至 <b>{next.name}</b>：單次消費滿 NT${(next.upgrade_amount || 0).toLocaleString()} 即可升級，還差 NT${diff.toLocaleString()}
      </div>
      <Link to="/products" style={{ fontSize: 12, color: "#c0392b" }}>繼續逛逛 →</Link>
    </div>
  );
}

// 個人資訊：合併姓名/電話/生日/性別編輯、Email(含驗證標記)、密碼修改入口、訂閱偏好
function PersonalInfoTab({ user, member, updateEmail, updateMemberProfile }) {
  const [form, setForm] = useState({
    name: member?.name || "",
    phone: member?.phone || "",
    birthday: member?.birthday || "",
    gender: member?.gender || "",
  });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const [regCfg, setRegCfg] = useState(null);
  useEffect(() => { fetchRegistrationSettings().then(setRegCfg); }, []);
  // 商家設為「必填」且目前還沒填的欄位：用橘色框和「必填」標記提醒，填好後自動恢復正常樣式
  const needFill = (k) => regCfg?.fields?.[k] === "required" && !String(form[k] ?? "").trim();
  const fieldStyle = (k) => (needFill(k) ? { ...inputStyle, border: "1.5px solid #e08a00", background: "#fff8ec" } : inputStyle);
  const fieldLabel = (k, text) => (
    <div style={{ ...labelStyle, color: needFill(k) ? "#b36b00" : labelStyle.color, fontWeight: needFill(k) ? 700 : 400 }}>
      {text}
      {regCfg?.fields?.[k] === "required" && (
        <span style={{ marginLeft: 6, fontSize: 11, color: needFill(k) ? "#fff" : "#999", background: needFill(k) ? "#e08a00" : "transparent", borderRadius: 4, padding: needFill(k) ? "1px 6px" : 0 }}>
          {needFill(k) ? "請填寫（必填）" : "必填"}
        </span>
      )}
    </div>
  );

  const [newEmail, setNewEmail] = useState("");
  const [emailSaving, setEmailSaving] = useState(false);
  const [emailMsg, setEmailMsg] = useState(null);

  const [subs, setSubs] = useState({ email_subscribe: !!member?.email_subscribe, sms_subscribe: !!member?.sms_subscribe });
  const [subsSaving, setSubsSaving] = useState(false);

  async function handleSave(e) {
    e.preventDefault();
    setMsg(null);
    const missingKeys = ["name", "phone", "birthday", "gender"].filter(needFill);
    if (missingKeys.length > 0) {
      setMsg({ type: "error", text: "請填寫必填欄位：" + missingKeys.map((k) => REG_FIELD_LABELS[k]).join("、") });
      return;
    }
    setSaving(true);
    const { error } = await updateMemberProfile({
      name: form.name.trim(),
      phone: form.phone.trim(),
      birthday: form.birthday,
      gender: form.gender,
    });
    setSaving(false);
    setMsg(error ? { type: "error", text: error.message } : { type: "success", text: "個人資料已更新" });
  }

  async function handleEmailSubmit(e) {
    e.preventDefault();
    if (!newEmail.trim() || newEmail.trim() === user.email) return;
    setEmailSaving(true);
    setEmailMsg(null);
    const { error } = await updateEmail(newEmail.trim());
    setEmailSaving(false);
    setEmailMsg(
      error
        ? { type: "error", text: error.message }
        : { type: "success", text: "已寄出確認信到新信箱，請點擊信裡的連結完成變更。變更完成前，請繼續使用目前的信箱登入。" }
    );
  }

  async function toggleSub(key) {
    const next = { ...subs, [key]: !subs[key] };
    setSubs(next);
    setSubsSaving(true);
    await updateMemberProfile({ [key]: next[key] });
    setSubsSaving(false);
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 20 }}>
      <div style={sectionCard}>
        <h3 style={{ fontSize: 14, fontWeight: 700, marginTop: 0, marginBottom: 16 }}>會員資料</h3>
        <form onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: 14, maxWidth: 420 }}>
          <div>
            {fieldLabel("name", "姓名")}
            <input style={fieldStyle("name")} value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} />
          </div>
          <div>
            <div style={labelStyle}>電郵</div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div style={{ ...inputStyle, background: "#f8f8f8", color: "#999" }}>{user.email}</div>
              <span style={{ fontSize: 11, color: "#2e7d32", whiteSpace: "nowrap" }}>✓ 驗證完成</span>
            </div>
          </div>
          <div>
            {fieldLabel("phone", "手機號碼")}
            <input style={fieldStyle("phone")} value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} />
          </div>
          <div>
            {fieldLabel("gender", "性別")}
            <select style={fieldStyle("gender")} value={form.gender} onChange={(e) => setForm((p) => ({ ...p, gender: e.target.value }))}>
              <option value="">不透露</option>
              <option value="female">女</option>
              <option value="male">男</option>
              <option value="other">其他</option>
            </select>
          </div>
          <div>
            {fieldLabel("birthday", "生日日期")}
            <input type="date" style={fieldStyle("birthday")} value={form.birthday} onChange={(e) => setForm((p) => ({ ...p, birthday: e.target.value }))} />
          </div>
          <div>
            <div style={labelStyle}>密碼</div>
            <Link to="/update-password" style={{ fontSize: 13, color: "#c0392b" }}>設定新的密碼</Link>
          </div>
          {msg && <div style={{ fontSize: 12, color: msg.type === "error" ? "#c0392b" : "#2e7d32" }}>{msg.text}</div>}
          <button type="submit" disabled={saving} style={{ ...btnPrimary, opacity: saving ? 0.6 : 1, alignSelf: "flex-start" }}>
            {saving ? "儲存中..." : "儲存變更"}
          </button>
        </form>
      </div>

      <div style={sectionCard}>
        <h3 style={{ fontSize: 14, fontWeight: 700, marginTop: 0, marginBottom: 6 }}>變更登入信箱</h3>
        <div style={{ color: "#999", fontSize: 12, marginBottom: 12 }}>目前登入信箱：{user.email}</div>
        <form onSubmit={handleEmailSubmit} style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 380 }}>
          <input type="email" placeholder="輸入新的Email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} style={inputStyle} />
          {emailMsg && <div style={{ fontSize: 12, color: emailMsg.type === "error" ? "#c0392b" : "#2e7d32", lineHeight: 1.5 }}>{emailMsg.text}</div>}
          <button type="submit" disabled={emailSaving || !newEmail.trim()} style={{ ...btnPrimary, opacity: (emailSaving || !newEmail.trim()) ? 0.5 : 1, alignSelf: "flex-start" }}>
            {emailSaving ? "處理中..." : "更新Email"}
          </button>
        </form>
      </div>

      <div style={sectionCard}>
        <h3 style={{ fontSize: 14, fontWeight: 700, marginTop: 0, marginBottom: 6 }}>訂單通知設定</h3>
        <div style={{ color: "#999", fontSize: 12, marginBottom: 14 }}>
          這裡設定的是訂單狀態通知（例如出貨提醒），跟上面的優惠宣傳訂閱是分開的兩件事。
        </div>
        <OrderNotifPrefs member={member} updateMemberProfile={updateMemberProfile} />
      </div>

      <div style={sectionCard}>
        <h3 style={{ fontSize: 14, fontWeight: 700, marginTop: 0, marginBottom: 16 }}>訂閱偏好</h3>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {[
            ["email_subscribe", "優惠宣傳 Email 通知"],
            ["sms_subscribe", "優惠宣傳簡訊通知"],
          ].map(([key, label]) => (
            <label key={key} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, color: "#444", cursor: "pointer" }}>
              <input type="checkbox" checked={!!subs[key]} disabled={subsSaving} onChange={() => toggleSub(key)} />
              {label}
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}

// 訂單通知設定：跟上面的行銷推播訂閱是分開的獨立機制。
// LINE連結需要走OAuth流程，這部分等訊息中心階段三串接LINE Messaging API時
// 才會真正打通，這裡先把介面骨架跟notification_prefs的讀寫做好。
function OrderNotifPrefs({ member, updateMemberProfile }) {
  const [prefs, setPrefs] = useState(member?.notification_prefs || { email: true });
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null); // {type:'ok'|'error', text}
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState(null);
  const lineLinked = !!member?.channel_identities?.line;
  // 預設值：站內通知「沒有明確關閉」就視為開啟（Email維持原本規則）；LINE 需要先連結，連結後同樣預設開啟。
  // 這個規則要跟 ERP 發送通知時的判斷一致（ERP：inapp !== false；line 已連結且 !== false）。
  const isOn = (key) => {
    if (key === "inapp") return prefs.inapp !== false;
    if (key === "line") return lineLinked && prefs.line !== false;
    return !!prefs[key];
  };

  async function togglePref(key) {
    const prevPrefs = prefs;
    const next = { ...prefs, [key]: !isOn(key) };
    setPrefs(next);
    setSaving(true);
    setFeedback(null);
    const result = await updateMemberProfile({ notification_prefs: next });
    setSaving(false);
    if (result?.error) {
      setPrefs(prevPrefs); // 儲存失敗，把打勾狀態復原，避免畫面顯示跟資料庫實際不一致
      setFeedback({ type: "error", text: "儲存失敗，請稍後再試" });
    } else {
      setFeedback({ type: "ok", text: "已儲存" });
      setTimeout(() => setFeedback(null), 2000);
    }
  }

  async function handleLinkLine() {
    setLinking(true);
    setLinkError(null);
    try {
      const res = await fetch(`/api/line-webhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "get-login-url", memberId: member?.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.authUrl) {
        setLinking(false);
        setLinkError(data.error || "無法連結LINE，請稍後再試");
        return;
      }
      window.location.href = data.authUrl; // 跳轉到LINE的授權畫面，同意後會導回本頁
    } catch (e) {
      setLinking(false);
      setLinkError("無法連結LINE，請稍後再試");
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, color: "#444", cursor: "pointer" }}>
        <input type="checkbox" checked={isOn("email")} disabled={saving} onChange={() => togglePref("email")} />
        Email 通知
      </label>
      <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, color: lineLinked ? "#444" : "#bbb" }}>
        <input type="checkbox" checked={isOn("line")} disabled={saving || !lineLinked} onChange={() => togglePref("line")} />
        LINE 通知
        {lineLinked ? (
          <span style={{ fontSize: 11, color: "#2e7d32" }}>已連結</span>
        ) : (
          <button onClick={handleLinkLine} disabled={linking}
            style={{ fontSize: 11, color: "#06C755", background: "none", border: "1px solid #06C755", borderRadius: 12, padding: "2px 10px", cursor: "pointer", opacity: linking ? 0.6 : 1 }}>
            {linking ? "連結中..." : "連結LINE"}
          </button>
        )}
      </div>
      {linkError && <div style={{ fontSize: 11, color: "#c0392b", marginTop: -6 }}>⚠ {linkError}</div>}
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, color: "#444", cursor: "pointer" }}>
        <input type="checkbox" checked={isOn("inapp")} disabled={saving} onChange={() => togglePref("inapp")} />
        站內通知（登入會員中心時顯示）
      </label>
      {feedback && (
        <div style={{ fontSize: 12, color: feedback.type === "error" ? "#c0392b" : "#2e7d32" }}>
          {feedback.type === "error" ? "⚠ " : "✓ "}{feedback.text}
        </div>
      )}
    </div>
  );
}

// 商店購物金：顯示目前餘額 + 完整收支明細(來自pos_credit_logs)
function StoreCreditTab({ member }) {
  const [logs, setLogs] = useState([]);
  const [depLogs, setDepLogs] = useState(null); // null = 讀不到訂金紀錄(退回舊版顯示，不做拆分)
  const [loading, setLoading] = useState(true);
  const memberId = member?.id;

  const typeLabel = { issue: "發放", deduct: "扣除", birthday: "生日禮", expire: "到期", welcome: "新會員禮", renew: "續卡禮", upgrade: "升等禮", referral: "推薦好友" };

  useEffect(() => {
    if (!memberId) return;
    fetch(`${SUPABASE_URL}/rest/v1/pos_credit_logs?member_id=eq.${encodeURIComponent(memberId)}&order=created_at.desc&limit=100`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        setLogs(Array.isArray(data) ? data : []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
    // 訂金(店內儲值)紀錄：拿來把「有期限的購物金」與「無期限的訂金」分開顯示；讀不到就不拆分
    fetch(`${SUPABASE_URL}/rest/v1/pos_deposit_logs?member_id=eq.${encodeURIComponent(memberId)}&order=date.asc&limit=1000`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setDepLogs(Array.isArray(d) ? d : null))
      .catch(() => setDepLogs(null));
  }, [memberId]);

  // 拆分只在「兩份紀錄都完整讀到」時進行；logs 最多讀100筆，滿了表示可能不完整，也不拆分
  const st = useMemo(() => {
    if (!memberId || depLogs === null || logs.length >= 100) return null;
    return computeCreditStatus({ creditLogs: logs, depositLogs: depLogs, balance: member?.deposit_balance || 0, soonDays: 30 });
  }, [memberId, logs, depLogs, member?.deposit_balance]);

  return (
    <div>
      <div style={{ ...sectionCard, marginBottom: 20, textAlign: "center" }}>
        <div style={{ color: "#999", fontSize: 12 }}>{st ? "目前可使用餘額" : "目前購物金餘額"}</div>
        <div style={{ fontSize: 30, fontWeight: 700, marginTop: 6 }}>NT${(st ? st.available : member?.deposit_balance || 0).toLocaleString()}</div>
        {st && (
          <div style={{ marginTop: 12, textAlign: "left", fontSize: 13, lineHeight: 1.9, borderTop: "1px solid #f0f0f0", paddingTop: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}><span>購物金</span><b>NT${st.creditValid.toLocaleString()}</b></div>
            {st.deposit + st.unlogged > 0 && (
              <div style={{ display: "flex", justifyContent: "space-between" }}><span>訂金（無使用期限）</span><b>NT${(st.deposit + st.unlogged).toLocaleString()}</b></div>
            )}
            {st.soonLots.length > 0 && (
              <div style={{ color: "#d35400", marginTop: 4 }}>
                ⏰ 即將到期：{st.soonLots.map((l) => `NT$${l.amt.toLocaleString()}（${l.exp} 到期）`).join("、")}
              </div>
            )}
            {st.expired > 0 && <div style={{ color: "#999", marginTop: 4 }}>已過期 NT${st.expired.toLocaleString()}，無法使用</div>}
          </div>
        )}
      </div>

      <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 12 }}>明細紀錄</h3>
      {loading && <div style={{ textAlign: "center", padding: 30, color: "#999" }}>載入中...</div>}
      {!loading && logs.length === 0 && (
        <div style={{ textAlign: "center", padding: 30, color: "#999" }}>目前沒有任何購物金紀錄</div>
      )}
      {!loading &&
        logs.map((log) => (
          <div key={log.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 0", borderBottom: "1px solid #f0f0f0" }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>{typeLabel[log.type] || log.type}</div>
              <div style={{ fontSize: 11, color: "#999", marginTop: 2 }}>{log.note}</div>
              <div style={{ fontSize: 11, color: "#bbb", marginTop: 2 }}>{new Date(log.created_at).toLocaleDateString()}{log.expire_date ? ` ・有效期至 ${log.expire_date}` : ""}</div>
            </div>
            <div style={{ fontSize: 15, fontWeight: 700, color: log.type === "deduct" || log.type === "expire" ? "#c0392b" : "#2e7d32" }}>
              {log.type === "deduct" || log.type === "expire" ? "-" : "+"}NT${Math.abs(log.amount || 0).toLocaleString()}
            </div>
          </div>
        ))}
    </div>
  );
}

// 優惠券：顯示會員擁有的所有優惠券(member_coupons join coupons)，區分未使用/已使用/已過期
function CouponsTab({ member }) {
  const [coupons, setCoupons] = useState([]);
  const [loading, setLoading] = useState(true);
  const memberId = member?.id;

  useEffect(() => {
    if (!memberId) return;
    fetch(
      `${SUPABASE_URL}/rest/v1/member_coupons?member_id=eq.${encodeURIComponent(memberId)}&select=*,coupons(*)&order=issued_at.desc`,
      { headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY } }
    )
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        setCoupons(Array.isArray(data) ? data : []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [memberId]);

  function formatDiscount(c) {
    if (!c) return "";
    return c.discount_type === "percent" ? `${c.discount_value} 折` : `折抵 NT$${c.discount_value}`;
  }

  const statusLabel = { unused: "可使用", used: "已使用", expired: "已過期" };

  if (loading) return <div style={{ textAlign: "center", padding: 40, color: "#999" }}>載入中...</div>;

  return (
    <div>
      {coupons.length === 0 && <div style={{ textAlign: "center", padding: 40, color: "#999" }}>目前沒有任何優惠券</div>}
      {coupons.map((mc) => {
        const c = mc.coupons;
        const isUsable = mc.status === "unused";
        return (
          <div
            key={mc.id}
            style={{
              border: `1px solid ${isUsable ? "#c0392b" : "#eee"}`,
              borderRadius: 8,
              padding: "14px 16px",
              marginBottom: 10,
              opacity: isUsable ? 1 : 0.5,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{c?.name}</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: isUsable ? "#c0392b" : "#999", marginTop: 4 }}>{formatDiscount(c)}</div>
              {c?.min_spend > 0 && <div style={{ fontSize: 11, color: "#999", marginTop: 2 }}>消費滿 NT${c.min_spend} 可用</div>}
              {c?.expire_date && <div style={{ fontSize: 11, color: "#999", marginTop: 2 }}>有效期至 {c.expire_date}</div>}
            </div>
            <span style={{ fontSize: 11, fontWeight: 700, padding: "4px 10px", borderRadius: 10, background: isUsable ? "#fdecea" : "#f0f0f0", color: isUsable ? "#c0392b" : "#999" }}>
              {statusLabel[mc.status] || mc.status}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// 追蹤清單(收藏商品)：存的是product_sku(款號層級)，跟商品頁/商品卡連結方式一致
function WishlistTab({ member }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const memberId = member?.id;

  function loadWishlist() {
    if (!memberId) return;
    setLoading(true);
    fetch(`${SUPABASE_URL}/rest/v1/member_wishlist?member_id=eq.${encodeURIComponent(memberId)}&order=added_at.desc`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        setItems(Array.isArray(data) ? data : []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }

  useEffect(() => {
    loadWishlist();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);

  async function handleRemove(id) {
    await fetch(`${SUPABASE_URL}/rest/v1/member_wishlist?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
    });
    loadWishlist();
  }

  if (loading) return <div style={{ textAlign: "center", padding: 40, color: "#999" }}>載入中...</div>;

  return (
    <div>
      {items.length === 0 && <div style={{ textAlign: "center", padding: 40, color: "#999" }}>還沒有追蹤任何商品</div>}
      {items.map((item) => (
        <div key={item.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", border: "1px solid #eee", borderRadius: 8, padding: "12px 16px", marginBottom: 10 }}>
          <Link to={`/products/${item.product_sku}`} style={{ color: "#222", textDecoration: "none", fontSize: 13, fontWeight: 700 }}>
            貨號：{item.product_sku}
          </Link>
          <button onClick={() => handleRemove(item.id)} style={{ ...btnSecondary, padding: "5px 10px", fontSize: 12, color: "#c0392b" }}>取消追蹤</button>
        </div>
      ))}
    </div>
  );
}

const payMethodLabel = { credit: "信用卡" };
const orderStatusLabel = {
  sale: { text: "已完成付款", color: "#27ae60" },
  pending: { text: "待付款", color: "#e67e22" },
  shipped: { text: "已出貨", color: "#2980b9" },
  delivered: { text: "已送達", color: "#27ae60" },
  cancelled: { text: "已取消", color: "#999" },
  "已取消": { text: "已取消（逾時未付款）", color: "#999" },
  return: { text: "退貨", color: "#c0392b" },
};

function OrdersTab({ orders, loading, highlightOrderId, unreadReplyOrderIds = [], onMarkReplyRead, member }) {
  const [expanded, setExpanded] = useState(null); // 目前展開明細的訂單id
  const progressCfg = useProgressConfig();

  // 從通知點擊「查看訂單」過來時，自動展開對應的那筆訂單，
  // 客人才能立刻看到並回覆訂單對話框，不用自己在清單裡找。
  useEffect(() => {
    if (highlightOrderId) setExpanded(highlightOrderId);
  }, [highlightOrderId]);

  function toggleExpand(orderId) {
    const next = expanded === orderId ? null : orderId;
    setExpanded(next);
    // 展開時，如果這筆訂單有未讀的客服回覆，標記成已讀，
    // 這樣客人下次回來看，未讀提示就會正確消失，不會一直卡在那裡。
    if (next && unreadReplyOrderIds.includes(orderId)) {
      fetch(
        `${SUPABASE_URL}/rest/v1/pos_order_messages?order_id=eq.${encodeURIComponent(orderId)}&sender=eq.staff&read_by_customer=eq.false`,
        {
          method: "PATCH",
          headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
          body: JSON.stringify({ read_by_customer: true }),
        }
      ).catch(() => {});
      onMarkReplyRead?.(orderId);
    }
  }

  return (
    <div>
      {loading && <div style={{ textAlign: "center", padding: 40, color: "#999" }}>載入中...</div>}
      {!loading && orders.length === 0 && (
        <div style={{ textAlign: "center", padding: 40, color: "#999" }}>目前還沒有訂單紀錄</div>
      )}
      {!loading &&
        orders.map((o) => {
          const pg = computeProgress(o, progressCfg);
          const status = { text: pg.label, color: pg.color };
          const isOpen = expanded === o.id;
          const hasUnreadReply = unreadReplyOrderIds.includes(o.id);
          return (
            <div key={o.id} style={{ border: "1px solid " + (hasUnreadReply ? "#222" : "#eee"), borderRadius: 8, marginBottom: 12, overflow: "hidden" }}>
              <div
                onClick={() => toggleExpand(o.id)}
                style={{ padding: "14px 16px", cursor: "pointer" }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                  <span style={{ fontFamily: "monospace", fontSize: 13, color: "#666" }}>{o.id}</span>
                  <span style={{ fontSize: 12, fontWeight: 700, color: status.color }}>
                    {status.text}
                    {hasUnreadReply && <span style={{ marginLeft: 6, color: "#c0392b" }}>● 客服已回覆</span>}
                  </span>
                </div>
                <div style={{ color: "#999", fontSize: 12, marginBottom: 10 }}>{o.date} {o.time}</div>

                {/* 商品縮圖列(摘要用，不管展開與否都顯示，讓客人一眼認出這筆訂單買了什麼) */}
                <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                  {(o.items || []).slice(0, 4).map((item, i) => (
                    <div key={i} style={{ width: 48, height: 48, borderRadius: 6, overflow: "hidden", background: "#f5f5f5", flexShrink: 0 }}>
                      {item.image ? (
                        <img src={item.image} alt={item.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                      ) : (
                        <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "#ccc", fontSize: 9 }}>無圖片</div>
                      )}
                    </div>
                  ))}
                  {(o.items || []).length > 4 && (
                    <div style={{ width: 48, height: 48, borderRadius: 6, background: "#f0f0f0", display: "flex", alignItems: "center", justifyContent: "center", color: "#999", fontSize: 12, flexShrink: 0 }}>
                      +{o.items.length - 4}
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 12, color: "#999" }}>共 {(o.items || []).reduce((s, i) => s + (i.qty || 0), 0)} 件商品</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontWeight: 700 }}>NT${o.total}</span>
                    <span style={{ fontSize: 11, color: "#999" }}>{isOpen ? "收合 ▲" : "查看明細 ▼"}</span>
                  </div>
                </div>
              </div>

              {isOpen && (
                <div style={{ borderTop: "1px solid #f0f0f0", padding: "16px", background: "#fafafa" }}>
                  <OrderProgress order={o} cfg={progressCfg} />
                  <div style={{ marginBottom: 16 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "#666", marginBottom: 10 }}>商品明細</div>
                    {(o.items || []).map((item, i) => (
                      <div key={i} style={{ display: "flex", gap: 12, marginBottom: 10, alignItems: "center" }}>
                        <div style={{ width: 56, height: 56, borderRadius: 6, overflow: "hidden", background: "#f5f5f5", flexShrink: 0 }}>
                          {item.image ? (
                            <img src={item.image} alt={item.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                          ) : (
                            <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "#ccc", fontSize: 9 }}>無圖片</div>
                          )}
                        </div>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: 13, color: "#333" }}>{item.name}</div>
                          {item.variant && <div style={{ fontSize: 11, color: "#999", marginTop: 2 }}>規格：{item.variant}</div>}
                          {item.sku && <div style={{ fontSize: 11, color: "#bbb", marginTop: 2 }}>貨號：{item.sku}</div>}
                        </div>
                        <div style={{ textAlign: "right", fontSize: 12, color: "#666" }}>
                          <div>NT${item.price || 0} x {item.qty}</div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: "#666", paddingTop: 10, borderTop: "1px dashed #ddd" }}>
                    {o.subtotal != null && (
                      <div style={{ display: "flex", justifyContent: "space-between" }}><span>小計</span><span>NT${o.subtotal}</span></div>
                    )}
                    {o.discount > 0 && (
                      <div style={{ display: "flex", justifyContent: "space-between", color: "#c0392b" }}><span>折扣</span><span>-NT${o.discount}</span></div>
                    )}
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 14, color: "#222", marginTop: 4 }}><span>總計</span><span>NT${o.total}</span></div>
                  </div>

                  <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #eee", display: "flex", flexDirection: "column", gap: 8, fontSize: 12, color: "#666" }}>
                    <div><span style={{ color: "#999" }}>付款方式：</span>{payMethodLabel[o.pay_method] || o.pay_method || "－"}</div>
                    <div><span style={{ color: "#999" }}>運送方式：</span>{o.ship_method || "－"}</div>
                    <div><span style={{ color: "#999" }}>收件人：</span>{o.recipient_name || o.customer_phone ? `${o.recipient_name || ""} ${o.recipient_phone || o.customer_phone || ""}` : "－"}</div>
                    <div><span style={{ color: "#999" }}>送貨地址：</span>{o.ship_address || "－"}</div>
                  </div>

                  <ReturnSection order={o} member={member} />
                  <OrderMessageThread orderId={o.id} memberId={member?.id} memberName={member?.name} />
                </div>
              )}
            </div>
          );
        })}
    </div>
  );
}

// 站內通知列表：顯示ERP端觸發的系統通知(例如已出貨)。這些是單向的事件通知，
// 不在通知本身回覆；如果通知跟某筆訂單有關，點擊會直接跳到那筆訂單、展開對話框，
// 客人可以在那裡接續提問/回覆，不用另外找。
function NotificationsTab({ notifications, setNotifications, onGoToOrder }) {
  async function openNotif(n) {
    if (!n.is_read) {
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
      fetch(`${SUPABASE_URL}/rest/v1/pos_notifications?id=eq.${n.id}`, {
        method: "PATCH",
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ is_read: true }),
      }).catch(() => {});
    }
    if (n.order_id) onGoToOrder(n.order_id);
  }

  if (notifications.length === 0) {
    return <div style={{ textAlign: "center", padding: 40, color: "#999" }}>目前沒有任何通知</div>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {notifications.map((n) => (
        <div
          key={n.id}
          onClick={() => openNotif(n)}
          style={{
            border: "1px solid " + (n.is_read ? "#eee" : "#222"),
            background: n.is_read ? "#fff" : "#fafafa",
            borderRadius: 8,
            padding: "12px 14px",
            cursor: n.order_id ? "pointer" : "default",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
            <span style={{ fontSize: 12, fontWeight: n.is_read ? 400 : 700, color: "#222" }}>
              {!n.is_read && <span style={{ color: "#c0392b" }}>● </span>}
              {n.order_id ? `訂單 ${n.order_id}` : "系統通知"}
            </span>
            <span style={{ fontSize: 11, color: "#999" }}>{new Date(n.created_at).toLocaleString("zh-TW")}</span>
          </div>
          <div style={{ fontSize: 13, color: "#444", whiteSpace: "pre-wrap" }}>{n.message}</div>
          {n.order_id && <div style={{ fontSize: 11, color: "#999", marginTop: 6 }}>點擊查看訂單並回覆 →</div>}
        </div>
      ))}
    </div>
  );
}

// 顧客自助退貨：店家在ERP「訊息中心 → 退貨申請 → 退貨設定」開啟功能、設定天數與原因後，
// 這裡才會對「已送達、還在期限內」的訂單顯示「申請退貨」。申請送出後，客人可在這裡看到
// 退貨單狀態、退貨進度、驗貨結果與退款狀態；實際的確認、驗貨、退款都由店家在ERP處理。
const RET_STATUS = { submitted: "待店家確認", confirmed: "店家已確認", completed: "已完成", cancelled: "已取消" };
const RET_SHIP = { pending: "待寄回", in_transit: "退貨中", received: "店家已收到退貨" };
const RET_REFUND = { unrefunded: "未退款", refunded: "已退款" };

function returnDeadline(order, days) {
  if (!order.delivered_at || !days) return null;
  const d = new Date(order.delivered_at);
  d.setDate(d.getDate() + Number(days));
  d.setHours(23, 59, 59, 0);
  return d;
}

function ReturnSection({ order, member }) {
  const [cfg, setCfg] = useState(null);
  const [req, setReq] = useState(undefined); // undefined=讀取中, null=沒有申請
  const [showForm, setShowForm] = useState(false);
  const [qty, setQty] = useState({});
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [method, setMethod] = useState("");
  const [address, setAddress] = useState("");
  const [refundMethod, setRefundMethod] = useState("");
  const [refundAccount, setRefundAccount] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const hdr = { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY };

  useEffect(() => {
    fetch(`${SUPABASE_URL}/rest/v1/erp_settings?key=eq.shop_return_settings&select=value`, { headers: hdr })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setCfg(Array.isArray(d) && d[0]?.value ? d[0].value : { enabled: false }))
      .catch(() => setCfg({ enabled: false }));
    fetch(`${SUPABASE_URL}/rest/v1/pos_return_requests?order_id=eq.${encodeURIComponent(order.id)}&status=neq.cancelled&select=*&order=created_at.desc&limit=1`, { headers: hdr })
      .then((r) => (r.ok ? r.json() : []))
      .then(async (d) => {
        if (Array.isArray(d) && d[0]) return setReq(d[0]);
        // 沒有有效申請時，看有沒有被取消的，讓客人知道取消原因
        const r2 = await fetch(`${SUPABASE_URL}/rest/v1/pos_return_requests?order_id=eq.${encodeURIComponent(order.id)}&select=*&order=created_at.desc&limit=1`, { headers: hdr }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
        setReq(Array.isArray(r2) && r2[0] ? r2[0] : null);
      })
      .catch(() => setReq(null));
  }, [order.id]);

  if (cfg === null || req === undefined) return null;
  if (order.type === "return") return null;

  // 已經有申請：顯示進度
  if (req) {
    const items = req.items || [];
    const insp = req.inspect;
    return (
      <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #eee", fontSize: 12, color: "#666" }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>退貨進度　<span style={{ fontFamily: "monospace", fontWeight: 400, color: "#999" }}>{req.id}</span></div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
          {[["退貨單", RET_STATUS[req.status]], ["退貨", RET_SHIP[req.return_status]], ["退款", RET_REFUND[req.refund_status]]].map(([k, v]) => (
            <span key={k} style={{ background: "#f0f0f0", borderRadius: 4, padding: "3px 8px" }}>{k}：<b style={{ color: "#222" }}>{v}</b></span>
          ))}
        </div>
        {items.map((it, i) => (
          <div key={i} style={{ marginBottom: 2 }}>{it.name}{it.variant ? `（${it.variant}）` : ""} × {it.qty}{insp ? `　驗貨成功 ${insp.items?.[i]?.ok_qty ?? 0} 件` : ""}</div>
        ))}
        {insp?.note && <div style={{ marginTop: 6 }}>驗貨備註：{insp.note}</div>}
        {req.refund_status === "refunded" && req.refund_amount != null && <div style={{ marginTop: 6, color: "#27ae60", fontWeight: 700 }}>實際退款金額：NT${req.refund_amount}</div>}
        {req.status === "cancelled" && <div style={{ marginTop: 6, color: "#c0392b" }}>此退貨申請已取消{req.customer_note ? `：${req.customer_note}` : ""}</div>}
        {req.status === "cancelled" && cfg.enabled && <button onClick={() => setReq(null)} style={{ marginTop: 8, padding: "6px 14px", border: "1px solid #222", background: "#fff", cursor: "pointer", fontSize: 12 }}>重新申請退貨</button>}
        {req.status === "submitted" && <div style={{ marginTop: 6, color: "#999" }}>店家確認後，請依指示把商品寄回。</div>}
        {req.tracking_no && <div style={{ marginTop: 6 }}>退貨貨運單號：<b style={{ color: "#222" }}>{req.tracking_no}</b></div>}
        {req.ship_instruction && req.status === "confirmed" && req.return_status === "pending" && <div style={{ marginTop: 6, padding: "8px 10px", background: "#f7f7f7", borderRadius: 4, color: "#222", whiteSpace: "pre-wrap" }}><b>退貨收件資訊</b>{"\n"}{req.ship_instruction}</div>}
        {req.status === "confirmed" && req.return_method === "不需寄回" && req.return_status === "received" && <div style={{ marginTop: 6, color: "#999" }}>店家表示這次不需要寄回商品，會直接為您處理。</div>}
        {req.status === "confirmed" && req.return_status === "pending" && <div style={{ marginTop: 6, color: "#999" }}>請將商品寄回，並在下方「訂單問題」留言告知貨運單號，店家會為您登錄。</div>}
      </div>
    );
  }

  // 沒有申請：檢查可不可以申請
  if (!cfg.enabled) return null;
  const deadline = returnDeadline(order, cfg.days);
  if (!deadline) return null; // 還沒送達
  const expired = Date.now() > deadline.getTime();
  const fmtD = (d) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} 23:59`;
  const items = order.items || [];
  const methods = cfg.methods || [];
  const reasons = cfg.reasons || [];
  const refundMethods = cfg.refundMethods || [];
  const blockedPrefixes = (cfg.nonReturnable || []).map((s) => String(s).trim().toUpperCase()).filter(Boolean);
  const isBlocked = (it) => !!it.sku && blockedPrefixes.some((p) => String(it.sku).toUpperCase().startsWith(p));
  const allBlocked = items.length > 0 && items.every(isBlocked);
  const feeLines = [];
  const coolEnd = new Date(order.delivered_at); coolEnd.setDate(coolEnd.getDate() + 7); coolEnd.setHours(23, 59, 59, 0);
  const inCooling = Date.now() <= coolEnd.getTime();
  if (Number(cfg.shipFee) > 0 || Number(cfg.feeRate) > 0) {
    if (inCooling) feeLines.push(`收到商品 7 日內（至 ${coolEnd.getFullYear()}/${coolEnd.getMonth() + 1}/${coolEnd.getDate()}）申請退貨免收運費與手續費`);
    else {
      if (Number(cfg.shipFee) > 0) feeLines.push(`退貨運費 NT$${Number(cfg.shipFee)}（從退款扣除）`);
      if (Number(cfg.feeRate) > 0) feeLines.push(`退貨手續費 ${Number(cfg.feeRate)}%（依驗貨成功商品金額計算，從退款扣除）`);
    }
  }

  if (expired) {
    return <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #eee", fontSize: 12, color: "#999" }}>已超過退貨期限（{fmtD(deadline)}），無法申請退貨。</div>;
  }

  async function submit() {
    setError("");
    const picked = items.map((it, i) => ({ ...it, _i: i, qtyPicked: isBlocked(it) ? 0 : Number(qty[i]) || 0 })).filter((x) => x.qtyPicked > 0);
    if (picked.length === 0) return setError("請選擇要退貨的商品與數量");
    if (!reason) return setError("請選擇退貨原因");
    if (reason === "其他原因" && !note.trim()) return setError("請簡單說明退貨原因");
    if (!method) return setError("請選擇退貨方式");
    if (!address.trim()) return setError("請填寫退貨人地址");
    if (!refundMethod) return setError("請選擇退款方式");
    if (refundMethod.includes("轉帳") && !refundAccount.trim()) return setError("請填寫退款銀行帳號");
    setSending(true);
    const body = {
      id: `RR-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      order_id: order.id,
      member_id: member?.id,
      status: "submitted",
      return_status: "pending",
      refund_status: "unrefunded",
      items: picked.map((x) => ({ sku: x.sku || null, name: x.name, variant: x.variant || null, price: x.price || 0, qty: x.qtyPicked })),
      reason,
      reason_note: note.trim() || null,
      return_method: method,
      return_address: address.trim(),
      refund_method: refundMethod,
      refund_account: refundAccount.trim() || null,
      activity: [{ at: new Date().toISOString(), by: member?.name || "顧客", text: "顧客提出退貨申請" }],
    };
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/pos_return_requests`, {
        method: "POST",
        headers: { ...hdr, "Content-Type": "application/json", Prefer: "return=representation" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const msg = await res.text().catch(() => "");
        setError(res.status === 409 ? "這筆訂單已經有退貨申請了" : msg.includes("item_not_returnable") ? "部分商品不可退貨，請重新整理後再試" : "送出失敗，請稍後再試");
        setSending(false);
        return;
      }
      const saved = await res.json();
      setReq(saved[0] || body);
    } catch (e) {
      setError("送出失敗，請稍後再試");
    }
    setSending(false);
  }

  const sel = { ...inputStyle, padding: "8px 10px", fontSize: 13 };
  return (
    <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #eee" }}>
      {allBlocked ? (
        <div style={{ fontSize: 12, color: "#999" }}>此訂單的商品不接受退貨。</div>
      ) : !showForm ? (
        <>
          <button onClick={() => setShowForm(true)} style={{ background: "none", border: "1px solid #222", borderRadius: 6, padding: "8px 16px", color: "#222", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>申請退貨</button>
          <span style={{ marginLeft: 10, fontSize: 11, color: "#999" }}>退貨期限：{fmtD(deadline)}</span>
        </>
      ) : (
        <div style={{ fontSize: 12, color: "#666" }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>申請退貨（期限：{fmtD(deadline)}）</div>
          {cfg.notice && <div style={{ background: "#fff8e5", border: "1px solid #f0e0a8", borderRadius: 6, padding: "8px 10px", marginBottom: 10, whiteSpace: "pre-wrap" }}>{cfg.notice}</div>}
          {items.map((it, i) => (
            <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <span style={{ minWidth: 0, color: "#333" }}>{it.name}{it.variant ? `（${it.variant}）` : ""}　NT${it.price || 0}　共 {it.qty} 件</span>
              {isBlocked(it) ? <span style={{ color: "#c0392b", flexShrink: 0 }}>不可退貨</span> : <select value={qty[i] || 0} onChange={(e) => setQty((q) => ({ ...q, [i]: Number(e.target.value) }))} style={{ ...sel, width: 80, flexShrink: 0 }}>
                {Array.from({ length: (Number(it.qty) || 0) + 1 }, (_, n) => <option key={n} value={n}>{n === 0 ? "不退" : n}</option>)}
              </select>}
            </div>
          ))}
          {feeLines.length > 0 && <div style={{ background: "#f7f7f7", borderRadius: 6, padding: "8px 10px", marginBottom: 10 }}>{feeLines.map((l) => <div key={l}>{l}</div>)}</div>}
          <div style={{ marginTop: 10, marginBottom: 4 }}>退貨原因</div>
          <select value={reason} onChange={(e) => setReason(e.target.value)} style={sel}>
            <option value="">請選擇</option>
            {reasons.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={reason === "其他原因" ? "請說明退貨原因（必填）" : "補充說明（選填）"} style={{ ...sel, marginTop: 6, fontFamily: "inherit" }} />
          <div style={{ marginTop: 10, marginBottom: 4 }}>退貨方式</div>
          <select value={method} onChange={(e) => setMethod(e.target.value)} style={sel}>
            <option value="">請選擇</option>
            {methods.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="退貨人地址（取件／寄件地址）" style={{ ...sel, marginTop: 6 }} />
          <div style={{ marginTop: 10, marginBottom: 4 }}>退款方式</div>
          <select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value)} style={sel}>
            <option value="">請選擇</option>
            {refundMethods.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          {refundMethod.includes("轉帳") && <input value={refundAccount} onChange={(e) => setRefundAccount(e.target.value)} placeholder="退款銀行帳號（銀行代碼＋帳號）" style={{ ...sel, marginTop: 6 }} />}
          {error && <div style={{ color: "#c0392b", marginTop: 8 }}>{error}</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button onClick={submit} disabled={sending} style={{ ...btnPrimary, opacity: sending ? 0.6 : 1 }}>{sending ? "送出中..." : "提交退貨申請"}</button>
            <button onClick={() => setShowForm(false)} style={btnSecondary}>取消</button>
          </div>
          <div style={{ marginTop: 8, fontSize: 11, color: "#999" }}>畫面上的金額不是實際退款金額，實際退款金額以店家驗貨後為準。</div>
        </div>
      )}
    </div>
  );
}

// 訂單訊息：客人針對這筆訂單提出的問題，跟客服的往來對話。
// 完全是自己系統內部的東西，不需要任何外部平台的API或審核。
const ORDER_MSG_CATEGORIES = [
  ["shipping", "物流問題"],
  ["return", "退換貨"],
  ["product", "商品瑕疵"],
  ["payment", "付款問題"],
  ["other", "其他"],
];

function OrderMessageThread({ orderId, memberId, memberName }) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [category, setCategory] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!orderId) return;
    fetch(`${SUPABASE_URL}/rest/v1/pos_order_messages?order_id=eq.${encodeURIComponent(orderId)}&select=*&order=created_at.asc`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        setMessages(Array.isArray(d) ? d : []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [orderId]);

  async function sendMessage() {
    if (!text.trim()) return;
    if (messages.length === 0 && !category) {
      setError("請先選擇問題類型");
      return;
    }
    setSending(true);
    setError(null);
    const newMsg = {
      id: `OMSG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      order_id: orderId,
      member_id: memberId,
      category: messages.length === 0 ? category : null,
      sender: "customer",
      sender_name: memberName || "客人",
      message: text.trim(),
      read_by_staff: false,
      read_by_customer: true,
    };
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/pos_order_messages`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: "Bearer " + SUPABASE_ANON_KEY,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify(newMsg),
      });
      if (!res.ok) {
        setError("送出失敗，請稍後再試");
        setSending(false);
        return;
      }
      const saved = await res.json();
      setMessages((prev) => [...prev, saved[0] || newMsg]);
      setText("");
      setSending(false);
    } catch (e) {
      setError("送出失敗，請稍後再試");
      setSending(false);
    }
  }

  if (loading) return null;

  return (
    <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid #eee" }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: "#666", marginBottom: 10 }}>訂單問題／客服對話</div>

      {messages.length === 0 && !showForm && (
        <button
          onClick={() => setShowForm(true)}
          style={{ background: "none", border: "1px dashed #ccc", borderRadius: 6, padding: "8px 14px", color: "#666", fontSize: 12, cursor: "pointer" }}
        >
          💬 對這筆訂單有疑問？點此發問
        </button>
      )}

      {messages.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
          {messages[0]?.category && (
            <div style={{ fontSize: 11, color: "#999" }}>
              問題類型：{ORDER_MSG_CATEGORIES.find(([v]) => v === messages[0].category)?.[1] || messages[0].category}
            </div>
          )}
          {messages.map((m) => (
            <div
              key={m.id}
              style={{
                alignSelf: m.sender === "customer" ? "flex-end" : "flex-start",
                maxWidth: "80%",
                background: m.sender === "customer" ? "#222" : "#f0f0f0",
                color: m.sender === "customer" ? "#fff" : "#333",
                borderRadius: 10,
                padding: "8px 12px",
                fontSize: 12,
                whiteSpace: "pre-wrap",
              }}
            >
              {m.sender === "staff" && <div style={{ fontSize: 10, color: "#999", marginBottom: 2 }}>客服 {m.sender_name || ""}</div>}
              {m.message}
            </div>
          ))}
        </div>
      )}

      {(showForm || messages.length > 0) && (
        <div>
          {messages.length === 0 && (
            <div style={{ marginBottom: 8 }}>
              <div style={{ fontSize: 11, color: "#999", marginBottom: 4 }}>問題類型</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {ORDER_MSG_CATEGORIES.map(([v, l]) => (
                  <button
                    key={v}
                    onClick={() => setCategory(v)}
                    style={{
                      background: category === v ? "#222" : "#fff",
                      color: category === v ? "#fff" : "#666",
                      border: "1px solid " + (category === v ? "#222" : "#ddd"),
                      borderRadius: 14,
                      padding: "4px 10px",
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div style={{ display: "flex", gap: 6 }}>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="請輸入您的問題..."
              style={{ flex: 1, minHeight: 50, boxSizing: "border-box", border: "1px solid #ddd", borderRadius: 6, padding: 8, fontSize: 12, resize: "vertical" }}
            />
            <button
              onClick={sendMessage}
              disabled={sending || !text.trim()}
              style={{ background: "#222", color: "#fff", border: "none", borderRadius: 6, padding: "0 16px", fontSize: 12, cursor: "pointer", opacity: sending || !text.trim() ? 0.5 : 1 }}
            >
              送出
            </button>
          </div>
          {error && <div style={{ color: "#c0392b", fontSize: 11, marginTop: 4 }}>{error}</div>}
        </div>
      )}
    </div>
  );
}

function emptyAddressForm() {
  return { recipient_name: "", recipient_phone: "", address1: "", city: "", region: "", postal_code: "", is_default: false };
}

function AddressesTab({ member }) {
  const [addresses, setAddresses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyAddressForm());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const memberId = member?.id;

  function loadAddresses() {
    if (!memberId) return;
    setLoading(true);
    fetch(`${SUPABASE_URL}/rest/v1/member_addresses?member_id=eq.${encodeURIComponent(memberId)}&order=is_default.desc,created_at.desc`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        setAddresses(Array.isArray(data) ? data : []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }

  useEffect(() => {
    loadAddresses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId]);

  function startNew() {
    setForm(emptyAddressForm());
    setEditing("new");
    setError(null);
  }

  function startEdit(addr) {
    setForm({
      recipient_name: addr.recipient_name || "",
      recipient_phone: addr.recipient_phone || "",
      address1: addr.address1 || "",
      city: addr.city || "",
      region: addr.region || "",
      postal_code: addr.postal_code || "",
      is_default: !!addr.is_default,
    });
    setEditing(addr.id);
    setError(null);
  }

  async function handleSave(e) {
    e.preventDefault();
    if (!form.recipient_name.trim() || !form.recipient_phone.trim() || !form.address1.trim()) {
      setError("請填寫收件人姓名、電話、地址");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (form.is_default) {
        await fetch(`${SUPABASE_URL}/rest/v1/member_addresses?member_id=eq.${encodeURIComponent(memberId)}`, {
          method: "PATCH",
          headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ is_default: false }),
        });
      }
      if (editing === "new") {
        const id = "ADDR-" + Date.now();
        const res = await fetch(`${SUPABASE_URL}/rest/v1/member_addresses`, {
          method: "POST",
          headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ id, member_id: memberId, ...form }),
        });
        if (!res.ok) throw new Error("新增失敗");
      } else {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/member_addresses?id=eq.${encodeURIComponent(editing)}`, {
          method: "PATCH",
          headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY, "Content-Type": "application/json" },
          body: JSON.stringify(form),
        });
        if (!res.ok) throw new Error("更新失敗");
      }
      setEditing(null);
      loadAddresses();
    } catch (e) {
      setError(String(e.message || e));
    }
    setSaving(false);
  }

  async function handleDelete(id) {
    if (!window.confirm("確定要刪除這筆地址嗎？")) return;
    await fetch(`${SUPABASE_URL}/rest/v1/member_addresses?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + SUPABASE_ANON_KEY },
    });
    loadAddresses();
  }

  if (loading) return <div style={{ textAlign: "center", padding: 40, color: "#999" }}>載入中...</div>;

  return (
    <div>
      {!editing && (
        <>
          {addresses.length === 0 && (
            <div style={{ textAlign: "center", padding: 30, color: "#999", marginBottom: 16 }}>還沒有儲存任何地址</div>
          )}
          {addresses.map((addr) => (
            <div key={addr.id} style={{ border: "1px solid #eee", borderRadius: 8, padding: "14px 16px", marginBottom: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>
                    {addr.recipient_name} {addr.is_default && <span style={{ fontSize: 11, color: "#c0392b", fontWeight: 700 }}>（預設）</span>}
                  </div>
                  <div style={{ color: "#666", fontSize: 13, marginTop: 4 }}>{addr.recipient_phone}</div>
                  <div style={{ color: "#666", fontSize: 13, marginTop: 2 }}>
                    {addr.postal_code} {addr.region}{addr.city}{addr.address1}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                  <button onClick={() => startEdit(addr)} style={{ ...btnSecondary, padding: "5px 10px", fontSize: 12 }}>編輯</button>
                  <button onClick={() => handleDelete(addr.id)} style={{ ...btnSecondary, padding: "5px 10px", fontSize: 12, color: "#c0392b" }}>刪除</button>
                </div>
              </div>
            </div>
          ))}
          <button onClick={startNew} style={btnPrimary}>+ 新增地址</button>
        </>
      )}

      {editing && (
        <form onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 420 }}>
          <div>
            <div style={labelStyle}>收件人姓名</div>
            <input style={inputStyle} value={form.recipient_name} onChange={(e) => setForm((p) => ({ ...p, recipient_name: e.target.value }))} />
          </div>
          <div>
            <div style={labelStyle}>收件人電話</div>
            <input style={inputStyle} value={form.recipient_phone} onChange={(e) => setForm((p) => ({ ...p, recipient_phone: e.target.value }))} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div>
              <div style={labelStyle}>縣市</div>
              <input style={inputStyle} value={form.region} onChange={(e) => setForm((p) => ({ ...p, region: e.target.value }))} placeholder="例：台北市" />
            </div>
            <div>
              <div style={labelStyle}>鄉鎮區</div>
              <input style={inputStyle} value={form.city} onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))} placeholder="例：信義區" />
            </div>
          </div>
          <div>
            <div style={labelStyle}>郵遞區號</div>
            <input style={inputStyle} value={form.postal_code} onChange={(e) => setForm((p) => ({ ...p, postal_code: e.target.value }))} />
          </div>
          <div>
            <div style={labelStyle}>詳細地址</div>
            <input style={inputStyle} value={form.address1} onChange={(e) => setForm((p) => ({ ...p, address1: e.target.value }))} />
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "#444" }}>
            <input type="checkbox" checked={form.is_default} onChange={(e) => setForm((p) => ({ ...p, is_default: e.target.checked }))} />
            設為預設地址
          </label>
          {error && <div style={{ color: "#c0392b", fontSize: 12 }}>{error}</div>}
          <div style={{ display: "flex", gap: 10 }}>
            <button type="submit" disabled={saving} style={{ ...btnPrimary, opacity: saving ? 0.6 : 1 }}>{saving ? "儲存中..." : "儲存"}</button>
            <button type="button" onClick={() => setEditing(null)} style={btnSecondary}>取消</button>
          </div>
        </form>
      )}
    </div>
  );
}
