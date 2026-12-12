// _lang.js — 외국어(en·ja·zh) 리포트에 한글이 섞이지 않게 하는 모듈
//
// 원인(2026-12-12 18:52 /ja 라이브): 프론트가 계산한 명식(chart)을 한국어 라벨·값 그대로 API에 보내고
//   (예: "태양별자리":"양자리","달별자리":"물고기자리"), 모델이 그 한글 단어를 문장 중간에 그대로 인용해
//   "양자리の太陽と물고기자리の月" 처럼 출력했다. 프롬프트 금지 규칙(NO_HANGUL_RULE)만으로는 100% 막히지 않는다.
//
// 해결(두 겹):
//   ① 모델에 넘기기 전에 chart를 요청 언어로 현지화한다 — localizeChart(chart, lang)
//      (라벨·별자리·띠·십신·격국·신살·평가·조언까지 사전 치환, 60갑자 한글은 한자로)
//   ② 그래도 새어 나온 한글은 사전으로 해당 언어 표기로 바꾸고, 사전에 없는 한글은 문장을 망가뜨리지 않는 선에서 제거 — scrubForeignText
//
// 설계 원칙
//   · 한국어(ko) 요청은 이 모듈을 전혀 거치지 않는다(원문 그대로).
//   · 사용자가 입력한 한국 이름(chart.이름)은 의도된 고유명사이므로 현지화에서 값을 보존하고, 후처리에서도 자리표시자로 지킨다.
//   · 스트리밍에서도 문장 단위로 잘라 적용해 청크 경계에서 글자가 깨지지 않게 한다(접두 일관성 유지).

/* ── 기본 판정 ───────────────────────────────────────────── */
const HANGUL_ANY = /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F]/;
const HANGUL_BLOCK = /[\uAC00-\uD7A3]+/g;
export function hasHangul(s) { return HANGUL_ANY.test(String(s == null ? "" : s)); }
export function hangulCount(s) { const m = String(s == null ? "" : s).match(/[\uAC00-\uD7A3]/g); return m ? m.length : 0; }
// 이 모듈이 사전을 갖춘 언어만 다룬다. (es 등 새 언어를 열 때는 이 목록과 V 사전을 함께 추가할 것)
const SUPPORTED = new Set(["en", "ja", "zh"]);
const isForeign = (lang) => SUPPORTED.has(String(lang || ""));

/* ── 60갑자: 한글 발음 → 한자 (외국어 화면은 한자 표기가 표준) ───────────── */
const STEM_H = { 갑: "甲", 을: "乙", 병: "丙", 정: "丁", 무: "戊", 기: "己", 경: "庚", 신: "辛", 임: "壬", 계: "癸" };
const BRANCH_H = { 자: "子", 축: "丑", 인: "寅", 묘: "卯", 진: "辰", 사: "巳", 오: "午", 미: "未", 신: "申", 유: "酉", 술: "戌", 해: "亥" };
const YY = { 陽: { en: "Yang", ja: "陽", zh: "阳" }, 陰: { en: "Yin", ja: "陰", zh: "阴" } };
const EL_WORD = { en: { 木: "Wood", 火: "Fire", 土: "Earth", 金: "Metal", 水: "Water" }, ja: { 木: "木", 火: "火", 土: "土", 金: "金", 水: "水" }, zh: { 木: "木", 火: "火", 土: "土", 金: "金", 水: "水" } };

/* ── 사전 ──────────────────────────────────────────────────────────
   한 항목 = [한국어, 영어, 일본어, 중국어]. 라벨(키)과 값 모두 이 표를 쓴다. */
const V = [
  // 표 라벨(키)
  ["생년월일", "birthDate", "生年月日", "出生日期"],
  ["성별", "gender", "性別", "性别"],
  ["나이", "age", "年齢", "年龄"],
  ["명식", "fourPillars", "命式", "命盘"],
  ["시주", "hourPillar", "時柱", "时柱"],
  ["일주", "dayPillar", "日柱", "日柱"],
  ["월주", "monthPillar", "月柱", "月柱"],
  ["년주", "yearPillar", "年柱", "年柱"],
  ["일간", "dayMaster", "日干", "日干"],
  ["띠", "zodiacAnimal", "干支の動物", "生肖"],
  ["오행분포", "fiveElements", "五行の分布", "五行分布"],
  ["없는오행", "missingElements", "欠けている五行", "缺少的五行"],
  ["태양별자리", "sunSign", "太陽星座", "太阳星座"],
  ["달별자리", "moonSign", "月星座", "月亮星座"],
  ["대운", "majorCycles", "大運", "大运"],
  ["시작연도", "startYear", "開始年", "开始年份"],
  ["간지", "ganzhi", "干支", "干支"],
  ["십신", "tenGod", "十神", "十神"],
  ["평가", "rating", "評価", "评价"],
  ["현재대운", "currentCycle", "現在の大運", "当前大运"],
  ["다음대운", "nextCycle", "次の大運", "下一步大运"],
  ["올해", "thisYear", "今年", "今年"],
  ["세운(연도별)", "yearlyLuck", "歳運(年別)", "流年(按年)"],
  ["월운(월별)", "monthlyLuck", "月運(月別)", "流月(按月)"],
  ["연도", "year", "年", "年份"],
  ["연월", "yearMonth", "年月", "年月"],
  ["테마", "theme", "テーマ", "主题"],
  ["시각정보", "birthTimeInfo", "出生時刻の情報", "出生时间信息"],
  ["달력", "calendar", "暦", "历法"],
  ["이름", "name", "名前", "姓名"],
  ["시정보", "hourInfo", "時刻の情報", "时辰信息"],
  ["한자", "hanja", "漢字", "汉字"],
  ["명리", "chartDetail", "命理", "命理"],
  ["격국", "structure", "格局", "格局"],
  ["용신", "favorableElement", "用神", "用神"],
  ["신강약", "strength", "身強身弱", "身强身弱"],
  ["일간오행", "dayMasterElement", "日干の五行", "日干五行"],
  ["용신후보", "favorableCandidates", "用神候補", "用神候选"],
  ["기준", "basis", "基準", "依据"],
  ["신살", "spirits", "神煞", "神煞"],
  ["십이운성", "twelveStages", "十二運星", "十二长生"],
  ["공망", "void", "空亡", "空亡"],
  ["해석", "timingSignals", "解釈", "解读"],
  ["강약", "strengthLevel", "強弱", "强弱"],
  ["기신", "unfavorableElements", "忌神", "忌神"],
  ["타이밍", "timing", "タイミング", "时机"],
  ["등급", "grade", "等級", "等级"],
  ["도메인", "domains", "分野", "领域"],
  ["조언", "advice", "助言", "建议"],
  ["특수", "special", "特殊", "特殊"],
  ["대운흐름", "cycleFlow", "大運の流れ", "大运走势"],
  ["순역", "flow", "順逆", "顺逆"],
  ["태그", "tag", "タグ", "标签"],
  ["과거변곡", "pastTurningPoint", "過去の転機", "过去的转折点"],
  ["요약", "summary", "要約", "概要"],
  ["정체성", "identity", "本質", "特质"],
  ["강점오행", "strongElements", "強い五行", "强项五行"],
  ["약점오행", "weakElements", "弱い五行", "弱项五行"],
  ["년", "year", "年", "年"],
  ["월", "month", "月", "月"],
  ["일", "day", "日", "日"],
  ["시", "hour", "時", "时"],
  ["범위", "range", "範囲", "范围"],

  // 12 별자리
  ["양자리", "Aries", "牡羊座", "白羊座"],
  ["황소자리", "Taurus", "牡牛座", "金牛座"],
  ["쌍둥이자리", "Gemini", "双子座", "双子座"],
  ["게자리", "Cancer", "蟹座", "巨蟹座"],
  ["사자자리", "Leo", "獅子座", "狮子座"],
  ["처녀자리", "Virgo", "乙女座", "处女座"],
  ["천칭자리", "Libra", "天秤座", "天秤座"],
  ["전갈자리", "Scorpio", "蠍座", "天蝎座"],
  ["궁수자리", "Sagittarius", "射手座", "射手座"],
  ["염소자리", "Capricorn", "山羊座", "摩羯座"],
  ["물병자리", "Aquarius", "水瓶座", "水瓶座"],
  ["물고기자리", "Pisces", "魚座", "双鱼座"],

  // 12 띠 동물 ("양"은 십이운성 '養'보다 띠 표기로 읽힌다 — 실제 빈도가 압도적)
  ["쥐", "Rat", "ねずみ", "鼠"],
  ["소", "Ox", "牛", "牛"],
  ["호랑이", "Tiger", "虎", "虎"],
  ["토끼", "Rabbit", "兎", "兔"],
  ["용", "Dragon", "竜", "龙"],
  ["뱀", "Snake", "蛇", "蛇"],
  ["말", "Horse", "馬", "马"],
  ["양", "Goat", "羊", "羊"],
  ["원숭이", "Monkey", "猿", "猴"],
  ["닭", "Rooster", "鶏", "鸡"],
  ["개", "Dog", "犬", "狗"],
  ["돼지", "Pig", "猪", "猪"],

  // 십신
  ["비견", "Companion", "比肩", "比肩"],
  ["겁재", "Rob Wealth", "劫財", "劫财"],
  ["식신", "Eating God", "食神", "食神"],
  ["상관", "Hurting Officer", "傷官", "伤官"],
  ["편재", "Indirect Wealth", "偏財", "偏财"],
  ["정재", "Direct Wealth", "正財", "正财"],
  ["편관", "Indirect Officer", "偏官", "偏官"],
  ["정관", "Direct Officer", "正官", "正官"],
  ["편인", "Indirect Resource", "偏印", "偏印"],
  ["정인", "Direct Resource", "正印", "正印"],

  // 격국
  ["비견격", "Companion structure", "比肩格", "比肩格"],
  ["겁재격", "Rob Wealth structure", "劫財格", "劫财格"],
  ["식신격", "Eating God structure", "食神格", "食神格"],
  ["상관격", "Hurting Officer structure", "傷官格", "伤官格"],
  ["편재격", "Indirect Wealth structure", "偏財格", "偏财格"],
  ["정재격", "Direct Wealth structure", "正財格", "正财格"],
  ["편관격", "Indirect Officer structure", "偏官格", "偏官格"],
  ["정관격", "Direct Officer structure", "正官格", "正官格"],
  ["편인격", "Indirect Resource structure", "偏印格", "偏印格"],
  ["정인격", "Direct Resource structure", "正印格", "正印格"],

  // 십이운성
  ["장생", "Birth", "長生", "长生"],
  ["목욕", "Bath", "沐浴", "沐浴"],
  ["관대", "Prime", "冠帯", "冠带"],
  ["건록", "Prosperity", "建禄", "建禄"],
  ["제왕", "Peak", "帝旺", "帝旺"],
  ["쇠", "Decline", "衰", "衰"],
  ["병", "Illness", "病", "病"],
  ["사", "Death", "死", "死"],
  ["묘", "Tomb", "墓", "墓"],
  ["절", "Extinction", "絶", "绝"],
  ["태", "Conception", "胎", "胎"],

  // 신살
  ["천을귀인", "Heavenly Noble", "天乙貴人", "天乙贵人"],
  ["도화", "Peach Blossom", "桃花", "桃花"],
  ["역마", "Travel Horse", "駅馬", "驿马"],
  ["화개", "Canopy", "華蓋", "华盖"],
  ["양인", "Blade", "羊刃", "羊刃"],
  ["문창귀인", "Literary Star", "文昌貴人", "文昌贵人"],

  // 강약·평가·순역
  ["신강", "Strong", "身強", "身强"],
  ["신약", "Weak", "身弱", "身弱"],
  ["기회", "Opportunity", "チャンス", "机会"],
  ["무난", "Steady", "無難", "平稳"],
  ["주의", "Caution", "注意", "注意"],
  ["순풍", "tailwind", "順風", "顺风"],
  ["역풍", "headwind", "逆風", "逆风"],
  ["평", "neutral", "中立", "平"],

  // 성별·시각
  ["여", "female", "女性", "女性"],
  ["남", "male", "男性", "男性"],
  ["확정", "given", "確定", "确定"],
  ["미상(시간 모름)", "unknown (birth time not given)", "不明(時刻不明)", "不详(出生时间未知)"],
  ["출생시각 미상 — 시주(時柱)는 신뢰도 낮으니 참고만, 년·월·일주와 대운 위주로 해석",
    "Birth time unknown. The hour pillar is unreliable, so read mainly from the year, month and day pillars and the major cycles.",
    "出生時刻は不明。時柱は信頼度が低いので参考程度にし、年柱・月柱・日柱と大運を中心に読む。",
    "出生时间不详。时柱可靠度低，仅供参考，以年柱、月柱、日柱和大运为主解读。"],
  ["억부(강약) 참고 — 조후 등 다른 관점도 있음",
    "based on chart strength (seasonal balance and other views also apply)",
    "抑扶(強弱)を参考 — 調候など他の見方もある",
    "以抑扶(强弱)为参考 — 调候等其他角度也存在"],

  // 연도 테마
  ["돈·안정운", "Money · Stability", "金運・安定", "财运·稳定"],
  ["큰돈·이성운", "Big money · Romance", "大金・異性運", "大财·异性运"],
  ["직장·책임운", "Career · Duty", "仕事・責任運", "事业·责任运"],
  ["도전·명예운", "Challenge · Honor", "挑戦・名誉運", "挑战·名誉运"],
  ["표현·시작운", "Expression · New starts", "表現・始動運", "表达·启动运"],
  ["이직·재능운", "Career change · Talent", "転職・才能運", "跳槽·才能运"],
  ["공부·문서·귀인운", "Study · Docs · Mentors", "学び・書類・貴人運", "学业·文书·贵人运"],
  ["자격·전환운", "Credentials · Transition", "資格・転換運", "资格·转换运"],
  ["경쟁·독립운", "Competition · Independence", "競争・独立運", "竞争·独立运"],
  ["지출 주의", "Watch spending", "出費注意", "注意支出"],

  // 도메인
  ["연애", "love", "恋愛", "恋爱"],
  ["재물", "wealth", "財運", "财运"],
  ["재물운", "wealth luck", "財運", "财运"],
  ["직업", "career", "仕事", "事业"],
  ["문서", "documents", "書類", "文书"],
  ["변동", "change", "変化", "变动"],
  ["표현", "expression", "表現", "表达"],
  ["활동", "activity", "活動", "行动"],
  ["건강", "health", "健康", "健康"],
  ["전환", "transition", "転換", "转折"],
  ["주의해", "watch", "注意", "注意"],

  // 대운 흐름 태그·조언 (규칙엔진 문구 — 모델이 그대로 인용하기 쉬운 값)
  ["꾸준한 돈·안정", "steady money, stability", "堅実な金・安定", "稳定的钱与安定"],
  ["큰돈·투자·이성", "big money, investment, romance", "大金・投資・異性", "大钱・投资・异性"],
  ["승진·직책·안정", "promotion, title, stability", "昇進・役職・安定", "晋升・职位・稳定"],
  ["도전·압박·경쟁", "challenge, pressure, competition", "挑戦・圧力・競争", "挑战・压力・竞争"],
  ["창작·시작·먹복", "creation, new starts, appetite", "創作・始動・食福", "创作・启动・口福"],
  ["재능·이직·구설", "talent, job change, gossip", "才能・転職・噂", "才华・跳槽・口舌"],
  ["공부·문서·귀인", "study, documents, mentors", "学び・書類・貴人", "学业・文书・贵人"],
  ["자격·전환·고독", "credentials, transition, solitude", "資格・転換・孤独", "资格・转折・孤独"],
  ["경쟁·독립·동료", "competition, independence, peers", "競争・独立・同僚", "竞争・独立・同僚"],
  ["지출·경쟁·손재", "spending, competition, loss", "出費・競争・損財", "支出・竞争・破财"],
  ["저축·계약·안정 수입에 유리", "good for saving, contracts and steady income", "貯蓄・契約・安定収入に向く", "适合储蓄、合同与稳定收入"],
  ["투자·확장·인맥이 열리나 변동성 관리", "investment, expansion and networks open up; manage the swings", "投資・拡大・人脈が開くが変動の管理を", "投资、扩张与人脉打开，但要管理波动"],
  ["취업·승진·공적 지위(여성은 인연·결혼운)", "jobs, promotion and official standing (for women, also marriage timing)", "就職・昇進・公的な立場(女性は縁・結婚運も)", "求职、晋升与公职地位(女性也主姻缘・婚姻运)"],
  ["큰 도전·시험엔 유리하나 과로·스트레스 조심", "strong for big challenges and exams, but watch overwork and stress", "大きな挑戦・試験に向くが過労・ストレスに注意", "适合大挑战与考试，但要小心过劳与压力"],
  ["새 일·창작·건강 회복에 좋음", "good for new work, creative output and recovering health", "新しい仕事・創作・健康回復によい", "适合新工作、创作与恢复健康"],
  ["이직·독립·표현엔 좋으나 말·계약 조심", "good for job change, independence and speaking up, but mind words and contracts", "転職・独立・表現にはよいが言葉と契約に注意", "适合跳槽、独立与表达，但注意言辞与合同"],
  ["공부·자격·계약·부동산·귀인복", "study, credentials, contracts, property and helpful people", "学び・資格・契約・不動産・貴人運", "学业、资格、合同、不动产与贵人运"],
  ["재교육·전환기, 미룸·고립 주의", "retraining and turning points; watch delay and isolation", "再教育・転換期。先延ばしと孤立に注意", "再教育、转折期；注意拖延与孤立"],
  ["독립·협업엔 좋으나 경쟁 심화", "good for independence and teamwork, but competition hardens", "独立・協働にはよいが競争が激しくなる", "适合独立与协作，但竞争会加剧"],
  ["큰 지출·보증·동업 조심", "mind heavy spending, guarantees and joint ventures", "大きな出費・保証・共同事業に注意", "小心大额支出、担保与合伙"],

  // 시(時) 이름 — 시각을 알 때
  ["자시", "Rat hour (23:00-01:00)", "子の刻", "子时"],
  ["축시", "Ox hour (01:00-03:00)", "丑の刻", "丑时"],
  ["인시", "Tiger hour (03:00-05:00)", "寅の刻", "寅时"],
  ["묘시", "Rabbit hour (05:00-07:00)", "卯の刻", "卯时"],
  ["진시", "Dragon hour (07:00-09:00)", "辰の刻", "辰时"],
  ["사시", "Snake hour (09:00-11:00)", "巳の刻", "巳时"],
  ["오시", "Horse hour (11:00-13:00)", "午の刻", "午时"],
  ["미시", "Goat hour (13:00-15:00)", "未の刻", "未时"],
  ["신시", "Monkey hour (15:00-17:00)", "申の刻", "申时"],
  ["유시", "Rooster hour (17:00-19:00)", "酉の刻", "酉时"],
  ["술시", "Dog hour (19:00-21:00)", "戌の刻", "戌时"],
  ["해시", "Pig hour (21:00-23:00)", "亥の刻", "亥时"],

  // 별자리·운세 관련 기본 명사 (모델이 자주 섞는 말)
  ["태양", "Sun", "太陽", "太阳"],
  ["달", "Moon", "月", "月"],
  ["별자리", "zodiac sign", "星座", "星座"],
  ["운세", "fortune", "運勢", "运势"],
  ["사업운", "business luck", "事業運", "事业运"],
  ["결혼운", "marriage luck", "結婚運", "婚姻运"],
  ["직장운", "career luck", "仕事運", "职场运"],
  ["금전운", "money luck", "金運", "财运"],
  ["건강운", "health luck", "健康運", "健康运"],
  ["연애운", "romance luck", "恋愛運", "恋爱运"],
  ["시험운", "exam luck", "試験運", "考试运"],

  // 모델이 문장 중간에 흘리기 쉬운 일상·명리 단어 (후처리 사전)
  ["사주", "saju (Four Pillars)", "四柱推命", "八字命理"],
  ["사주팔자", "saju (Four Pillars)", "四柱推命", "八字命理"],
  ["팔자", "fate", "生まれ", "生辰"],
  ["명리", "chartDetail", "命理", "命理"],
  ["오행", "five elements", "五行", "五行"],
  ["음양", "yin and yang", "陰陽", "阴阳"],
  ["천간", "heavenly stems", "天干", "天干"],
  ["지지", "earthly branches", "地支", "地支"],
  ["대운", "major cycle", "大運", "大运"],
  ["세운", "yearly luck", "歳運", "流年"],
  ["월운", "monthly luck", "月運", "流月"],
  ["귀인", "benefactor", "貴人", "贵人"],
  ["운", "luck", "運", "运"],
  ["재물", "wealth", "財", "财"],
  ["직장", "workplace", "職場", "职场"],
  ["회사", "company", "会社", "公司"],
  ["일", "work", "仕事", "工作"],
  ["돈", "money", "お金", "钱"],
  ["금전", "money", "金銭", "金钱"],
  ["인연", "connection", "縁", "缘分"],
  ["결혼", "marriage", "結婚", "结婚"],
  ["이혼", "divorce", "離婚", "离婚"],
  ["연애", "romance", "恋愛", "恋爱"],
  ["사랑", "love", "愛", "爱"],
  ["가족", "family", "家族", "家人"],
  ["부모", "parents", "親", "父母"],
  ["형제", "siblings", "兄弟", "兄弟"],
  ["자녀", "children", "子供", "子女"],
  ["친구", "friends", "友人", "朋友"],
  ["동료", "colleagues", "同僚", "同事"],
  ["상사", "boss", "上司", "上司"],
  ["부하", "subordinate", "部下", "下属"],
  ["건강", "health", "健康", "健康"],
  ["공부", "study", "勉強", "学习"],
  ["시험", "exam", "試験", "考试"],
  ["유학", "study abroad", "留学", "留学"],
  ["이사", "moving house", "引っ越し", "搬家"],
  ["여행", "travel", "旅行", "旅行"],
  ["해외", "abroad", "海外", "海外"],
  ["사업", "business", "事業", "事业"],
  ["투자", "investment", "投資", "投资"],
  ["저축", "saving", "貯蓄", "储蓄"],
  ["계약", "contract", "契約", "合同"],
  ["문서", "documents", "書類", "文书"],
  ["승진", "promotion", "昇進", "晋升"],
  ["이직", "job change", "転職", "跳槽"],
  ["출산", "childbirth", "出産", "生育"],
  ["임신", "pregnancy", "妊娠", "怀孕"],
  ["마음", "heart", "心", "心"],
  ["사람", "person", "人", "人"],
  ["인생", "life", "人生", "人生"],
  ["운명", "fate", "運命", "命运"],
  ["변화", "change", "変化", "变化"],
  ["기회", "chance", "チャンス", "机会"],
  ["위기", "crisis", "危機", "危机"],
  ["성공", "success", "成功", "成功"],
  ["실패", "failure", "失敗", "失败"],
  ["노력", "effort", "努力", "努力"],
  ["휴식", "rest", "休息", "休息"],
  ["관계", "relationship", "関係", "关系"],
  ["성격", "personality", "性格", "性格"],
  ["올해", "this year", "今年", "今年"],
  ["내년", "next year", "来年", "明年"],
  ["남자", "man", "男性", "男性"],
  ["여자", "woman", "女性", "女性"],
  ["시간", "time", "時間", "时间"],
  ["나이", "age", "年齢", "年龄"],
];

/* 사전을 언어별 map으로. 같은 한국어 표기가 여러 번 나오면 첫 값(라벨 우선)을 쓴다. */
const DICT = { en: {}, ja: {}, zh: {} };
const IDX = { en: 1, ja: 2, zh: 3 };
for (const row of V) {
  if (!row[0] || !row[1]) continue;
  for (const lang of ["en", "ja", "zh"]) {
    if (DICT[lang][row[0]] == null) DICT[lang][row[0]] = row[IDX[lang]];
  }
}
const TERMS_SORTED = { en: [], ja: [], zh: [] };
const MAXLEN = { en: 0, ja: 0, zh: 0 };
for (const lang of ["en", "ja", "zh"]) {
  TERMS_SORTED[lang] = Object.keys(DICT[lang]).sort((a, b) => b.length - a.length);
  MAXLEN[lang] = TERMS_SORTED[lang].reduce((m, t) => Math.max(m, t.length), 0);
}

/* 한국어 조사·어미 — 단어 뒤에 붙어 있으면 단어와 함께 처리한다("양자리의" → "Aries". */
const JOSA = ["으로서", "으로써", "에서는", "에게서", "이라고", "이라는", "이라는", "이라도", "이지만", "으로", "에서", "에게", "부터", "까지", "처럼", "보다", "이라", "라는", "이나", "든지", "이랑", "이야", "이고", "이며", "의", "이", "가", "은", "는", "을", "를", "에", "와", "과", "도", "만", "로", "께", "나", "든"].sort((a, b) => b.length - a.length);
const JOSA_SET = new Set(JOSA);
const JOSA_OUT = {
  en: { 의: " of", 와: " and", 과: " and", 도: " too", 만: " only" },
  ja: { 의: "の", 와: "と", 과: "と", 도: "も", 만: "だけ" },
  zh: { 의: "的", 와: "和", 과: "和", 도: "也", 만: "只" },
};
function josaText(j, lang) { const m = JOSA_OUT[lang] || JOSA_OUT.en; return m[j] || ""; }

function esc(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
/* '·'처럼 한글이 아닌 글자를 품은 복합 표기(연도 테마·태그)는 단어 경계로만 통째 치환한다.
   뒤에 조사가 붙어 있으면("직장·책임운이") 그 조사까지 함께 처리한다. */
const SPECIAL_RE = {};
for (const lang of ["en", "ja", "zh"]) {
  const mixed = TERMS_SORTED[lang].filter((t) => /[^\uAC00-\uD7A3]/.test(t));
  SPECIAL_RE[lang] = mixed.length
    ? new RegExp("(?<![\\uAC00-\\uD7A3])(" + mixed.map(esc).join("|") + ")([\\uAC00-\\uD7A3]*)", "g")
    : null;
}
function replaceSpecial(s, lang, fn) {
  if (!SPECIAL_RE[lang]) return s;
  return s.replace(SPECIAL_RE[lang], (m0, term, tail) => {
    if (tail && !JOSA_SET.has(tail)) return m0; // 단어 내부는 건드리지 않는다
    return fn(term, tail, m0);
  });
}

/* 한글 덩어리 하나를 사전으로 최대한 바꾼다. 사전에 없는 글자는 버린다.
   matched = 사전·조사로 설명된 글자 수(한국어 문장인지 판단할 때 쓴다). */
function translateRun(run, lang) {
  const dict = DICT[lang];
  const max = MAXLEN[lang];
  let out = "";
  let i = 0;
  let matched = 0;
  while (i < run.length) {
    let hit = null;
    for (let len = Math.min(max, run.length - i); len >= 1; len--) {
      const cand = run.slice(i, i + len);
      if (dict[cand] != null) { hit = cand; break; }
    }
    if (hit) {
      // 한 글자짜리 사전어(돈·운·양 …)는 그 글자가 낱말 전체일 때만 바꾼다.
      // ("태양에"의 '양'을 염소(Goat)로 바꾸는 식의 오역을 막는다)
      const rest = run.slice(i + hit.length);
      if (hit.length === 1 && i === 0 && rest && !JOSA_SET.has(rest)) { hit = null; }
    }
    if (hit) {
      const tr = dict[hit];
      if (tr) out += (out && lang === "en" && /[A-Za-z0-9]$/.test(out) && /^[A-Za-z0-9]/.test(tr) ? " " : "") + tr;
      matched += hit.length;
      i += hit.length;
      continue;
    }
    let jo = null;
    for (const j of JOSA) if (run.startsWith(j, i)) { jo = j; break; }
    if (jo) { out += josaText(jo, lang); matched += jo.length; i += jo.length; continue; }
    i++; // 모르는 글자
  }
  return { text: out, matched };
}

/* 한 문장에서 '사전으로 설명되지 않는 한글'의 비율 — 외국어 글에 통째로 섞인 한국어 문장 판별용.
   별자리·십신처럼 사전에 있는 단어만 섞인 문장은 이 값이 낮아 살아남는다. */
function unknownHangul(seg, lang) {
  const dict = DICT[lang] || DICT.en;
  let s = String(seg);
  s = replaceSpecial(s, lang, (term, tail, m0) => "\u0000".repeat(m0.length));
  let total = 0, known = 0;
  for (const run of s.match(HANGUL_BLOCK) || []) {
    total += run.length;
    known += translateRun(run, lang).matched;
  }
  if (!total) return 0;
  return total - known;
}

/* 한 문자열의 한글을 요청 언어로 바꾼다(문장 삭제는 하지 않는다 — 값 현지화용). */
function localizeValueString(v, lang) {
  if (!isForeign(lang)) return v;
  const dict = DICT[lang] || DICT.en;
  if (dict[v] != null) return dict[v];
  if (/^[\uAC00-\uD7A3]{2}$/.test(v) && STEM_H[v[0]] && BRANCH_H[v[1]]) return STEM_H[v[0]] + BRANCH_H[v[1]]; // 60갑자
  let s = String(v);
  s = replaceSpecial(s, lang, (term, tail) => (dict[term] || term) + (tail ? josaText(tail, lang) : ""));
  s = s.replace(HANGUL_BLOCK, (run) => translateRun(run, lang).text);
  if (lang === "en") s = s.replace(/([A-Za-z0-9])\s*\(/g, "$1 ("); // "Canopy(year)" → "Canopy (year)"
  return tidyText(s).trim();
}

/* ── chart 전체 현지화 ────────────────────────────────────────────
   opt.keepKeys: 그 키의 값은 건드리지 않는다(사용자 한국 이름 등 의도된 고유명사). 키 이름은 번역한다. */
export function localizeChart(chart, lang, opt) {
  if (!chart || !isForeign(lang)) return chart;
  try { return localizeChartUnsafe(chart, lang, opt); } catch (_) { return chart; } // 현지화 실패해도 리포트는 나가야 한다
}
function localizeChartUnsafe(chart, lang, opt) {
  const keep = new Set((opt && opt.keepKeys) || ["이름"]);
  const dict = DICT[lang] || DICT.en;
  const walk = (node) => {
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") {
      const o = {};
      for (const k of Object.keys(node)) {
        const nk = dict[k] || (hasHangul(k) ? localizeValueString(k, lang) : k) || k;
        o[nk] = keep.has(k) ? node[k] : walk(node[k]);
      }
      return o;
    }
    if (typeof node === "string") return localizeValueString(node, lang);
    return node;
  };
  const out = walk(chart);
  // 일간 "戊무(土·陽)" → "戊 (Earth · Yang)" 처럼 읽히게 다듬는다
  if (typeof out.dayMaster === "string" && typeof chart["일간"] === "string") {
    const pretty = formatDayMaster(chart["일간"], lang);
    if (pretty) out.dayMaster = pretty;
  }
  return out;
}

function formatDayMaster(ko, lang) {
  const m = /^([^\uAC00-\uD7A3]*)([\uAC00-\uD7A3]+)\s*[\(（]([^·)）]+)·([^)）]+)[\)）]$/.exec(String(ko || ""));
  if (!m) return null;
  const stemHanja = m[1] || STEM_H[m[2]] || m[2];
  const el = (m[3] || "").trim();
  const yy = (m[4] || "").trim();
  const elW = (EL_WORD[lang] || EL_WORD.en)[el] || el;
  const yyW = (YY[yy] || { en: yy, ja: yy, zh: yy })[lang] || yy;
  return `${stemHanja} (${elW} · ${yyW})`;
}

/* ── 후처리: 외국어 본문에 남은 한글을 걷어낸다 ─────────────────── */

// 한 문장이 '한국어 문장'인지 — 사전으로 설명되지 않는 한글이 절반을 넘으면 그 문장은 버린다
function mostlyHangul(seg, lang) {
  const unknown = unknownHangul(seg, lang);
  if (unknown < 4) return false;
  const letters = (seg.match(/[\p{L}]/gu) || []).length;
  return unknown / Math.max(letters, 1) >= 0.5;
}

function tidyText(t, opt) {
  let s = String(t);
  s = s.replace(/[ \t]{2,}/g, " ");
  s = s.replace(/[ \t]+([,.;:!?、。，．：！？])/g, "$1");
  s = s.replace(/([(\[{（［【])[ \t]+/g, "$1");
  s = s.replace(/[ \t]+([)\]})）］】])/g, "$1");
  s = s.replace(/\(\s*\)|（\s*）|\[\s*\]|［\s*］/g, "");
  // 사전 치환 뒤 문장 끝에 남는 구분자, 구분자만 있는 빈 줄
  s = s.replace(/[ \t]*[·•][ \t]*(?=[,.;:!?、。，．：！？]|$)/gm, "");
  s = s.replace(/([,;、])\s*[·•]/g, "$1");
  s = s.replace(/^[ \t]*[-*•][ \t]*$/gm, "");
  s = s.replace(/^[ \t]*[·•:：,，;；\-–—]+[ \t]*$/gm, "");
  if (!(opt && opt.partial)) {
    s = s.replace(/[ \t]+$/gm, "");
    s = s.replace(/\n{3,}/g, "\n\n");
  }
  return s;
}

/* 한 조각의 한글을 걷어낸다. opt.keep: 사용자 한국 이름(의도된 고유명사), opt.partial: 스트리밍 중간 조각 */
export function scrubForeignText(text, lang, opt) {
  if (!isForeign(lang)) return text == null ? "" : String(text);
  if (text == null) return "";
  try { return scrubUnsafe(String(text), lang, opt); } catch (_) { return String(text); } // 후처리 실패해도 본문은 나가야 한다
}
function scrubUnsafe(s0, lang, opt) {
  let s = String(s0);
  if (!hasHangul(s)) return s;

  // 0) 사용자 이름은 자리표시자로 보호(한국 이름 자체가 지워지지 않게)
  const keeps = ((opt && opt.keep) || []).filter((n) => typeof n === "string" && n.trim() && hasHangul(n));
  const slots = [];
  keeps.forEach((name, i) => {
    if (s.indexOf(name) >= 0) {
      const ph = "\u0000K" + i + "\u0000";
      s = s.split(name).join(ph);
      slots.push([ph, name]);
    }
  });

  // 1) 한글 괄호 병기("(신강)", "(정재)") 는 중복이므로 통째로 지운다 — 외국어 문장 흐름을 살린다
  s = s.replace(/[\(（]\s*[\uAC00-\uD7A3][^)）]{0,20}[\)）]/g, "");

  // 2) 한국어 문장(사전에 없는 한글이 절반 이상)은 그 문장을 버린다 — 외국어 본문 가운데 통째로 섞인 한국어
  if (hasHangul(s)) {
    s = s.split(/(?<=[.!?。！？…\n])/).map((seg) => (mostlyHangul(seg, lang) ? "" : seg)).join("");
  }

  // 3) 사전 치환 — 별자리·십신·띠·일상어 등은 해당 언어 표기로
  const dict = DICT[lang] || DICT.en;
  s = replaceSpecial(s, lang, (term, tail) => (dict[term] || term) + (tail ? josaText(tail, lang) : ""));
  s = s.replace(HANGUL_BLOCK, (run) => translateRun(run, lang).text);

  // 4) 최종 안전망 — 사전에 없는 한글이 남아 있으면 지운다
  if (hasHangul(s)) s = s.replace(HANGUL_BLOCK, "");

  s = tidyText(s, opt);

  // 5) 자리표시자 복원
  for (const [ph, name] of slots) s = s.split(ph).join(name);
  return s;
}

/* ── 스트리밍용: 문장이 끝난 곳까지만 확정해 내보낸다 ───────────────
   청크 경계가 한글 단어·문장 중간을 자르면 치환이 어긋나므로, 문장 끝에서만 확정한다. */
export function sentenceCut(s) {
  const str = String(s || "");
  let cut = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if ("。！？!?…\n".indexOf(c) >= 0) cut = i + 1;
    else if (c === "." && /[\s"'”’)\]]/.test(str[i + 1] || "")) cut = i + 1;
  }
  return cut;
}

export function makeScrubber(lang, opt) {
  if (!isForeign(lang)) return null;
  let acc = "";
  let sent = "";
  const delta = (scrubbed) => {
    if (scrubbed.startsWith(sent)) {
      const add = scrubbed.slice(sent.length);
      sent = scrubbed;
      return add;
    }
    // 접두가 어긋나는 예외(아주 드물다) — 이미 보낸 글자는 되돌릴 수 없으니 겹치는 만큼만 덧붙인다
    let i = 0;
    while (i < sent.length && i < scrubbed.length && sent[i] === scrubbed[i]) i++;
    const add = scrubbed.slice(Math.max(i, sent.length));
    if (add) sent += add;
    return add;
  };
  return {
    push(chunk) {
      acc += chunk;
      const cut = sentenceCut(acc);
      if (!cut) return "";
      const scrubbed = scrubForeignText(acc.slice(0, cut), lang, Object.assign({}, opt, { partial: true }));
      return delta(scrubbed);
    },
    end() {
      return delta(scrubForeignText(acc, lang, opt));
    },
  };
}

/* [명식] 라벨이 번역돼 있어도 프롬프트의 한국어 규칙이 가리키는 표를 찾을 수 있게 하는 안내문 */
export const LABEL_HINT = {
  en: "【Labels】 The [chart] labels are already translated. yearlyLuck = the year-by-year luck table, monthlyLuck = the month-by-month table, chartDetail = structure, favorable element, spirits, twelve stages and void, timingSignals = the rule engine's timing signals (grade, domains, advice), majorCycles = the 10-year cycles, dayMaster = the day stem.",
  ja: "【ラベル】 [命式]のラベルは日本語に訳してある。歳運(年別)=年ごとの運の表、月運(月別)=月ごとの表、命理=格局・用神・神煞・十二運星・空亡、解釈=規則エンジンの時期シグナル(等級・分野・助言)、大運=10年運、日干=日干。",
  zh: "【标签】 [命盘]的标签已译成中文。流年(按年)=逐年的运势表，流月(按月)=逐月的表，命理=格局·用神·神煞·十二长生·空亡，解读=规则引擎的时机信号(等级·领域·建议)，大运=十年运，日干=日干。",
};

export const __dict = DICT; // 테스트·디버그용
