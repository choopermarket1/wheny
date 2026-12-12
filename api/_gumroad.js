// _gumroad.js — 해외 실결제(Gumroad $4.90) 라이선스 키 검증 공용 모듈
// 쓰는 곳: api/reading.js(유료 콘텐츠 잠금 확인) · api/gumroad-verify.js(키 입력 모달)
//
// Gumroad 'Verify License' API는 OAuth 앱 등록이 필요 없다(공식 문서).
//   POST https://api.gumroad.com/v2/licenses/verify
//   product_id(또는 product_permalink) + license_key + increment_uses_count=false
// → { success:true, uses, purchase:{ email, refunded, chargebacked, ... } }
//
// ⚠ 상품(choopermarket.gumroad.com/l/wheny)의 'License key' 기능이 꺼져 있으면 구매자에게 키가
//   발급되지 않아 이 검증이 항상 실패한다. Gumroad 상품 편집 → Settings → "Generate a unique
//   license key per sale" 체크가 필요하다(켜기 전에는 결제 후 잠금해제 불가).
//
// 환경변수(선택): GUMROAD_PRODUCT_ID(기본 cv20_dCvKpv37pBeh0GDWQ==) / GUMROAD_PERMALINK(기본 cbbokz)

const VERIFY_URL = "https://api.gumroad.com/v2/licenses/verify";
// ⚠ Verify License API의 product_id는 상품 URL 슬러그(cbbokz)가 아니라 Gumroad가 발급한 상품 id다.
//   2023-01-09 이후 생성 상품은 product_permalink를 받지 않으므로 반드시 이 값을 써야 한다.
//   (Gumroad 상품 편집 → Content → Insert → License key 블록에 표시되는 값)
export const GUMROAD_PRODUCT_ID = process.env.GUMROAD_PRODUCT_ID || "cv20_dCvKpv37pBeh0GDWQ==";
// 언어별 상품: 영어(cbbokz) + 일본어(wheny-ja). 키 검증은 이 목록을 차례로 시도한다. env GUMROAD_PRODUCT_IDS="id1,id2" 로 덮어쓸 수 있음
export const GUMROAD_PRODUCT_IDS = String(process.env.GUMROAD_PRODUCT_IDS || GUMROAD_PRODUCT_ID + ",UQAuAZJsh8hY_TxmJxCw-w==,zzW8HniYgU1xpixRO6eU6w==").split(",").map((s) => s.trim()).filter(Boolean);
export const GUMROAD_PERMALINK = process.env.GUMROAD_PERMALINK || "cbbokz";

const TTL_OK = 10 * 60 * 1000; // 유효 키는 10분 캐시(같은 키로 매 요청 Gumroad를 때리지 않게)
const TTL_NG = 60 * 1000;      // 실패는 1분만 캐시(키 오타 수정 후 바로 재시도 가능)
const CACHE = new Map();       // license_key → { ts, res }
const MAX_CACHE = 5000;

function cacheGet(k) {
  const hit = CACHE.get(k);
  if (!hit) return null;
  if (Date.now() - hit.ts > (hit.res.valid ? TTL_OK : TTL_NG)) { CACHE.delete(k); return null; }
  return hit.res;
}
function cacheSet(k, res) {
  if (CACHE.size > MAX_CACHE) CACHE.clear();
  CACHE.set(k, { ts: Date.now(), res });
}
function maskEmail(e) {
  const s = String(e || "").trim();
  const at = s.indexOf("@");
  if (at < 1) return "";
  return s.slice(0, 1) + "***" + s.slice(at);
}

/**
 * 라이선스 키 검증.
 * @returns {Promise<{valid:boolean, reason:string, email?:string, product?:string, uses?:number}>}
 *   reason: ok | empty | malformed | invalid | refunded | chargebacked | cancelled | unavailable | error
 */
export async function verifyGumroadKey(rawKey, opts = {}) {
  const key = String(rawKey || "").trim();
  if (!key) return { valid: false, reason: "empty" };
  // Gumroad 키는 UUID 형태(8-4-4-4-12). 형식이 틀리면 네트워크 호출을 아낀다.
  if (key.length < 8 || key.length > 80 || !/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(key)) {
    return { valid: false, reason: "malformed" };
  }
  const cached = cacheGet(key);
  if (cached) return cached;

  // 상품이 둘(영어/일본어)이라 키가 어느 상품 것인지 모름 → 목록을 차례로 검증, 하나라도 success면 통과
  let data = null;
  for (const pid of GUMROAD_PRODUCT_IDS) {
    const body = new URLSearchParams();
    body.set("product_id", pid);
    body.set("license_key", key);
    body.set("increment_uses_count", opts.increment ? "true" : "false"); // 검증만으로 사용 횟수를 소모하지 않음
    let r;
    try {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 8000);
      r = await fetch(VERIFY_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal: ctrl.signal,
      });
      clearTimeout(to);
    } catch (e) {
      return { valid: false, reason: "unavailable" }; // 네트워크/타임아웃은 캐시하지 않음
    }
    if (!r.ok) {
      if (r.status === 404) { data = null; continue; } // 이 상품의 키가 아님 → 다음 상품으로
      const res = { valid: false, reason: "unavailable" };
      cacheSet(key, res);
      return res;
    }
    try { data = await r.json(); } catch (e) { return { valid: false, reason: "unavailable" }; }
    if (data && data.success === true) break;
  }

  if (!data || data.success !== true) {
    // 키 오타/없는 키, 그리고 상품의 License key 기능이 꺼진 경우가 같은 문구로 온다
    //   ("That license does not exist for the provided product.")
    const res = { valid: false, reason: "invalid", detail: String((data && data.message) || "") };
    cacheSet(key, res);
    return res;
  }

  const p = data.purchase || {};
  const refunded = !!p.refunded;
  const chargebacked = !!p.chargebacked;
  const cancelled = !!(p.subscription_cancelled_at || p.cancelled);
  const ok = !(refunded || chargebacked || cancelled);
  const res = {
    valid: ok,
    reason: refunded ? "refunded" : chargebacked ? "chargebacked" : cancelled ? "cancelled" : "ok",
    email: maskEmail(p.email),
    product: String(p.product_name || ""),
    uses: typeof data.uses === "number" ? data.uses : undefined,
  };
  cacheSet(key, res);
  return res;
}
