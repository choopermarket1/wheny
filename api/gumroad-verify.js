// gumroad-verify.js — 해외 $4.90 실결제(Gumroad) 라이선스 키 검증 엔드포인트
// POST { license_key: "XXXXXXXX-..." } → { ok, valid, reason, email(마스킹) }
// 키 자체는 저장하지 않고, 응답에도 원문을 돌려주지 않는다(검증 결과·마스킹 이메일만).
import { verifyGumroadKey } from "./_gumroad.js";

// 간이 호출 제한(IP당 10분 30회) — 키 대입 공격 완화. 서버리스라 인스턴스별 best-effort.
const HITS = new Map();
function rateLimited(ip) {
  const now = Date.now(), WIN = 10 * 60 * 1000, MAX = 30;
  const arr = (HITS.get(ip) || []).filter((t) => now - t < WIN);
  arr.push(now);
  HITS.set(ip, arr);
  if (HITS.size > 10000) HITS.clear();
  return arr.length > MAX;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();

  // 헬스체크(엔드포인트 살아있는지 확인용)
  if (req.method === "GET") return res.status(200).json({ ok: true, endpoint: "gumroad-verify" });
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "POST only" });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (rateLimited(ip)) return res.status(429).json({ ok: false, valid: false, reason: "rate_limited" });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (_) {} }
  const key = (body && (body.license_key || body.licenseKey || body.key)) || "";

  const v = await verifyGumroadKey(key);
  if (v.valid) {
    return res.status(200).json({ ok: true, valid: true, reason: "ok", email: v.email || "", product: v.product || "" });
  }
  // 실패도 200으로 돌려준다(클라이언트가 402·paywall과 구분할 수 있게). 이유만 담는다.
  return res.status(200).json({
    ok: true,
    valid: false,
    reason: v.reason || "invalid",
    message:
      v.reason === "unavailable" ? "License check is temporarily unavailable. Please try again in a minute."
      : v.reason === "refunded" ? "This purchase was refunded, so the unlock is no longer active."
      : v.reason === "chargebacked" ? "This payment was charged back, so the unlock is no longer active."
      : v.reason === "cancelled" ? "This subscription was cancelled, so the unlock is no longer active."
      : v.reason === "empty" || v.reason === "malformed" ? "Please paste the license key from your Gumroad receipt."
      : "That license key is not valid for this product.",
  });
}
