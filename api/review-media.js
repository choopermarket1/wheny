// 후기 사진·영상 첨부 — 비공개 저장(Vercel Blob private store). 운영자만 ?key=통계키&p=경로 로 열람.
// 저장소가 연결되지 않으면(BLOB_READ_WRITE_TOKEN 없음) enabled:false → 화면에 첨부 버튼이 아예 안 뜬다.
import { handleUpload } from "@vercel/blob/client";
import { get } from "@vercel/blob";
import { createHash } from "crypto";
import { Readable } from "stream";

const PHOTO_MAX = 5 * 1024 * 1024;   // 브라우저에서 이미 줄여서 보낸다(보통 0.5MB 이하)
const VIDEO_MAX = 40 * 1024 * 1024;  // 30초 폰 영상 기준
export const MEDIA_PATH = /^reviews\/[a-z0-9]{8,24}\/[a-z0-9]{1,20}(-[A-Za-z0-9]+)?\.(jpg|mp4|mov|webm)$/;
const VIDEO_TYPES = { mp4: ["video/mp4"], mov: ["video/quicktime"], webm: ["video/webm"] };

const okHost = (o) => {
  try {
    const h = new URL(o).hostname;
    return h === "wheny.vercel.app" || /^(www\.)?(trywheny\.com|kwoonse\.com|kunse\.kr|kunse\.co\.kr|kwoonse\.co\.kr)$/.test(h) ||
      /^wheny(-[a-z0-9-]+)?-choopermarket1-8270s-projects\.vercel\.app$/.test(h);
  } catch (_) { return false; }
};

async function tooMany(req) {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const tok = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !tok) return true; // 횟수 제한을 못 걸면 업로드를 받지 않는다(저장소 무료 한도 보호)
  const cmd = (a) => fetch(url, { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" }, body: JSON.stringify(a) }).then((r) => r.json());
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x";
  const k = "wheny:rl:media:" + createHash("sha256").update("wheny:" + ip).digest("hex").slice(0, 16);
  const n = await cmd(["INCR", k]);
  if (n.result === 1) await cmd(["EXPIRE", k, "600"]);
  return !(n.result >= 1 && n.result <= 8); // 10분에 8개
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const enabled = !!process.env.BLOB_READ_WRITE_TOKEN;

  if (req.method === "GET") {
    const p = String((req.query && req.query.p) || "");
    if (!p) return res.status(200).json({ ok: true, enabled });
    const SK = process.env.WHENY_STATS_KEY || "";
    if (!SK || String(req.query.key || "") !== SK) return res.status(403).json({ ok: false, error: "forbidden" });
    if (!enabled || !MEDIA_PATH.test(p)) return res.status(404).json({ ok: false, error: "not_found" });
    const r = await get(p, { access: "private" });
    if (!r || r.statusCode !== 200) return res.status(404).json({ ok: false, error: "not_found" });
    res.setHeader("Content-Type", r.blob.contentType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    Readable.fromWeb(r.stream).pipe(res);
    return;
  }

  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  if (!okHost(String(req.headers.origin || ""))) return res.status(403).json({ ok: false, error: "forbidden" });
  if (!enabled) return res.status(200).json({ ok: false, needSetup: true });

  try {
    const out = await handleUpload({
      request: req,
      body: typeof req.body === "string" ? JSON.parse(req.body) : req.body,
      onBeforeGenerateToken: async (pathname) => {
        if (!MEDIA_PATH.test(pathname)) throw new Error("bad_path");
        if (await tooMany(req)) throw new Error("too_many");
        const ext = pathname.split(".").pop();
        return {
          allowedContentTypes: ext === "jpg" ? ["image/jpeg"] : VIDEO_TYPES[ext],
          maximumSizeInBytes: ext === "jpg" ? PHOTO_MAX : VIDEO_MAX,
          validUntil: Date.now() + 10 * 60 * 1000,
          addRandomSuffix: true,
          allowOverwrite: false,
        };
      },
    });
    return res.status(200).json(out);
  } catch (e) {
    const m = String((e && e.message) || e);
    return res.status(m.includes("too_many") ? 429 : 400).json({ ok: false, error: m.slice(0, 60) });
  }
}
