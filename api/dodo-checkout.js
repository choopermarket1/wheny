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
  // 브라우저별 무작위 id(localStorage.wheny_sid) — 후기(wheny:reviews)와 결제를 잇는 용도. 개인정보 아님.
  // review.js와 같은 정리 규칙: 영숫자만, 최대 24자, 빈 값은 metadata에 넣지 않는다.
  const sid = String(body.sid || "").replace(/[^a-z0-9]/gi, "").slice(0, 24);

  const rawHost = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase().replace(/:\d+$/, "");
  const okHost = rawHost === "wheny.vercel.app" || /^(www\.)?trywheny\.com$/.test(rawHost) || /^wheny(-[a-z0-9-]+)?-choopermarket1-8270s-projects\.vercel\.app$/.test(rawHost);
  const origin = okHost ? `https://${rawHost}` : "https://wheny.vercel.app";

  const payload = {
    product_cart: [{ product_id: DODO_PRODUCT_ID, quantity: 1 }],
    // 복귀 주소에 쿼리스트링을 미리 넣지 않는다 — Dodo가 payment_id·status·email을 덧붙일 때
    // '?payment_id='와 겹쳐 결제번호를 못 읽던 위험(2026-12-15 점검 C)을 없앤다. 언어는 경로로 전달.
    return_url: `${origin}/${lang}`,
    // 결제창에서 뒤로/취소해도 우리 사이트로 돌아오게(기존엔 뒤로가기 버튼 자체가 없었다)
    cancel_url: `${origin}/${lang}?dodo_payment=cancel`,
    billing_currency: CURRENCY[lang] || "USD",
    metadata: Object.assign({ lang, src: "wheny-" + lang }, sid ? { sid } : {}),
    customization: { force_language: lang, theme: "dark", show_order_details: true },
    // 결제 완료 후 Dodo의 '결제 완료' 화면을 건너뛰고 곧바로 우리 사이트로 복귀
    // (그 화면에서 탭을 닫으면 잠금이 안 풀리던 '돈 냈는데 안 열린다' 경로 제거)
    feature_flags: { redirect_immediately: true },
  };

  // 2026-12-27: /ja 결제창이 접속 위치(GeoIP)로 국가를 대한민국에 먼저 놓으면
  //   POST /api/checkout/sessions/{id}/update-billing?locale=ja 가 409 Conflict 로 실패해
  //   결제 버튼이 「合計を更新しています…」에 멈추던 문제(12/23 정밀 진단).
  //   일본어 세션은 처음부터 결제 국가를 JP로 넣어 日本·¥490(JCT ¥0)으로 열고,
  //   국가는 고객이 바꿀 수 있게 열어 둔다(allow_customer_editing_country).
  if (lang === "ja") {
    payload.billing_address = { country: "JP" };
    payload.feature_flags.allow_customer_editing_country = true;
  }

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
