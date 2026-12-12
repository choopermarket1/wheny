import { EdgeTTS } from 'edge-tts-universal';

const VOICES = {
  en: {
    dokseol: { voice: 'en-US-AriaNeural', rate: '+6%', pitch: '+0Hz' },
    wiro:    { voice: 'en-US-JennyNeural', rate: '-4%', pitch: '+0Hz' },
    dosa:    { voice: 'en-US-GuyNeural', rate: '-8%', pitch: '-6Hz' },
  },
  ja: {
    dokseol: { voice: 'ja-JP-NanamiNeural', rate: '+6%', pitch: '+0Hz' },
    wiro:    { voice: 'ja-JP-NanamiNeural', rate: '-5%', pitch: '+0Hz' },
    dosa:    { voice: 'ja-JP-KeitaNeural', rate: '-8%', pitch: '-6Hz' },
  },
  zh: {
    dokseol: { voice: 'zh-CN-XiaoxiaoNeural', rate: '+6%', pitch: '+0Hz' },
    wiro:    { voice: 'zh-CN-XiaoyiNeural', rate: '-4%', pitch: '+0Hz' },
    dosa:    { voice: 'zh-CN-YunxiNeural', rate: '-8%', pitch: '-6Hz' },
  },
  ko: {
    dokseol: { voice: 'ko-KR-SunHiNeural', rate: '+8%', pitch: '+0Hz' },
    wiro:    { voice: 'ko-KR-SunHiNeural', rate: '-4%', pitch: '+0Hz' },
    dosa:    { voice: 'ko-KR-InJoonNeural', rate: '-8%', pitch: '-6Hz' },
  },
};

export default async function handler(req, res) {
  try {
    const q = req.method === 'POST' ? (req.body || {}) : (req.query || {});
    const text = String(q.text || '').trim().slice(0, 360);
    if (!text) return res.status(400).json({ error: 'text required' });
    const lang = ['ko', 'en', 'ja', 'zh'].includes(q.lang) ? q.lang : 'en';
    const reader = ['dokseol', 'wiro', 'dosa'].includes(q.reader) ? q.reader : 'dokseol';
    const cfg = (VOICES[lang] && VOICES[lang][reader]) || VOICES.en.dokseol;

    const tts = new EdgeTTS(text, cfg.voice, { rate: cfg.rate, pitch: cfg.pitch });
    const result = await tts.synthesize();
    const buf = Buffer.from(await result.audio.arrayBuffer());

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.status(200).send(buf);
  } catch (e) {
    return res.status(500).json({ error: String(e && e.message || e) });
  }
}
