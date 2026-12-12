// 외국어(en·ja·zh) 리포트에 한글이 섞이지 않는지 검증하는 단위 테스트
// 실행: node --test tests/
//   · 2026-12-12 18:52 라이브 사고 문장("양자리の太陽と물고기자리の月")을 포함해,
//     문장 중간에 섞인 한글 별자리·사주 용어·일반 한글이 0글자로 정제되는지 본다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { localizeChart, scrubForeignText, makeScrubber, hangulCount, hasHangul } from "../api/_lang.js";

const KO_FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/chart-ko.json", import.meta.url), "utf8"));
const LANGS = ["en", "ja", "zh"];
// 라벨도 요청 언어로 번역되므로, 언어별 키 이름으로 값을 꺼낸다
const K = {
  en: { sun: "sunSign", moon: "moonSign", animal: "zodiacAnimal", myeongni: "chartDetail", structure: "structure", spirits: "spirits", day: "dayPillar", cycles: "majorCycles", signals: "timingSignals", timing: "timing", name: "name" },
  ja: { sun: "太陽星座", moon: "月星座", animal: "干支の動物", myeongni: "命理", structure: "格局", spirits: "神煞", day: "日柱", cycles: "大運", signals: "解釈", timing: "タイミング", name: "名前" },
  zh: { sun: "太阳星座", moon: "月亮星座", animal: "生肖", myeongni: "命理", structure: "格局", spirits: "神煞", day: "日柱", cycles: "大运", signals: "解读", timing: "时机", name: "姓名" },
};

/* 1) 입력 현지화 — 모델에 한글이 아예 들어가지 않아야 한다(사고의 근본 원인) */
test("localizeChart: 명식 payload에서 한글 0글자 (en/ja/zh)", () => {
  for (const lang of LANGS) {
    const out = localizeChart(KO_FIXTURE, lang);
    const s = JSON.stringify(out);
    assert.equal(hangulCount(s), 0, `${lang} 남은 한글: ${s.match(/[\uAC00-\uD7A3]+/g)}`);
  }
});

test("localizeChart: 별자리·띠·격국·신살이 요청 언어 표기로 바뀐다", () => {
  const ja = localizeChart(KO_FIXTURE, "ja");
  assert.equal(ja[K.ja.sun], "双子座");
  assert.equal(ja[K.ja.moon], "牡牛座");
  assert.equal(ja[K.ja.animal], "竜");
  assert.equal(ja[K.ja.myeongni][K.ja.structure], "正印格");
  assert.equal(ja[K.ja.myeongni][K.ja.spirits][0], "華蓋(年)");

  const en = localizeChart(KO_FIXTURE, "en");
  assert.equal(en[K.en.sun], "Gemini");
  assert.equal(en[K.en.moon], "Taurus");
  assert.equal(en[K.en.animal], "Dragon");
  assert.equal(en[K.en.myeongni][K.en.structure], "Direct Resource structure");
  assert.equal(en.fourPillars[K.en.day], "戊戌");
  assert.equal(en[K.en.myeongni][K.en.spirits][0], "Canopy (year)");

  const zh = localizeChart(KO_FIXTURE, "zh");
  assert.equal(zh[K.zh.sun], "双子座");
  assert.equal(zh[K.zh.moon], "金牛座");
  assert.equal(zh[K.zh.myeongni][K.zh.structure], "正印格");
});

test("localizeChart: 60갑자 한글(간지)은 한자로, 평가·조언도 번역", () => {
  const en = localizeChart(KO_FIXTURE, "en");
  assert.equal(en[K.en.cycles][0].ganzhi, "丁巳");
  assert.equal(en[K.en.cycles][1].ganzhi, "甲寅");
  assert.equal(en[K.en.cycles][0].tenGod, "Direct Resource");
  assert.equal(en[K.en.cycles][1].rating, "Caution");
  assert.equal(en[K.en.signals][K.en.timing][1].advice, "mind heavy spending, guarantees and joint ventures");
});

test("localizeChart: 사용자가 넣은 한국 이름은 값이 보존된다(의도된 고유명사)", () => {
  const withName = { ...KO_FIXTURE, 이름: "홍길동" };
  for (const lang of LANGS) {
    const out = localizeChart(withName, lang);
    assert.equal(out[K[lang].name], "홍길동");
    const stripped = JSON.stringify(out).split("홍길동").join("");
    assert.equal(hangulCount(stripped), 0, `${lang}: 이름 말고 한글이 남았다`);
  }
});

test("localizeChart: ko 요청은 원문 그대로", () => {
  const out = localizeChart(KO_FIXTURE, "ko");
  assert.deepEqual(out, KO_FIXTURE);
});

/* 2) 출력 후처리 — 사고 문장 그대로 재현 */
test("scrubForeignText: 18:52 사고 문장이 별자리 이름으로 치환된다", () => {
  const bug = "양자리の太陽と물고기자리の月。今年は물병자리がスポットを当てる。";
  const ja = scrubForeignText(bug, "ja");
  assert.equal(hangulCount(ja), 0, ja);
  assert.match(ja, /牡羊座の太陽と魚座の月/);

  const en = scrubForeignText(bug, "en");
  assert.equal(hangulCount(en), 0, en);
  assert.match(en, /Aries.*Pisces/s);

  const zh = scrubForeignText(bug, "zh");
  assert.equal(hangulCount(zh), 0, zh);
  assert.match(zh, /白羊座.*双鱼座/s);
});

test("scrubForeignText: 문장 중간 한글 단어(연도테마·일상어)가 그 언어로 바뀐다", () => {
  const src = "직장·책임운が出る年。재물운は2030年から。인연は近い。결혼은急がないで。";
  for (const lang of LANGS) {
    const out = scrubForeignText(src, lang);
    assert.equal(hangulCount(out), 0, `${lang}: ${out}`);
  }
  assert.match(scrubForeignText(src, "en"), /Career · Duty/);
  assert.match(scrubForeignText(src, "en"), /wealth luck/);
  assert.match(scrubForeignText(src, "ja"), /仕事・責任運/);
  assert.match(scrubForeignText(src, "ja"), /縁/);
  assert.match(scrubForeignText(src, "zh"), /事业·责任运/);
});

test("scrubForeignText: 한글로만 된 문장·제목은 남기지 않는다", () => {
  const src = "## 무료 맛보기\n\n今年は静かな年です。\n\n이 사주는 물이 부족해서 흐름을 타이밍으로 잡아야 합니다.\n\n2030年が転機。";
  for (const lang of LANGS) {
    const out = scrubForeignText(src, lang);
    assert.equal(hangulCount(out), 0, `${lang}: ${out}`);
    assert.match(out, /2030/);
    assert.doesNotMatch(out, /무료 맛보기/);
    assert.match(out, /今年は静かな年です/);
  }
});

test("scrubForeignText: 한글 괄호 병기는 문장을 살리고 괄호만 지운다", () => {
  const out = scrubForeignText("You are a strong (신강) type with warmth (화).", "en");
  assert.equal(out, "You are a strong type with warmth.");
});

test("scrubForeignText: 사용자 한국 이름은 지워지지 않는다", () => {
  const out = scrubForeignText("당신의 이름 홍길동은 물의 기운을 채웁니다. The name 홍길동 fits you.", "en", { keep: ["홍길동"] });
  assert.match(out, /The name 홍길동 fits you\./);
  assert.equal(hangulCount(out), 3, out); // 살아 있어야 하는 건 이름 한 번(3글자)
});

test("scrubForeignText: ko 요청은 건드리지 않는다", () => {
  const ko = "양자리 태양, 물고기자리 달. 올해는 재물운이 좋다.";
  assert.equal(scrubForeignText(ko, "ko"), ko);
});

/* 3) 스트리밍 — 청크가 단어·문장 중간을 잘라도 결과가 같아야 한다 */
test("makeScrubber: 임의 분할 스트리밍 결과 == 한 번에 처리한 결과", () => {
  const text = [
    "あなたの太陽は双子座、月は牡牛座です。",
    "양자리의 해가 오면 물고기자리の月が助けます。",
    "직장·책임운이 강해지는年。2030年が転機です。",
    "이 문장은 완전히 한국어라서 지워져야 합니다.",
    "最後に、たまに混ざる単語もあります。",
  ].join("\n");
  const full = scrubForeignText(text, "ja");
  for (const size of [1, 2, 3, 5, 7, 11, 40]) {
    const sc = makeScrubber("ja", {});
    let out = "";
    for (let i = 0; i < text.length; i += size) out += sc.push(text.slice(i, i + size));
    out += sc.end();
    assert.equal(hangulCount(out), 0, `chunk=${size}: ${out}`);
    assert.equal(out.trim(), full.trim(), `chunk=${size}`);
  }
});

test("scrubForeignText: 사전에 없는 한글도 남기지 않는다(최종 안전망)", () => {
  const weird = "今年の流れは 좋아요, 하지만 조금은 느려요. The rest is fine.";
  for (const lang of LANGS) {
    const out = scrubForeignText(weird, lang);
    assert.equal(hangulCount(out), 0, `${lang}: ${out}`);
    assert.match(out, /The rest is fine\./);
  }
});

test("hangulCount/hasHangul 기본 동작", () => {
  assert.equal(hangulCount("abc"), 0);
  assert.equal(hangulCount("가나다"), 3);
  assert.equal(hasHangul("Aries 牡羊座"), false);
  assert.equal(hasHangul("양자리"), true);
});
