import { readFileSync } from "fs"; import { join } from "path";
/* /ko·/ja·/en·/zh 경로도 같은 index.html을 서빙하되, 그 언어로 열리도록 head·og·기본 언어를 주입한다.
   /ko가 404이던 문제(외부 유입·직접 입력) 수정 — 이제 4개 언어 모두 정적 경로로 열린다. */
const SEO = {
  ko: { t: "Wheny · 언제인지까지 말해주는 사주", d: "사주 만세력과 서양 점성술을 교차해 연애, 결혼, 재물, 이직의 중요한 시기를 연도와 월로 알려주는 맞춤 운세 서비스.", loc: "ko_KR" },
  en: { t: "Wheny · Your Real Korean Name & Timing", d: "K-Fortune: Korean saju (Four Pillars) crossed with Western astrology — get the hanja Korean name your chart calls for, and the exact years and months for love, marriage, money and career.", loc: "en_US" },
  ja: { t: "Wheny · 本物の韓国名と「いつ」", d: "K-FORTUNE：四柱推命×西洋占星術。命式が導く本物の韓国名（漢字）と、恋愛・結婚・金運・転職の「いつ」を年と月で。", loc: "ja_JP" },
  zh: { t: "Wheny · 你真正的韩国名字与「何时」", d: "K-FORTUNE：八字命理×西洋占星。得到命盘对应的真正韩文名（汉字），并知道爱情·婚姻·财运·事业的「何时」。", loc: "zh_CN" }
};
const KO_T = "Wheny · 언제인지까지 말해주는 사주";
const KO_D = "사주 만세력과 서양 점성술을 교차해 연애, 결혼, 재물, 이직의 중요한 시기를 연도와 월로 알려주는 맞춤 운세 서비스.";
let HTML = null;
export default function handler(req, res) {
  const l = String((req.query && req.query.l) || "").slice(0, 2);
  const s = SEO[l];
  if (!HTML) HTML = readFileSync(join(process.cwd(), "index.html"), "utf8");
  let h = HTML;
  if (s) {
    if (l !== "ko") h = h.split(KO_T).join(s.t).split(KO_D).join(s.d); // 한국어는 원문 그대로
    h = h
      .replace('<html lang="ko">', '<html lang="' + l + '">')
      .replace('content="ko_KR"', 'content="' + s.loc + '"')
      .replace('<meta property="og:url" content="https://wheny.vercel.app/" />', '<meta property="og:url" content="https://wheny.vercel.app/' + l + '" />')
      .split("/img/dokseol-ko.jpg").join("/img/dokseol-" + l + ".jpg"); // 경로 언어는 index.html의 PATH_LANG이 직접 읽으므로 별도 주입 불필요
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.status(200).send(h);
}
