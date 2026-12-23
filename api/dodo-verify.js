// dodo-verify.js — Dodo Payments 결제 후 복귀(?payment_id=pay_...) 검증 엔드포인트
// 프론트: fetch('/api/dodo-verify', {method:'POST', body: JSON.stringify({payment_id})})
// → {valid:true, email, amount, currency} 이면 클라이언트가 'dodo:<payment_id>' 증표를 저장하고 잠금을 푼다.
//   (읽기 전용 확인 — 결제를 만들거나 바꾸지 않는다. 환불·취소된 결제는 열어주지 않는다.)
import { verifyDodoPayment } from "./_dodo.js";

function body(req) {
  const b = req && req.body;
  if (!b) return {};
  if (typeof b === "string") { try { return JSON.parse(b); } catch (_) { return {}; } }
  return b;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST" && req.method !== "GET") {
    res.status(405).json({ valid: false, reason: "method" });
    return;
  }
  const src = req.method === "GET" ? (req.query || {}) : body(req);
  const pid = String(src.payment_id || src.paymentId || "").trim();
  const v = await verifyDodoPayment(pid);
  if (v.reason === "unconfigured") {
    res.status(503).json({ valid: false, reason: "unavailable" });
    return;
  }
  if (v.reason === "unavailable") {
    res.status(503).json({ valid: false, reason: "unavailable" });
    return;
  }
  // sid는 서버(웹훅 → wheny:pay 기록)에서만 쓰므로 클라이언트 응답에는 내보내지 않는다.
  const { sid: _sid, ...pub } = v;
  res.status(200).json(pub);
}
