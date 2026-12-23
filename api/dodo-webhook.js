// dodo-webhook.js — Dodo Payments 웹훅 수신 → 결제 기록을 KV에 저장 (CS·복구용)
//
// 왜 필요한가: 지금까지 Dodo 결제 기록은 고객 브라우저의 복귀(?payment_id=)에서만 확인됐다.
//   고객이 결제 후 창을 닫거나 복귀가 실패하면 서버에는 아무 흔적이 없어, 문의가 와도 대시보드에서
//   결제번호를 손으로 찾아야 했다. 이 엔드포인트가 payment.succeeded를 받아 기록을 남긴다.
//
// 받는 이벤트 (Dodo는 Standard Webhooks 형식)
//   { type: "payment.succeeded", data: { payment_id, total_amount, currency, customer:{email}, metadata, refunds, ... } }
//   type에 'refund'가 들어오면 기록을 지운다(환불된 결제로 잠금이 열리지 않게).
//
// 신뢰 기준: 웹훅 본문은 위조될 수 있으므로 **본문을 믿지 않고** Dodo API로 결제를 재검증한다
//   (verifyDodoPayment → GET /payments/{id}). 서명 헤더(webhook-signature)는 참고만 하고,
//   서명 비밀(DODO_WEBHOOK_SECRET)이 없어도 재검증만으로 안전하게 동작한다.
//   ※ Dodo 대시보드(Developer → Webhooks)에 https://wheny.vercel.app/api/dodo-webhook 를 등록해야
//     이벤트가 옵니다. 등록 전에도 /api/dodo-verify 로 고객 셀프 복구는 그대로 동작합니다.
//
// 저장소: Upstash Redis REST (UPSTASH_REDIS_REST_* 또는 Vercel KV_REST_API_*)
//   key = wheny:pay:<payment_id>  (JSON: payment_id/email/amount/currency/lang/sid/created_at/event)
//   키가 없으면 기록 없이 200을 돌려준다(웹훅 재시도 폭주 방지). 결제 자체엔 영향 없음.
//
// 환경변수: DODO_API_KEY(재검증, 필수) · UPSTASH_REDIS_REST_URL/TOKEN(선택) · DODO_WEBHOOK_SECRET(선택)

import { verifyDodoPayment } from "./_dodo.js";

const KV_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
const KV_TOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
const KEEP_SEC = 400 * 24 * 60 * 60; // 결제 기록 보관 400일(환불·CS 대응용)

function readBody(req) {
  const b = req && req.body;
  if (!b) return {};
  if (typeof b === "string") { try { return JSON.parse(b); } catch (_) { return {}; } }
  if (Buffer.isBuffer(b)) { try { return JSON.parse(b.toString("utf8")); } catch (_) { return {}; } }
  return b;
}

async function kv(args) {
  if (!KV_URL || !KV_TOK) return null;
  try {
    const r = await fetch(KV_URL, {
      method: "POST",
      headers: { Authorization: "Bearer " + KV_TOK, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!r.ok) return null;
    const d = await r.json();
    return d && d.result;
  } catch (_) { return null; }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.status(405).json({ ok: false, error: "method" }); return; }

  const body = readBody(req);
  const type = String((body && body.type) || "").toLowerCase();
  const d = (body && body.data) || {};
  const pid = String(d.payment_id || d.id || "").trim();
  if (!/^pay_[A-Za-z0-9]{6,64}$/.test(pid)) { res.status(200).json({ ok: true, skipped: "no_payment_id" }); return; }

  const isRefund = type.includes("refund");
  if (isRefund) {
    await kv(["DEL", "wheny:pay:" + pid]);
    res.status(200).json({ ok: true, deleted: pid, type });
    return;
  }
  if (!type.includes("succeeded") && type !== "") { res.status(200).json({ ok: true, skipped: type }); return; }

  // 본문 대신 Dodo API로 재검증 — 성공한 결제만 기록한다(위조 웹훅으로 기록이 생기지 않게)
  const v = await verifyDodoPayment(pid);
  if (!v || !v.valid) {
    if (v && v.reason === "refunded") await kv(["DEL", "wheny:pay:" + pid]);
    res.status(200).json({ ok: true, skipped: (v && v.reason) || "invalid" });
    return;
  }

  const rec = {
    payment_id: pid,
    email: v.email || (d.customer && d.customer.email) || "",
    amount: v.amount || Number(d.total_amount) || 0,
    currency: v.currency || d.currency || "",
    lang: (d.metadata && (d.metadata.lang || d.metadata.src)) || "",
    created_at: d.created_at || new Date().toISOString(),
    event: type || "payment.succeeded",
    at: Date.now(),
  };
  // 브라우저별 sid(후기 wheny:reviews 와 맞춤용) — Dodo 재검증 응답의 metadata.sid만 신뢰한다. 빈 값은 저장하지 않는다.
  const sid = String((v && v.sid) || "").replace(/[^a-z0-9]/gi, "").slice(0, 24);
  if (sid) rec.sid = sid;
  const stored = await kv(["SET", "wheny:pay:" + pid, JSON.stringify(rec), "EX", KEEP_SEC]);
  res.status(200).json({ ok: true, stored: stored !== null, payment_id: pid });
}
