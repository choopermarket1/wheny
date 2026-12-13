// dodo-checkout.js — Dodo Payments 체크아웃 세션 생성(언어·통화 고정)
//
// 왜 세션이 필요한가: 정적 결제 링크(checkout.dodopayments.com/buy/...)는 UI 언어를
// 강제하는 파라미터를 지원하지 않는다(force_language/locale/language 모두 무시됨 → 브라우저·IP 자동 감지).
// Checkout Sessions API의 customization.force_language 만이 결제창 언어를 고정한다.
//   POST https://live.dodopayments.com/checkouts  { product_cart, return_url, billing_currency, customization:{force_language} }
//   → { session_id, checkout_url }  (1회용, 24시간 만료)
//
// 환경변수: DODO_API_KEY (payments:read + checkouts:write), DODO_PRODUCT_ID(선택), DODO_API_BASE(선택)
// 실패하면 502를 돌려주고, 프론트는 정적 결제 링크(checkout.dodopayments.com/buy/<상품ID>)로 폴백한다.

import { DODO_PRODUCT_ID } from "./_dodo.js";

const BASE = process.env.DODO_API_BASE || "https://live.dodopayments.com";
const LANGS = ["ko", "ja", "zh", "en"];
const CURRENCY = { ko: "KRW", ja: "JPY", zh: "USD", en: "USD" };

function readBody(req) {
  const b = req && req.body;
  if (!b) return {};
  if (typeof b === "string") { try { return JSON.parse(b); } catch (_) { return {}; } }
  return b;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.status(405).json({ error: "method" }); return; }

  const key = process.env.DODO_API_KEY;
  if (!key) { res.status(503).json({ error: "unconfigured" }); return; }

  const body = readBody(req);
  const raw = String(body.lang || "en").toLowerCase().slice(0, 2);
  const lang = LANGS.includes(raw) ? raw : "en";

  const payload = {
    product_cart: [{ product_id: DODO_PRODUCT_ID, quantity: 1 }],
    return_url: `https://wheny.vercel.app/?dodo_payment=success&lang=${lang}`,
    billing_currency: CURRENCY[lang] || "USD",
    metadata: { lang, src: "wheny-" + lang },
    customization: { force_language: lang, theme: "dark", show_order_details: true },
  };

  try {
    const r = await fetch(BASE + "/checkouts", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    });
    if (!r.ok) { res.status(502).json({ error: "create_failed", status: r.status }); return; }
    const d = await r.json();
    if (!d || !d.checkout_url) { res.status(502).json({ error: "no_url" }); return; }
    res.status(200).json({ checkout_url: d.checkout_url, session_id: d.session_id || "" });
  } catch (_) {
    res.status(502).json({ error: "network" });
  }
}
