import { BrowserRouter, Routes, Route, Link, useNavigate } from "react-router-dom";
import { useState } from "react";
import { CartProvider, useCart } from "./CartContext.jsx";
import { AuthProvider, useAuth } from "./AuthContext.jsx";
import { LanguageProvider, useLanguage } from "./LanguageContext.jsx";
import Footer from "./components/Footer.jsx";
import MenuNav from "./components/MenuNav.jsx";
import ContactWidget from "./components/ContactWidget.jsx";
import HomePage from "./pages/HomePage.jsx";
import DynamicPage from "./pages/DynamicPage.jsx";
import ProductListPage from "./pages/ProductListPage.jsx";
import ProductPage from "./pages/ProductPage.jsx";
import CartPage from "./pages/CartPage.jsx";
import CheckoutPage from "./pages/CheckoutPage.jsx";
import OrderResultPage from "./pages/OrderResultPage.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import AccountPage from "./pages/AccountPage.jsx";
import ForgotPasswordPage from "./pages/ForgotPasswordPage.jsx";
import UpdatePasswordPage from "./pages/UpdatePasswordPage.jsx";
import CouponCenterPage from "./pages/CouponCenterPage.jsx";
import OrderLookupPage from "./pages/OrderLookupPage.jsx";

// 注意：選單現在統一由MenuNav管理(讀取ERP「網店設計→🧭編輯目錄」的設定)，
// 不再自動列出所有頁面——要顯示在導覽列的頁面，需要在ERP的網店目錄裡手動加進去，
// 這樣才能控制顯示順序、是否要放進下拉群組等。

function NavBar() {
  const { totalQty } = useCart();
  const { user } = useAuth();
  const { lang, setLang } = useLanguage();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  function submitSearch(e) {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) return;
    navigate(`/products?q=${encodeURIComponent(q)}`);
    setSearchOpen(false);
    setMobileOpen(false);
  }
  return (
    <nav
      style={{
        borderBottom: "1px solid #eee",
        position: "sticky",
        top: 0,
        background: "#fff",
        zIndex: 10,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "12px 20px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          {/* 手機版漢堡按鈕：點開才看到選單項目，不會跟Logo/購物車擠成一團 */}
          <button
            className="navbar-hamburger"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label="開啟選單"
            style={{ display: "none", background: "none", border: "none", fontSize: 22, padding: 0, cursor: "pointer" }}
          >
            ☰
          </button>
          <Link to="/" style={{ textDecoration: "none", color: "#222", fontWeight: 700, fontSize: 18, letterSpacing: 1 }}>
            TATA
          </Link>
        </div>
        <div className="navbar-desktop-items" style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <MenuNav />
          {searchOpen ? (
            <form onSubmit={submitSearch} style={{ display: "flex", alignItems: "center" }}>
              <input
                autoFocus
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onBlur={() => !searchInput && setSearchOpen(false)}
                placeholder="搜尋商品名稱或貨號"
                style={{ border: "1px solid #ddd", borderRadius: 20, padding: "6px 14px", fontSize: 13, width: 180, outline: "none" }}
              />
            </form>
          ) : (
            <button
              onClick={() => setSearchOpen(true)}
              aria-label="搜尋商品"
              style={{ background: "none", border: "none", cursor: "pointer", fontSize: 16, padding: 0 }}
            >
              🔍
            </button>
          )}
        </div>
        {/* 登入/我的帳戶跟購物車放在同一組(靠最右邊)：這兩個都是「跟我的帳戶/交易相關」的功能，
            放在一起比較符合邏輯，之前登入被跟選單/搜尋這種「瀏覽相關」功能放在一起，會讓人覺得
            登入跟購物車距離太遠、位置很奇怪 */}
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <button
            onClick={() => setLang(lang === "en" ? "zh" : "en")}
            style={{ background: "none", border: "1px solid #ddd", borderRadius: 14, padding: "3px 10px", fontSize: 12, cursor: "pointer", color: "#666" }}
          >
            {lang === "en" ? "中文" : "EN"}
          </button>
          <Link to="/coupon-center" style={{ textDecoration: "none", color: "#222", fontSize: 14 }}>
            🎟️ 領券中心
          </Link>
          <Link to={user ? "/account" : "/login"} style={{ textDecoration: "none", color: "#222", fontSize: 14 }}>
            {user ? "我的帳戶" : "登入"}
          </Link>
          <Link to="/cart" style={{ textDecoration: "none", color: "#222", fontSize: 14, position: "relative" }}>
          🛒 購物車
          {totalQty > 0 && (
            <span
              style={{
                position: "absolute",
                top: -8,
                right: -14,
                background: "#c0392b",
                color: "#fff",
                borderRadius: 10,
                fontSize: 11,
                padding: "1px 6px",
                fontWeight: 700,
              }}
            >
              {totalQty}
            </span>
          )}
          </Link>
        </div>
      </div>

      {/* 手機版：點漢堡按鈕後展開的選單面板，垂直排列不會擠在一起 */}
      {mobileOpen && (
        <div
          className="navbar-mobile-panel"
          style={{ borderTop: "1px solid #f0f0f0", padding: "12px 20px", display: "flex", flexDirection: "column", gap: 14 }}
        >
          <form onSubmit={submitSearch} style={{ display: "flex" }}>
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜尋商品名稱或貨號"
              style={{ flex: 1, border: "1px solid #ddd", borderRadius: 20, padding: "8px 14px", fontSize: 14, outline: "none" }}
            />
          </form>
          <MenuNav vertical />
          <Link to="/coupon-center" onClick={() => setMobileOpen(false)} style={{ textDecoration: "none", color: "#222", fontSize: 14 }}>
            🎟️ 領券中心
          </Link>
          <button
            onClick={() => setLang(lang === "en" ? "zh" : "en")}
            style={{ background: "none", border: "1px solid #ddd", borderRadius: 14, padding: "5px 12px", fontSize: 13, cursor: "pointer", color: "#666", alignSelf: "flex-start" }}
          >
            {lang === "en" ? "🌐 中文" : "🌐 EN"}
          </button>
        </div>
      )}

      <style>{`
        @media (max-width: 767px) {
          .navbar-hamburger { display: block !important; }
          .navbar-desktop-items { display: none !important; }
        }
      `}</style>
    </nav>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <AuthProvider>
        <CartProvider>
          <BrowserRouter>
            <NavBar />
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/pages/:slug" element={<DynamicPage />} />
              <Route path="/products" element={<ProductListPage />} />
              <Route path="/products/:sku" element={<ProductPage />} />
              <Route path="/categories/:slug" element={<ProductListPage />} />
              <Route path="/cart" element={<CartPage />} />
              <Route path="/checkout" element={<CheckoutPage />} />
              <Route path="/order-result" element={<OrderResultPage />} />
              <Route path="/order-lookup" element={<OrderLookupPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/account" element={<AccountPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/update-password" element={<UpdatePasswordPage />} />
              <Route path="/coupon-center" element={<CouponCenterPage />} />
            </Routes>
            <Footer />
            <ContactWidget />
          </BrowserRouter>
        </CartProvider>
      </AuthProvider>
    </LanguageProvider>
  );
}
