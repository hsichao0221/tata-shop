// SEO 伺服器端輸出：官網是單頁應用(SPA)，Google/社群預覽抓不到瀏覽器才執行的 JS 設定的標題與說明，
// 所以商品頁、分類頁、自訂頁、首頁都先在這裡把 title/description/canonical/og/JSON-LD 寫進 HTML 再送出。
// 另外負責：sitemap.xml、robots.txt、舊 SHOPLINE 網址 301 轉址、找不到的頁面回 404。
// 只有正式網域(tata-style.com)會開放索引；vercel.app 測試網址一律 noindex，避免跟 SHOPLINE 現行官網搶排名。
const SUPABASE_URL = "https://vsqdzntwavegnwctzzgx.supabase.co";
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const PROD_HOSTS = new Set(["tata-style.com", "www.tata-style.com"]);
const SITE_NAME = "TATA";

// 舊 SHOPLINE 分類代稱 → 新官網分類代稱（對不到的導去 /products）
const LEGACY_CATEGORY = {
  tops: "tops", "t-shirts": "t-shirts", shirts: "tops", knitwears: "knitwears",
  outwears: "outerwear", dresses: "dresses", accessories: "accessories",
  trousers: "trousers", skirts: "skirts", kids: "kids", "2k10off": "kids",
  "kids-tops": "kids-tops", "kids-trousers": "kids-trousers", "kids-outwears": "kids-outerwear", "kids-dresses": "kids-dresses", "kids-accessories": "kids-accessories",
  new: "all",
};

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cache = { at: 0, data: null };
const TTL = 5 * 60 * 1000;

async function sb(path, opts = {}) {
  const r = await fetch(SUPABASE_URL + path, { ...opts, headers: { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" } });
  if (!r.ok) throw new Error("supabase " + r.status);
  return r.json();
}

async function loadData() {
  if (cache.data && Date.now() - cache.at < TTL) return cache.data;
  const [products, settings] = await Promise.all([
    sb("/rest/v1/rpc/shop_online_products", { method: "POST", body: "{}" }),
    sb("/rest/v1/erp_settings?key=in.(shop_categories,shop_pages)&select=key,value"),
  ]);
  const get = (k) => settings.find((s) => s.key === k)?.value;
  const categories = Array.isArray(get("shop_categories")) ? get("shop_categories") : [];
  const pages = Array.isArray(get("shop_pages")) ? get("shop_pages") : [];
  cache.data = { products, categories, pages };
  cache.at = Date.now();
  return cache.data;
}

function hostOf(req) { return String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase(); }

function head({ title, description, canonical, image, jsonld, type = "website" }) {
  const t = esc(title), d = esc(description);
  let h = `<title>${t}</title>\n    <meta name="description" content="${d}" />\n    <link rel="canonical" href="${esc(canonical)}" />\n`;
  h += `    <meta property="og:site_name" content="${SITE_NAME}" />\n    <meta property="og:type" content="${type}" />\n    <meta property="og:title" content="${t}" />\n    <meta property="og:description" content="${d}" />\n    <meta property="og:url" content="${esc(canonical)}" />\n`;
  if (image) h += `    <meta property="og:image" content="${esc(image)}" />\n`;
  h += `    <meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}" />\n`;
  if (jsonld) h += `    <script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, "\\u003c")}</script>\n`;
  return h;
}

async function template(req) {
  const r = await fetch(`https://${hostOf(req)}/index.html`);
  if (!r.ok) throw new Error("template " + r.status);
  return r.text();
}

function render(tpl, headHtml) {
  return tpl.replace(/<title>[\s\S]*?<\/title>\s*/i, "").replace(/<meta name="description"[^>]*>\s*/i, "").replace("</head>", headHtml + "  </head>");
}

function send(res, status, body, { noindex, type = "text/html; charset=utf-8", cc } = {}) {
  res.status(status);
  res.setHeader("Content-Type", type);
  if (noindex) res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Cache-Control", cc || (status === 200 ? "public, s-maxage=300, stale-while-revalidate=600" : "public, s-maxage=60"));
  res.send(body);
}

function redirect(res, to) {
  res.setHeader("Cache-Control", "public, s-maxage=3600");
  res.redirect(301, to);
}

export default async function handler(req, res) {
  const host = hostOf(req);
  const isProd = PROD_HOSTS.has(host);
  const origin = `https://${isProd ? "www.tata-style.com" : host}`;
  const noindex = !isProd;
  let path = String(req.query?.path || "/");
  if (!path.startsWith("/")) path = "/" + path;
  path = path.split("?")[0].replace(/\/+$/, "") || "/";

  try {
    if (path === "/robots.txt") {
      const body = isProd
        ? `User-agent: *\nDisallow: /cart\nDisallow: /checkout\nDisallow: /account\nDisallow: /login\nDisallow: /order-result\nDisallow: /order-lookup\nDisallow: /api/\nSitemap: ${origin}/sitemap.xml\n`
        : `User-agent: *\nDisallow: /\n`;
      return send(res, 200, body, { type: "text/plain; charset=utf-8", cc: "public, s-maxage=3600" });
    }

    // 舊網址語系前綴 /zh-hant/ /en/ → 去掉前綴
    const lang = path.match(/^\/(zh-hant|en)(\/.*)?$/);
    if (lang) return redirect(res, lang[2] || "/");

    const { products, categories, pages } = await loadData();

    if (path === "/sitemap.xml") {
      if (!isProd) return send(res, 404, "Not found", { noindex: true, type: "text/plain" });
      const urls = ["/", "/products"];
      categories.filter((c) => c.showInMenu !== false && c.filterMode !== "all").forEach((c) => urls.push("/categories/" + (c.slug || c.id)));
      pages.filter((p) => p.enabled !== false && p.slug && !p.isHomepage).forEach((p) => urls.push("/pages/" + p.slug));
      products.forEach((p) => p.sku && urls.push("/products/" + encodeURIComponent(p.sku)));
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${esc(origin + u)}</loc></url>`).join("\n")}\n</urlset>\n`;
      return send(res, 200, xml, { type: "application/xml; charset=utf-8", cc: "public, s-maxage=3600" });
    }

    const tpl = await template(req);
    const canonicalOf = (p) => origin + p;
    const home = { title: "TATA｜台灣女裝童裝品牌", description: "TATA 台灣女裝童裝品牌，台灣門市與官網同步販售，滿 $1,000 免運，立即選購。" };

    if (path === "/") {
      const hp = pages.find((p) => p.isHomepage && p.enabled !== false);
      const title = hp?.seoTitle || home.title, description = hp?.seoDescription || home.description;
      const jsonld = { "@context": "https://schema.org", "@type": "Organization", name: SITE_NAME, url: origin };
      return send(res, 200, render(tpl, head({ title, description, canonical: canonicalOf("/"), jsonld })), { noindex });
    }

    if (path === "/products") {
      return send(res, 200, render(tpl, head({ title: "所有商品｜TATA", description: "TATA 女裝童裝全系列商品，台灣門市與官網同步販售，滿 $1,000 免運。", canonical: canonicalOf("/products") })), { noindex });
    }

    let m = path.match(/^\/products\/([^/]+)\/?$/);
    if (m) {
      const seg = decodeURIComponent(m[1]);
      const lead = (seg.match(/^[A-Za-z0-9-]+/) || [""])[0];
      let p = products.find((x) => x.sku === seg);
      if (!p && lead) {
        p = products.find((x) => x.sku.toUpperCase() === lead.toUpperCase());
        // 舊 SHOPLINE 網址：貨號小寫＋商品名稱 → 轉到 /products/大寫貨號
        if (p) return redirect(res, "/products/" + encodeURIComponent(p.sku));
      }
      if (!p) return send(res, 404, render(tpl, head({ title: "找不到商品｜TATA", description: "這個商品已下架或網址有誤。", canonical: canonicalOf("/products") })), { noindex: true });
      const price = p.salePrice ?? p.price;
      const title = p.seoTitle || `${p.name}｜TATA`;
      const description = p.seoDescription || (p.summary || p.description || `${p.name}，TATA 台灣女裝童裝品牌，滿 $1,000 免運。`).replace(/\s+/g, " ").slice(0, 150);
      const jsonld = {
        "@context": "https://schema.org", "@type": "Product", name: p.name, sku: p.sku, brand: { "@type": "Brand", name: p.brand || SITE_NAME },
        ...(p.image ? { image: [p.image] } : {}), description,
        offers: { "@type": "Offer", url: canonicalOf("/products/" + encodeURIComponent(p.sku)), priceCurrency: "TWD", price: String(price ?? ""), availability: p.inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock" },
      };
      return send(res, 200, render(tpl, head({ title, description, canonical: canonicalOf("/products/" + encodeURIComponent(p.sku)), image: p.image, jsonld, type: "product" })), { noindex });
    }

    m = path.match(/^\/categories\/([^/]+)\/?$/);
    if (m) {
      const slug = decodeURIComponent(m[1]);
      const c = categories.find((x) => x.slug === slug || x.id === slug);
      if (!c) {
        if (Object.prototype.hasOwnProperty.call(LEGACY_CATEGORY, slug)) {
          const to = LEGACY_CATEGORY[slug];
          const t = categories.find((x) => x.slug === to || x.id === to);
          if (t) return redirect(res, "/categories/" + (t.slug || t.id));
        }
        if (/^[a-z0-9-]+$/.test(slug) && !categories.find((x) => x.slug === slug)) {
          // 其他舊 SHOPLINE 分類（主題/促銷/針織等）沒有對應新分類 → 轉到全部商品
          if (["shoes", "plus", "newss", "autumn", "hottest", "productlist", "light-lifestyle-wear", "denim", "office-workers", "simple-style", "sale", "2pcs-10-off", "online-exclusive-offers", "in-stock"].includes(slug)) return redirect(res, "/products");
        }
        return send(res, 404, render(tpl, head({ title: "找不到分類｜TATA", description: "這個分類不存在或網址有誤。", canonical: canonicalOf("/products") })), { noindex: true });
      }
      const title = c.seoTitle || `${c.label}｜TATA`;
      const description = c.seoDescription || `TATA ${c.label}，台灣門市與官網同步販售，滿 $1,000 免運。`;
      return send(res, 200, render(tpl, head({ title, description, canonical: canonicalOf("/categories/" + (c.slug || c.id)) })), { noindex });
    }

    m = path.match(/^\/pages\/([^/]+)\/?$/);
    if (m) {
      const slug = decodeURIComponent(m[1]);
      const pg = pages.find((x) => x.slug === slug && x.enabled !== false);
      if (!pg) return send(res, 404, render(tpl, head({ title: "找不到頁面｜TATA", description: "這個頁面不存在或網址有誤。", canonical: canonicalOf("/") })), { noindex: true });
      const title = pg.seoTitle ? pg.seoTitle : `${pg.title}｜TATA`;
      const description = pg.seoDescription || `${pg.title}，TATA 台灣女裝童裝品牌。`;
      return send(res, 200, render(tpl, head({ title, description, canonical: canonicalOf("/pages/" + encodeURIComponent(pg.slug)) })), { noindex });
    }

    return send(res, 404, "Not found", { noindex: true, type: "text/plain; charset=utf-8" });
  } catch (e) {
    // 任何失敗都退回原本的靜態 index.html，不能讓網站打不開
    try {
      const tpl = await template(req);
      return send(res, 200, tpl, { noindex, cc: "no-store" });
    } catch (e2) {
      return send(res, 500, "SEO route error", { type: "text/plain", cc: "no-store" });
    }
  }
}
