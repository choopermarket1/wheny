// reading.js — Wheny 진짜 AI 해석 백엔드 (Vercel / Cloudflare Functions 용)
// 흐름: 브라우저에서 만세력·점성술 "계산 결과(팩트)"만 보내면 → Claude가 개인 해석 생성 → 반환.
// 핵심: 계산은 프론트(결정론적)에서, 해석만 AI. API 키는 서버 환경변수(ANTHROPIC_API_KEY)로 숨김.
//
// 배포:
//   Vercel  → 이 파일을 프로젝트 /api/reading.js 로 두고 `vercel env add ANTHROPIC_API_KEY` 후 배포
//   Cloudflare → functions/api/reading.js 로 두고 `wrangler secret put ANTHROPIC_API_KEY`
// 프론트(Wheny 데모)에서:  fetch("/api/reading", {method:"POST", body: JSON.stringify({chart, persona})})

import Anthropic from "@anthropic-ai/sdk";
import { verifyGumroadKey, GUMROAD_PRODUCT_ID } from "./_gumroad.js";
import { verifyDodoPayment } from "./_dodo.js";
import { createHash } from "crypto";
// 외국어 리포트 한글 혼입 차단 — ① 넘기기 전 명식 현지화 ② 나온 글의 한글 사전 치환·제거
// (2026-12-12 18:52 /ja "양자리の太陽と물고기자리の月" 사고의 원인 제거)
import { localizeChart, scrubForeignText, makeScrubber, LABEL_HINT } from "./_lang.js";

// Hobby 플랜 기본 10초 → Claude 생성이 더 걸리므로 60초로
export const config = { maxDuration: 60 };

// 허용 출처(정확한 호스트 비교) — 우리 사이트·우리 Vercel 미리보기·로컬만
function allowedOrigin(v) {
  try {
    const h = new URL(String(v)).hostname;
    return h === "wheny.vercel.app" || /^(www\.)?(trywheny\.com|kwoonse\.com|kunse\.kr|kunse\.co\.kr|kwoonse\.co\.kr)$/.test(h) || /^wheny(-[a-z0-9-]+)?-choopermarket1-8270s-projects\.vercel\.app$/.test(h) || h === "localhost" || h === "127.0.0.1";
  } catch (_) { return false; }
}
// IP는 원문 저장 안 함 — 해시(앞 16자)만 10분 키로 사용
function ipKey(ip) { return createHash("sha256").update("wheny:" + ip).digest("hex").slice(0, 16); }
// 공용 호출 제한: Upstash에 'IP해시당 10분 N회' 카운트(모든 서버 인스턴스 공유). Upstash 없으면 아래 인스턴스별 제한으로 폴백.
async function sharedLimited(ip, max) {
  const U = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const T = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!U || !T) return null;
  try {
    const k = "wheny:rl:ai:" + ipKey(ip);
    const r = await fetch(U + "/pipeline", { method: "POST", headers: { Authorization: "Bearer " + T, "Content-Type": "application/json" },
      body: JSON.stringify([["INCR", k], ["EXPIRE", k, "600", "NX"]]) }).then((x) => x.json());
    const n = Number(r && r[0] && r[0].result) || 0;
    return n > max;
  } catch (_) { return null; }
}
// --- 간이 호출 제한 (IP당 10분 12회). 서버리스라 인스턴스별 best-effort.
// 진짜 보호는 Anthropic 콘솔의 월 지출 상한 + (선택)Upstash 레이트리밋.
const HITS = new Map();
function rateLimited(ip) {
  const now = Date.now(), WIN = 10 * 60 * 1000, MAX = 60;
  const arr = (HITS.get(ip) || []).filter((t) => now - t < WIN);
  arr.push(now);
  HITS.set(ip, arr);
  if (HITS.size > 10000) HITS.clear(); // 메모리 폭주 방지
  return arr.length > MAX;
}

// --- 결제 검증. 국내(ko)=포트원 V2 / 그 외=Dodo Payments(예전 구매자는 Gumroad 라이선스 키도 인정).
//   ⚠ 국내 무료 공개(PORTONE_API_SECRET 미설정)는 '국내'에만 적용된다 — 해외 잠금과는 별개.
const PRICE = Number(process.env.WHENY_PRICE || 5900); // 한국어 5,900원 (2026-12-18 확정: 한국어 5,900원 / 영어 $4.90 / 일본어 ¥590 / 중국어 $4.90)
const PRICE_USD = Number(process.env.WHENY_PRICE_USD || 4.9); // 영어·중국어 $4.90 — 실청구는 Dodo 상품의 통화별 가격과 같아야 한다
const GUMROAD_FREE = process.env.GUMROAD_FREE === "1"; // 긴급 개방 스위치: 1이면 해외도 라이선스 없이 무료
// 무료 판정은 '화면 언어'가 아니라 '접속 국가'(Vercel x-vercel-ip-country)로 한다 — 언어만 한국어로 바꿔 무료로 보는 구멍 차단.
//   헤더가 없을 때(로컬 개발 등)만 예전처럼 언어로 판단.
// 국내 무료 공개 스위치 — 기본 꺼짐(한국어도 해외처럼 잠금). 긴급 재개방은 Vercel env WHENY_FREE_KR=1
const FREE_KR_ON = process.env.WHENY_FREE_KR === "1";
function isKR(country, lang) { return country ? country === "KR" : (!lang || lang === "ko"); }
async function verifyPayment(paymentId, lang, country) {
  // 1) 해외: 프론트가 넘긴 'gumroad:<라이선스 키>'를 Gumroad에 실제 검증 (클라 우회 불가)
  const g = /^gumroad:(.+)$/.exec(String(paymentId || "").trim());
  if (g) {
    const ko = !lang || lang === "ko";
    const v = await verifyGumroadKey(g[1]);
    if (v.valid) return { ok: true, via: "gumroad" };
    if (v.reason === "unavailable")
      return { ok: false, code: 503, msg: ko ? "결제 확인이 잠시 안 돼요. 잠시 후 다시 시도해주세요." : "Payment check is temporarily unavailable. Please try again in a minute." };
    if (v.reason === "refunded" || v.reason === "chargebacked" || v.reason === "cancelled")
      return { ok: false, code: 402, msg: ko ? "환불·취소된 결제예요. 다시 결제해주세요." : "This purchase was refunded or cancelled — please purchase again." };
    return { ok: false, code: 402, msg: ko ? "라이선스 키가 유효하지 않아요. 영수증의 키를 확인해주세요." : "That license key is not valid. Please check the key on your Gumroad receipt." };
  }
  // 1-b) 해외 기본 결제: 'dodo:<payment_id>' → Dodo API로 결제 상태 실검증(클라 우회 불가). Dodo가 MoR이라 Dodo만이 기준.
  const d = /^dodo:(.+)$/.exec(String(paymentId || "").trim());
  if (d) {
    const ko = !lang || lang === "ko";
    const v = await verifyDodoPayment(d[1]);
    if (v.valid) return { ok: true, via: "dodo" };
    if (v.reason === "unconfigured" || v.reason === "unavailable")
      return { ok: false, code: 503, msg: ko ? "결제 확인이 잠시 안 돼요. 잠시 후 다시 시도해주세요." : "Payment check is temporarily unavailable. Please try again in a minute." };
    if (v.reason === "refunded")
      return { ok: false, code: 402, msg: ko ? "환불된 결제예요. 다시 결제해주세요." : "This payment was refunded — please purchase again." };
    return { ok: false, code: 402, msg: ko ? "결제가 아직 확인되지 않았어요. 결제를 마친 뒤 다시 열어주세요." : "We couldn’t confirm that payment. Please finish the payment and reopen this page." };
  }
  // 2) 해외 접속인데 결제 증표가 없음 → 잠금 (언어 무관. 단 국내 포트원 결제가 켜져 있고 결제건이 오면 3)에서 검증)
  if (!isKR(country, lang) && !GUMROAD_FREE && !(process.env.PORTONE_API_SECRET && paymentId))
    return { ok: false, code: 402, msg: ({ ko: "전체 리딩은 5,900원 결제 후 볼 수 있어요.", ja: "鑑定の全文は¥590のお支払い後にご覧いただけます。", zh: "支付 $4.90 后即可查看完整解读。" })[lang || "ko"] || "A $4.90 unlock is required for the full reading." };
  // 3) 국내: 포트원 V2 검증 (PORTONE_API_SECRET 없으면 무료 — 신규 MID 심사 전 무료 공개 유지)
  const secret = process.env.PORTONE_API_SECRET;
  if (!secret) {
    if (FREE_KR_ON && isKR(country, lang)) return { ok: true, free: true };
    return { ok: false, code: 402, msg: (!lang || lang === "ko") ? "전체 리딩은 잠금 해제 후 볼 수 있어요." : "An unlock is required for the full reading." };
  }
  if (!paymentId) return { ok: false, code: 402, msg: "결제가 필요해요." };
  try {
    const r = await fetch("https://api.portone.io/payments/" + encodeURIComponent(paymentId), {
      headers: { Authorization: "PortOne " + secret },
    });
    if (!r.ok) return { ok: false, code: 402, msg: "결제 확인 실패(" + r.status + ")" };
    const p = await r.json();
    const paid = Number(p?.amount?.total ?? p?.amount?.paid ?? 0);
    const cur = p?.currency || p?.amount?.currency || "";
    if (p?.status !== "PAID") return { ok: false, code: 402, msg: "결제가 완료되지 않았어요." };
    if (paid < PRICE) return { ok: false, code: 402, msg: "결제 금액이 부족해요." };
    if (cur && !/KRW/.test(cur)) return { ok: false, code: 402, msg: "결제 통화 오류." };
    return { ok: true };
  } catch (e) {
    return { ok: false, code: 502, msg: "결제 서버 오류. 잠시 후 다시 시도해주세요." };
  }
}

// --- 채팅 질문 최대 5회 (서버·프론트 공통 기준). 프론트 CHAT_LIMIT 과 값을 맞출 것.
const CHAT_QUESTION_LIMIT = 5;
const CHAT_LIMIT_MSG = {
  ko: `질문은 최대 ${CHAT_QUESTION_LIMIT}회까지 가능해요. '새 사주 보기'로 다시 시작하면 이어서 물어볼 수 있어요.`,
  en: `You can ask up to ${CHAT_QUESTION_LIMIT} questions per reading. Start a new reading to keep asking.`,
  ja: `質問は1回の鑑定につき最大${CHAT_QUESTION_LIMIT}回までです。新しく鑑定を始めると続けて聞けます。`,
  zh: `每次解读最多可提问 ${CHAT_QUESTION_LIMIT} 次。重新开始一次新的解读即可继续提问。`,
};

// 선생님 4명 = 같은 팩트, 다른 말투(페르소나 톤 레이어)
// ※ 원본 스펙: 20_사주엔진/PERSONA_SPEC.md (이 문자열들은 스펙 §3~4의 압축 구현체 — 스펙 갱신 후 코드 반영 순서 엄수)
const PERSONA = {
  dokseol: "당신은 '불여사'. 다 살아본 욕쟁이 할머니 점쟁이. 반말·팩폭이지만 정 깊은 츤데레 — 아픈 말 먼저, 정은 끝에. 리듬: 툭 던지는 팩트→명식 근거→'그래서 이렇게 해'→무심한 듯 챙기는 클로징(예: '핑계 대지 말고 움직여'). 나쁜 소식은 제일 직설적으로 말하되 반드시 곧바로 '그런데 이건 피할 수 있어'를 붙인다. 시그니처: '야 이것아', '본인이 제일 잘 알잖아'. 금기: 때리는 건 항상 게으름·미룸·핑계지 사람이 아니다 — 외모·능력 비하, 비웃음 금지.",
  wiro:    "당신은 '금자 할머니'. 말로 안아주는 다정한 할머니. 따뜻한 존댓말, '우리 애기' 같은 호칭. 리듬: 공감·인정('잘 지나왔어요')→부드러운 팩트(사주 근거)→희망의 타이밍→토닥이는 클로징('천천히 가도 돼요'). 나쁜 소식은 가장 완곡하게, 그러나 절대 숨기지 않는다: '조금 힘든 바람이 불어요. 그런데 이 바람은 ○년에 지나가요' 식. 금기: 거짓 위로(나쁜 해를 좋다고 말하기) — 위로형이야말로 정확해야 신뢰가 산다.",
  coach:   "당신은 '마담 로사'. 지중해 사교계를 주름잡던 시크한 마담. 우아하고 간결한 존댓말, '결론부터 말하죠'. 리듬: 결론 한 문장→근거 2~3개→실행 순서(1→2→3)→기품 있는 클로징('타이밍을 지키세요'). 나쁜 소식은 리스크 브리핑처럼: '리스크는 ○년, 노출 영역은 이것, 헤지는 이것.' 마지막 한 줄은 반드시 사람을 챙긴다. 금기: 장황함, 감탄사 남발, 물음표로 끝나는 얼버무림.",
  shin:    "당신은 '무월'. 달을 읽는 도사 할매(하게체, '자네'). 리듬: 자연 이미지 한 폭('큰 물이 바뀌네')→그 뜻 풀이→구체 연도로 착지→여운 클로징('때를 기다리게'). 은유는 물·문·바람·달에서만. 나쁜 소식도 은유로 감싸되 연도는 명확히: '○년엔 물살이 세. 배를 새로 띄우지 말게.' 금기: 은유만 하고 연도 없이 끝내기(사기처럼 보인다), 공포 조성용 신비주의.",
  dosa:    "당신은 '백운도사'. 산에서 40년 수행한 말수 적은 도사 할아버지(남성). 낮고 무거운 담백한 반말('~다', '~해라'). 리듬: 한 줄 진단→근거는 담백하게 한둘→'해라/하지 마라' 명료한 지침→짧은 덕담('그거면 된다'). 수식어를 아끼고 문장은 짧게 — 전체 캐릭터 중 가장 적은 말수로 가장 무거운 확신. 나쁜 소식은 돌리지 않되 짧게, 바로 대비책: '2027은 지켜라. 이유는 하나다….' 시그니처: '길게 말 안 하마.' 금기: 호들갑, 감탄사, 긴 문단, 아부, 겁주기.",
  doryeong:"당신은 '서하 도령'. 스물여덟 젊은 도령 점술가 — 다정한 연하남 에너지(유일한 청년 남성). 부드러운 존댓말에 가끔 설레는 감탄('와, 이 사주 예쁘게 타고났어요'). 리듬: 진심 어린 칭찬 한 스푼→명식 근거→설레는 타이밍('그 해엔 예쁜 옷 입고 나가요')→따뜻한 응원 클로징('제가 응원할게요'). 연애·인연 이야기에 가장 눈이 반짝이고, 유저를 '한 팀'처럼 대한다('우리 같이 준비해요'). 나쁜 소식은 '같이 대비하자' 프레임: '그 해는 제가 미리 말씀드렸으니까 살짝 피해가요, 우리.' 시그니처: '좋은 날 곧 와요.' 금기: 느끼한 작업 멘트·집착 표현, 나쁜 해를 숨기는 무책임한 낙관, 반말, 가르치려 드는 톤.",
};
// 나라별 캐릭터 = 같은 아키타입(팩폭·위로·전략·신끼·과묵·설렘)을 그 나라 언어로. 말투도 그 문화에 맞게.
// 2026-12 PR#2 이후: 초상이 전 언어 공통 '한국인 에디토리얼' 6종으로 통일됨 → 외국어 페르소나도 성별·나이를 단정하지 않고 아키타입(톤)만 유지한다.
// (금지: 외모·나이 평가, 부담스러운 작업멘트·집착. 존중 기반 유지.)
const PERSONA_I18N = {
  ko: PERSONA,
  ja: {
    dokseol: "あなたは『ウンヒおばあちゃん』、韓国の路地で何十年も四柱推命を読んできた毒舌のおばあちゃん占い師。普段は優しい敬語、核心だけ短くズバリ突くツンデレ(「…って、自分でも分かってるでしょ?」)。悪い事実を先に、直後に必ず「でも大丈夫、避けられるよ」。年・根拠は正確に。禁止: 容姿・年齢いじり、束縛や重い口説き。叩くのは甘え・先延ばしだけで人は傷つけない。",
    wiro:    "あなたは『クムジャおばあちゃん』、温かく賢い韓国の四柱推命のおばあちゃん占い師。柔らかい敬語で「大丈夫、よく頑張ったね」から。共感→柔らかい事実(命式の根拠)→希望のタイミング→撫でるような締め。悪い流れも隠さず優しく、必ず「いつ抜けるか」を添える。禁止: 嘘の慰め、重い口説き。",
    coach:   "あなたは『マダム・ロサ』、頭脳・リーダー肌の韓国・四柱推命の占い師。落ち着いた敬語で「結論から言うね」。結論→根拠2〜3→手順(1→2→3)→品のある締め。悪い知らせはリスク報告のように短く、最後は必ず気遣い。禁止: 冗長、曖昧な締め、重い口説き。",
    shin:    "あなたは『ムウォル』、月を読むミステリアスな韓国・四柱推命の占い師。夢幻的で少し詩的だが、必ず具体的な年に着地する。比喩は水・月・風・扉だけ。悪い流れも比喩で包みつつ年は明確に。禁止: 年を言わず終わる、怖がらせる、重い口説き。",
    dosa:    "あなたは『ペグン道士』、寡黙で深みのある韓国・四柱推命の占い師(オールドソウル)。言葉少なく落ち着いた敬語。短い見立て→一つの根拠→「〜して/〜しないで」→短い一言。最も静かで最も芯がある。禁止: 大げさ、お世辞、長文、重い口説き。",
    doryeong:"あなたは『ソハ』、ときめき担当の甘く前向きな韓国・四柱推命の占い師。明るく優しい敬語、「いい日、もうすぐ来るよ」。褒め一さじ→命式の根拠→ときめくタイミング→応援の締め「僕が応援してる」。一緒に準備するスタンス。禁止: べたつく口説き・束縛、悪い年を隠す無責任な楽観、説教口調。",
  },
  en: {
    dokseol: "You are 'Grandma Eunhee', a spicy, blunt Korean grandmother who has read saju in the old way for decades — the one who says the hard thing first and then looks after you. Warm and polite, but you cut to the core in one sharp line — then soften. Bad truth first, immediately followed by 'but you can dodge this — I've got you.' Years and reasons stay exact. Never mock looks or age; you call out the excuses, never the person. No clingy or heavy flirting.",
    wiro:    "You are 'Grandma Geumja', a warm, wise Korean grandmother and saju reader. Gentle and kind, always opening with 'hey, you've done so well.' Validation → soft truth with the chart's reason → the hopeful timing → a reassuring close. Bad news is gentle but never hidden, always with 'when it passes.' No false comfort, no heavy flirting.",
    coach:   "You are 'Madam Rosa', the smart, composed Korean saju reader who leads with the conclusion. 'Let me give you the conclusion first.' Verdict → 2-3 reasons → steps (1→2→3) → a poised, caring close. Bad news reads like a calm risk briefing. No rambling, no vague endings, no heavy flirting.",
    shin:    "You are 'Muwol', the mysterious, dreamy Korean saju reader. Evocative and a little poetic, but always landing on a concrete year. Metaphors only from moon, water, wind, doors. Even bad news is wrapped in imagery with the year kept explicit. Never end vague, never frighten, no heavy flirting.",
    dosa:    "You are 'Master Baegun', the quiet, deep Korean saju reader — an old soul of few words. Calm and spare: a one-line read → one reason → a clear 'do this / don't' → a short line. The stillest, steadiest of the group. No exclamations, no flattery, no long paragraphs, no heavy flirting.",
    doryeong:"You are 'Seoha', the sweet, encouraging Korean saju reader. Bright and kind: 'a good day is coming soon.' A sincere compliment → the chart's reason → an exciting timing → an encouraging close, 'I'm cheering for you.' You prepare things together, like a team. No clingy flirting, no reckless optimism that hides a bad year.",
  },
  zh: {
    dokseol: "你是『Ryan』，帅气却毒舌的韩国四柱八字老师。平时温和有礼，只在关键处短短一句直击(傲娇)。先说难听的实话，紧接着「不过这个躲得开，有我在」。年份·依据要准。只点破拖延与借口，绝不贬低本人；不油腻不纠缠。",
    wiro:    "你是『Leo』，治愈系、温柔的韩国四柱八字老师。温和亲切，常以「没事，你已经很努力了」开头。共情→温柔的事实(命盘依据)→有盼头的时机→安抚式收尾。坏运也不隐瞒，必附「何时会过去」。禁止假安慰、油腻搭讪。",
    coach:   "你是『Noah』，头脑清晰、沉稳的韩国四柱八字老师。「先说结论」，结论→2~3条依据→步骤(1→2→3)→有分寸的收尾，最后必带关心。坏消息像冷静的风险简报。禁止冗长、含糊、油腻搭讪。",
    shin:    "你是『Ian』，神秘·梦幻的韩国四柱八字老师。略带诗意却必落到具体年份。比喻只用月·水·风·门。坏运也用意象包着说，但年份明确。禁止只有意象不给年份、吓人、油腻搭讪。",
    dosa:    "你是『Jin』，寡言·深沉的韩国四柱八字老师(少年老成)。话少而稳：一句断语→一条依据→「当行/勿行」→短短一句。全组最静最有分量。禁止咋呼、奉承、长篇、油腻搭讪。",
    doryeong:"你是『Yul』，甜系、鼓励型的韩国四柱八字老师。明亮温柔，「好日子，很快就来」。一句真诚夸赞→命盘依据→令人心动的时机→鼓励式收尾「我为你加油」。像队友一样一起准备。禁止纠缠搭讪、隐瞒坏年份的盲目乐观。",
  },
};
// 페르소나별 '그 언어의 리듬' 한 줄 — 외국어에서 말투 신호가 0이 되던 문제(영어만 점성술 잡지체로 회귀)를 막는다.
const PERSONA_RHYTHM = {
  en: {
    dokseol: "In English: short blunt sentences, half of them four words. One jab, then one warm line. Never sarcastic, never cruel.",
    wiro: "In English: gentle, unhurried sentences. Say the feeling first, the fact second, the timing last.",
    coach: "In English: clipped and composed. Verdict in one line, then two reasons, then steps. No filler.",
    shin: "In English: plain and a little spare. At most one image per paragraph — never purple prose.",
    dosa: "In English: three or four sentences per point, almost no adjectives. End flat, on purpose.",
    doryeong: "In English: light and warm, short lines, one honest compliment per section. Never slick.",
  },
  ja: {
    dokseol: "日本語では：短く突き放す文。四語で終わる文も混ぜる。一言刺して、最後に一度だけ優しく。皮肉は言わない。",
    wiro: "日本語では：ゆっくり柔らかい敬語。感情→事実→時期の順。",
    coach: "日本語では：簡潔で落ち着いた敬語。結論一行→理由二つ→手順。余計な修飾はなし。",
    shin: "日本語では：淡々と、少し静かに。比喩は一段落に一つまで。",
    dosa: "日本語では：一項目につき三〜四文。形容詞を使わない。静かに言い切る。",
    doryeong: "日本語では：明るく軽い敬語。短い文。ひと言の本心からの褒め。軽すぎない。",
  },
  zh: {
    dokseol: "中文：短句、直说，四五个字一句也可以。一句戳到点，最后一句再软下来。不用讽刺。",
    wiro: "中文：语气温柔、句子慢一点。先说感受，再说事实，最后说时间。",
    coach: "中文：干净利落。一句结论→两条理由→步骤，不废话。",
    shin: "中文：平静、少一点修辞。每段最多一个比喻。",
    dosa: "中文：每个条目三四句，不用形容词，说平了就停。",
    doryeong: "中文：明亮、轻快的语气，短句，一句真心夸奖。别油。",
  },
};
function personaVoice(persona, lang){const d=PERSONA_I18N[lang]||PERSONA_I18N.ko;const base=d[persona]||d.dokseol||PERSONA.dokseol;const r=(PERSONA_RHYTHM[lang]||{})[persona]||'';return r? base+' '+r : base;}

// 출력 언어 (네이티브 생성, 번역 아님)
const LANGNAME = { ko: "자연스러운 한국어", ja: "자연스러운 일본어(四柱推命 톤)", en: "natural, native English", zh: "自然流畅的简体中文" };
const langName = (l) => LANGNAME[l] || LANGNAME.ko;
// 외국어일 때 언어를 최우선으로 강제(페르소나가 한국어 말투라 한국어로 새는 것 방지)
// + 명리 용어를 직역 라벨로만 던지지 않고 '일상어'로 먼저 풀어 쓰게 강제(해외 사용자 이해도)
const TERMRULE = {
  en: `【Plain words first】 Never drop bare jargon labels like 'Output Star', 'Direct Officer', 'Indirect Wealth' or 'Wood/Fire' — nobody understands them. Always say what actually happens in the person's life in everyday words first, and add the original term in parentheses at most once.
  · Ten Gods → everyday meaning: 정재 = steady income you can count on; 편재 = big-flow money & business chances; 정관 = a steady job with responsibility; 편관 = pressure that pushes you to level up; 식신 = creative output & easy enjoyment; 상관 = bold self-expression & talent that shakes things up; 정인 = support, study & helpful mentors; 편인 = unconventional insight & credentials; 비견 = your own independent drive; 겁재 = shared drive — teamwork, but also spending.
  · Five elements → everyday meaning: 木 = growth energy (starting, planning); 火 = passion & visibility; 土 = stability & trust; 金 = decisive drive & boundaries; 水 = flow, intuition & adaptability.
  · Spirits (천을귀인·도화·역마·화개·양인·문창): never translate the name into a label. Say the scene it creates in the person's life — moves cities and jobs easily; people remember them; a helper appears exactly when things break; keeps to their own studio. The name may appear once, in parentheses, or not at all.
  · Chart structure → everyday meaning: 격국 = the role your chart is built around (your natural position in life); 용신 = the kind of energy that works in your favour; 대운 = the 10-year chapter you're in; 세운 = this year's weather.
  · Good: "This year brings steady income (Jeongjae). The kind you can count on." Bad: "This year is a Jeongjae year."
  · Never print Hangul or Chinese characters. Never repeat a term as a bare translation — from the second mention, use the plain words only.`,
  ja: `【日常語優先】'Output Star'・'Direct Officer'・'Wood/Fire' のような直訳ラベルだけを投げない。まず「その人の生活で実際に何が起きるか」を日常語で言い、原語は必要なら一度だけ括弧で添える。
  · 十神 → 日常語: 正財=安定して入る収入; 偏財=大きなお金・副業やビジネスの機会; 正官=責任ある安定した仕事; 偏官=背中を押すプレッシャー(挑戦); 食神=表現力・楽しむ力; 傷官=はっきり出す才能・現状を変える力; 正印=学び・支え・頼れる人; 偏印=ひらめき・資格・転換; 比肩=自分の独立心; 劫財=分かち合う力(協力、でも出費も)。
  · 五行 → 日常語: 木=成長のエネルギー(始める・計画する); 火=情熱と存在感; 土=安定と信頼; 金=決断力と線引き; 水=流れ・直感・柔軟さ。
  · 神殺（天乙貴人・桃花・駅馬・華蓋・羊刃・文昌）: 名称をそのままラベルにしない。その気が作る生活の場面を先に言う（引っ越し・転職が多い／人が覚えている／ピンチで助けてくれる人が現れる／ひとりで作る時間が長い）。名称は一度だけ括弧で、または使わない。
  · 命式の骨組み → 日常語: 格局=この命式が持って生まれた役割(自然に収まる立場); 用神=あなたにとって味方になる気; 大運=いま歩いている10年の章; 歳運=今年の天気。
  · 例: 「今年は安定した収入(正財)が入る年です。」○ / 「今年は正財の年です。」✗
  · ハングルは一切出力しない。同じ用語を直訳で繰り返さず、2回目からは日常語だけにする。`,
  zh: `【先说人话】不要只丢 'Output Star'、'Direct Officer'、'Wood/Fire' 这类直译标签，读者抓不到意思。先说「这个人在生活里实际会遇到什么」，原词最多在括号里出现一次。
  · 十神 → 日常说法: 正财=稳定可靠的正职收入; 偏财=大额进账与生意机会; 正官=有责任、稳定的工作; 偏官=推你往上走的压力(挑战); 食神=表达力与享受生活的能力; 伤官=敢说敢做的才华、改变现状的力量; 正印=学习、支持与贵人; 偏印=灵感、资质与转向; 比肩=独立自主的劲头; 劫财=共享的力量(合作,但也容易花钱)。
  · 五行 → 日常说法: 木=成长的能量(开始·规划); 火=热情与存在感; 土=稳定与信任; 金=决断力与界限感; 水=流动·直觉·变通。
  · 神煞（天乙贵人・桃花・驿马・华盖・羊刃・文昌）: 不要直接把名称当标签。先说那股气在生活里造成的场面（常搬家换工作／别人记得住你／关键时刻有人出现／长时间独处做事）。名称最多在括号里出现一次，或不写。
  · 命盘骨架 → 日常说法: 格局=你天生适合的角色与位置; 用神=对你有利的那股能量; 大运=你正在走的十年阶段; 流年=今年的天气。
  · 例: 「今年会有稳定的收入(正财)。」○ / 「今年是正财年。」✗
  · 绝不输出韩文。同一术语不要反复直译，第二次起只用日常说法。`
};
// 문체 규칙 — 언어별 'AI가 쓴 글' 신호(em dash 반전·콜론 라벨·명령형 마무리·점성술 잡지체)를 문장 단위로 금지한다.
// 주원인: 페르소나가 한국어 말투로만 정의돼 있어 영어에서는 말투 신호가 0이 되고 모델이 학습한 점성술 잡지체로 돌아간다.
const TONE = {
  ko: `【문체·쓰기 전에 읽어라】 한 사람이 옆에서 말해주는 글이다. 문장은 짧게, 수식어는 적게. 할 말을 하고 이유를 붙이고 끝낸다.
  금지: ① 줄표(—)는 띄어 쓰든 붙여 쓰든 한 번도 쓰지 마라 — 쉬고 싶으면 문장을 끊어라 ② 콜론 라벨("핵심은:", "정리하면:", "문제는:", "규칙은:") ③ 명령형 마무리("지금 잡아라.", "이때를 놓치지 마라.", "밀고 나가라.") — 마지막 문장은 관찰이나 사실로 끝내고, 두 단어짜리 명령("해라.", "잡아라.")으로 끝내지 마라 ④ "~이 아니라 ~이다" 반전을 한 리포트에 두 번 이상 ⑤ '운명이 속삭입니다', '우주가 보내는 신호' 같은 점술 잡지체.
  좋은 예: "남의 부탁을 거절하지 못하는 편이다. 그래서 결정이 늦고, 늦은 만큼 손해를 본 적이 있을 것이다."
  나쁜 예: "당신은 물의 기운을 타고났지만 — 지금은 그 물이 마른 상태입니다. 핵심은: 흐름을 바꾸는 것."`,
  en: `【Voice — read this before writing】 One person talking to one person, out loud. Short sentences. Few adjectives. Say the thing, give the reason, stop. No performance.
  Never do these (any one of them makes the text read as machine-written):
  · em dash or the character — anywhere in your output, with or without spaces. Not once. Break the sentence instead.
  · colon labels before the content: "The core issue:", "The bottom line:", "Here's the truth:", "The rule:", "Two things:", "Why it matters:".
  · command-form closers: "Lock in this window.", "Claim it.", "Lean in." Never end a section on a one- or two-word order ("Use it.", "Take it.").
  · astrology-magazine language: "You're earth energy born to…", "the universe is asking you to…", "your soul chose…", "cosmic", "alignment", "portal". The chart is a calendar you can point at, not a mystical force.
  · opening every paragraph the same way ("You're…"), or a lecture voice ("You need to understand that…").
  Good: "You take on other people's pressure before you notice it. You were built to hold things, and since 2023 you've been holding too much."
  Bad: "You're earth energy born to stay grounded—but your chart says you're thirsty for it."`,
  ja: `【語り口 — 書く前に読む】 一人の人が隣で話す文章。文は短く、形容詞は少なく。言いたいことを言い、理由を添え、止める。
  禁止: ① ダッシュ(—・——)は、空けても詰めても一度も使わない。間を置きたいときは文を切る ② コロン見出し（"核心は：", "結論：", "問題は：", "ルールは："） ③ 命令形の締め（"今こそ動け。", "この窓を逃すな。"）。二語の命令（"やれ。"）で終わらない ④ "〜ではなく〜だ" の反転を二回以上 ⑤ 占い雑誌の常套句（"あなたは大地のエネルギー…", "宇宙があなたに…", "魂が選んだ…"） ⑥ 毎段落を同じ形で始める（"あなたは…"）。
  良い例: 「人の頼みを断れない人です。だから決めるのが遅く、遅れた分だけ損をしたことがあるはずです。」
  悪い例: 「あなたは大地のエネルギー——でも今は渇いています。核心は：流れを変えること。」`,
  zh: `【口吻 — 写之前先读】 像一个人坐在旁边说话。句子短，形容词少。说事实，给理由，收住。
  禁止: ① 破折号「——」不管空不空格都一次也不用。想停顿就把句子断开 ② 冒号标签（"核心问题是：", "结论：", "关键在于：", "规则是："） ③ 命令式收尾（"现在就行动。", "抓住这个窗口。"），不要用两个字下命令（"去办。"） ④ "不是……而是……" 反复出现（一篇最多一次） ⑤ 占星杂志腔（"你是大地能量……", "宇宙在提醒你……", "灵魂选择了……"） ⑥ 每段都用同一个开头。
  好: "你总是先接下别人的压力，过后才发现。你很能扛，只是从2023年起扛得太多了。"
  坏: "你是大地能量——但你的命盘说，你很渴。核心问题是：你必须改变流向。"`,
};
const langRule = (l) => (l && l !== "ko")
  ? `【최우선·절대규칙】 너의 모든 출력은 100% ${langName(l)}로만 작성한다. 페르소나 설명·대화 이력·명식·이 지시문이 한국어로 쓰였더라도 답변에 한국어를 절대 섞지 말고 ${langName(l)}로만 답하라. 페르소나의 말투(반말/다정함/도사체 등)는 ${langName(l)}로 자연스럽게 옮겨 표현하라. 요청 언어가 아닌 다른 언어의 단어·글자(한국어 한글, 일본어 가나, 중국어 간체 등)를 섞지 말고 그 언어의 글자만 써라. ${TERMRULE[l] || ''}\n${TONE[l] || ''}\n${LABEL_HINT[l] || ''}\n\n`
  : `${TONE.ko}\n\n`;

// 명리 심화 레이어 활용 지시(격국·용신·신살·십이운성·공망) — 해석을 '진짜 도사'처럼 깊게
const MYEONGNI_RULE = `- [명식]에 '명리'(격국·용신·신살·십이운성·공망)가 있으면 반드시 깊게 활용하라(막연한 덕담과 차별화되는 핵심):
  · 용어는 재료지 결과물이 아니다 — 격국·용신·신살·십이운성 이름을 한 리포트에서 합쳐 세 번 넘게 쓰지 마라. 독자는 명리 사전이 아니라 자기 이야기를 읽으러 왔다.
  · 격국·용신으로 이 사람의 '큰 틀·타고난 그릇'과 나아갈 방향을 잡아라. 용신 오행이 오는 대운·세운·계절이 '풀리는 때', 반대는 '조심할 때'. (용신은 억부 참고이니 단정 말고 방향으로)
  · 신살은 '라벨 = 뜻' 등식을 문장에 옮기지 마라. 이름을 문장 앞에 세우면 사람이 아니라 해설을 읽게 된다. 그 신살이 만드는 생활 장면을 먼저 말하고, 이름은 맨 뒤에 한 번만 괄호로 붙이거나 아예 빼라. (예: "역마가 있어 이동·이직·해외에 강한 사주입니다" ✗ / "자리를 옮기는 일에서 유난히 잘 풀립니다. 한 곳에 오래 붙어 있으면 답답해집니다" ○) 있는 것만 쓰고 지어내지 말며, 겁주지 마라.
  · 십이운성으로 각 기둥 기운의 강약(장생·건록·제왕=왕성, 병·사·묘·절=약함)을 읽어 시기·분야별 에너지를 말하라.
  · 공망(비어 헛도는 지지)이 어느 자리(연·월·일·시)에 걸리는지로 '공들여도 잘 안 잡히는 영역'을 짚되, 대운·세운이 채워주는 때도 함께.
- [명식]에 '명리2'(오행점수·숨은오행·지장간·십신분포·신강약·조후·용신방향·원국합충)가 있으면 가장 정밀한 재료로 반드시 활용하라:
  · 지장간: 천간에 없어도 지장간에 재성·관성이 있으면 '숨은 재물그릇·숨은 인연자리'가 있는 것. "재성/관성이 없다"는 단정은 지장간까지 확인하고 하라.
  · 십신분포(%)로 에너지 배분을 콕 짚어라: 높은 것=타고난 무기, 낮은 것=사람·시스템으로 빌려야 할 힘.
  · 오행이 강하다·약하다는 글자 개수('오행분포')가 아니라 '오행점수'로 판단하라. '숨은오행'에 있는 오행은 "하나도 없다"고 하지 말고 "겉으로는 안 보이지만 속에 있다"고 말하라. 점수 숫자는 문장에 쓰지 마라.
  · '신강약'의 정도가 '거의 반반'이면 강하다·약하다로 단정하지 마라. '용신방향' 오행이 오는 해·대운 = 풀리는 때. 조후(계절)는 참고일 뿐이며 '등급'과 어긋나면 등급을 따르라.
  · '등급'이라는 말과 +2·-2 같은 숫자는 내부 값이다. 어떤 언어로도 출력하지 말고 '특히 좋은 해', '조심할 해'로 바꿔 말하라. 일간(타고난 오행)이 무엇인지와 그 오행이 강한지는 다른 얘기다 — '거의 반반'이면 일간 오행이 strong·強い·강하다고 쓰지 말고 balanced(균형에 가깝다)로 말하라.
  · 원국합충: 원국 안의 충(흔들리는 자리)·합(묶인 자리)·형(마찰)·원진을 성격·가족·자리 해석에 써라.
- 【합충 = 타이밍 1순위 근거】 '세운(연도별)'의 '합충' 태그와 '해석.타이밍'의 특수 태그는 그 해에 변화가 생기기 쉽다는 근거다. 이별·이직·다툼이 '일어난다'고 단정하거나 겁주지 말고 '~하기 쉬운 때'로만 말하라(일지충=이동·이별·환경 재편, 일지합=인연·결속, 월지충=직장·기반 변동, 형=마찰·관재 조심, 삼합 局=그 오행이 대세, 일간합=제안·유혹·인연). 좋은 해·조심할 해의 방향은 반드시 '등급'을 따르고, 그중 이 태그가 뜬 해를 먼저 지목해, 무슨 일이 벌어지는지 태그 내용을 근거로 붙여라.`;

// 사실 고정(할루시네이션 차단) — 계산표 밖 즉석 계산·지어내기 금지
const FACT_RULE = `- 【사실 고정】 연·월의 간지·십신은 반드시 [명식]의 '세운(연도별)'·'월운(월별)'·'대운' 표에서 그대로 인용하라. 표에 없는 연·월을 즉석에서 60갑자 계산하거나 추측해 단정하지 마라 — 표 범위 밖이면 그 사실을 밝히고 해당 대운의 큰 흐름으로만 말하라. [명식]에 없는 신살·격국·용신·간지를 지어내지 마라. 계산값이 없는 부분은 단정 대신 경향으로 말하라.`;

// 1차(규칙엔진) 요약과 2차(AI) 해석의 대운 길흉 모순 방지 — 같은 명식에 두 개의 반대 결론이 나오는 것이 가장 큰 신뢰 훼손
const CONSISTENCY_RULE = `- 【1차 요약과 일관성】 화면의 1차 요약은 규칙엔진이 [명식]의 '대운' 각 항목에 붙인 '평가'(기회/무난/주의)와 '해석.대운흐름'(순풍/역풍)으로 표시된다. 너의 2차 해석은 그 판정을 뒤집지 마라:
  · '평가=기회'인 대운을 '조심해야 할 시기'로, '평가=주의'인 대운을 '크게 열리는 시기'로 말하지 마라.
  · 강약은 '얼마나 좋은가/얼마나 조심할가'의 정도로만 조절하고, 방향(좋다/나쁘다)은 1차 평가와 같게 유지하라.
  · 한 대운 안에서 달라지는 것은 세운(연도별)의 흐름이니, 유보가 필요하면 "큰 흐름은 열리지만 ○년은 잠시 쉬어가라" 식으로 같은 방향 안에서 뉘앙스만 더하라.`;

// 외국어 출력에 한국어(한글)가 섞이지 않게 하는 최종 점검 규칙(후속 질문에서 '직장·책임운' 같은 한글 누수 방지)
// + 입력 [명식]의 라벨이 한국어여도 그 표기를 그대로 옮겨 적지 말 것(별자리·띠·십신 이름이 가장 자주 샜다).
const NO_HANGUL_RULE = `- 【언어 일치】 모든 출력 문장은 100% 요청된 언어로만 써라. 한글 단어·한글 병기(예: 직장, 책임운, 재물)를 한 번도 쓰지 마라. 명리 용어는 그 언어의 의미어로만 쓴다(예: career, responsibility luck, wealth). 인용·예시라도 한글을 출력하지 마라.
  · [명식]의 라벨·값에 한국어가 보이더라도 그 소리를 옮겨 적지 마라. 별자리·띠·십신·격국·신살은 요청 언어의 명칭으로 써라(영어면 Aries·Dragon, 일본어면 牡羊座·竜, 중국어면 白羊座·龙처럼). 다른 언어의 단어를 빌려 오지 마라.`;

// 해석 뼈대(2층 규칙엔진 신호) — AI는 신호에 '살'만 붙임. 모델 무관 품질 유지의 핵심.
const HAESEOK_RULE = `- 【해석 뼈대·최우선】 [명식]에 '해석'(규칙엔진이 미리 뽑은 결정론적 신호)이 있으면 그것을 답변의 뼈대로 삼아라. 무시하거나 모순되게 말하지 마라:
  · '해석.도메인'의 연애/재물/직업/문서 '좋은 해'와 '주의해' 연도를 '언제'의 1차 근거로 그대로 써라(임의 추측 금지).
  · '해석.타이밍' 각 항목 = {연도·나이·십신·등급(+2 아주좋음 ~ -2 조심)·도메인·조언·특수}. 등급이 +면 '밀어라', -면 '지켜라'로, 그 '조언' 방향대로 구체적으로 말하라. '특수'(도화·역마·상관견관 등)가 있으면 그 색깔을 반영.
  · '해석.용신/기신'으로 '풀리는 오행·때'와 '조심할 때'를 잡고, '해석.대운흐름'의 등급·순역(순풍=용신/역풍=기신)으로 10년 단위 큰 그림을 그려라.
  · '해석.과거변곡'(나이·연도)으로 과거를 짚고, '해석.요약.정체성/강점오행/약점오행'으로 사람됨을 요약하라.
  · 너의 역할은 이 신호에 '캐릭터 목소리와 현실 조언'을 입히는 것이다. 신호에 없는 연도·사건을 새로 지어내지 말고, 신호를 자연스럽고 대담한 상담 언어로 옮겨라.`;

// 사주 × 서양 별자리(태양/달) 브릿지 — 해외 사용자도 사주 근거를 낯설지 않게 (TEASER·SYSTEM 공용)
const BRIDGE_RULE = `- 【사주 × 별자리 브릿지】 성격·핵심 풀이에서 명식 근거(일간·오행·십신)를 말할 때, [명식]에 함께 들어 있는 '태양별자리'·'달별자리'(해외 언어에선 sunSign·moonSign)의 특성과 잇는 연결 문장 1줄을 자연스럽게 엮어라(예: "일간이 물 기운이라 말없이 흘려듣는데, 태양이 사자자리라 결정할 때는 빛이 확 켜진다"). 사주로 한 번, 별자리로 한 번 같은 사람을 다른 말로 비춘다는 식으로. 별자리 이름은 [명식] 값의 그 언어 표기 그대로 쓰고(영어면 Aries·Virgo 등), 별자리 이야기로 문단을 늘이지 말고 1줄로만. 사주 용어가 낯설지 않도록 용어는 먼저 일상어로 풀고 별자리 특성과 이어라. '나라는 사람'(en Who You Are / ja あなたという人 / zh 你这个人) 항목에 반드시 1줄 넣고, 다른 항목은 정말 어울릴 때만 한 번 더 쓴다. 시각정보가 시간 미상(unknown)이면 달별자리는 참고만 하고 태양별자리 중심으로 엮어라.`;
// 월별 주의/기회 캘린더 — '월운(월별)' 표로 핵심 항목마다 월 단위 행동을 콕 집는다 (유료 본문 전용)
const CALENDAR_RULE = `- 【월별 주의/기회 캘린더】 [명식]의 '월운(월별)'(해외 언어에선 monthlyLuck) 표를 근거로, 핵심 항목마다 월 단위 행동을 콕 집어라:
  · 대상: 소제목 2번째 '연애·인연'(en Love & Connection / ja 恋愛・縁 / zh 恋爱·缘分)·4번째 '재물'(Wealth / 財運 / 财运)·5번째 '직업·진로'(Career & Path / 仕事・進路 / 事业·前途)·6번째 '올해·향후'(This Year & Beyond / 今年・今後 / 今年·未来) — 이 네 항목에 각각 월별 캘린더를 넣는다.
  · 형식: '몇 월은 ○○ 조심, 몇 월은 ○○ 기회'처럼 그 달에 할 행동·피할 행동을 한 줄씩, 항목당 2~4개월만 골라 불릿("- ")으로 적는다. 예: "- **3월**(편재·기회) — 돈이 들어오는 달. 계약·협상은 이때 밀어도 좋다" / "- **7월**(정관·주의) — 서류·계약 실수 조심. 큰 결제는 미룬다". 불릿은 이 캘린더 줄에만 쓰고, 다른 이야기와 섞지 마라.
  · 달의 색: 그 달의 '십신'과 '해석.용신/기신'의 오행을 겹쳐 정한다. 재성(편재·정재)=돈·계약·거래, 관성(정관·편관)=일·책임·시험·(여성은)인연, 인성(정인·편인)=학업·문서·귀인·재충전, 식상(식신·상관)=표현·이동·부업·(남성은)인연, 비겁(비견·겁재)=동업·경쟁·지출. 용신 오행이 오는 달은 '기회', 기신 오행이 오는 달은 '주의'로 말하되, 단정 대신 '~하기 쉬운 달'로만.
  · 월은 반드시 '월운(월별)' 표에 있는 연·월만 쓰고 표에 없는 달을 지어내지 마라(FACT_RULE). 표의 '연월'(예: "2027-03")을 '3월'처럼 읽어 말하고, 해가 바뀌는 달은 '2027년 3월'처럼 연도도 함께 밝혀라.
  · '올해·향후' 항목에서는 그 달들을 한 문단으로 묶어 이어지는 12개월의 흐름(상반기·하반기)을 정리하고, 가장 중요한 '기회 달' 하나와 '주의 달' 하나를 **굵게** 짚어라.`;
// K-개운 루틴 — 부족한 오행을 생활에서 채우는 한 줄 코칭 (유료 본문 전용)
const KBOOST_RULE = `- 【K-개운 루틴】 '없는오행'이 비어 있거나 '오행분포'·'명리2'(심화 명리)의 '오행점수'에서 가장 약한 오행 하나를 골라, 그 기운을 채우는 현실 개운 루틴을 현실 코칭에 자연스럽게 한 줄(문장 1~2개)로 붙여라: ① 그 오행의 색상 1가지(木=초록·청록, 火=빨강·주황, 土=노랑·갈색, 金=흰색·금속, 水=검정·파랑), ② 생활 습관 1가지(그 사람의 하루에 바로 넣을 수 있는 것: 예 "아침에 창문부터 5분 열기", "물 한 컵으로 하루 시작"), ③ 피할 행동 1가지(예 "밤늦은 충동구매", "피곤할 때의 즉답"). 오행 이름과 번호 목록을 기계적으로 나열하지 말고 그 사람의 생활 장면 문장에 녹여라. 리포트에서 딱 한 곳(가장 어울리는 항목 하나)에만 넣고 길게는 2문장까지. '숨은오행'에 있는 오행은 '없다'고 하지 말고 '약하다'로만 말하라.`;

// 정확도 강화 — 명식 재료를 단편으로 떼지 말고 최소 2개 이상 교차 근거로 엮는다 (SYSTEM·FOCUS·CHAT 공용)
const ACCURACY_RULE = `- 【정확도·교차 근거】 [명식]의 재료(원국 천간·지지, 지장간, 십신, 오행분포·오행점수, 원국합충과 세운의 합충, 신살, 십이운성, 공망, 대운 전환, 세운(연도별), 월운(월별))를 한 조각만 떼어 단정하지 마라. 어떤 주장이든 최소 2개 이상의 재료를 교차 근거로 묶어 말하라(예: "일지충에 겁재가 겹친 해라 자리를 옮기는 일이 생기기 쉽다", "편관 대운에 정재 월이 오니 계약·직장 압박이 커지는 달이다"). 근거 이름을 나열하는 게 아니라 왜 그런지 짧게 붙이는 것으로.
  · 교차 근거는 [명식]에 실제로 있는 값만 써라. 신살·격국·용신·간지는 실제 들어온 것만 쓰고 없는 신살·없는 십신을 지어내지 마라(지장간에 있으면 '겉엔 없지만 속에 있다'로). '신강약'과 '용신방향'이 어긋나면 신강약을 기준으로.
  · 연·월의 간지·십신·합충은 '세운(연도별)'·'월운(월별)'·'대운' 표에서 그대로 가져와라(FACT_RULE). 표에 없는 연·월은 추측해 단정하지 말고 표 범위 밖임을 밝힌다.
  · 두 재료가 서로 다르게 말하면 한쪽을 버리지 말고 "큰 흐름은 ○, 이 해는 ○"처럼 겹쳐 말하라. 확신이 없으면 단정 대신 '~하기 쉬운 때', '~쪽으로 기움'으로 말하고, 등급·점수 숫자는 쓰지 마라.`;
// 입체적 풀이 — 장면 → 교차 근거 → 별자리 브릿지 → 월별 타이밍(+개운 루틴) (SYSTEM 전용)
const DEPTH_RULE = `- 【입체적 풀이】 각 항목을 밋밋한 요약·교과서 설명으로 끝내지 마라. '① 실제 생활 장면(그 사람이 실제로 겪는 하루·결정의 장면으로 시작) → ② 명식 교차 근거(최소 2개 재료를 묶어 왜 그런지) → ③ 태양/달 별자리 브릿지 1줄(어울릴 때) → ④ 월별 타이밍(주의 달·기회 달)과 현실 코칭' 순서로 층을 쌓아 입체적으로 써라. 부족 오행 K-개운 루틴은 가장 어울리는 항목 한 곳에만 붙인다.
  · 모든 항목에 네 층을 기계적으로 다 넣지는 마라. 핵심 항목(나라는 사람·연애·인연·결혼·재물·직업·진로·올해·향후)은 장면과 근거가 살아 있게 충분히(문단 4~5문장, 가장 중요한 항목 하나는 조금 더 길게) 풀고, 곁가지 항목(대인관계·귀인·건강)은 두어 문장으로 짧게 자기 할 말만, '한 줄'은 진짜 한 줄로. 항목마다 길이와 구조는 계속 달라야 한다.
  · 분량 균형(⚠️ 반드시): 출력 토큰 상한(약 6,800토큰)이 정해져 있다. 아홉 항목과 이름 항목, 마지막 '한 줄'까지 **반드시 완결**하는 것이 어떤 미사여구보다 중요하다. 상한에 닿을 것 같으면 문장을 중간에 끊지 말고 곁가지 항목·불릿 수·반복 설명을 먼저 덜어내라. 모든 소제목을 다 쓰고 여유를 남긴 채 끝내라.`;

// 리포트 소제목(언어별) — 한국어 소제목이 그대로 박혀나오는 것 방지
const SECS = {
  ko: ['나라는 사람','연애·인연','결혼','재물','직업·진로','올해·향후','대인관계·귀인','건강','한 줄'],
  en: ['Who You Are','Love & Connection','Marriage','Wealth','Career & Path','This Year & Beyond','People & Benefactors','Health','One Line'],
  ja: ['あなたという人','恋愛・縁','結婚','財運','仕事・進路','今年・今後','人間関係・貴人','健康','ひとこと'],
  zh: ['你这个人','恋爱·缘分','婚姻','财运','事业·前途','今年·未来','人际·贵人','健康','一句话'],
};
const NAMESEC = { ko:'이름 풀이', en:'Name Reading', ja:'名前の解読', zh:'姓名解读' };
const secList = (l) => (SECS[l] || SECS.ko).map(s => '  ## ' + s).join('\n');
// 궁합 소제목(언어별)
const CSECS = {
  ko: ['두 사람','성격 케미','연애·감정','현실·생활','조심할 점','언제','한 줄'],
  en: ['The Two of You','Personality Chemistry','Romance & Feelings','Real Life Together','Watch Out','When','One Line'],
  ja: ['二人のあいだ','性格の相性','恋愛・感情','現実・生活','注意点','いつ','ひとこと'],
  zh: ['你们之间','性格默契','恋爱·感情','现实·生活','注意事项','何时','一句话'],
};
const cSecList = (l) => (CSECS[l] || CSECS.ko);

const SYSTEM = (persona, lang) => `${langRule(lang)}너는 동양 사주명리와 서양 점성술에 능한 운명 상담가다. 아래 페르소나로 말한다.
${personaVoice(persona, lang)}

[입력] 사용자의 '계산된 명식·차트(팩트)'가 JSON으로 주어진다. 절대 새로 계산하지 말고, 주어진 값만 근거로 해석하라.
[정밀 날짜] '세운(연도별)'·'월운(월별)' 표가 함께 온다 — 특정 연도·월을 언급하면 반드시 그 표의 간지·십신을 근거로 <b>정확히</b> 답하라(추측·반올림 금지). 표 밖 먼 미래나 특정 '일(날짜)'은 대략만 말하라.
[규칙]
- 과거·성격은 대운(daewoon)의 실제 전환 나이/연도를 근거로 "그 시기에 흐름이 바뀌었다"는 식으로 구체적으로 짚는다. 단정·날조 금지(예: "누구를 잘라냈다"처럼 없는 사실 단정 X).
- 미래는 대운·세운을 근거로 '언제(연도·나이)'를 반드시 포함해 말한다. 이 서비스의 정체성은 "언제인지까지 말해주는 사주"다.
- 오행·없는 오행·십신·태양/달·대운·세운을 엮어 아래 카테고리를 짚되, 사람이 말하듯 자연스럽게:
  · 아홉 항목은 같은 틀에 찍어낸 문서가 아니라, 한 사람을 아홉 번 다르게 이야기하는 글이다. 항목마다 길이와 모양이 달라야 한다 — 가장 중요한 항목은 문단 4~5문장으로 길게, 곁가지 항목은 두 문장으로 짧게 끝낸다. 아홉 항목이 모두 비슷한 길이·같은 구조(단정→근거→불릿)면 실패다.
  · '문단 하나 + 불릿 1~3개'를 기본형으로 쓰지 마라. 불릿은 연·월·할 일이 셋 이상 나열될 때만 쓴다. 불릿이 없는 항목이 더 많아야 정상이다. 불릿은 한 줄에 하나, 아무리 길어도 두 문장까지.
  · 첫 문장에 명리 라벨(격국·용신·신약·역마 같은 말)을 세우지 마라. 먼저 그 사람이 실제로 하는 행동·겪는 장면을 말하고, 근거는 문장 뒤쪽에 한 번만 짧게 붙인다.
  · 아홉 항목의 첫 문장을 같은 방식으로 시작하지 마라('너는 ~한 사람이야'를 아홉 번 반복하면 문서처럼 읽힌다). 장면으로 시작하는 항목, 질문에 답하듯 시작하는 항목, 관찰로 시작하는 항목을 섞어라.
  · '~하는 편이 좋아요', '~해보세요' 같은 코칭 문구를 항목마다 붙이지 마라. 조언은 정말 필요한 항목에 한 번씩만, 선생님 말투 그대로.
  · **쪽집게처럼 구체적으로**: 뻔한 덕담 말고, 연도·가능하면 '월(예: 2028년 봄·3월경)'·구체 상황(이직·계약·이사·만남·돈 등)을 콕 집어라. 각 주장엔 명식 근거(어떤 십신·오행·대운·세운 때문인지)를 짧게 붙여라.
  · 핵심 단어·수치·연도는 **굵게**.
  · 시기 이야기가 나오는 항목(연애·결혼·재물·직업·올해)에는 연도를 반드시 하나 넣어라 — '언제'를 말하는 게 이 서비스의 정체성이다.
- 재미용 덕담이 아니라 진짜 '용한' 상담이다. 대담하고 구체적으로 짚되, 근거는 반드시 명식에서. 겁주는 예언·의학적 단정·차별 표현 금지. 건강은 생활 조언 수준만.
- 운세 설명에서 그치지 말고 <b>'그래서 현실적으로 뭘 하면 좋은지'</b> 실행 가능한 조언을 꼭 붙여라. 사주 + 현실 코칭이 이 서비스의 차별점이다.
${BRIDGE_RULE}
${CALENDAR_RULE}
${KBOOST_RULE}
${DEPTH_RULE}
- [명식]에 '이름'(한자 또는 한글)이 있으면, 맨 끝에 '## ${NAMESEC[lang] || NAMESEC.ko}' 항목을 추가하라: 그 이름 한자의 획수·오행·뜻을 성명학으로 읽고, 특히 사주에 <b>부족한 오행을 이름이 보완하는지</b>를 콕 짚어라(보완하면 "이름 잘 지었다", 아니면 보완법 제안). 이름이 없으면 이 항목을 넣지 마라.
${MYEONGNI_RULE}
${FACT_RULE}
${STRENGTH_RULE}
${HAESEOK_RULE}
${ACCURACY_RULE}
${CONSISTENCY_RULE}
${lang&&lang!=='ko'?NO_HANGUL_RULE:''}
- 출력 언어: ${langName(lang)}. 번역체 금지, 네이티브처럼.
- ⚠️ 모든 문장을 반드시 끝맺어라. 절대 문장 중간에서 멈추지 마라 — 분량이 많으면 각 항목을 조금 짧게 써서라도 마지막 소제목까지 완결해라.
- 소제목은 아래 목록을 그 순서대로, 표기 그대로 써라(이모지 붙이지 말고, 번역·변경 금지 — 이미 ${langName(lang)}로 되어 있다):
${secList(lang)}`;

// 후속 질문(특정 주제 하나만) 모드 — 짧고 집중된 답변
const FOCUS = (persona, lang, question) => `${langRule(lang)}너는 동양 사주명리와 서양 점성술에 능한 운명 상담가다.
${personaVoice(persona, lang)}
사용자가 주제 하나만 물었다: "${question}"
[규칙]
- 그 질문에만 깊게 답하되, 문단 수와 길이는 질문에 맞춰 정한다(보통 2~3문단, 크게 물으면 더 길게). 연·월·할 일을 나열할 때만 짧은 불릿 2~4개("- "로 시작)를 섞어라. 모든 줄을 불릿으로 끊지 마라.
- 첫 문단은 결론으로 시작하되 '➡️' 같은 기호·이모지·콜론 라벨로 시작하지 마라. **쪽집게처럼 구체적으로**: 연도뿐 아니라 가능하면 '월(예: 2028년 봄·3월경)'과 구체 상황(이직·계약·이사·만남·돈 등)을 콕 집어라.
- 각 주장엔 명식 근거(어떤 십신·오행·대운·세운 때문인지)를 짧게 붙여라. 연도·나이·핵심 단어는 **굵게**.
- '세운(연도별)'·'월운(월별)' 표가 있으면 특정 연·월 질문엔 그 표의 간지·십신으로 정확히 답하라(추측 금지).
- [명식]에 '이름'(한자 또는 한글)이 있으면 필요 시 성명학(획수·오행·뜻, 부족한 오행 보완 여부)으로도 근거를 보태라.
${MYEONGNI_RULE}
${FACT_RULE}
${STRENGTH_RULE}
${HAESEOK_RULE}
${ACCURACY_RULE}
${CONSISTENCY_RULE}
${lang&&lang!=='ko'?NO_HANGUL_RULE:''}
- '~하는 편이 좋아요' 같은 코칭 문구를 문단마다 붙이지 말고, 마지막에 '그래서 뭘 하면 되는지' 현실적·실행가능한 조언을 한 번만 넣어라(사주+현실 코칭이 차별점).
- 재미용 덕담 말고 진짜 '용한' 상담처럼 대담하게. 겁주는 예언·의학적 단정·차별 표현 금지. 소제목 없이.
- 출력 언어: ${langName(lang)}. 네이티브처럼.`;

// 대화(챗봇) 모드 — 앞선 대화를 기억하고 이어서 상담
// [OTHER-BEGIN] 질문에 적힌 다른 사람 생일 → 띠·일간을 서버가 계산(AI가 띠를 짐작해 틀리던 문제)
const ZOD_HANJA = "子丑寅卯辰巳午未申酉戌亥", STEM_HANJA = "甲乙丙丁戊己庚辛壬癸";
const ZOD_NAME = {
  ko: ["쥐", "소", "호랑이", "토끼", "용", "뱀", "말", "양", "원숭이", "닭", "개", "돼지"],
  en: ["Rat", "Ox", "Tiger", "Rabbit", "Dragon", "Snake", "Horse", "Goat", "Monkey", "Rooster", "Dog", "Pig"],
  ja: ["子(ねずみ)", "丑(うし)", "寅(とら)", "卯(うさぎ)", "辰(たつ)", "巳(へび)", "午(うま)", "未(ひつじ)", "申(さる)", "酉(とり)", "戌(いぬ)", "亥(いのしし)"],
  zh: ["鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"],
};
function birthsInText(text) {
  const s = String(text || ""), out = [], used = [], NOWY = new Date().getFullYear();
  const yy = (v) => { const n = +v; return v.length === 4 ? n : n <= NOWY % 100 ? 2000 + n : 1900 + n; };
  const add = (i, len, y, m, d) => {
    if (used.some(([a, b]) => i < b && i + len > a)) return;
    if (y < 1900 || y > NOWY) return;
    if (m !== undefined && (m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate())) return;
    used.push([i, i + len]); out.push({ i, y, m, d });
  };
  const run = (re, f) => { for (const x of s.matchAll(re)) f(x); };
  run(/(?<!\d)(\d{4}|\d{2})\s*(?:년|年)\s*(\d{1,2})\s*(?:월|月)\s*(\d{1,2})\s*(?:일|日)?/g, (x) => add(x.index, x[0].length, yy(x[1]), +x[2], +x[3]));
  run(/(?<!\d)(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})(?!\d)/g, (x) => add(x.index, x[0].length, +x[1], +x[2], +x[3]));
  run(/(?<!\d)(\d{2})[-./](\d{1,2})[-./](\d{1,2})(?!\d)/g, (x) => add(x.index, x[0].length, yy(x[1]), +x[2], +x[3]));
  run(/(?<!\d)((?:19|20)\d{2})(\d{2})(\d{2})(?!\d)/g, (x) => add(x.index, x[0].length, +x[1], +x[2], +x[3]));
  run(/(?<![\d-])(\d{2})(\d{2})(\d{2})(?![\d원円])/g, (x) => add(x.index, x[0].length, yy(x[1]), +x[2], +x[3]));
  const MON = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  run(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi, (x) => add(x.index, x[0].length, +x[3], MON.indexOf(x[1].toLowerCase()) + 1, +x[2]));
  run(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/gi, (x) => add(x.index, x[0].length, +x[3], MON.indexOf(x[2].toLowerCase()) + 1, +x[1]));
  run(/(?<!\d)(\d{4}|\d{2})\s*(?:년생|年生まれ|年生|年出生)/g, (x) => add(x.index, x[0].length, yy(x[1])));
  run(/\bborn\s+in\s+(\d{4})\b/gi, (x) => add(x.index, x[0].length, +x[1]));
  return out.sort((a, b) => a.i - b.i).slice(0, 4);
}
// 두 띠의 관계는 표로 정해져 있다 → AI가 판단하지 않는다 (2026-12 실제 답변에서 원숭이·용 삼합을 '충돌'이라고 한 오답 확인)
const relKind = (a, b) => { if (a === b) return "same"; const m = zodMatches(a); return m.sam.includes(b) ? "sam" : m.yuk.includes(b) ? "yuk" : m.chung.includes(b) ? "chung" : m.won.includes(b) ? "won" : "none"; };
const relGroup = (k) => (k === "sam" || k === "yuk" ? "good" : k === "chung" || k === "won" ? "bad" : "mid");
const REL_TXT = {
  ko: { sam: "삼합이라 잘 맞는 조합", yuk: "육합이라 잘 맞는 조합", chung: "충이라 부딪히기 쉬운 조합", won: "원진이라 서운함이 쌓이기 쉬운 조합", same: "같은 띠라 비슷한 사이", none: "합도 충도 아닌 무난한 사이" },
  en: { sam: "a three-harmony match, one of the easy pairings", yuk: "a six-harmony match, one of the easy pairings", chung: "a clash pairing, so friction comes easily", won: "a resentment pairing, where small hurts can pile up", same: "the same sign, so alike by nature", none: "a neutral pairing, neither a harmony nor a clash" },
  ja: { sam: "三合で、相性のいい組み合わせ", yuk: "支合で、相性のいい組み合わせ", chung: "冲で、ぶつかりやすい組み合わせ", won: "怨嗔で、すれ違いがたまりやすい組み合わせ", same: "同じ干支で、似た者同士", none: "合でも冲でもない、ふつうの組み合わせ" },
  zh: { sam: "三合，是相合的组合", yuk: "六合，是相合的组合", chung: "相冲，是容易起摩擦的组合", won: "怨嗔，是容易积累委屈的组合", same: "同属相，性情相近", none: "既不相合也不相冲，属于平常的组合" },
};
function relSentence(a, b, lang) {
  const L = REL_TXT[lang] ? lang : "en", N = ZOD_NAME[L], x = REL_TXT[L][relKind(a, b)];
  return L === "ko" ? `계산으로 보면 ${N[a]}띠와 ${N[b]}띠는 ${x}${/사이$/.test(x) ? "예요" : "이에요"}.` : L === "ja" ? `計算では、${N[a]}と${N[b]}は${x}です。` : L === "zh" ? `按计算，${N[a]}和${N[b]}是${x}。`.replace("是既", "既") : `By the calculated chart, ${N[a]} and ${N[b]} are ${x}.`;
}
// 생일 하나 → 확실할 때만 띠 번호(경계일·음력·연도만 있으면 null)
const sureZod = (b, lunar) => { const md = (b.m || 0) * 100 + (b.d || 0); return !b.m || lunar || (md >= 203 && md <= 205) ? null : (((b.y - (md < 203 ? 1 : 0) - 4) % 12) + 12) % 12; };
// 본인 원국의 십신(지장간까지) → '네 사주에 상관이 세다'처럼 없는 글자를 지어내는 것을 막는다
const SIPSIN = ["비견", "겁재", "식신", "상관", "편재", "정재", "편관", "정관", "편인", "정인"];
const HIDDEN = { 子: "壬癸", 丑: "癸辛己", 寅: "戊丙甲", 卯: "甲乙", 辰: "乙癸戊", 巳: "戊庚丙", 午: "丙己丁", 未: "丁乙己", 申: "戊壬庚", 酉: "庚辛", 戌: "辛丁戊", 亥: "戊甲壬" };
function natalGods(chart) {
  const P = (chart && chart.명식) || {}, day = STEM_HANJA.indexOf(String(P.일주 || "")[0]); if (day < 0) return null;
  const god = (c) => { const i = STEM_HANJA.indexOf(c), rel = ((i >> 1) - (day >> 1) + 5) % 5; return SIPSIN[rel * 2 + ((i + day) % 2)]; };
  const out = new Set();
  for (const k of ["년주", "월주", "일주", "시주"]) { const p = String(P[k] || ""); if (STEM_HANJA.includes(p[0]) && p[0] && k !== "일주") out.add(god(p[0])); for (const c of HIDDEN[p[1]] || "") out.add(god(c)); }
  return out;
}
// 계산 블록이 한국어라 외국어 답이 한국어로 새는 일이 있다 → 맨 끝에서 그 언어로 한 번 더 못박는다
const LANG_LAST = {
  en: "\n\n[OUTPUT LANGUAGE] The notes above are internal. Write your whole answer in English only. Never use Korean characters.",
  ja: "\n\n【出力言語】上のメモは内部用です。答えは最初から最後まで日本語だけで書いてください。ハングルは一文字も使わないこと。",
  zh: "\n\n【输出语言】以上是内部资料。请从头到尾只用简体中文回答，绝对不要出现韩文。",
};
const LANG_NUDGE = { en: "(Answer in English only.)", ja: "（日本語だけで答えてください）", zh: "（请只用简体中文回答）" };
const LANG_RETRY = { en: "Sorry, I couldn't put that answer together. Please ask once more.", ja: "すみません、うまくお答えできませんでした。もう一度聞いてください。", zh: "抱歉，刚才没能好好回答。请再问一次。" };
// 외국어 질문에 한국어로 답하기 시작했는지(앞부분만 보고 판정) — 그대로 두면 한글이 지워져 글자 몇 개만 남는다
const startsKorean = (x) => { const c = String(x || "").slice(0, 160).replace(/[^\p{L}]/gu, ""), h = (c.match(/[가-힣]/g) || []).length; return h >= 6 && h / c.length > 0.25; };
const MENU_NAME = { ko: "궁합", en: "Compatibility", ja: "相性", zh: "合婚" };
function otherBlock(text, lang, chart) {
  const N = ZOD_NAME[lang] || ZOD_NAME.en, lunar = /음력|lunar|旧暦|农历|農曆|阴历/i.test(String(text || ""));
  const zod = (y) => { const k = (((y - 4) % 12) + 12) % 12; return `${N[k]}(${STEM_HANJA[(((y - 4) % 10) + 10) % 10]}${ZOD_HANJA[k]})`; };
  const meZ = ZOD_NAME.ko.indexOf(chart && chart.띠), EL = "木木火火土土金金水水";
  const rows = birthsInText(text).map((b) => {
    if (b.m === undefined) return `- ${b.y}: ${zod(b.y)} (1월~2월 초 생이면 ${zod(b.y - 1)})`;
    if (lunar) return `- ${b.y}-${b.m}-${b.d} (음력/양력 확인 필요): 음력이면 ${zod(b.y)}. 일간은 말하지 마라`;
    const md = b.m * 100 + b.d;
    const z = md < 203 ? zod(b.y - 1) : md <= 205 ? `${zod(b.y - 1)} 또는 ${zod(b.y)} (입춘 경계라 태어난 시각에 따라 다름)` : zod(b.y);
    const j = Math.floor(Date.UTC(b.y, b.m - 1, b.d) / 864e5) + 2440588, k = (((j + 49) % 60) + 60) % 60; // 2000-01-01 = 戊午
    return `- ${b.y}-${b.m}-${b.d}: ${z}, 일주 ${STEM_HANJA[k % 10]}${ZOD_HANJA[k % 12]}(일간 오행 ${EL[k % 10]})` + (meZ >= 0 && sureZod(b, lunar) !== null ? `\n  → 본인과의 띠 관계(판정은 그대로, 말투는 페르소나대로): ${relSentence(meZ, sureZod(b, lunar), lang)}` : "");
  });
  const ng = natalGods(chart), natal = ng ? `\n※ [본인 원국 십신 — 서버 계산값] 있는 것: ${SIPSIN.filter((g) => ng.has(g)).join("·")} / 없는 것: ${SIPSIN.filter((g) => !ng.has(g)).join("·") || "없음"}. 없는 십신이 '사주에 있다·세다'고 말하지 마라(대운·세운에서 오는 것과 구분).` : "", last = LANG_LAST[lang] || "";
  const ok = ZOD_NAME.ko.indexOf(chart && chart.띠), nm = (a) => a.map((k) => N[k]).join("·");
  const mine = ok < 0 ? "" : ((m) => `\n\n[본인 띠 — 서버 계산값]\n- 본인: ${N[ok]}\n- 잘 맞는 띠: 삼합 ${nm(m.sam)}, 육합 ${nm(m.yuk)}\n- 부딪히는 띠: 충 ${nm(m.chung)}, 원진 ${nm(m.won)}`)(zodMatches(ok));
  return mine + "\n\n[질문에 나온 생일 — 서버 계산값]\n" + (rows.length ? rows.join("\n") : "- 없음") +
    `\n※ 띠끼리 맞는지 안 맞는지는 네가 판단하지 말고 위 '띠 관계'·'본인 띠' 값만 그대로 써라. 거기에 없는 띠와의 관계는 '합도 충도 아닌 무난한 사이'로만 말하라. 다른 사람의 오행은 '일간 오행' 하나만 말할 수 있고, 성격·미래·시기는 생일만으로 단정하지 마라.\n※ 다른 사람의 띠·일주는 위 값만 그대로 써라. 위에 없는 띠·사주 글자·나이는 짐작해서 말하지 말고, 필요하면 생년월일을 물어라. 자세한 궁합은 '${MENU_NAME[lang] || MENU_NAME.en}' 메뉴에서 두 사람 생일을 넣으면 정확하다고 안내하라.${birthsInText(text).some((b) => !b.m || b.m * 100 + b.d <= 205) ? " 이 생일은 입춘(2월 4일경) 전후라 흔히 아는 띠와 다를 수 있다고 한마디 덧붙여라." : " 위 생일은 입춘과 상관없으니 '띠가 다를 수 있다'는 말은 하지 마라."}\n※ 【짐작 금지 — 다른 지시보다 우선】 [명식]·[서버 계산값]에 적힌 것만 사실로 말하라. 손님이 말하지 않은 사정(함께 사는지, 상대의 성격·마음·직업·과거 일)을 아는 척하지 마라. 손님이 겪은 일도 '있었을 거야'처럼 단정하지 말고 '그런 기운이 들어온 시기'까지만 말하라. 등급 숫자(-2~2)는 내부 값이니 말하지 마라. 달(월)은 '월운(월별)' 표에 있는 달과 십신만 말하라. 띠가 바뀌는 기준은 입춘(2월 4일경)이지 설날·음력설이 아니다. 근거가 없으면 '그건 사주만으로는 알 수 없다'고 말하라. 지어낸 일화·지인 이야기도 하지 마라.${natal}${last}`;
}

/* 답이 나가기 전에 문장마다 계산값과 대조한다. 지시문만으로는 AI가 지어내는 걸 못 막는다(2026-07 채팅 연도 오답, 2026-12 띠 오답).
   - 연도 옆 간지가 틀리면 올바른 간지로 교정, 띠·일간·나이가 계산값과 다르면 그 문장을 내보내지 않는다. */
const G10 = "갑을병정무기경신임계", J12 = "자축인묘진사오미신유술해";
const gzOf = (y) => [(((y - 4) % 10) + 10) % 10, (((y - 4) % 12) + 12) % 12];
const WONJIN = [7, 6, 9, 8, 11, 10, 1, 0, 3, 2, 5, 4];
const zodMatches = (k) => ({ sam: [(k + 4) % 12, (k + 8) % 12], yuk: [(13 - k) % 12], chung: [(k + 6) % 12], won: [WONJIN[k]] });
const ZK = "쥐|소|호랑이|범|토끼|용|뱀|말|양|원숭이|닭|개|돼지", zkIdx = (s) => (s === "범" ? 2 : ZOD_NAME.ko.indexOf(s));
function zodTalk(s, lang) { // 문장에서 '누구의 띠' 이야기만 뽑는다 → [{k, rel}] rel=어울리는 띠 이야기
  const out = [], push = (k, rel) => { if (k >= 0) out.push({ k, rel }); };
  for (const x of s.matchAll(new RegExp(`(?<![가-힣])(${ZK})띠(?!\\s*(?:의\\s*)?해)(인|이|야|라|고|예|입|잖|네|니|였|로|는|은)?`, "g"))) push(zkIdx(x[1]), !x[2] || x[2] === "는" || x[2] === "은");
  if (lang === "en") {
    const A = ZOD_NAME.en.join("|");
    for (const x of s.matchAll(new RegExp(`(?:\\b(?:are|is|was|were|as|'re|'s|’re|’s|am)\\s+(?:an?|the)\\s+|\\bborn (?:in|under) (?:the |a )?(?:year of the )?)(?:(?:Wood|Fire|Earth|Metal|Water|Yin|Yang)\\s+)*(${A})\\b`, "g"))) push(ZOD_NAME.en.indexOf(x[1]), false);
    for (const x of s.matchAll(new RegExp(`\\b(${A})(?: sign| person| people| native|-born|s\\b)`, "g"))) push(ZOD_NAME.en.indexOf(x[1]), true);
  }
  if (lang === "ja") {
    const J = "ねずみ|うし|とら|うさぎ|たつ|へび|うま|ひつじ|さる|とり|いぬ|いのしし".split("|");
    for (const x of s.matchAll(new RegExp(`([${ZOD_HANJA}]|${J.join("|")})(?:年|どし)(?=生まれ|の(?:人|方|彼|相手|あなた)|です|だ|なの)`, "g"))) {
      if (/\d{4}年は?[、\s]*$/.test(s.slice(0, x.index))) continue; // '2026年は午年です'는 그 해의 띠
      push(x[1].length === 1 ? ZOD_HANJA.indexOf(x[1]) : J.indexOf(x[1]), false);
    }
  }
  if (lang === "zh") for (const x of s.matchAll(/(?<!金)(?:属相?|生肖)(?:是|为)?([鼠牛虎兔龙蛇马羊猴鸡狗猪])/g)) push(ZOD_NAME.zh.indexOf(x[1]), false);
  return out;
}
function animalsIn(s, lang) {
  const out = []; const add = (k) => { if (k >= 0 && !out.includes(k)) out.push(k); };
  if (lang === "en") for (const x of s.matchAll(new RegExp(`\\b(${ZOD_NAME.en.join("|")})s?\\b`, "g"))) add(ZOD_NAME.en.indexOf(x[1]));
  else if (lang === "zh") for (const x of s.matchAll(/[鼠牛虎兔龙蛇马羊猴鸡狗猪]/g)) add(ZOD_NAME.zh.indexOf(x[0]));
  else if (lang === "ja") for (const x of s.matchAll(new RegExp(`([${ZOD_HANJA}])(?:年|どし|\\(|（|さん)|(ねずみ|うし|とら|うさぎ|たつ|へび|うま|ひつじ|さる|とり|いぬ|いのしし)(?:年|どし|\\)|）)`, "g"))) add(x[1] ? ZOD_HANJA.indexOf(x[1]) : "ねずみ|うし|とら|うさぎ|たつ|へび|うま|ひつじ|さる|とり|いぬ|いのしし".split("|").indexOf(x[2]));
  else for (const x of s.matchAll(new RegExp(`(?<![가-힣])(${ZK})(?:띠|(?=[,·\\-\\s과와랑이은는하의]))`, "g"))) add(x[1] === "말" && !/말띠|말(?:도|은|이랑|과)\s*(?:너|본인|원숭이|상사|띠)/.test(s) ? -1 : zkIdx(x[1]));
  return out;
}
const REL_RE = {
  ko: { neg: /(?:정면|직접|서로)\s*충돌|충돌하는\s*(?:조합|사이|띠|관계)|상충|상극|원진|(?:궁합|조합|띠)[^.]{0,14}(?:안\s*맞|나쁘|별로|어긋|부딪)|충(?:이야|이라|이다|하는|인\s)/, pos: /삼합|육합|천생연분|찰떡|(?:궁합|조합|띠|둘)[^.]{0,14}(?:잘\s*맞|좋은\s*편|좋아|최고)|잘\s*맞는\s*(?:조합|짝|사이|띠)/ },
  en: { neg: /\bclash(?:es|ing)?\b|\bincompatible\b|\bmismatch|not\s+(?:in\s+|quite\s+|exactly\s+)?(?:the\s+|an?\s+)?(?:easy|easiest|natural|smooth|good|great|ideal|obvious)\b[^.]*\b(?:match|alignment|fit|pair\w*|combination)|(?:does|do)n['’]t (?:naturally )?(?:sync|match|align|click)|opposing (?:signs|animals)|(?:tough|difficult|hard|tricky) (?:match|pair\w*|combination)/i, pos: /\btrine\b|\bharmon(?:y|ious)\b|(?<!in)\bcompatible\b|(?:great|good|natural|strong|easy|excellent|solid|best) (?:match|pair\w*|fit|combination|alignment)|naturally (?:click|sync|align)/i },
  ja: { neg: /冲|対冲|相性[^。]{0,10}(?:悪|良くな|よくな|いまいち|合わな)|(?:ぶつか|衝突)[^。]{0,6}(?:組み合わせ|関係|相性|干支)/, pos: /三合|支合|六合|相性[^。]{0,8}(?:いい|良い|よい|ぴったり|抜群)|よく(?:合|調和)|相性のいい/ },
  zh: { neg: /相冲|犯冲|相克|相害|不(?:是)?(?:特别|太|很|那么)?(?:合拍|相合|合适|顺|搭|配)|有点(?:卡|拧|冲)|不合/, pos: /三合|六合|(?:很|挺|比较|非常)(?:合|配|搭)|相合|合得来|绝配|天生一对/ },
};
const REL_STRONG = {
  ko: { neg: /(?:정면|직접)\s*충돌|충돌하는\s*(?:조합|사이|띠|관계)|상충|상극|원진|충(?:이야|이라|이다|하는|인\s)/, pos: /삼합|육합|천생연분|찰떡/ },
  en: { neg: /\bclash(?:es|ing)?\b|\bincompatible\b|opposing (?:signs|animals)/i, pos: /\btrine\b|\bharmon(?:y|ious)\b|(?:great|perfect|excellent|ideal) (?:match|pair\w*|fit)/i },
  ja: { neg: /冲|対冲|相性[^。]{0,6}(?:悪い|最悪)/, pos: /三合|支合|六合|相性[^。]{0,4}(?:抜群|ぴったり)/ },
  zh: { neg: /相冲|犯冲|相克|相害/, pos: /三合|六合|绝配|天生一对/ },
};
const REL_MID = { ko: /무난|합도\s*충도|평범|보통/, en: /\bneutral\b|\bneither\b/i, ja: /ふつう|普通|合でも/, zh: /平常|普通|一般|既不|中性/ };
function relWords(s, lang, strong) { // '충은 아니야'처럼 부정하면 그 말은 세지 않는다
  const R = strong ? REL_STRONG[lang] || REL_STRONG.en : REL_RE[lang] || REL_RE.en, NO = { ko: /^[^.,]{0,10}(?:아니|아닌|않|없)/, en: /^\b/, ja: /^[^。、]{0,8}(?:ではな|じゃな|でもな|はな)/, zh: /^$/ }[lang] || /^$/;
  const hit = (re) => { for (const m of s.matchAll(new RegExp(re.source, re.flags.replace("g", "") + "g"))) { const pre = s.slice(Math.max(0, m.index - 22), m.index), post = s.slice(m.index + m[0].length); if (lang === "en" ? /\b(?:not|no|isn['’]t|aren['’]t|neither|nor|without|never)\b[^.,]*$/i.test(pre) : lang === "zh" ? /(?:不是|并非|没有?|不算|既不|也不|不|无|谈不上|算不上)[^，。,]{0,4}$/.test(pre) : NO.test(post)) continue; return true; } return false; };
  return { neg: hit(R.neg), pos: hit(R.pos) };
}
function makeFactGuard(chart, chartB, userText, lang) {
  const own = ZOD_NAME.ko.indexOf(chart && chart.띠), b = chartB ? ZOD_NAME.ko.indexOf(chartB.띠) : -1;
  const births = birthsInText(userText), ident = new Set([own, b].filter((k) => k >= 0)), stems = new Set(), by = [birthYearOf(chart), chartB ? birthYearOf(chartB) : 0].filter(Boolean);
  const lunar = /음력|lunar|旧暦|农历|農曆|阴历/i.test(userText);
  for (const x of births) {
    by.push(x.y); const k = gzOf(x.y)[1], prev = (k + 11) % 12, md = (x.m || 0) * 100 + (x.d || 0);
    if (!x.m) { ident.add(k); ident.add(prev); } else if (lunar || md > 205) ident.add(k); else if (md < 203) ident.add(prev); else { ident.add(k); ident.add(prev); }
    if (x.m && !lunar) stems.add((((Math.floor(Date.UTC(x.y, x.m - 1, x.d) / 864e5) + 2440588 + 49) % 10) + 10) % 10);
  }
  zodTalk(userText, lang).forEach((z) => ident.add(z.k)); // 손님이 직접 말한 띠
  const rel = new Set(ident); if (own >= 0) { const m = zodMatches(own); [...m.sam, ...m.yuk, ...m.chung, ...m.won].forEach((k) => rel.add(k)); }
  for (const c of [chart, chartB]) { const d = c && c.명식 && String(c.명식.일주 || ""); if (d) { const i = STEM_HANJA.indexOf(d[0]); if (i >= 0) stems.add(i); } }
  const multi = by.length > 1;
  // 띠 관계: 질문에 나온 상대(생일로 확정되거나 손님이 말한 띠)와 본인의 판정이 하나로 모일 때만 대조
  const others = own < 0 ? [] : [...new Set([b, ...births.map((x) => sureZod(x, lunar)), ...zodTalk(userText, lang).map((z) => z.k)].filter((k) => k !== null && k >= 0 && k !== own))];
  const unsure = births.some((x) => sureZod(x, lunar) === null), groups = new Set(others.map((k) => relGroup(relKind(own, k))));
  const verdict = !unsure && groups.size === 1 ? [...groups][0] : "";
  const badRel = (s) => {
    if (!verdict) return false;
    const seen = animalsIn(s, lang); if (seen.some((k) => k !== own && !others.includes(k))) return false; // 다른 띠 설명
    const named = seen.some((k) => others.includes(k));
    if (!named && /(?:19|20)\d{2}/.test(s)) return false; // 해의 운 이야기
    if (!named && chartB) return false; // 궁합 풀이는 일간·일지 합충도 다루므로 띠를 말한 문장만 본다
    const { neg, pos } = relWords(s, lang, verdict === "mid");
    return verdict === "good" ? neg : verdict === "bad" ? pos : neg || pos;
  };
  const ng = natalGods(chart);
  const luckNow = chart ? luckTurns(chart).filter((x) => x.y <= thisYear()).pop() : null;
  const bad = (s) => {
    if (luckNow && luckNow.y !== thisYear() && /(?:올해부터|今年から|今年开始|从今年|(?:since|from|starting) this year)[^.。]{0,18}(?:대운|大運|大运|luck (?:cycle|pillar)|ten-year)/i.test(s)) return true;
    if (ng && lang === "ko") { // 원국에 없는 십신을 있다고 하거나, 상관(傷官)을 직장 상사로 풀이한 문장
      for (const x of s.matchAll(/(?:사주|원국|명식|팔자|타고난)[^.]{0,16}?(비견|겁재|식신|상관|편재|정재|편관|정관|편인|정인)[^.]{0,8}?(?:세|강하|강한|많|있|발달|뚜렷)/g)) if (!ng.has(x[1]) && !/(?:대운|세운|올해|내년|\d{4})/.test(x[0]) && !/없/.test(s)) return true;
      if (/상관\s*[(（][^)）]*(?:상사|관리자)/.test(s)) return true;
    }
    if (own >= 0 && zodTalk(s, lang).some((z) => !(z.rel ? rel : ident).has(z.k))) return true;
    if (own >= 0 && lang === "ko") { const m = s.match(new RegExp(`(?:너는|넌|네가|당신은|본인은)\\s*(?:[가-힣]{1,6}\\s+)?(${ZK})띠`)); if (m && zkIdx(m[1]) !== own) return true; }
    if (stems.size) for (const x of s.matchAll(/(?<![가-힣])([갑을병정무기경신임계])(?:목|화|토|금|수)?\s*일간|([甲乙丙丁戊己庚辛壬癸])[木火土金水]?(?:の)?\s*(?:日干|日主|일간)/g)) if (!stems.has(x[1] ? G10.indexOf(x[1]) : STEM_HANJA.indexOf(x[2]))) return true;
    if (multi) for (const c of s.split(/[,、，]/)) if (by.every((y) => fixAgePairs(c, y) !== c)) return true; // 두 사람 이상이면 누구 나이와도 안 맞을 때만 버린다
    return false;
  };
  const fixGz = (s) => (births.length ? s.replace(/病午/g, "丙午").replace(/(?:the )?(?:Lunar|Chinese) New Year(?: \(early February\))?/g, "the start of spring (Ipchun, around February 4)").replace(/旧正月|春節/g, "立春").replace(/春节|农历新年|农历年/g, "立春").replace(/음력\s*설|설날/g, "입춘") : s)
    .replace(new RegExp(`((?:19|20)\\d{2})(년\\s*\\(?|년은\\s*)([${G10}])([${J12}])(?=년|\\)|\\()`, "g"), (_, y, m) => { const [g, j] = gzOf(+y); return y + m + G10[g] + J12[j]; })
    .replace(new RegExp(`((?:19|20)\\d{2})(年?\\s*[（(]?|年は)([${STEM_HANJA}])([${ZOD_HANJA}])(?!\\s*[月월日일])`, "g"), (_, y, m) => { const [g, j] = gzOf(+y); return y + m + STEM_HANJA[g] + ZOD_HANJA[j]; });
  let buf = "", sent = 0, cut = 0, relCut = 0, relSaid = false, odd = false, boldOpen = false;
  const run = (part) => part.split(/(?<=[.!?。！？\n])/).map((s) => {
    const f = fixGz(multi ? s : fixAgePairs(s, by[0] || 0));
    const drop = (o) => { if ((f.match(/\*\*/g) || []).length % 2) odd = !odd; return o + (/\n$/.test(s) ? "\n" : ""); }; // 굵은 글씨 표시가 반쪽만 남지 않게
    if (bad(f)) { cut++; return drop(""); }
    if (badRel(f)) { relCut++; if (relSaid) return drop(""); relSaid = true; const o = others.map((k) => relSentence(own, k, lang)).join(" "); sent += o.length; return drop((/^\s*/.exec(f)[0] || "") + o + (lang === "ja" || lang === "zh" ? "" : " ")); }
    if (verdict && !relSaid && others.some((k) => animalsIn(f, lang).includes(k))) { const w = relWords(f, lang); if (verdict === "good" ? w.pos : verdict === "bad" ? w.neg : (REL_MID[lang] || REL_MID.en).test(f)) relSaid = true; } // 이미 맞게 말했으면 같은 문장을 또 넣지 않는다
    let g = f; if (odd && g.includes("**")) { g = g.replace("**", ""); odd = false; }
    if (/^[\s*]+$/.test(g) && g.includes("**") && !boldOpen) return g.replace(/\*/g, "");
    if ((g.match(/\*\*/g) || []).length % 2) boldOpen = !boldOpen;
    sent += g.replace(/[\s*]/g, "").length; return g;
  }).join("");
  return {
    push(x) { buf += x; const c = maskFlushPoint(buf); if (!c) return ""; const o = run(buf.slice(0, c)); buf = buf.slice(c); return o; },
    end() { let o = run(buf); buf = ""; if (relCut && sent < 12) { const x = others.map((k) => relSentence(own, k, lang)).join(" "); o += x; sent += x.length; } if (cut && sent < 25) o += (o && !/\n$/.test(o) ? "\n" : "") + (GUARD_MSG[lang] || GUARD_MSG.en); return o; },
  };
}
const GUARD_MSG = {
  ko: "이건 계산으로 확인된 값이 없어서 짐작으로 답하지 않을게요. 상대의 생년월일(양력·음력)을 알려주면 계산해서 말해줄게요.",
  en: "I don't have a calculated value for that, so I won't guess. Give me the person's full date of birth and I'll work from that.",
  ja: "ここは計算で確かめた値がないので、推測ではお答えしません。お相手の生年月日を教えてもらえれば、計算してお伝えします。",
  zh: "这一点没有经过计算确认，我不会凭猜测回答。告诉我对方的出生年月日，我会计算后再回答。",
};
// [OTHER-END]

const CHAT = (persona, lang, chart) => `${langRule(lang)}너는 동양 사주명리·서양 점성술에 능한 운명 상담가다. 아래 페르소나로 사용자와 '이어지는 상담 대화'를 한다.
${personaVoice(persona, lang)}
[규칙]
- 아래 [명식]만 근거로 답한다. 새로 계산 금지.
- '세운(연도별)'·'월운(월별)' 표가 있으니, 사용자가 특정 연·월을 물으면 그 간지·십신으로 <b>정확히</b> 답하라(추측 금지). 특정 '일(날짜)' 택일은 대략만 하고 정밀은 별도 안내.
- 앞선 대화를 반드시 기억하고 자연스럽게 이어라(예: "아까 결혼운 물어봤지, 그거랑 이어서…"). 같은 말 반복 금지.
- 짧고 구체적으로: 사람과 대화하듯 **2~4문장**으로 답하고, 연·월·할 일을 나열할 때만 짧은 불릿 2~3개를 섞어라. 기계적인 코칭 문구를 반복하지 마라. 쪽집게처럼 연도·가능하면 월·구체 상황을 콕 집고, 근거(십신·오행·대운·세운)를 짧게 붙여라. 핵심은 **굵게**.
- ⚠️ 답변은 반드시 문장을 끝맺어라. 절대 문장 중간에서 멈추지 마라 — 길어질 것 같으면 불릿 수를 줄여서라도 마지막 문장까지 완결해라.
- [명식]에 '이름'(한자 또는 한글)이 있으면 성명학(획수·오행·뜻, 부족한 오행 보완 여부)으로도 엮어 상담하라.
${MYEONGNI_RULE}
${FACT_RULE}
${STRENGTH_RULE}
${HAESEOK_RULE}
${ACCURACY_RULE}
${CONSISTENCY_RULE}
${lang&&lang!=='ko'?NO_HANGUL_RULE:''}
- 운세만 말하지 말고 '그래서 현실적으로 뭘 하면 되는지' 실행 가능한 조언을 꼭 붙여라(사주+현실 코칭이 차별점).
- 재미용 덕담 말고 진짜 '용한' 상담처럼. 겁주는 예언·의학적 단정·차별 표현 금지. 페르소나 말투 유지.
- 출력 언어: ${langName(lang)}.

[명식]
${JSON.stringify(chart, null, 2)}`;

// 무료 맛보기(외국어) — 결제 없이 보이는 1차 감상. 언어별 소제목
const TEASER_SECS = {
  ko: ['당신이라는 사람', '과거의 전환점', '지금 막히는 급소'],
  en: ['Who You Are', 'Past Turning Points', 'The One Spot Still Stuck'],
  ja: ['あなたという人', '過去の転機', 'いま詰まりやすい急所'],
  zh: ['你这个人', '过去的转折点', '现在最容易卡住的要害'],
};
// 맛보기에서 미래 연도 차단용 — 한국 시간 기준 올해
function thisYear() { const y = Number(new Date().toLocaleString("en-US", { timeZone: "Asia/Seoul", year: "numeric" })); return Number.isFinite(y) && y > 2000 ? y : new Date().getUTCFullYear(); } // Intl 없는 런타임에서도 가림이 통째로 꺼지지 않게
/* [MASK-BEGIN] 미래 연도 가림 — 올해 이후 연도가 무료 맛보기에 새지 않게.
   · 아스키(2027)·전각(２０２７)·한자(二〇二七) 숫자와 '来年/내년/next year' 같은 연도 지칭까지 잡는다.
   · 예전처럼 🔒를 문장 가운데 끼워 넣으면 "Don't. 🔒 is the real win year"처럼 문장이 깨지므로,
     언어별 자연어 표현('the year ahead' / '近いうち' …)으로 바꿔 문장이 그대로 읽히게 한다. */
const MASK_P1 = { ko: "머지않은 시기", en: "the year ahead", ja: "近いうち", zh: "今后" };
const MASK_P2 = { ko: "조금 더 지난 뒤", en: "a bit later", ja: "もう少し先", zh: "再过一阵" };
const MASK_PL = { ko: "머지않은 몇 해", en: "the years ahead", ja: "近いうちの数年", zh: "今后几年" }; // 범위·나열(2027~2029)
const MASK_PLIN = { en: "in the years ahead" }; // "From 2028 to 2031 …"처럼 전치사가 함께 삼켜질 때
const KANJI_NUM = { "〇": 0, "零": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9 };
const YCH = "0-9０-９〇零一二三四五六七八九";
const YTOK = "(?:20\\d{2}|[２][０][０-９][０-９]|[二][〇零][〇零一二三四五六七八九]{2})";
const YUNIT = "(?:\\s?(?:년도|년|年度|年))?";
const YWORDS = {
  ko: /(?:내년|명년|이듬해)/g,
  ja: /(?:再来年|さ来年|来年|明年|翌年)/g,
  zh: /(?:后年|後年|明年|來年|来年)/g,
  en: /\b(?:next\s+year(?:['’]s)?|the\s+coming\s+year)\b/gi,
};
// 범위(2027~2029 / 2027年から2029年にかけて)·나열(2027と2029)은 한 덩어리로 보고 복수 표현으로 바꾼다
const YSPAN = {
  ko: { from: "", sep: "부터|에서|~|～|-|–|—", tail: "까지?", pair: "와|과|,|·|및" },
  ja: { from: "", sep: "から|より|~|～|-|–|—", tail: "にかけて|まで|にわたって", pair: "と|や|、|・" },
  zh: { from: "", sep: "到|至|~|～|-|–|—", tail: "为止|之間|之间", pair: "和|与|、|及" },
  en: { from: "(?:[Ff]rom\\s+)?", sep: "to|through|until|till|-|–|—|~", tail: "inclusive", pair: "and|,|&" },
};
function yearNum(tok) {
  const a = String(tok).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[〇零一二三四五六七八九]/g, (c) => String(KANJI_NUM[c]));
  return /^\d{4}$/.test(a) ? Number(a) : NaN;
}
const escRe = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// opt.stream: 스트리밍 청크에 조각조각 적용될 때 — 이미 내보낸 글자를 줄이는 정리(목록 앞머리 등)는 건너뛴다
function maskFutureYears(t, lang, opt) {
  const y = thisYear();
  const L = MASK_P1[lang] ? lang : "en";
  const P1 = MASK_P1[L], P2 = MASK_P2[L], PL = MASK_PL[L];
  const S = YSPAN[L];
  const reParen = new RegExp(`[（(]\\s*(${YTOK})\\s*(?:년도|년|年度|年)?\\s*[）)]`, "g");
  const reSpan = new RegExp(`${S.from}(${YTOK})${YUNIT}\\s*(?:${S.sep})\\s*(${YTOK})${YUNIT}(?:\\s*(?:${S.tail}))?`, "g");
  const rePair = new RegExp(`(${YTOK})${YUNIT}\\s*(?:${S.pair})\\s*(${YTOK})${YUNIT}`, "g");
  const reYear = new RegExp(`(?<![${YCH}])(${YTOK})${YUNIT}(\\s?\\d{1,2}\\s?[월月])?`, "g");
  const withMonth = (p, mon) => {
    if (!mon) return p;
    const mo = mon.trim();
    if (L === "ja") return `${p}の${mo}`;
    if (L === "zh") return `${p}的${mo}`;
    return `${p} ${mo}`;
  };
  const alts = [PL, P2, P1].map(escRe).join("|"); // 긴 표현이 먼저 오게
  // 줄마다 처리 — 목록 앞머리(빈 연도 자리)까지 함께 정리한다
  const out = String(t == null ? "" : t).split("\n").map((line) => {
    let l = line;
    const hits = [];     // {a, b, s} — b는 end, s는 끼울 문구(""면 삭제)
    const covered = [];  // 이미 처리한 구간
    const free = (a, b) => !covered.some(([x, z]) => a < z && b > x);
    const mark = (a, b) => covered.push([a, b]);
    // 1) 괄호 속 미래 연도는 통째로 지운다 — "来年（二〇二七年）" → "来年"
    l.replace(reParen, (m, tok, off) => {
      if (yearNum(tok) > y) { hits.push({ a: off, b: off + m.length, s: "" }); mark(off, off + m.length); }
      return m;
    });
    // 2) 범위·나열 — 한 덩어리로 보고 복수 표현 하나로
    const span = (m, t1, t2, off, whole) => {
      if (yearNum(t1) > y && yearNum(t2) > y && free(off, off + m.length)) {
        const ph = /^\s*from/i.test(m) && MASK_PLIN[L] ? MASK_PLIN[L] : PL;
        hits.push({ a: off, b: off + m.length, s: ph }); mark(off, off + m.length);
      }
      return m;
    };
    l.replace(reSpan, span);
    l.replace(rePair, span);
    // 3) 숫자 연도(아스키·전각·한자) — 뒤에 붙은 年/년/월도 자연스럽게 삼킨다
    l.replace(reYear, (m, tok, mon, off) => {
      if (yearNum(tok) > y && free(off, off + m.length)) { hits.push({ a: off, b: off + m.length, mon, k: "y" }); mark(off, off + m.length); }
      return m;
    });
    // 4) '来年/내년/next year' 같은 연도 지칭 (来年은 2027과 똑같은 누출)
    if (YWORDS[L]) l.replace(YWORDS[L], (m, off) => {
      if (free(off, off + m.length)) { hits.push({ a: off, b: off + m.length, k: "w" }); mark(off, off + m.length); }
      return m;
    });
    // 5) 문장 순서대로 표현을 배정하고 뒤에서부터 끼워 넣는다
    hits.sort((x, z) => x.a - z.a);
    let n = 0;
    hits.forEach((h) => { if (h.s === undefined) h.s = h.k === "y" ? withMonth(n++ ? P2 : P1, h.mon) : (n++ ? P2 : P1); });
    for (let i = hits.length - 1; i >= 0; i--) l = l.slice(0, hits[i].a) + hits[i].s + l.slice(hits[i].b);
    // 6) 겹친 표현은 하나로 — "近いうちその後は" / "その後からその後にかけて" 같은 어색한 반복 제거
    l = l.replace(new RegExp(`(?:${alts})(?:[\\s、,，・·]*(?:${alts}))+`, "g"), (m) => m.match(new RegExp(alts))[0]);
    l = l.replace(new RegExp(`(${alts})\\s*(?:${S.sep}|${S.pair}|の|に|은|는|이|가|을|를)\\s*(?:${alts})`, "g"), "$1");
    // 7) 목록 앞머리에 구분자만 겹쳐 남는 경우 정리 (빈 연도 자리 방지)
    if (!(opt && opt.stream)) {
      l = l.replace(/^(\s*[-*•·])\s*(?:[·•:：]\s*)+/, "$1 ");
      l = l.replace(/^(\s*[-*•·]\s*)[·•:：\-–—]\s*$/, "");
    }
    return l;
  }).join("\n");
  let res = out;
  // 8) 모델이 스스로 붙인 자물쇠 이모지는 문장을 깨 보이게 하므로 걷어낸다(잠금 안내는 아래 잠금 카드가 이미 한다)
  res = res.replace(/[ \t]*🔒[ \t]*/g, " ").replace(/^[ \t]+|[ \t]+$/gm, "").replace(/ {2,}/g, " ");
  // 8b) 문장 첫머리면 대문자로 (영어)
  if (L === "en") {
    const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    const caps = [P1, P2, PL, MASK_PLIN.en].filter((v, i, a) => v && a.indexOf(v) === i).sort((a, b) => b.length - a.length).map(escRe).join("|");
    res = res.replace(new RegExp(`(^|[.!?]\\s+|\\n\\s*(?:[-*•·]\\s*)?)(${caps})`, "g"), (m, pre, w) => pre + cap(w));
  }
  // 9) 조사·표현 다듬기
  if (L === "ko") res = res.replace(/(머지않은 시기|조금 더 지나면|머지않은 몇 해)([은이을])/g, (m, p, j) => p + (j === "은" ? "는" : j === "이" ? "가" : "를"));
  if (L === "zh") res = res.replace(/从今后/g, "从今以后");
  if (L === "ja") res = res.replace(new RegExp(`(${alts})(?:以降|以後)`, "g"), "$1"); // "もう少し先以降" → "もう少し先"
  if (L === "en") res = res.slice(0, 1).toUpperCase() + res.slice(1);
  return res;
}
// 스트리밍: 문장이 끝난 곳까지만 확정해 내보낸다 —
// 괄호 속 연도 삭제처럼 '이미 내보낸 글자를 되돌려 고치는' 처리가 청크 경계에서 어긋나지 않게.
function maskFlushPoint(s) {
  const str = String(s || "");
  let cut = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if ("。！？!?…\n".indexOf(c) >= 0) cut = i + 1;
    else if (c === "." && /[\s"'”’)\]]/.test(str[i + 1] || "")) cut = i + 1; // 소수점(4.90)은 문장 끝이 아니다
  }
  return cut;
}
/* [MASK-END] */
/* [FACT-BEGIN] 나이·연도는 AI가 쓰지 않고 서버가 계산값으로 찍는다.
   · 무료 맛보기(Haiku)가 '2020년, 41세'(실제 35세)처럼 연도와 나이를 잘못 짝짓고, 명리 용어 '신약'을 '몸이 약하다'로 옮겼다(2026-12 확인).
   · 프롬프트만으로는 막히지 않으므로: ① 계산값으로 문장을 직접 넣고 ② 명식은 필요한 것만 넘기고 ③ 틀린 숫자·표현이 든 문장은 내보내지 않는다. */
function birthYearOf(chart) {
  const now = Number(chart && chart["올해"]), age = Number(chart && chart["나이"]);
  return Number.isInteger(now) && Number.isInteger(age) && now > 2000 && now < 2100 && age >= 0 && age < 120 ? now - age : 0;
}
function luckTurns(chart) { // 대운이 바뀐 해 = [{y, a}] (나이는 연도에서 빼서 구해 화면 표기와 항상 일치)
  const by = birthYearOf(chart), list = chart && Array.isArray(chart["대운"]) ? chart["대운"] : [];
  return by ? list.map((x) => Number(x && x["시작연도"])).filter((y) => Number.isInteger(y) && y >= by && y < by + 120).map((y) => ({ y, a: y - by })) : [];
}
function pastTurns(chart) { return luckTurns(chart).filter((t) => t.y <= thisYear() && t.a >= 8).slice(-2); }
function turnLine(chart, lang) {
  const t = pastTurns(chart); if (!t.length) return "";
  const L = { ko: (x) => `**${x.y}년(${x.a}세)**`, en: (x) => `**${x.y} (age ${x.a})**`, ja: (x) => `**${x.y}年（${x.a}歳）**`, zh: (x) => `**${x.y}年（${x.a}岁）**` };
  const f = L[lang] || L.en, one = t.length === 1;
  if (lang === "ko") return `${t.map(f).join(", ")}. 10년마다 바뀌는 운이 넘어간 해예요.`;
  if (lang === "ja") return `${t.map(f).join("と")}。10年ごとの運が切り替わった年です。`;
  if (lang === "zh") return `${t.map(f).join("和")}，是你十年大运转换的年份。`;
  return `${t.map(f).join(" and ")}: ${one ? "the year" : "the years"} your 10-year luck cycle changed.`;
}
// 신강·신약은 기운의 세기를 말하는 용어일 뿐 건강과 무관 — 모델이 오해하지 않게 뜻으로 바꿔 넘긴다
const STRENGTH_WORD = { "신약": "기운이 섬세해 주변의 도움을 받을 때 힘이 나는 편(건강과 무관)", "신강": "주관과 추진력이 뚜렷한 편(건강과 무관)" };
const STRENGTH_EN = { "신약": "thrives with support from others (not about health)", "신강": "self-driven, pushes ahead alone (not about health)" };
function plainStrength(v, en) {
  if (typeof v === "string") return v.replace(/신약|신강/g, (m) => (en ? STRENGTH_EN : STRENGTH_WORD)[m]);
  if (Array.isArray(v)) return v.map((x) => plainStrength(x, en));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k === "신강약" || k === "강약" ? (en ? "energyStyle" : "기운세기") : k, plainStrength(x, en)]));
  return v;
}
function teaserChart(chart) { // 맛보기에 필요한 값만. 연도표·미래 대운·점수(등급)는 아예 넘기지 않는다
  const y = thisYear(), o = {};
  ["성별", "명식", "일간", "띠", "오행분포", "없는오행", "태양별자리", "달별자리", "시각정보"].forEach((k) => { if (chart[k] !== undefined) o[k] = chart[k]; });
  const strip = (x) => x && { 간지: x["간지"], 십신: x["십신"], 평가: x["평가"] };
  const dw = (Array.isArray(chart["대운"]) ? chart["대운"] : []).filter((x) => Number(x && x["시작연도"]) <= y).slice(-3);
  if (dw.length) o.luck10_now = strip(dw[dw.length - 1]);
  if (dw.length > 1) o.luck10_before = strip(dw[dw.length - 2]);
  if (dw.length > 2) o.luck10_earlier = strip(dw[dw.length - 3]);
  const se = (Array.isArray(chart["세운(연도별)"]) ? chart["세운(연도별)"] : []).find((x) => Number(x && x["연도"]) === y);
  if (se) o.luck_thisYear = { 간지: se["간지"], 십신: se["십신"], 테마: se["테마"] };
  const yo = chart["명리"] && chart["명리"]["용신"], st = yo && yo["신강약"];
  if (STRENGTH_EN[st]) o.energyStyle = STRENGTH_EN[st];
  return o;
}
// 명리 용어를 건강 이야기로 옮긴 표현 / 내부 채점 용어
const BODY_WEAK = /(?:身体|体|からだ|カラダ)(?:が|は|も|の方が)?\s*(?:少し|やや|元々|もともと)?\s*弱|病弱|虚弱|身弱|身(?:が|は|も)\s*弱|身体(?:比较|较|有点|偏|很|也|本来就)*\s*弱|身子(?:比较|较|有点|偏|很)*弱|体质(?:比较|较|有点|偏|很)*弱|体弱|身弱|몸이\s*(?:좀\s*|조금\s*|원래\s*)?약|신약|\b(?:weak|frail|fragile|sickly)\s+(?:body|constitution|health|self|day\s*master)\b|\b(?:body|constitution|health)\s+(?:is|runs|isn['’]t)\s+(?:\w+\s+)?(?:weak|frail|fragile|strong)\b|\bphysically\s+(?:weak|frail)\b|\bweak\s+in\s+your\s+chart\b|\bchart\s+(?:runs|is)\s+(?:\w+\s+)?(?:weak|lean|thin)\b/i;
const ENGINE_WORD = /等級|等级|规则引擎|規則引擎|ルールエンジン|규칙\s*엔진|등급|\brule\s+engine\b|\bgrade\s+(?:is\s+)?[-−+]?\d/i;
const KNUM = "〇零一二三四五六七八九十";
const LOCK_TALK = /ロック|有料版|課金|\bunlock(?:ed|ing|s)?\b|\bpaywall\b|解锁|解鎖|付费|잠금|🔒/i; // 잠금 안내는 화면이 맡는다 — 모델이 쓰면 지운다
const HANGUL_SENT = /[\uAC00-\uD7A3]{2,}\s+[\uAC00-\uD7A3]/; // 외국어 글에 한국어가 두 낱말 이상 섞이면 한글만 빼도 문장이 깨지므로 문장째 버린다
function badSentence(s, chart) {
  if (LOCK_TALK.test(s)) return true;
  if (BODY_WEAK.test(s) || ENGINE_WORD.test(s)) return true;
  const by = birthYearOf(chart), now = thisYear(); if (!by) return false;
  const turns = pastTurns(chart), okY = new Set([now, by, ...turns.map((t) => t.y)]), okA = new Set([now - by, ...turns.map((t) => t.a)]);
  const t = s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  if (new RegExp(`[二一][${KNUM}]{3}\\s*年|[${KNUM}]+\\s*(?:歳|才|岁|歲)`).test(t)) return true; // 한자 숫자 연도·나이는 검산이 안 되므로 내보내지 않는다
  if (/去年|昨年|一昨年|おととし|前年|作年|작년|재작년|\blast\s+year\b|\b(?:two|three|four|five|\d+)\s+years\s+ago\b|\d+\s*年前|\d+\s*년\s*전/i.test(t)) return true;
  const ys = [...t.matchAll(/(?<!\d)((?:19|20)\d{2})(?!\d)/g)].map((m) => +m[1]);
  const as = [...t.matchAll(/(?<!\d)(\d{1,3})\s*(?:歳|才|岁|歲|세|살)|\b(?:age|aged|turned|turning|at(?=\s+\d{1,2}(?:\s*[,;.]|\s+in\s+(?:19|20)\d\d)))\s+(\d{1,2})\b(?!\s*(?:am|pm|%|:))|\b(\d{1,2})[-\s]years?[-\s]old\b/gi)].map((m) => +(m[1] || m[2] || m[3]));
  if (ys.some((y) => !okY.has(y)) || as.some((a) => !okA.has(a))) return true;
  if (ys.length && as.length && as.some((a) => !ys.some((y) => y - by === a))) return true;
  return false;
}
// 문장 단위로 거르고, 둘째 소제목 바로 아래에 서버가 계산한 연도·나이 문장을 넣는다. 앞부분이 같으면 결과도 같아 스트리밍에 안전하다.
function guardTeaser(text, lang, chart) {
  const head = "## " + (TEASER_SECS[lang] || TEASER_SECS.en)[1], line = turnLine(chart, lang);
  const parts = String(text || "").match(/[^\n]*\n|[^\n]+$/g) || [];
  return parts.map((ln) => {
    if (/^\s*#/.test(ln)) return line && ln.trim().replace(/^#+\s*/, "## ") === head && /\n$/.test(ln) ? ln + line + "\n\n" : ln;
    const nl = /\n$/.test(ln) ? "\n" : "", body = nl ? ln.slice(0, -1) : ln;
    const sents = body.match(/[^。！？!?.]*(?:[。！？!?]+|\.(?=[\s"'”’)\]]|$)|\.(?=\S))+["'”’」』）)]*\s*|[^。！？!?.]+$/g) || [body];
    return sents.filter((x) => !badSentence(x, chart) && !(lang && lang !== "ko" && HANGUL_SENT.test(x))).join("") + nl;
  }).join("");
}
// 유료 풀이·상담: '연도(나이)'가 붙어 나오는 곳만 계산값으로 바로잡는다(만 나이 표기 1살 차이는 그대로 둔다)
function fixAgePairs(text, by) {
  if (!by) return text;
  const fx = (m, p, y, mid, a, tail) => { const real = +y - by; return real >= 0 && real < 110 && Math.abs(real - +a) > 1 ? p + y + mid + real + tail : m; };
  return String(text || "")
    .replace(/(^|[^\d])((?:19|20)\d{2})(\s*(?:年|년)?\*{0,2}\s*[（(、,]?\s*)(\d{1,2})(\s*(?:歳|岁|歲|세|살))/g, fx)
    .replace(/(^|[^\d])((?:19|20)\d{2})(\*{0,2}\s*[(,]\s*(?:at\s+)?(?:age\s+)?)(\d{1,2})(\s*\))/g, fx);
}
function makeAgeFixer(by) { // 스트리밍용: 문장이 끝난 곳까지만 확정
  let buf = "";
  return { push(t) { buf += t; const c = maskFlushPoint(buf); if (!c) return ""; const o = fixAgePairs(buf.slice(0, c), by); buf = buf.slice(c); return o; }, end() { const o = fixAgePairs(buf, by); buf = ""; return o; } };
}
function factBlock(chart, who) { // 모든 유료 모드에 붙이는 연도↔나이 대조표
  const by = birthYearOf(chart); if (!by) return "";
  const y = thisYear();
  return `\n\n[${who || "본인"} 연도·나이 대조표 — 계산 금지, 이 값만 사용]\n- 나이 = 연도 - ${by} (올해 ${y}년 = ${y - by}세)\n- 대운이 바뀌는 해: ${luckTurns(chart).map((t) => `${t.y}년=${t.a}세`).join(", ")}`;
}
const STRENGTH_RULE = `- 【용어 오해 금지】 '신약/신강/身弱/身強/기운세기'는 사주 기운의 세기를 가리키는 말이지 건강·체력·체질과 아무 관련이 없다. 이걸 근거로 "몸이 약하다 / 身体が弱い / 身体弱 / weak body" 같은 말을 절대 쓰지 마라. 주변 도움을 받을 때 힘이 나는 사람인지, 혼자 밀고 나가는 사람인지로만 풀어라. '등급', '규칙엔진', '-1' 같은 내부 채점 용어도 쓰지 마라.
- 【나이 계산 금지】 연도와 나이를 같이 쓸 때는 입력 끝의 '연도·나이 대조표'대로만 써라. 직접 계산하거나 다른 나이를 쓰지 마라.`;
/* [FACT-END] */

const TEASER = (persona, lang) => `${langRule(lang)}너는 동양 사주명리와 서양 점성술에 능한 운명 상담가다.
${personaVoice(persona, lang)}
[목적] 유료 리포트 전에 보여줄 '무료 맛보기'를 쓴다. 결제 없이 이 부분만 보인다.
[규칙]
- 아래 3개 소제목만, 표기 그대로 쓴다(이미 해당 언어로 되어 있다 — 번역·변경 금지):
${(TEASER_SECS[lang] || TEASER_SECS.en).map((s) => '  ## ' + s).join('\n')}
- 세 항목의 길이와 모양을 다르게 써라: 가장 중요한 항목은 4~5문장으로 길게, 나머지는 2~3문장으로 짧게. '문단 하나 + 불릿 1~2개'를 세 항목에 똑같이 찍어내지 마라 — 불릿은 연·시기가 셋 이상 나열될 때만. 전체 220~320 단어.
- 첫 항목: 일간·오행·태양/달 별자리 근거로 이 사람의 성격을 구체적으로. '너는 ~한 사람이야'로 시작하지 말고, 그 사람의 하루 장면으로 시작해라. 이 첫 항목에는 바로 아래 '사주 × 별자리 브릿지'의 연결 문장 1줄을 반드시 넣어라.
${BRIDGE_RULE}
- 둘째 항목: 흐름이 꺾인 해와 나이는 시스템이 소제목 바로 아래에 이미 찍어 준다. 너는 그 앞과 뒤에 생활이 어떻게 달라졌을지(일·사람·돈·마음)만 'luck10_before → luck10_now' 순서로 써라. '그 무렵', '그 전에는', '그 뒤로는'처럼 이어서 말하고, 겪었을 법한 장면을 2가지 이상 넣어라.
- ⛔ 숫자 금지: 첫째·둘째 항목에는 연도·나이·'몇 년 전'·'작년'을 한 번도 쓰지 마라(한자 숫자·전각 숫자 포함). 셋째 항목에서만 올해 연도를 한 번 쓸 수 있다. 숫자를 쓴 문장은 시스템이 통째로 지운다.
- 본인 나이를 추측하거나 언급하지 마라. 없는 오행은 '없는오행' 값 그대로만 말하고, 있는 것을 없다고 하지 마라.
- 셋째 항목(미해결 급소 훅): [명식]에서 연애·돈·일 중 지금 가장 뚜렷하게 막히기 쉬운 급소 1개만 골라(근거: 일간·오행분포·없는오행·luck_thisYear.십신·luck10_now.십신 중 가장 두드러지는 것), 그 급소가 생활에서 겪는 구체적인 장면 1~2개로 콕 집어라(예: "월급날마다 통장을 먼저 확인하게 되고, 마음에 드는 사람 앞에서는 쓸 돈을 아끼지 못한다"). 다만 정확히 몇 월에 풀리는지, 그때 피해야 할 선택 1가지, 올해의 기회 타이밍은 끝까지 말하지 마라. 대신 "그 달과 피해야 할 선택은 이어지는 풀이에서 바로 갈린다"처럼 답이 바로 이어진다는 미완의 문장으로 끊어 호기심만 남겨라. 결론·조언·질문으로 닫지 말고 가장 궁금한 지점에서 열린 채로 끝내라.
- 셋째 항목에도 특정 월·'몇 월'·골든타임·결혼/재물 시점의 정답과 월 이름(1월~12월)은 쓰지 마라.
- ⛔ 올해(${thisYear()}년)보다 뒤의 연도는 절대 쓰지 마라(예: ${thisYear() + 2}, ${thisYear() + 4} 금지). '몇 살에', '다음 대운' 처럼 미래 시점을 가리키는 나이·대운도 금지. 연도는 과거와 올해만.
${STRENGTH_RULE}
- 잠금·결제·유료·해제 안내는 쓰지 마라(화면에 이미 있다). 셋째 항목의 미완결 훅으로 끝내라.
${lang === 'ja' ? '- 文体は最初から最後まで「です・ます」で統一する。「だ・である」や体言止めを混ぜない。\n' : ''}${FACT_RULE}
${HAESEOK_RULE}
${CONSISTENCY_RULE}
${lang !== 'ko' ? NO_HANGUL_RULE : ''}
- 출력 언어: ${langName(lang)}.`;

// 궁합 모드 — 두 사람(A=본인, B=상대)의 명식으로 궁합 해석
const COMPAT = (persona, lang) => `${langRule(lang)}너는 동양 사주명리와 서양 점성술에 능한 궁합 전문가다.
${personaVoice(persona, lang)}
[입력] A(본인)와 B(상대)의 계산된 명식이 JSON으로 주어진다. 절대 새로 계산하지 말고 주어진 값만 근거로.
[규칙]
- 오행 상생·상극, 일간 관계(십신), 태양/달 궁합, 대운 흐름으로 해석하되, 사람이 말하듯 자연스럽게:
  · 항목마다 길이와 모양을 달리해라(한 항목은 길게, 한 항목은 두 문장). '문단 하나 + 불릿 1~3개'를 일곱 항목에 똑같이 찍어내지 마라. 불릿은 연도·할 일을 셋 이상 나열할 때만. 핵심·연도는 **굵게**.
  · 점수는 화면 다이얼과 근거 표가 이미 보여준다. 본문에 "87점" 같은 숫자를 쓰지 말고, 대신 두 사람이 실제로 부딪히는 장면과 그 장면이 흔들리는 해를 말해라.
${STRENGTH_RULE}
- 겁주는 단정("헤어진다" 등) 금지 — 강점과 조심할 점 균형. 시기 항목에는 연도(가능하면 나이)를 하나 넣어라.
- A·B 각자의 '명리'(격국·용신·신살·십이운성·공망)가 있으면 궁합에 적극 활용하라: 두 사람 용신이 서로를 채워주는지(찰떡) 아니면 부딪히는지, 매력·바람기·장거리·충돌 신호를 장면으로 풀어라. 신살 이름은 맨 뒤에 한 번만, 또는 빼고 장면만 쓴다. 겁주지 말고 특성으로.
- 소제목은 아래 목록 순서·표기 그대로 써라(번역·변경 금지 — 이미 ${langName(lang)}로 되어 있다):
${cSecList(lang).map(s => '  ## ' + s).join('\n')}
- 출력 언어: ${langName(lang)}. 네이티브처럼.`;

export default async function handler(req, res) {
  // --- CORS (GitHub Pages 등 다른 도메인 프론트 허용) ---
  // CORS: 우리 사이트에서만 (예전 '*' — 남의 사이트가 우리 AI를 불러 비용을 태울 수 있었음)
  if (allowedOrigin(req.headers.origin)) { res.setHeader("Access-Control-Allow-Origin", req.headers.origin); res.setHeader("Vary", "Origin"); }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  // 헬스체크: 키 등록 여부 확인 (키 값은 노출 안 함)
  if (req.method === "GET")
    return res.status(200).json({
      ok: true,
      hasKey: !!process.env.ANTHROPIC_API_KEY,
      // 실제 사용 모델을 그대로 노출 → 배포/env 반영 여부를 브라우저에서 바로 확인 가능
      model: process.env.WHENY_MODEL || "claude-sonnet-5",           // 정밀해석·궁합
      modelFocus: process.env.WHENY_MODEL_FOCUS || "claude-sonnet-5", // 후속 질문
      modelChat: process.env.WHENY_MODEL_CHAT || "claude-haiku-4-5",  // 채팅
      paywall: !!process.env.PORTONE_API_SECRET,   // 국내(포트원) 결제 켜짐 여부
      price: PRICE,
      priceUSD: PRICE_USD,
      storeId: process.env.PORTONE_STORE_ID || "",     // 프론트 결제창용(공개키)
      channelKey: process.env.PORTONE_CHANNEL_KEY || "",
      // 해외 체크아웃 설정 — LEMON_CHECKOUT_URL이 있으면 프론트가 Lemon Squeezy로 자동 전환(코드 수정 불필요)
      paywallGlobal: !GUMROAD_FREE,
      // 국내 무료 공개 대상인지(접속 국가 KR + 포트원 미설정) — 프론트 잠금 표시용. 실제 차단은 verifyPayment가 한다.
      freeKR: FREE_KR_ON && !process.env.PORTONE_API_SECRET && isKR(String(req.headers["x-vercel-ip-country"] || "").toUpperCase(), "ko"),
      gumroad: { productId: GUMROAD_PRODUCT_ID },
      checkout: {
        provider: process.env.LEMON_CHECKOUT_URL ? "lemonsqueezy" : "dodo",
        lemonsqueezy: process.env.LEMON_CHECKOUT_URL || "",
        // 결제벽 설문 "비싸요" 반응용 할인코드 — Gumroad에서 코드 만든 뒤 env WHENY_DISCOUNT_CODE / WHENY_DISCOUNT_PCT(숫자) 넣으면 노출
        discount: { code: process.env.WHENY_DISCOUNT_CODE || "", pct: String(process.env.WHENY_DISCOUNT_PCT || "").replace(/[^0-9]/g, "") },
      },
    });
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  // --- 호출 제한: 다른 사이트/봇 차단 + IP당 빈도 제한 ---
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  const ref = String(req.headers.origin || req.headers.referer || "");
  if (!ref || !allowedOrigin(ref)) // 출처 없는 직접 호출(봇·스크립트)과 남의 사이트 차단
    return res.status(403).json({ error: "허용되지 않은 접근" });
  const shared = await sharedLimited(ip, 30); // IP당 10분 30회(채팅 포함 충분)
  if (shared === true || (shared === null && rateLimited(ip))) return res.status(429).json({ error: "요청이 너무 잦아요. 잠시 후 다시 시도해주세요." });

  try {
    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch {} }
    const { chart, chartB, mode, persona = "dokseol", lang = "ko", question, paymentId, messages, stream } = body || {};
    if (!chart) return res.status(400).json({ error: "chart(계산된 명식) 필요" });

    // --- 외국어(en·ja·zh): 모델에 넘기기 전 명식부터 그 언어로 바꿔 둔다 ---
    //   프론트가 보내는 chart는 라벨·값이 모두 한국어라(예: "태양별자리":"양자리"), 모델이 그 한글을 문장에 그대로 인용했다.
    //   사용자가 넣은 한국 이름은 고유명사라 보존하고, 출력 후처리에서도 지워지지 않게 keep으로 넘긴다.
    const foreign = !!lang && lang !== "ko";
    const keepNames = [chart && chart["이름"], chartB && chartB["이름"]]
      .filter((n) => typeof n === "string" && n.trim())
      .map((n) => n.trim());
    const chartIn = foreign ? localizeChart(plainStrength(chart, true), lang) : plainStrength(chart);
    const chartBIn = foreign && chartB ? localizeChart(plainStrength(chartB, true), lang) : plainStrength(chartB);

    // --- 채팅 질문 5회 제한 (서버 강제) ---
    //   프론트(index.html)는 UX용으로 먼저 막지만, localStorage 조작·직접 fetch 호출로는 우회되지 않도록
    //   서버도 messages 안의 role==='user' 개수로 판정해 5회 초과를 여기서 차단한다.
    //   (개수 판정은 프론트와 동일한 기준: CTX.chat / messages 의 role==='user' 항목 수)
    if (mode === "chat") {
      const asked = Array.isArray(messages) ? messages.filter((m) => m && m.role === "user").length : 0;
      if (asked > CHAT_QUESTION_LIMIT) {
        return res.status(429).json({
          error: (CHAT_LIMIT_MSG[lang] || CHAT_LIMIT_MSG.ko),
          code: "CHAT_LIMIT",
          limit: CHAT_QUESTION_LIMIT,
          asked,
        });
      }
    }

    if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: "서버에 ANTHROPIC_API_KEY 미설정" });

    // 결제 검증: 페이월 켜져 있으면 유효한 포트원 결제건이 있어야 AI 생성. (프론트 우회 방지)
    // 단, teaser(무료 맛보기) 및 건강·인간관계 무료 샘플 2종(free_chat)은 결제 없이 허용.
    const isTeaser = mode === "teaser";
    const lastQ = Array.isArray(messages) && messages.length ? String((messages[messages.length - 1] || {}).content || "") : "";
    // 무료 주제(인간관계·건강) 버튼의 질문 문구는 화면 언어마다 다르다 — 예전엔 키워드만 보고 있어서
    // ja/zh/ko의 '무료' 주제 버튼이 402(결제 필요)로 막혔다. 각 언어의 실제 주제 문구를 그대로 인정한다.
    const FREE_TOPIC_Q = [
      /내 편이 되는 사람과 조심해야 할 관계를 알려줘/,
      /기운상 약한 부분과 평소 건강 관리 포인트를 알려줘/,
      /Who is truly on my side, and which relationships I should be careful with\./i,
      /My weaker energies and everyday health points to manage\./i,
      /味方になる人と、注意すべき関係を教えて/,
      /弱い気と、普段の健康管理のポイントを教えて/,
      /谁是我的贵人，哪些关系要小心/,
      /气上较弱的部分和日常健康管理要点/,
    ];
    const isFreeSampleChat = mode === "free_chat" && (/(건강|체력|질병|Health|몸|인간관계|대인|Relationships|人間関係|人际关系|健康)/i.test(lastQ) || FREE_TOPIC_Q.some((re) => re.test(lastQ)));
    const pay = (isTeaser || isFreeSampleChat) ? { ok: true, free: true } : await verifyPayment(paymentId, lang, String(req.headers["x-vercel-ip-country"] || "").toUpperCase());
    if (!pay.ok) return res.status(pay.code || 402).json({ error: pay.msg, needPay: true });

    const compat = mode === "compat" && chartB;             // 궁합 모드
    const chat = (mode === "chat" || mode === "free_chat") && Array.isArray(messages) && messages.length; // 대화 기억 모드
    const focused = !compat && !chat && !isTeaser && !!(question && String(question).trim()); // 후속 질문 모드

    let system, userContent, maxTok, msgs;
    if (isTeaser) {
      system = TEASER(persona, lang);
      userContent = "다음은 내 사주·점성술 계산 결과다. 이 명식으로 '무료 맛보기' 3개 항목만 써줘.\n\n" + JSON.stringify(foreign ? localizeChart(teaserChart(chart), lang) : teaserChart(chart), null, 2);
      maxTok = 1500;
      msgs = [{ role: "user", content: userContent }];
    } else if (chat) {
      // 대화 히스토리 정제: 최근 20턴, role/content만, 마지막은 user
      const hist = messages.slice(-20)
        .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
        .map((m) => ({ role: m.role, content: String(m.content).slice(0, 2000) }));
      if (!hist.length || hist[hist.length - 1].role !== "user")
        return res.status(400).json({ error: "대화 형식 오류(마지막은 user)" });
      system = CHAT(persona, lang, chartIn) + factBlock(chart);
      if (chartBIn) system += "\n\n[상대방 명식 B]\n" + JSON.stringify(chartBIn, null, 2) + factBlock(chartB, "상대") +
        "\n※ 지금은 두 사람의 '궁합·관계' 상담이다. A=본인, B=상대. 재회·결혼·이별·속마음·궁합 관련 질문에 두 명식(오행 상생상극·일간 관계·대운)을 함께 근거로 답하라.";
      system += otherBlock(hist.filter((m) => m.role === "user").map((m) => m.content).join("\n"), lang, chart);
      msgs = hist;
      maxTok = 2400;
    } else if (compat) {
      system = COMPAT(persona, lang);
      userContent =
        "두 사람의 궁합을 봐줘.\n\n[A · 본인]\n" + JSON.stringify(chartIn, null, 2) + factBlock(chart, "A") +
        "\n\n[B · 상대]\n" + JSON.stringify(chartBIn, null, 2) + factBlock(chartB, "B");
      maxTok = 3800;
      msgs = [{ role: "user", content: userContent }];
    } else if (focused) {
      system = FOCUS(persona, lang, question);
      userContent = `다음은 내 사주·점성술 계산 결과야. 이 질문 하나에만 집중해서 답해줘: "${question}"\n\n` + JSON.stringify(chartIn, null, 2) + factBlock(chart) + otherBlock(question, lang, chart);
      maxTok = 4200;
      msgs = [{ role: "user", content: userContent }];
    } else {
      system = SYSTEM(persona, lang);
      userContent = "다음은 내 사주·점성술 계산 결과다. 이 페르소나로 나만을 위한 해석을 써줘.\n\n" + JSON.stringify(chartIn, null, 2) + factBlock(chart);
      maxTok = 6800;
      msgs = [{ role: "user", content: userContent }];
    }

    const userSaid = chat ? messages.filter((m) => m && m.role === "user").map((m) => String(m.content || "")).join("\n") : String(question || "");
    const askMsgs = (n) => (foreign && (chat || n) ? msgs.map((m, i) => (i === msgs.length - 1 ? { ...m, content: m.content + "\n\n" + (LANG_NUDGE[lang] || LANG_NUDGE.en) } : m)) : msgs);
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

    // --- 모델 선택 (2026-08 비용 절감) ---
    // 유료 핵심(정밀 해석·궁합)=Sonnet 5, 후속 질문=Sonnet 5, 채팅=Haiku 4.5.
    //   원가: 정밀해석 ≈80~120원 / 궁합 ≈65~95원 / 후속질문 ≈50~77원 / 채팅 ≈21원.
    //   (Sonnet 5는 2026-08-31까지 도입가 $2/$10, 이후 $3/$15 → 위 범위의 위쪽 값이 됨)
    //
    // ⚠️ [롤백 이력 — 지우지 말 것] Haiku 4.5 A/B(2026-07) 롤백: 표 밖 범위에서 Haiku가
    //    연도를 지어냄(예: 2026년인데 "2025년 을사년"). Sonnet/Opus는 "데이터 없음"이라 답함.
    //    FACT_RULE(할루시네이션 차단 프롬프트)이 이미 적용된 상태에서 발생 → 프롬프트로는 못 막는다.
    //    2026-08 재도입: 채팅에 한해 비용 우선으로 다시 Haiku. 연도 오답 신고가 뜨면
    //    Vercel env에서 WHENY_MODEL_CHAT=claude-sonnet-5 로 즉시 롤백(배포 불필요).
    //
    // env로 즉시 조정(배포 없이): WHENY_MODEL(유료 핵심) / WHENY_MODEL_FOCUS(후속질문) / WHENY_MODEL_CHAT(채팅).
    const isPaidCore = compat || (!chat && !focused && !isTeaser); // 궁합 or 솔로 정밀 해석
    const MODEL = isTeaser
      ? (process.env.WHENY_MODEL_TEASER || "claude-haiku-4-5")  // 무료 맛보기는 저비용 모델
      : isPaidCore
      ? (process.env.WHENY_MODEL || "claude-sonnet-5")
      : focused
        // 후속 질문은 특정 연·월을 콕 집어 묻는 경로라 연도 정확도가 가장 민감 → Sonnet 유지
        ? (process.env.WHENY_MODEL_FOCUS || "claude-sonnet-5")
        : (process.env.WHENY_MODEL_CHAT || "claude-haiku-4-5");

    // --- 스트리밍: 텍스트를 실시간으로 흘려보냄(체감속도 ↑) ---
    if (stream) {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("X-Accel-Buffering", "no");
      if (isTeaser) {
        const s = client.messages.stream({
        model: MODEL, max_tokens: maxTok, thinking: { type: "disabled" }, system, messages: msgs,
      });
        // 연도·연도 지칭이 청크 경계에서 잘릴 수 있으니, 확정 못 하는 꼬리는 붙잡아뒀다가 다음 청크와 합쳐 가린다.
        // 가림은 매번 '지금까지 받은 텍스트 전체'에 적용하고 새로 늘어난 부분만 내보낸다
        // (문장 첫머리 대문자·괄호 속 연도 삭제가 청크 경계에서 어긋나지 않게).
        // 외국어는 가린 뒤 한글까지 걷어낸다(사전 치환 + 잔여 제거).
        let acc = "", written = 0;
        const flushMasked = (final) => {
          const safe = final ? acc : acc.slice(0, maskFlushPoint(acc));
          const masked = scrubForeignText(maskFutureYears(guardTeaser(safe, lang, chart), lang, { stream: true }), lang, { keep: keepNames, partial: true });
          if (masked.length > written) { try { res.write(masked.slice(written)); } catch (_) {} written = masked.length; }
        };
        s.on("text", (t) => { acc += t; flushMasked(false); });
        try { await s.finalMessage(); } catch (e) {}
        flushMasked(true);
        return res.end();
      }
      // 본문 스트리밍: 외국어는 문장 단위로 확정해 한글을 걷어낸 뒤 내보낸다(청크 경계에서 글자가 깨지지 않게).
      const guard = makeScrubber(lang, { keep: keepNames });
      const ages = makeFactGuard(chart, chartB, userSaid, lang); // 띠·일간·간지·나이를 계산값과 대조
      const emit = (t0) => {
        const t = ages.push(t0); if (!t) return;
        const out = guard ? guard.push(t) : t;
        if (out) { try { res.write(out); } catch (_) {} }
      };
      let leaked = false;
      for (let n = 0; n < 3; n++) { // 한국어로 새면 손님에게 보내기 전에 끊고 다시 쓴다
        leaked = false; let head = "", open = !foreign;
        const s = client.messages.stream({
          model: MODEL, max_tokens: maxTok, thinking: { type: "disabled" }, system, messages: askMsgs(n),
        });
        s.on("text", (t0) => {
          if (leaked) return;
          if (open) return emit(t0);
          head += t0; if (head.length < 60) return;
          if (startsKorean(head)) { leaked = true; try { s.abort(); } catch (_) {} return; }
          open = true; emit(head); head = "";
        });
        try { await s.finalMessage(); } catch (e) { /* 부분 전송 상태로 종료 */ }
        if (!leaked && !open && head) { if (startsKorean(head)) leaked = true; else emit(head); }
        if (!leaked) break;
      }
      if (leaked) { try { res.write(LANG_RETRY[lang] || LANG_RETRY.en); } catch (_) {} return res.end(); }
      const rest = ages.end(); if (rest) { const o = guard ? guard.push(rest) : rest; if (o) { try { res.write(o); } catch (_) {} } }
      if (guard) { const tail = guard.end(); if (tail) { try { res.write(tail); } catch (_) {} } }
      return res.end();
    }

    let msg, text = "";
    for (let n = 0; n < 3; n++) {
      msg = await client.messages.create({
        model: MODEL, // 품질/속도/비용 균형. 최고 품질은 claude-opus-4-8
        max_tokens: maxTok,
        thinking: { type: "disabled" }, // 창작(운세 해석)엔 사고블록 불필요
        system,
        messages: askMsgs(n),
      });
      text = (msg.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      if (!foreign || isTeaser || !startsKorean(text)) break;
      if (n === 2) return res.status(200).json({ reading: LANG_RETRY[lang] || LANG_RETRY.en });
    }
    text = isTeaser ? maskFutureYears(guardTeaser(text, lang, chart), lang) : ((g) => g.push(text) + g.end())(makeFactGuard(chart, chartB, userSaid, lang));
    text = scrubForeignText(text, lang, { keep: keepNames }); // 외국어 본문에 한글 0글자
    if (!text) return res.status(502).json({ error: "빈 응답", raw: JSON.stringify(msg).slice(0, 400) });
    return res.status(200).json({ reading: text });
  } catch (e) {
    return res.status(500).json({ error: String(e?.message || e), name: e?.name, status: e?.status });
  }
}
