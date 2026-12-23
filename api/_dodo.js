// _dodo.js — 해외 실결제(Dodo Payments) 검증 공용 모듈
// 쓰는 곳: api/reading.js(유료 콘텐츠 잠금 확인) · api/dodo-verify.js(결제 복귀 검증)
//
// Dodo Payments는 Merchant of Record라 결제 상태의 기준은 Dodo API다.
//   GET https://live.dodopayments.com/payments/{payment_id}
//   Authorization: Bearer <DODO_API_KEY>   (라이브 키는 dodo_live_... 로 시작)
// → { payment_id, status, total_amount, currency, customer:{email}, product_cart:[{product_id}], refund_status, metadata }
//
// 환경변수
//   DODO_API_KEY      (필수) 라이브 결제 읽기 권한 키 — Vercel 프로젝트 환경변수에 넣는다
//   DODO_PRODUCT_ID   (선택) 기본 pdt_0Ntxxt6KoTPRzCPkOVQ0n (Wheny — K-Saju Full Reading)
//   DODO_API_BASE     (선택) 기본 https://live.dodopayments.com (테스트는 https://test.dodopayments.com)
//
// ⚠ 키가 없으면 reason:'unconfigured' → 프론트는 "결제 확인 서버 준비 중" 안내를 띄우고,
//   서버(reading.js)는 503을 돌려 유료 콘텐츠를 열지 않는다(무료 개방 사고 방지).

export const DODO_PRODUCT_ID = process.env.DODO_PRODUCT_ID || "pdt_0Ntxxt6KoTPRzCPkOVQ0n";
const BASE = process.env.DODO_API_BASE || "https://live.dodopayments.com";

// 웹훅(api/dodo-webhook.js)이 남긴 결제 기록(KV) — Dodo API가 잠시 응답하지 않을 때의 안전망.
//   기록은 웹훅에서 Dodo API로 재검증한 성공 결제만 저장되므로 그대로 믿을 수 있다.
const KV_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
const KV_TOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
async function kvPayment(id) {
  if (!KV_URL || !KV_TOK) return null;
  try {
    const r = await fetch(KV_URL + "/get/wheny:pay:" + encodeURIComponent(id), {
      headers: { Authorization: "Bearer " + KV_TOK, Accept: "application/json" },
    });
    if (!r.ok) return null;
    const d = await r.json();
    const raw = d && d.result;
    if (!raw) return null;
    const rec = JSON.parse(raw);
    if (!rec || !rec.payment_id) return null;
    const amt = Number(rec.amount) || 0;
    if (amt <= 0 && freeExpired(rec.created_at)) return { valid: false, reason: "expired" };
    return { valid: true, reason: "ok", email: rec.email || "", amount: amt || (amt <= 0 ? 0 : 1), currency: rec.currency || "", product: "", via: "kv", free: amt <= 0, sid: String(rec.sid || "").replace(/[^a-z0-9]/gi, "").slice(0, 24) };
  } catch (_) { return null; }
}

// 이벤트(100% 할인코드) 결제: 금액 0이라도 Dodo가 "할인 적용된 성공 결제"라고 하면 유효.
//   단 발급 후 FREE_DAYS 지나면 만료(무료 코드 영구 재사용 방지). 돈 낸 결제는 영향 없음.
const FREE_DAYS = Number(process.env.DODO_FREE_DAYS) || 30;
function freeExpired(createdAt) {
  const t = createdAt ? Date.parse(createdAt) : 0;
  return !!t && (Date.now() - t) > FREE_DAYS * 86400000;
}

const TTL_OK = 10 * 60 * 1000; // 성공은 10분 캐시(같은 결제로 매 요청 Dodo를 때리지 않게)
const TTL_NG = 60 * 1000;      // 실패·미확정은 1분만 캐시(결제 완료 직후 재시도 가능)
const CACHE = new Map();
const MAX_CACHE = 3000;

function cacheGet(id) {
  const hit = CACHE.get(id);
  if (!hit) return null;
  if (Date.now() - hit.ts > (hit.res.valid ? TTL_OK : TTL_NG)) { CACHE.delete(id); return null; }
  return hit.res;
}
function cacheSet(id, res) {
  if (CACHE.size > MAX_CACHE) CACHE.clear();
  CACHE.set(id, { ts: Date.now(), res });
}

/**
 * Dodo 결제 1건 검증.
 * @returns {Promise<{valid:boolean, reason:string, email?:string, amount?:number, currency?:string, product?:string}>}
 *   reason: ok | empty | malformed | unconfigured | not_found | unpaid | refunded | other_product | unavailable | error
 */
export async function verifyDodoPayment(paymentId) {
  const id = String(paymentId || "").trim();
  if (!id) return { valid: false, reason: "empty" };
  if (!/^pay_[A-Za-z0-9]{6,64}$/.test(id)) return { valid: false, reason: "malformed" };
  const cached = cacheGet(id);
  if (cached) return cached;

  const key = process.env.DODO_API_KEY;
  if (!key) { const kv = await kvPayment(id); return kv || { valid: false, reason: "unconfigured" }; }

  let res;
  try {
    const r = await fetch(BASE + "/payments/" + encodeURIComponent(id), {
      headers: { Authorization: "Bearer " + key, Accept: "application/json" },
    });
    if (r.status === 404) res = { valid: false, reason: "not_found" };
    else if (r.status === 401 || r.status === 403) res = { valid: false, reason: "unconfigured" };
    else if (!r.ok) res = (await kvPayment(id)) || { valid: false, reason: "unavailable" };
    else {
      const p = await r.json();
      const status = String(p && p.status || "");
      const email = (p && p.customer && p.customer.email) || "";
      const amount = Number(p && p.total_amount) || 0;
      const currency = (p && p.currency) || "";
      const cart = Array.isArray(p && p.product_cart) ? p.product_cart : [];
      const products = cart.map((x) => x && x.product_id).filter(Boolean);
      // 할인코드가 적용된 결제인가(100% 코드면 total_amount가 0으로 온다)
      const discounted = !!(p && (p.discount_id || (Array.isArray(p.discounts) && p.discounts.length)));
      if (status !== "succeeded") res = { valid: false, reason: "unpaid", status };
      else if (p && p.refund_status === "full") res = { valid: false, reason: "refunded" };
      else if (products.length && !products.includes(DODO_PRODUCT_ID)) res = { valid: false, reason: "other_product" };
      else if (amount <= 0 && !discounted) res = { valid: false, reason: "unpaid", status };
      else if (amount <= 0 && freeExpired(p && p.created_at)) res = { valid: false, reason: "expired" };
      else res = { valid: true, reason: "ok", email, amount, currency, product: products[0] || "", free: amount <= 0, sid: String((p && p.metadata && p.metadata.sid) || "").replace(/[^a-z0-9]/gi, "").slice(0, 24) };
    }
  } catch (e) {
    const kv = await kvPayment(id); // 네트워크 오류 → 웹훅 기록으로 확인(캐시는 하지 않는다)
    return kv || { valid: false, reason: "unavailable" };
  }
  cacheSet(id, res);
  return res;
}
