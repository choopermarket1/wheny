// 결제 흐름 클릭 카운터 — 방문→결과→결제벽→결제창→결제완료. 개인정보 없이 '날짜·이벤트·언어·유입경로' 집계만 저장.
// 저장소: Upstash Redis REST (UPSTASH_REDIS_REST_* 또는 Vercel 연동 KV_REST_API_*). 키 없으면 needSetup으로 안전 폴백.
const EVENTS = ["visit", "form_start", "form_done", "teaser_view", "result_view", "paywall_view", "checkout_open", "paid_unlock", "share_start", "share_complete",
  "scroll_50", "leave", "exit_why", "result_fit"]; // leave=이탈 단계_머문시간, exit_why=설문 선택, result_fit=맞았나요
const clean = (v, n) => String(v || "").toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, n) || "-";

export default async function handler(req, res) {
  const URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const TOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  res.setHeader("Cache-Control", "no-store");
  if (!URL || !TOK) return res.status(200).json({ ok: false, needSetup: true });
  const cmd = (arr) =>
    fetch(URL, { method: "POST", headers: { Authorization: "Bearer " + TOK, "Content-Type": "application/json" }, body: JSON.stringify(arr) }).then((r) => r.json());

  try {
    if (req.method === "POST") {
      let b = req.body;
      if (typeof b === "string") { try { b = JSON.parse(b); } catch (_) { b = {}; } }
      b = b || {};
      const e = clean(b.e, 20);
      if (!EVENTS.includes(e)) return res.status(204).end();
      const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 한국 날짜 기준
      const country = clean(req.headers["x-vercel-ip-country"], 2);
      const x = clean(b.x, 24); // 추가값: 머문시간 버킷 / 이탈단계_시간 / 설문 선택값 (없으면 "-")
      const field = [e, clean(b.l, 2), clean(b.s, 20), country, x].join("|");
      await cmd(["HINCRBY", "wheny:ev:" + day, field, "1"]);
      await cmd(["EXPIRE", "wheny:ev:" + day, String(180 * 86400)]);
      const ab = b.ab === "a" || b.ab === "b" ? b.ab : ""; // 반반 테스트: 기존 통계는 그대로 두고 따로 센다
      if (ab) {
        await cmd(["HINCRBY", "wheny:ab:" + day, [ab, e, clean(b.l, 2), clean(b.s, 20)].join("|"), "1"]);
        await cmd(["EXPIRE", "wheny:ab:" + day, String(180 * 86400)]);
      }
      return res.status(204).end();
    }
    // GET ?days=7&key=… → 날짜별 집계 (Vercel env WHENY_STATS_KEY 와 같은 key 필요 — 아무나 통계 못 보게)
    const SK = process.env.WHENY_STATS_KEY;
    if (!SK || String((req.query && req.query.key) || "") !== SK) return res.status(403).json({ ok: false, error: "forbidden" });
    const days = Math.max(1, Math.min(60, parseInt((req.query && req.query.days) || "7", 10) || 7));
    const pre = (req.query && req.query.ab) ? "wheny:ab:" : "wheny:ev:"; // &ab=1 이면 반반 테스트 집계
    const out = {};
    for (let i = 0; i < days; i++) {
      const d = new Date(Date.now() + 9 * 3600e3 - i * 86400e3).toISOString().slice(0, 10);
      const r = await cmd(["HGETALL", pre + d]);
      const arr = r.result || [];
      const m = {};
      for (let j = 0; j < arr.length; j += 2) m[arr[j]] = parseInt(arr[j + 1], 10) || 0;
      out[d] = m;
    }
    return res.status(200).json({ ok: true, fields: pre === "wheny:ab:" ? "variant|event|lang|source" : "event|lang|source|country|extra", days: out });
  } catch (err) {
    return res.status(200).json({ ok: false, error: String(err).slice(0, 100) });
  }
}
