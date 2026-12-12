const LANG_MAP = { ko: 'ko', en: 'en', ja: 'ja', zh: 'zh-CN' };

function splitChunks(text, max = 160) {
  const words = text.split(/\s+/);
  const out = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > max && cur) {
      out.push(cur.trim());
      cur = w;
    } else {
      cur = (cur + ' ' + w).trim();
    }
  }
  if (cur) out.push(cur);
  if (out.length === 1 && out[0].length > max) {
    return out[0].match(new RegExp(`.{1,${max}}`, 'g')) || out;
  }
  return out;
}

export default async function handler(req, res) {
  try {
    const q = req.method === 'POST' ? (req.body || {}) : (req.query || {});
    const text = String(q.text || '').trim().slice(0, 360);
    if (!text) return res.status(400).json({ error: 'text required' });
    const lang = LANG_MAP[q.lang] || 'en';

    const chunks = splitChunks(text, 160).slice(0, 3);
    const bufs = [];
    for (const part of chunks) {
      const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(part)}`;
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!r.ok) throw new Error(`tts upstream ${r.status}`);
      bufs.push(Buffer.from(await r.arrayBuffer()));
    }

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.status(200).send(Buffer.concat(bufs));
  } catch (e) {
    return res.status(500).json({ error: String((e && e.message) || e) });
  }
}
