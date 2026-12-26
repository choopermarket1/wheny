// 별점·후기·이탈 이유 저장 — 전부 비공개(운영자만 ?key=통계키 로 조회). Upstash Redis REST. 키 없으면 needSetup으로 안전 폴백.
export default async function handler(req, res) {
  // CORS: 우리 사이트만
  const o = String(req.headers.origin || "");
  let okO = false; try { const h = new URL(o).hostname; okO = h === "wheny.vercel.app" || /^(www\.)?(trywheny\.com|kwoonse\.com|kunse\.kr|kunse\.co\.kr|kwoonse\.co\.kr)$/.test(h) || /^wheny(-[a-z0-9-]+)?-choopermarket1-8270s-projects\.vercel\.app$/.test(h) || h === "localhost"; } catch (_) {}
  if (okO) { res.setHeader("Access-Control-Allow-Origin", o); res.setHeader("Vary", "Origin"); }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(200).end();

  // Vercel에는 KV_REST_API_* 이름으로 들어 있음(track.js와 동일하게 둘 다 읽는다) — 예전엔 UPSTASH_* 만 읽어 저장이 안 됐음
  const RURL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL; // 이름을 URL로 두면 위의 new URL()이 TDZ에 걸려 CORS가 전부 거부됨
  const TOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!RURL || !TOK) return res.status(200).json({ ok: false, needSetup: true });

  const cmd = (arr) =>
    fetch(RURL, {
      method: "POST",
      headers: { Authorization: "Bearer " + TOK, "Content-Type": "application/json" },
      body: JSON.stringify(arr),
    }).then((r) => r.json());
  const clean = (v, n) => String(v || "").slice(0, n).replace(/[<>]/g, "").trim();
  const parse = (arr) => (arr || []).map((s) => { try { return JSON.parse(s); } catch (_) { return null; } }).filter(Boolean);

  try {
    if (req.method === "POST") {
      let b = req.body;
      if (typeof b === "string") { try { b = JSON.parse(b); } catch (_) { b = {}; } }
      b = b || {};
      if (o && !okO) return res.status(403).json({ ok: false, error: "forbidden" });
      // 스팸 방지: IP당 10분 6회(별점+한 줄+이탈 이유까지 고려) — IP 원문은 저장하지 않고 해시만 10분 보관
      const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x";
      const ipk = (await import("crypto")).createHash("sha256").update("wheny:" + ip).digest("hex").slice(0, 16);
      const rl = await cmd(["INCR", "wheny:rl:rev:" + ipk]);
      if (rl.result === 1) await cmd(["EXPIRE", "wheny:rl:rev:" + ipk, "600"]);
      if ((rl.result || 0) > 6) return res.status(429).json({ ok: false, error: "too_many" });

      const lang = clean(b.lang || "ko", 2) || "ko";
      const sid = String(b.sid || "").replace(/[^a-z0-9]/gi, "").slice(0, 24); // 브라우저별 무작위 id(개인정보 아님) — 별점만 누른 뒤 글을 더 쓰면 하나로 합치기 위함
      const kind = b.kind === "feedback" ? "feedback" : "rating";

      if (kind === "feedback") {
        // 이탈 이유: 객관식 선택(choice) + 자유 입력(text). 둘 중 하나는 있어야 저장
        const choice = String(b.choice || "").replace(/[^a-z_]/g, "").slice(0, 20);
        const text = clean(b.text, 300);
        const stage = String(b.stage || "").replace(/[^a-z_]/g, "").slice(0, 20);
        if (!choice && text.length < 2) return res.status(400).json({ ok: false, error: "empty" });
        const item = JSON.stringify({ c: choice, t: text, st: stage, l: lang, s: sid, d: Date.now() });
        await cmd(["LPUSH", "wheny:feedback", item]);
        await cmd(["LTRIM", "wheny:feedback", "0", "999"]);
        return res.status(200).json({ ok: true });
      }

      // 별점(+선택 한 줄). 글 없이 별만 눌러도 저장
      const rating = Math.max(1, Math.min(5, parseInt(b.rating, 10) || 0));
      if (!rating) return res.status(400).json({ ok: false, error: "no_rating" });
      const name = clean(b.name, 20);
      const text = clean(b.text, 300);
      // 첨부(사진 최대 3 · 영상 최대 1) — 비공개 저장소 경로만 받는다
      const media = (Array.isArray(b.media) ? b.media : []).map(String)
        .filter((p) => /^reviews\/[a-z0-9]{8,24}\/[a-z0-9]{1,20}(-[A-Za-z0-9]+)?\.(jpg|mp4|mov|webm)$/.test(p)).slice(0, 4);
      const rec = { r: rating, n: name, t: text, l: lang, s: sid, d: Date.now() };
      if (media.length) rec.m = media;
      if (b.pub === 1) rec.p = 1; // '공개되지 않아요' 문구를 뺀 뒤에 쓴 후기
      const g = String(req.headers["x-vercel-ip-country"] || "").toUpperCase(); if (/^[A-Z]{2}$/.test(g)) rec.g = g; // 어느 나라에서 남겼는지(국가 코드만)
      const item = JSON.stringify(rec);
      await cmd(["LPUSH", "wheny:reviews", item]);
      await cmd(["LTRIM", "wheny:reviews", "0", "499"]);
      return res.status(200).json({ ok: true });
    }

    // GET — 비공개. 운영자 키(WHENY_STATS_KEY, 통계 조회와 같은 키)가 있을 때만 내용 반환
    const SK = process.env.WHENY_STATS_KEY || "";
    if (!SK || String((req.query && req.query.key) || "") !== SK) return res.status(200).json({ ok: true, private: true });
    const [rv, fb] = await Promise.all([cmd(["LRANGE", "wheny:reviews", "0", "499"]), cmd(["LRANGE", "wheny:feedback", "0", "999"])]);
    // 같은 브라우저(sid)의 별점은 최신 1건만(별만 누른 뒤 글을 더 쓴 경우 합치기)
    const seen = new Set();
    const reviews = parse(rv.result).filter((x) => { if (!x.s) return true; if (seen.has(x.s)) return false; seen.add(x.s); return true; });
    const count = reviews.length;
    const avg = count ? Math.round((reviews.reduce((a, x) => a + (x.r || 0), 0) / count) * 10) / 10 : 0;
    const feedback = parse(fb.result);
    const byChoice = {};
    feedback.forEach((x) => { const k = (x.st || "-") + "|" + (x.c || "-"); byChoice[k] = (byChoice[k] || 0) + 1; });
    return res.status(200).json({ ok: true, avg, count, reviews, feedback, byChoice });
  } catch (e) {
    return res.status(200).json({ ok: false, error: String(e).slice(0, 100) });
  }
}
