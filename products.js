/* Wheny · 상품 선반(질문형 카테고리) + 가려진 미리보기 + 하단 고정 바 + 탭바(오늘의 운세·보관함)
   - index.html의 전역(LANG·concern·mode·picked·run·setMode·selectConcern·pick·computeSaju·sipsin·STEMS·BRANCHES·SESS_KEY·restoreSession)을 그대로 쓴다.
   - 계산 로직은 건드리지 않는다. 화면 장치만 추가.
   - 보관함·오늘의 운세는 로그인 없이 이 브라우저(localStorage)에 저장. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const L4=o=>(o&&(o[LANG]!=null?o[LANG]:(o.en!=null?o.en:o.ko)))||'';
const track=(e,m)=>{try{if(typeof trackEvent==='function')trackEvent(e,m||{});}catch(_){}};
const ls={get(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v);}catch(_){return d;}},
  set(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true;}catch(_){return false;}}};

/* ───────── 1) 상품(질문형 카테고리) ─────────
   {Y}=가려진 연도 {A}=가려진 나이 {M}=가려진 달 {X}=가려진 단어 {N}=가려진 점수 */
const PRODUCTS=[
 {id:'lifetime',concern:'all',mode:'solo',persona:'dosa',
  k:{ko:'평생사주',en:'Life Reading',ja:'生涯鑑定',zh:'一生命盘'},
  q:{ko:'내 인생의 전성기는\n언제일까?',en:'When does my life\nfinally take off?',ja:'人生のピークは\nいつ来る？',zh:'我的人生巅峰\n在何时？'},
  s:{ko:'평생 흐름을 한 장의 타이밍 지도로',en:'Your whole life on one timing map',ja:'一生の流れを、ひとつのタイミング地図に',zh:'把一生的走势画成一张时机地图'},
  three:{ko:[['인생 전성기','몇 살에 가장 크게 풀릴까'],['평생 재물','돈이 붙는 시기는 언제일까'],['조심할 해','큰 결정을 미뤄야 할 때']],
   en:[['Peak years','At what age things open up most'],['Lifetime wealth','When money tends to flow in'],['Years to pause','When to hold off on big decisions']],
   ja:[['人生のピーク','何歳ごろ大きく開けるか'],['生涯の金運','お金が集まりやすい時期'],['慎重にしたい年','大きな決断を待ちたいとき']],
   zh:[['人生巅峰','几岁时最顺'],['一生财运','钱财聚集的时期'],['谨慎之年','宜暂缓大决定的年份']]},
  lines:{ko:['일과 자리가 가장 크게 풀리는 해는 {Y}년이에요.','재물 흐름이 가장 좋은 시기는 {Y}~{Y}년이에요.','큰 결정을 미루고 숨을 고를 해는 {Y}년이에요.','다음 10년 대운은 {A}세에 바뀌어요.'],
   en:['Your career opens up most in {Y}.','Your strongest money window is {Y}–{Y}.','The year to pause on big decisions is {Y}.','Your next 10-year cycle begins at age {A}.'],
   ja:['仕事と立場がいちばん開けるのは{Y}年です。','金運の流れがいちばん良いのは{Y}〜{Y}年です。','大きな決断を待ちたい年は{Y}年です。','次の10年運（大運）は{A}歳で切り替わります。'],
   zh:['事业与地位最顺的一年是{Y}年。','财运最旺的时期是{Y}～{Y}年。','宜暂缓大决定的一年是{Y}年。','下一个十年大运从{A}岁开始。']}},
 {id:'love',concern:'love',mode:'solo',persona:'doryeong',
  k:{ko:'연애운',en:'Love',ja:'恋愛運',zh:'桃花运'},
  q:{ko:'다음 인연은\n언제 올까?',en:'When will I meet\nmy next person?',ja:'次の恋は\nいつ来る？',zh:'下一段缘分\n何时到来？'},
  s:{ko:'마음이 움직이는 해와 달까지',en:'Down to the year and month',ja:'心が動く年と月まで',zh:'精确到年与月'},
  three:{ko:[['인연 시기','마음이 움직이는 해와 달'],['끌리는 사람','내 사주가 찾는 상대'],['연애 패턴','자꾸 반복되는 이유']],
   en:[['Timing','The year and month your heart moves'],['Your type','Who your chart is drawn to'],['Patterns','Why the same story repeats']],
   ja:[['出会いの時期','心が動く年と月'],['惹かれる人','命式が求める相手'],['恋のクセ','同じことを繰り返す理由']],
   zh:[['缘分时机','心动的年与月'],['吸引你的人','命盘在寻找的对象'],['恋爱模式','为何总是重蹈覆辙']]},
  lines:{ko:['인연운이 가장 강하게 들어오는 해는 {Y}년이에요.','그해 {M}월 무렵 흐름이 가장 좋아요.','내 사주가 끌리는 사람은 {X} 기운을 가진 사람이에요.','지금 연애운의 흐름은 {X} 단계예요.'],
   en:['Your strongest year for love is {Y}.','The best month that year is around {M}.','Your chart is drawn to people with {X} energy.','Your love luck is now in its {X} phase.'],
   ja:['恋愛運がいちばん強く入るのは{Y}年です。','その年の{M}月ごろが特に良い流れです。','あなたの命式が惹かれるのは{X}の気を持つ人です。','いまの恋愛運は{X}の段階です。'],
   zh:['桃花最旺的一年是{Y}年。','那年{M}月前后走势最好。','你的命盘会被{X}气质的人吸引。','你现在的桃花运处在{X}阶段。']}},
 {id:'marriage',concern:'love',mode:'solo',persona:'wiro',
  k:{ko:'결혼운',en:'Marriage',ja:'結婚運',zh:'婚姻运'},
  q:{ko:'나와 오래 갈 사람,\n언제 만날까?',en:'When will I meet\nthe one who stays?',ja:'ずっと一緒にいる人と\nいつ出会える？',zh:'能走一辈子的人\n何时遇见？'},
  s:{ko:'혼인 기운이 들어오는 해를 짚어요',en:'The years marriage energy arrives',ja:'結婚の気が入る年を読み解きます',zh:'找出婚姻之气到来的年份'},
  three:{ko:[['결혼 시기','혼인 기운이 들어오는 해'],['배우자','오래 갈 사람의 성향'],['준비','그때까지 해 둘 것']],
   en:[['Timing','The years marriage energy arrives'],['Partner','What a lasting partner is like'],['Prep','What to do until then']],
   ja:[['結婚の時期','結婚の気が入る年'],['パートナー','長く続く相手の傾向'],['準備','それまでにしておくこと']],
   zh:[['结婚时机','婚姻之气到来的年份'],['伴侣','长久伴侣的性格'],['准备','在那之前该做的事']]},
  lines:{ko:['결혼 인연이 가장 크게 들어오는 해는 {Y}년({A}세 무렵)이에요.','두 번째로 좋은 시기는 {Y}년이에요.','오래 갈 사람은 {X} 성향일 가능성이 커요.'],
   en:['Your strongest marriage year is {Y} (around age {A}).','Your second-best window is {Y}.','A lasting partner is likely to be {X}.'],
   ja:['結婚のご縁がいちばん大きく入るのは{Y}年（{A}歳ごろ）です。','次に良い時期は{Y}年です。','長く続く相手は{X}タイプの可能性が高いです。'],
   zh:['婚姻缘分最旺的一年是{Y}年（{A}岁前后）。','次佳时机是{Y}年。','能长久的人很可能是{X}型。']}},
 {id:'money',concern:'money',mode:'solo',persona:'coach',
  k:{ko:'재물운',en:'Wealth',ja:'金運',zh:'财运'},
  q:{ko:'나는 언제,\n어떻게 돈을 모을까?',en:'When and how\nwill I build wealth?',ja:'お金が貯まるのは\nいつ、どうやって？',zh:'我何时、\n如何积累财富？'},
  s:{ko:'돈이 붙는 해와 새는 해',en:'Years money sticks, years it leaks',ja:'お金が集まる年、漏れる年',zh:'聚财之年与漏财之年'},
  three:{ko:[['재물 시기','돈이 붙는 해'],['돈 버는 방식','내 사주에 맞는 방식'],['새는 돈','지켜야 할 해']],
   en:[['Timing','The years money sticks'],['Your way','How your chart earns best'],['Leaks','Years to protect what you have']],
   ja:[['金運の時期','お金が集まる年'],['稼ぎ方','命式に合ったやり方'],['出ていくお金','守りたい年']],
   zh:[['财运时机','聚财的年份'],['赚钱方式','适合命盘的方式'],['漏财','需要守财的年份']]},
  lines:{ko:['재물 흐름이 가장 좋은 시기는 {Y}~{Y}년이에요.','내 사주에 맞는 돈 버는 방식은 {X}이에요.','지출을 줄이고 지켜야 할 해는 {Y}년이에요.'],
   en:['Your best money window is {Y}–{Y}.','The way your chart earns best is {X}.','The year to cut back and protect savings is {Y}.'],
   ja:['金運の流れがいちばん良いのは{Y}〜{Y}年です。','あなたの命式に合う稼ぎ方は{X}です。','出費を抑えて守りたい年は{Y}年です。'],
   zh:['财运最旺的时期是{Y}～{Y}年。','适合你命盘的赚钱方式是{X}。','需要节流守财的一年是{Y}年。']}},
 {id:'career',concern:'job',mode:'solo',persona:'dokseol',
  k:{ko:'직장·이직운',en:'Career',ja:'仕事運',zh:'事业运'},
  q:{ko:'이직,\n지금 해도 될까?',en:'Should I change\njobs now?',ja:'転職、\n今していい？',zh:'现在\n该跳槽吗？'},
  s:{ko:'옮길 때와 버틸 때를 짚어요',en:'When to move, when to stay',ja:'動くときと、待つとき',zh:'何时该动，何时该守'},
  three:{ko:[['이직 타이밍','옮기기 좋은 해와 달'],['맞는 일','실력이 사는 환경'],['버틸 때','움직이면 손해 보는 해']],
   en:[['Timing','The year and month to move'],['Your fit','Where your skills shine'],['Stay put','Years when moving costs you']],
   ja:[['転職の時期','動きやすい年と月'],['向いている仕事','実力が生きる環境'],['待つとき','動くと損をしやすい年']],
   zh:[['跳槽时机','适合变动的年与月'],['适合的工作','能发挥实力的环境'],['该守的时候','变动会吃亏的年份']]},
  lines:{ko:['자리를 옮기기 좋은 해는 {Y}년이에요.','그해 {M}월 전후로 기회가 들어와요.','내 실력이 가장 사는 환경은 {X}이에요.','움직이지 말고 버텨야 할 해는 {Y}년이에요.'],
   en:['Your best year to change jobs is {Y}.','Opportunities arrive around {M} that year.','You do your best work in {X}.','The year to stay put is {Y}.'],
   ja:['動きやすい年は{Y}年です。','その年の{M}月前後にチャンスが入ります。','実力がいちばん生きるのは{X}な環境です。','動かずに待ちたい年は{Y}年です。'],
   zh:['适合换工作的一年是{Y}年。','那年{M}月前后机会到来。','最能发挥实力的环境是{X}。','应按兵不动的一年是{Y}年。']}},
 {id:'compat',concern:'love',mode:'compat',persona:'shin',
  k:{ko:'궁합',en:'Compatibility',ja:'相性',zh:'合婚'},
  q:{ko:'우리,\n서로의 인연일까?',en:'Are we meant\nfor each other?',ja:'私たち、\nご縁があるの？',zh:'我们\n是彼此的缘分吗？'},
  s:{ko:'두 사람의 사주를 함께 읽어요',en:'Two charts, read together',ja:'ふたりの命式を一緒に読みます',zh:'把两人的命盘一起读'},
  three:{ko:[['궁합 점수','두 사람의 케미'],['부딪히는 곳','자주 어긋나는 이유'],['함께할 시기','관계가 깊어지는 해']],
   en:[['Score','Your chemistry in one number'],['Friction','Why you clash where you do'],['Timing','The year things deepen']],
   ja:[['相性スコア','ふたりのケミ'],['すれ違い','ぶつかりやすい理由'],['ふたりの時期','関係が深まる年']],
   zh:[['合婚分数','两人的化学反应'],['摩擦点','常起冲突的原因'],['共同时机','关系加深的年份']]},
  lines:{ko:['두 사람의 궁합 점수는 {N}점이에요.','관계가 한 단계 깊어지는 해는 {Y}년이에요.','가장 자주 부딪히는 지점은 {X}이에요.'],
   en:['Your compatibility score is {N}.','The year your bond deepens is {Y}.','You clash most often over {X}.'],
   ja:['ふたりの相性スコアは{N}点です。','関係が一歩深まるのは{Y}年です。','いちばんぶつかりやすいのは{X}です。'],
   zh:['两人的合婚分数是{N}分。','关系更进一步的一年是{Y}年。','最常起冲突的地方是{X}。']}}
];
const P_BY={};PRODUCTS.forEach(p=>P_BY[p.id]=p);

const TXT={
 shelfK:{ko:'WHENY · 무엇이 궁금하세요',en:'WHENY · WHAT DO YOU WANT TO KNOW',ja:'WHENY · 何が知りたい？',zh:'WHENY · 你想知道什么'},
 shelfT:{ko:'가장 궁금한 ‘언제’를 골라 보세요',en:'Pick the “when” you want to know',ja:'いちばん知りたい「いつ」を選んで',zh:'选出你最想知道的“何时”'},
 see:{ko:'미리보기',en:'Preview',ja:'見てみる',zh:'预览'},
 threeT:{ko:'이 풀이에서 알 수 있는 세 가지',en:'Three things this reading answers',ja:'この鑑定でわかる3つのこと',zh:'这份解读回答的三件事'},
 linesT:{ko:'내 풀이엔 이렇게 적혀 있어요',en:'Your reading will say',ja:'あなたの鑑定にはこう書かれます',zh:'你的解读会这样写'},
 note:{ko:'가린 칸은 내 생년월일로 채워져요. 무료 미리보기로 먼저 확인하고, 미래 시기는 원할 때만 열면 돼요.',
  en:'The blurred parts fill in from your birth date. See the free preview first, and unlock future dates only if you want.',
  ja:'ぼかした部分は生年月日から埋まります。まず無料プレビューで確かめて、未来の時期は必要なときだけ開けます。',
  zh:'模糊的部分会根据你的生日自动填入。先看免费预览，未来的时机想看时再解锁。'},
 start:{ko:'생년월일 넣고 바로 보기',en:'Enter birth date',ja:'生年月日を入れて見る',zh:'输入生日立即查看'},
 barSub:{ko:'무료 미리보기 · 결제는 선택',en:'Free preview · pay only if you want',ja:'無料プレビュー · 支払いは任意',zh:'免费预览 · 付费可选'},
 barDefault:{ko:'Wheny 사주',en:'Wheny reading',ja:'Wheny 鑑定',zh:'Wheny 解读'},
 barBtn:{ko:'내 풀이 미리보기',en:'Preview my reading',ja:'鑑定をプレビュー',zh:'预览我的解读'},
 needForm:{ko:'생년월일과 성별을 먼저 골라 주세요',en:'Pick your birth date and gender first',ja:'先に生年月日と性別を選んでください',zh:'请先选择生日和性别'},
 tabHome:{ko:'홈',en:'Home',ja:'ホーム',zh:'首页'},
 tabToday:{ko:'오늘의 운세',en:'Today',ja:'今日の運勢',zh:'今日运势'},
 tabLib:{ko:'보관함',en:'Saved',ja:'保存',zh:'收藏'},
 close:{ko:'닫기',en:'Close',ja:'閉じる',zh:'关闭'}
};
const T=k=>L4(TXT[k]);

function blurLine(s,seed){
  let i=0;const r=()=>{i++;return (seed*7+i*13)%10;};
  return esc(s)
    .replace(/\{Y\}/g,()=>`20<span class="wx-b">${2+r()%2}${r()}</span>`)
    .replace(/\{A\}/g,()=>`<span class="wx-b">${3+r()%3}${r()}</span>`)
    .replace(/\{M\}/g,()=>LANG==='en'?`<span class="wx-b">Mar</span>`:`<span class="wx-b">${1+r()}</span>`)
    .replace(/\{N\}/g,()=>`<span class="wx-b">8${r()}</span>`)
    .replace(/\{X\}/g,()=>`<span class="wx-b wx-bw">${LANG==='en'?'xxxxxxx':'○○○○'}</span>`);
}
function esc(s){return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
const nl=s=>esc(s).replace(/\n/g,'<br>');

/* ───────── CSS ───────── */
const css=`
.wx-shelf{margin:22px 0 18px}
.wx-shk{font-size:10.5px;letter-spacing:2.6px;color:var(--gold);font-weight:700;text-transform:uppercase;margin:0 2px 6px}
.wx-sht{font-family:"Noto Serif KR",serif;font-size:21px;font-weight:700;margin:0 2px 14px;color:var(--paper);letter-spacing:-.01em}
.wx-railw{position:relative}
.wx-arr{display:none;position:absolute;top:42%;z-index:3;width:40px;height:40px;border-radius:50%;border:1px solid rgba(201,169,97,.45);background:rgba(10,10,13,.78);color:var(--gold2);font-size:20px;cursor:pointer;line-height:1}
.wx-arr.l{left:-8px}.wx-arr.r{right:-8px}
@media(hover:hover) and (pointer:fine){.wx-arr{display:block}}
.wx-rail{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x mandatory;padding:2px 2px 10px;margin:0 -20px;padding-left:20px;padding-right:20px;scrollbar-width:none;-webkit-overflow-scrolling:touch}
.wx-rail::-webkit-scrollbar{display:none}
.wx-card{position:relative;flex:0 0 62%;max-width:250px;aspect-ratio:9/14;border-radius:18px;overflow:hidden;scroll-snap-align:start;cursor:pointer;
  border:1px solid rgba(201,169,97,.28);background:#111;box-shadow:0 18px 40px -26px rgba(0,0,0,.9);transition:transform .25s,border-color .25s;padding:0;font:inherit;color:inherit;text-align:left}
.wx-card:hover{transform:translateY(-2px);border-color:rgba(231,211,161,.6)}
.wx-card.on{border-color:var(--gold2);box-shadow:0 0 0 1px var(--gold2),0 18px 40px -20px rgba(201,169,97,.45)}
.wx-card video,.wx-card img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 22%}
.wx-card::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(10,10,13,0) 38%,rgba(10,10,13,.72) 66%,rgba(10,10,13,.96) 100%)}
.wx-ct{position:absolute;left:14px;right:14px;bottom:14px;z-index:2}
.wx-ck{display:block;font-size:11px;font-weight:700;color:var(--gold2);letter-spacing:.4px;margin-bottom:6px}
.wx-cq{display:block;font-family:"Noto Serif KR",serif;font-size:19px;line-height:1.3;font-weight:700;color:#fff;letter-spacing:-.01em}
.wx-cs{display:block;font-size:11.5px;color:#cfc6b2;margin-top:6px;line-height:1.45}
.wx-cgo{position:absolute;top:12px;right:12px;z-index:2;font-size:11px;font-weight:700;color:#0a0a0d;background:linear-gradient(180deg,var(--gold2),var(--gold));border-radius:999px;padding:4px 10px}
.wx-pv{margin:4px 0 18px;padding:22px 20px 20px;border-radius:20px;background:linear-gradient(180deg,#17161d,#101015);border:1px solid rgba(201,169,97,.24);animation:wxIn .35s ease}
@keyframes wxIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.wx-pvk{font-size:11.5px;color:var(--gold);font-weight:700;letter-spacing:.6px}
.wx-pvq{font-family:"Noto Serif KR",serif;font-size:26px;line-height:1.28;font-weight:700;margin:6px 0 16px;letter-spacing:-.015em}
.wx-box{border:1px solid rgba(201,169,97,.22);border-radius:14px;padding:14px 16px;margin-top:10px;background:rgba(201,169,97,.035)}
.wx-boxt{font-size:13.5px;font-weight:800;color:var(--gold2);margin-bottom:8px}
.wx-three li,.wx-lines li{margin:5px 0;font-size:14px;line-height:1.6;color:var(--paper)}
.wx-three{list-style:none;padding:0;margin:0}.wx-three b{color:var(--gold2);font-weight:700}
.wx-lines{margin:0;padding-left:20px}.wx-lines li::marker{color:var(--gold);font-weight:700}
.wx-b{display:inline-block;filter:blur(4.5px);background:rgba(231,211,161,.18);border-radius:4px;padding:0 2px;font-weight:800;color:var(--gold2);user-select:none}
.wx-bw{min-width:3.2em}
.wx-note{font-size:12px;color:var(--dim);margin:10px 2px 0;line-height:1.6}
.wx-start{display:block;width:100%;margin-top:14px;border:0;border-radius:14px;padding:14px;font:inherit;font-weight:800;font-size:15px;color:#0a0a0d;cursor:pointer;background:linear-gradient(180deg,var(--gold2),var(--gold))}
#form.wx-flash{animation:wxFlash 1.4s ease 1}
@keyframes wxFlash{0%,100%{box-shadow:none}30%{box-shadow:0 0 0 2px var(--gold2),0 0 40px -6px rgba(231,211,161,.5)}}
body.wx-has-bar{padding-bottom:calc(132px + env(safe-area-inset-bottom))}
body.wx-has-bar.wx-nobar{padding-bottom:calc(70px + env(safe-area-inset-bottom))}
.wx-bar{position:fixed;left:0;right:0;bottom:calc(58px + env(safe-area-inset-bottom));z-index:900;display:flex;justify-content:center;pointer-events:none;transition:transform .3s,opacity .3s}
.wx-nobar .wx-bar{transform:translateY(30px);opacity:0}
.wx-bari{pointer-events:auto;width:min(600px,100%);margin:0 10px;display:flex;align-items:center;gap:12px;padding:10px 10px 10px 16px;border-radius:16px;
  background:rgba(21,21,28,.94);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(201,169,97,.3);box-shadow:0 14px 34px -12px rgba(0,0,0,.8)}
.wx-bart{flex:1;min-width:0}.wx-bart b{display:block;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wx-bart span{display:block;font-size:11.5px;color:var(--dim)}
.wx-barb{flex:none;border:0;border-radius:12px;padding:12px 16px;font:inherit;font-weight:800;font-size:14px;color:#0a0a0d;cursor:pointer;background:linear-gradient(180deg,var(--gold2),var(--gold));min-height:44px}
.wx-tabs{position:fixed;left:0;right:0;bottom:0;z-index:901;display:flex;justify-content:center;background:rgba(10,10,13,.96);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border-top:1px solid rgba(201,169,97,.16);padding-bottom:env(safe-area-inset-bottom)}
.wx-tabsi{display:flex;width:min(600px,100%)}
.wx-tab{flex:1;background:none;border:0;color:var(--dim);font:inherit;font-size:11px;font-weight:700;padding:8px 0 9px;display:flex;flex-direction:column;align-items:center;gap:3px;cursor:pointer;min-height:56px;position:relative}
.wx-tab svg{width:21px;height:21px}
.wx-tab.on{color:var(--gold2)}
.wx-dot{position:absolute;top:7px;left:calc(50% + 8px);width:7px;height:7px;border-radius:50%;background:#e0483c}
.flash{bottom:calc(140px + env(safe-area-inset-bottom))!important}
.wx-sheet{position:fixed;inset:0;z-index:1000;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.6);animation:wxFade .2s}
@keyframes wxFade{from{opacity:0}to{opacity:1}}
.wx-shi{width:min(600px,100%);max-height:88vh;overflow:auto;background:var(--ink2,#101015);border:1px solid rgba(201,169,97,.25);border-bottom:0;border-radius:22px 22px 0 0;padding:20px 20px calc(24px + env(safe-area-inset-bottom));animation:wxUp .28s ease}
@keyframes wxUp{from{transform:translateY(40px)}to{transform:none}}
.wx-shh{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}
.wx-shh b{font-family:"Noto Serif KR",serif;font-size:20px}
.wx-x{background:none;border:1px solid var(--line);color:var(--paperdim);border-radius:10px;padding:6px 12px;font:inherit;font-size:12.5px;cursor:pointer;min-height:36px}
.wx-today{border-radius:18px;padding:20px;background:radial-gradient(120% 90% at 85% 0%,rgba(201,169,97,.18),transparent 60%),linear-gradient(180deg,#18171f,#111116);border:1px solid rgba(201,169,97,.25)}
.wx-tdate{font-size:12px;color:var(--gold);font-weight:700;letter-spacing:.5px}
.wx-thead{font-family:"Noto Serif KR",serif;font-size:24px;font-weight:700;line-height:1.3;margin:8px 0 6px}
.wx-tadv{font-size:14.5px;color:var(--paper);line-height:1.65}
.wx-ttw{font-size:13.5px;color:var(--paperdim);margin-top:8px;line-height:1.6}
.wx-stars{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:16px}
.wx-st{background:rgba(255,255,255,.03);border:1px solid var(--line);border-radius:12px;padding:10px 12px;font-size:12.5px;color:var(--paperdim)}
.wx-st i{font-style:normal;color:var(--gold2);letter-spacing:1px;display:block;font-size:14px;margin-top:2px}
.wx-lucky{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
.wx-lucky span{flex:1;min-width:90px;text-align:center;font-size:12px;color:var(--paperdim);border:1px dashed rgba(201,169,97,.3);border-radius:10px;padding:8px 6px}
.wx-lucky b{display:block;color:var(--paper);font-size:14px;margin-top:2px}
.wx-streak{text-align:center;font-size:12px;color:var(--gold);margin-top:12px}
.wx-ask label{display:block;font-size:13px;color:var(--paperdim);margin:4px 0 6px}
.wx-ask .drow{display:flex;gap:6px}
.wx-ask select{flex:1;min-width:0;background:var(--card);color:var(--paper);border:1px solid var(--line);border-radius:10px;padding:11px 8px;font:inherit;font-size:14px}
.wx-lib{list-style:none;margin:0;padding:0}
.wx-li{display:flex;align-items:center;gap:12px;padding:12px;border:1px solid var(--line);border-radius:14px;margin-bottom:8px;background:rgba(255,255,255,.02)}
.wx-li .ava{width:44px;height:44px;border-radius:50%;overflow:hidden;flex:none;border:1px solid rgba(201,169,97,.35)}
.wx-li .ava img,.wx-li .ava svg{width:100%;height:100%;object-fit:cover;display:block}
.wx-lit{flex:1;min-width:0}.wx-lit b{display:block;font-size:14.5px}.wx-lit span{font-size:12px;color:var(--dim)}
.wx-lio{border:0;border-radius:10px;padding:9px 12px;font:inherit;font-size:13px;font-weight:800;color:#0a0a0d;background:linear-gradient(180deg,var(--gold2),var(--gold));cursor:pointer;min-height:40px}
.wx-lid{background:none;border:0;color:var(--dim);font-size:15px;cursor:pointer;padding:8px;min-width:36px;min-height:40px}
.wx-empty{text-align:center;color:var(--paperdim);font-size:14px;line-height:1.7;padding:26px 8px}
.wx-fine{font-size:11.5px;color:var(--dim);text-align:center;margin-top:12px;line-height:1.6}
@media(max-width:380px){.wx-card{flex-basis:70%}.wx-pvq{font-size:23px}.wx-barb{padding:12px 12px;font-size:13px}}
@media(prefers-reduced-motion:reduce){.wx-card video{display:none}}
`;

/* ───────── 2) 선반 + 미리보기 ───────── */
let cur=null;
function coverHTML(p){
  return `<img src="cover/${p.id}-poster.jpg" alt="" loading="lazy">`+
    `<video muted loop playsinline preload="none" poster="cover/${p.id}-poster.jpg" data-src="cover/${p.id}.mp4" aria-hidden="true"></video>`;
}
function renderShelf(){
  let sh=$('wxShelf');
  const form=$('form');if(!form)return;
  if(!sh){sh=document.createElement('section');sh.id='wxShelf';sh.className='wx-shelf';form.parentNode.insertBefore(sh,form.nextSibling);} // 입력폼을 첫 화면에, 상품 선반은 폼 아래
  sh.innerHTML=`<div class="wx-shk">${esc(T('shelfK'))}</div><div class="wx-sht">${esc(T('shelfT'))}</div>`+
   `<div class="wx-railw"><button type="button" class="wx-arr l" aria-label="Previous" onclick="this.parentNode.querySelector('.wx-rail').scrollBy({left:-260,behavior:'smooth'})">‹</button><button type="button" class="wx-arr r" aria-label="Next" onclick="this.parentNode.querySelector('.wx-rail').scrollBy({left:260,behavior:'smooth'})">›</button><div class="wx-rail" role="list">`+PRODUCTS.map(p=>
    `<button type="button" role="listitem" class="wx-card${cur===p.id?' on':''}" data-p="${p.id}" onclick="WX.open('${p.id}')" aria-label="${esc(L4(p.k))}: ${esc(L4(p.q).replace(/\n/g,' '))}">`+
     coverHTML(p)+`<span class="wx-cgo">${esc(T('see'))} ↗</span>`+
     `<span class="wx-ct"><span class="wx-ck">${esc(L4(p.k))}</span><span class="wx-cq">${nl(L4(p.q))}</span><span class="wx-cs">${esc(L4(p.s))}</span></span></button>`).join('')+`</div></div>`;
  watchVideos(sh);
  if(cur)renderPreview(cur,false);
}
let io=null;
function watchVideos(root){
  if(!('IntersectionObserver' in window))return;
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  if(!io)io=new IntersectionObserver(es=>es.forEach(e=>{const v=e.target;
    if(e.isIntersecting&&e.intersectionRatio>.55){if(!v.src)v.src=v.dataset.src;const pr=v.play();if(pr&&pr.catch)pr.catch(()=>{});}
    else{try{v.pause();}catch(_){}}}),{threshold:[0,.55,1]});
  root.querySelectorAll('video').forEach(v=>io.observe(v));
}
function renderPreview(id,scroll){
  const p=P_BY[id];if(!p)return;
  let pv=$('wxPv');const form=$('form');
  if(!pv){pv=document.createElement('section');pv.id='wxPv';pv.className='wx-pv';form.parentNode.insertBefore(pv,form);}
  const three=L4(p.three)||[],lines=L4(p.lines)||[];
  pv.innerHTML=`<div class="wx-pvk">${esc(L4(p.k))}</div><div class="wx-pvq">${nl(L4(p.q))}</div>`+
   `<div class="wx-box"><div class="wx-boxt">${esc(T('threeT'))}</div><ul class="wx-three">${three.map(x=>`<li><b>${esc(x[0])}</b> · ${esc(x[1])}</li>`).join('')}</ul></div>`+
   `<div class="wx-box"><div class="wx-boxt">${esc(T('linesT'))}</div><ol class="wx-lines">${lines.map((l,i)=>`<li>${blurLine(l,i+id.length)}</li>`).join('')}</ol></div>`+
   `<p class="wx-note">${esc(T('note'))}</p>`+
   `<button type="button" class="wx-start" onclick="WX.toForm()">${esc(T('start'))} ↓</button>`;
  if(scroll)pv.scrollIntoView({behavior:'smooth',block:'start'});
}
function open(id){
  const p=P_BY[id];if(!p)return;cur=id;
  try{if(typeof setMode==='function')setMode(p.mode);}catch(_){}
  try{if(typeof selectConcern==='function')selectConcern(p.concern);}catch(_){}
  try{if(typeof pick==='function'&&TEACHERS[p.persona])pick(p.persona);}catch(_){}
  document.querySelectorAll('.wx-card').forEach(c=>c.classList.toggle('on',c.dataset.p===id));
  renderPreview(id,true);renderBar();
  ls.set('wx_last_product',id);
  track('product_open',{product:id});
}
function toForm(){
  const f=$('form');if(!f)return;
  f.scrollIntoView({behavior:'smooth',block:'start'});
  f.classList.remove('wx-flash');void f.offsetWidth;f.classList.add('wx-flash');
  setTimeout(()=>{const y=$('dY');if(y&&!$('date').value)try{y.focus({preventScroll:true});}catch(_){}},500);
}

/* ───────── 3) 하단 고정 바 + 탭바 ───────── */
const ICO={
 home:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 10.5 12 4l8 6.5V20H4z"/><path d="M9.5 20v-5.5h5V20"/></svg>',
 today:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M16.5 4.5a8 8 0 1 0 3 11.3A6.5 6.5 0 0 1 16.5 4.5z"/><path d="M18 3.5v3M16.5 5h3"/></svg>',
 lib:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M9.5 13h5"/></svg>'
};
function renderBar(){
  let bar=$('wxBar');
  if(!bar){bar=document.createElement('div');bar.id='wxBar';bar.className='wx-bar';document.body.appendChild(bar);}
  const p=cur?P_BY[cur]:null;
  bar.innerHTML=`<div class="wx-bari"><div class="wx-bart"><b>${esc(p?L4(p.k)+' · '+L4(p.q).replace(/\n/g,' '):T('barDefault'))}</b><span>${esc(T('barSub'))}</span></div>`+
    `<button type="button" class="wx-barb" onclick="WX.go()">${esc(T('barBtn'))} ↗</button></div>`;
  let tb=$('wxTabs');
  if(!tb){tb=document.createElement('nav');tb.id='wxTabs';tb.className='wx-tabs';tb.setAttribute('aria-label','Wheny');document.body.appendChild(tb);}
  const seen=ls.get('wx_today_seen','')===todayKey();
  tb.innerHTML=`<div class="wx-tabsi">`+
   `<button type="button" class="wx-tab on" onclick="WX.home()">${ICO.home}<span>${esc(T('tabHome'))}</span></button>`+
   `<button type="button" class="wx-tab" onclick="WX.today()">${ICO.today}<span>${esc(T('tabToday'))}</span>${seen?'':'<i class="wx-dot" aria-hidden="true"></i>'}</button>`+
   `<button type="button" class="wx-tab" onclick="WX.lib()">${ICO.lib}<span>${esc(T('tabLib'))} ${libList().length?`<small>${libList().length}</small>`:''}</span></button></div>`;
  document.body.classList.add('wx-has-bar');
}
function go(){
  const dv=($('date')||{}).value,g=($('gender')||{}).value;
  if(!dv||!g){if(typeof toastMsg==='function')toastMsg(T('needForm'));else flash(T('needForm'));toForm();return;}
  if(typeof mode!=='undefined'&&mode==='compat'&&(!($('pdate')||{}).value||!($('pgender')||{}).value)){flash(T('needForm'));toForm();return;}
  track('cta_bar_click',{product:cur||'none'});
  run();
}
function flash(msg){const d=document.createElement('div');d.className='flash';d.textContent=msg;document.body.appendChild(d);setTimeout(()=>d.remove(),2200);}
// 결과가 화면에 보이면 바를 숨긴다(채팅 입력·결과를 가리지 않게)
function watchResult(){
  const r=$('result');if(!r||!('IntersectionObserver' in window))return;
  const ob=new IntersectionObserver(es=>{const e=es[0];
    document.body.classList.toggle('wx-nobar',!!(e.isIntersecting&&r.innerHTML.trim()));},{threshold:0});
  ob.observe(r);
  new MutationObserver(()=>{if(!r.innerHTML.trim())document.body.classList.remove('wx-nobar');}).observe(r,{childList:true});
}

/* ───────── 4) 오늘의 운세(매일 무료) ───────── */
const SS_KEYS=['비견','겁재','식신','상관','편재','정재','편관','정관','편인','정인'];
const DAILY={
 비견:{st:[3,3,2,3],ko:['내 편이 늘어나는 날','혼자 끌어안지 말고, 같이 하자고 먼저 말해 보세요.'],en:['A day your allies show up','Don’t carry it alone — ask someone to join you.'],ja:['味方が増える日','ひとりで抱えずに、一緒にやろうと声をかけてみて。'],zh:['同伴增多的一天','别一个人扛，主动邀人一起做。']},
 겁재:{st:[2,2,1,3],ko:['경쟁이 붙는 날','돈 거래와 보증은 오늘 하루만 미뤄 두세요.'],en:['A competitive day','Hold off on lending money or co-signing today.'],ja:['競争が生まれる日','お金の貸し借りや保証は、今日だけは見送って。'],zh:['竞争激烈的一天','今天先别借钱或做担保。']},
 식신:{st:[4,4,3,3],ko:['여유와 재능이 빛나는 날','맛있는 걸 먹고, 미뤄 둔 하고 싶은 일을 시작하기 좋아요.'],en:['A day your talent shines','Eat something good and start the thing you’ve been putting off.'],ja:['ゆとりと才能が光る日','美味しいものを食べて、やりたかったことを始めるのに◎'],zh:['才华闪耀的一天','吃点好的，开始一直想做的事。']},
 상관:{st:[3,3,3,2],ko:['말이 무기가 되는 날','할 말은 하되, 윗사람 앞에서는 한 템포 쉬고 말하세요.'],en:['Your words carry weight today','Speak up — but pause a beat before talking to a boss.'],ja:['言葉が武器になる日','言うべきことは言って。ただ目上の人の前ではひと呼吸おいて。'],zh:['言辞有力的一天','该说就说，但在上司面前先缓一拍。']},
 편재:{st:[4,4,5,3],ko:['뜻밖의 기회가 오는 날','들어온 제안은 바로 거절하지 말고 메모해 두세요.'],en:['An unexpected chance arrives','Don’t turn offers down on the spot — write them down.'],ja:['思わぬチャンスが来る日','届いた誘いはすぐ断らずにメモしておいて。'],zh:['意外机会降临的一天','收到的邀约别急着拒绝，先记下来。']},
 정재:{st:[4,3,4,4],ko:['차곡차곡 쌓이는 날','미뤄 둔 정산이나 가계부 정리에 좋은 날이에요.'],en:['A steady, building day','Good for sorting bills and budgets you’ve delayed.'],ja:['こつこつ積み上がる日','後回しにしていた精算や家計簿の整理に◎'],zh:['稳步积累的一天','适合整理拖延的账目和预算。']},
 편관:{st:[2,2,2,3],ko:['압박 속에 실력이 드러나는 날','무리한 일정은 덜고, 한 가지에만 집중하세요.'],en:['Pressure reveals your strength','Trim your schedule and focus on one thing.'],ja:['プレッシャーの中で実力が出る日','予定を詰めすぎず、ひとつに集中して。'],zh:['压力中显实力的一天','减少行程，专注一件事。']},
 정관:{st:[4,4,3,5],ko:['인정받는 날','약속과 마감을 지키면 평가가 올라가요.'],en:['A day you get recognized','Keep promises and deadlines — it gets noticed.'],ja:['認められる日','約束と締め切りを守ると評価が上がります。'],zh:['获得认可的一天','守约守时，评价自然提升。']},
 편인:{st:[3,2,2,3],ko:['직감이 예리한 날','혼자 생각할 시간을 꼭 챙기세요.'],en:['Your intuition is sharp','Make sure to get some time alone to think.'],ja:['直感が冴える日','ひとりで考える時間をしっかり取って。'],zh:['直觉敏锐的一天','一定要留点独处思考的时间。']},
 정인:{st:[4,3,3,4],ko:['도움이 들어오는 날','배우거나 조언을 구하면 답이 빨리 와요.'],en:['Help comes your way','Ask for advice or learn something — answers come fast.'],ja:['助けが入る日','学んだり相談したりすると、答えが早く見つかります。'],zh:['贵人相助的一天','去学习或请教，答案会很快出现。']}
};
const TW={he:{ko:'사람과 손을 잡을수록 일이 잘 풀리는 날이에요.',en:'Teaming up makes things go smoother today.',ja:'人と手を組むほど、物事がうまく進む日です。',zh:'今天与人合作，事情会更顺。'},
  chung:{ko:'계획이 바뀌기 쉬운 날이에요. 이동과 약속은 여유 있게 잡으세요.',en:'Plans may shift today — leave extra time for travel and meetings.',ja:'予定が変わりやすい日。移動や約束は余裕をもって。',zh:'今天计划容易变动，出行和约会多留些时间。'}};
const HE=[[0,1],[2,11],[3,10],[4,9],[5,8],[6,7]];
const EL_LUCK={木:{c:{ko:'초록',en:'Green',ja:'グリーン',zh:'绿色'},n:'3·8',d:{ko:'동쪽',en:'East',ja:'東',zh:'东'}},
 火:{c:{ko:'빨강',en:'Red',ja:'レッド',zh:'红色'},n:'2·7',d:{ko:'남쪽',en:'South',ja:'南',zh:'南'}},
 土:{c:{ko:'베이지',en:'Beige',ja:'ベージュ',zh:'米色'},n:'5·10',d:{ko:'가운데',en:'Center',ja:'中央',zh:'中央'}},
 金:{c:{ko:'화이트',en:'White',ja:'ホワイト',zh:'白色'},n:'4·9',d:{ko:'서쪽',en:'West',ja:'西',zh:'西'}},
 水:{c:{ko:'네이비',en:'Navy',ja:'ネイビー',zh:'藏青'},n:'1·6',d:{ko:'북쪽',en:'North',ja:'北',zh:'北'}}};
const MOTHER={木:'水',火:'木',土:'火',金:'土',水:'金'};
const DT={title:{ko:'오늘의 운세',en:'Today’s fortune',ja:'今日の運勢',zh:'今日运势'},
 cats:{ko:['총운','연애','재물','일'],en:['Overall','Love','Money','Work'],ja:['総合','恋愛','金運','仕事'],zh:['综合','爱情','财运','事业']},
 luck:{ko:['행운의 색','행운의 숫자','좋은 방향'],en:['Lucky color','Lucky numbers','Good direction'],ja:['ラッキーカラー','ラッキーナンバー','吉方位'],zh:['幸运色','幸运数字','吉方位']},
 ask:{ko:'생년월일(양력)을 한 번만 알려 주세요. 이 기기에 저장해 두고 매일 바로 보여 드릴게요.',en:'Tell us your birth date once. We’ll keep it on this device and show your fortune every day.',ja:'生年月日を一度だけ教えてください。この端末に保存して、毎日すぐにお見せします。',zh:'请告诉我们一次你的生日，我们会保存在本设备上，每天直接为你显示。'},
 see:{ko:'오늘 운세 보기',en:'See today',ja:'今日の運勢を見る',zh:'查看今日运势'},
 streak:{ko:n=>`${n}일째 연속 확인 중`,en:n=>`${n}-day streak`,ja:n=>`${n}日連続チェック中`,zh:n=>`已连续查看${n}天`},
 tomorrow:{ko:'내일 자정이 지나면 새 운세가 열려요.',en:'A new fortune opens after midnight.',ja:'日付が変わると新しい運勢が開きます。',zh:'过了午夜就会开启新的运势。'},
 more:{ko:'오늘이 아니라 ‘언제’가 궁금하다면',en:'Want to know “when,” not just today?',ja:'今日だけでなく「いつ」が知りたいなら',zh:'不只今天，想知道“何时”？'},
 change:{ko:'생년월일 바꾸기',en:'Change birth date',ja:'生年月日を変更',zh:'修改生日'},
 dayOf:{ko:'일진',en:'Day pillar',ja:'日柱',zh:'日柱'}};
function todayKey(d){d=d||new Date();return d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate();}
function myBirth(){
  const s=ls.get('wx_me',null);if(s&&s.y)return s;
  const dv=($('date')||{}).value;if(!dv)return null;
  let [y,m,d]=dv.split('-').map(Number);
  try{if(typeof cal!=='undefined'&&cal==='lun'){const r=lunarToSolar(y,m,d,!!($('leap')||{}).checked,9);if(r){y=r.y;m=r.m;d=r.d;}}}catch(_){}
  return {y,m,d};
}
function dayStemOf(y,m,d){const r=computeSaju({year:y,month:m,day:d,hour:12,minute:0,tz:9,gender:'female'});return r.P.day;}
function todayHTML(b){
  const now=new Date(),me=dayStemOf(b.y,b.m,b.d),td=dayStemOf(now.getFullYear(),now.getMonth()+1,now.getDate());
  const ss=sipsin(me.s,td.s),D=DAILY[ss]||DAILY['비견'],txt=L4(D);
  const he=HE.some(([a,c])=>(a===me.b&&c===td.b)||(c===me.b&&a===td.b)),chung=Math.abs(me.b-td.b)===6;
  const tw=he?L4(TW.he):(chung?L4(TW.chung):'');
  const el=MOTHER[STEMS[me.s][2]],lk=EL_LUCK[el];
  const cats=L4(DT.cats),lab=L4(DT.luck);
  const star=n=>'★'.repeat(n)+'<span style="opacity:.25">'+'★'.repeat(5-n)+'</span>';
  const dstr=new Intl.DateTimeFormat((FMT&&FMT().intl)||'ko-KR',{month:'long',day:'numeric',weekday:'short'}).format(now);
  // 연속 확인(재방문 장치)
  const st=ls.get('wx_streak',{last:'',n:0}),tk=todayKey(),yk=todayKey(new Date(Date.now()-864e5));
  if(st.last!==tk){st.n=(st.last===yk)?st.n+1:1;st.last=tk;ls.set('wx_streak',st);}
  ls.set('wx_today_seen',tk);
  return `<div class="wx-today"><div class="wx-tdate">${esc(dstr)} · ${esc(L4(DT.dayOf))} ${esc(td.h)}</div>`+
   `<div class="wx-thead">${esc(txt[0])}</div><div class="wx-tadv">${esc(txt[1])}</div>${tw?`<div class="wx-ttw">${esc(tw)}</div>`:''}`+
   `<div class="wx-stars">${D.st.map((n,i)=>`<div class="wx-st">${esc(cats[i])}<i>${star(n)}</i></div>`).join('')}</div>`+
   `<div class="wx-lucky"><span>${esc(lab[0])}<b>${esc(L4(lk.c))}</b></span><span>${esc(lab[1])}<b>${lk.n}</b></span><span>${esc(lab[2])}<b>${esc(L4(lk.d))}</b></span></div></div>`+
   `<div class="wx-streak">✦ ${esc(L4(DT.streak)(st.n))} · ${esc(L4(DT.tomorrow))}</div>`+
   `<button type="button" class="wx-start" onclick="WX.close();WX.open('lifetime')">${esc(L4(DT.more))} →</button>`+
   `<p class="wx-fine"><a href="#" onclick="WX.resetMe();return false" style="color:var(--dim)">${esc(L4(DT.change))}</a></p>`;
}
function askHTML(){
  const y0=new Date().getFullYear();
  const ys=[];for(let y=y0-10;y>=1930;y--)ys.push(y);
  const sel=(id,arr,ph)=>`<select id="${id}"><option value="">${ph}</option>${arr.map(v=>`<option value="${v}">${v}</option>`).join('')}</select>`;
  const suf=(typeof DATE_SUF!=='undefined'&&(DATE_SUF[LANG]||DATE_SUF.en))||['','',''];
  return `<div class="wx-ask"><label>${esc(L4(DT.ask))}</label><div class="drow">${sel('wxY',ys,'YYYY'+suf[0])}${sel('wxM',[...Array(12)].map((_,i)=>i+1),'MM'+suf[1])}${sel('wxD',[...Array(31)].map((_,i)=>i+1),'DD'+suf[2])}</div>`+
   `<button type="button" class="wx-start" onclick="WX.saveMe()">${esc(L4(DT.see))}</button></div>`;
}
function sheet(title,body){
  close();const s=document.createElement('div');s.className='wx-sheet';s.id='wxSheet';
  s.innerHTML=`<div class="wx-shi" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="wx-shh"><b>${esc(title)}</b><button type="button" class="wx-x" onclick="WX.close()">${esc(T('close'))}</button></div><div id="wxSheetBody">${body}</div></div>`;
  s.addEventListener('click',e=>{if(e.target===s)close();});
  document.body.appendChild(s);document.body.style.overflow='hidden';
}
function close(){const s=$('wxSheet');if(s)s.remove();document.body.style.overflow='';}
function today(){
  const b=myBirth();
  sheet(L4(DT.title),b?safe(()=>todayHTML(b)):askHTML());
  track('daily_open',{has:!!b});renderBar();
}
function safe(fn){try{return fn();}catch(e){return `<div class="wx-empty">${esc(typeof U==='function'?U('err'):'Error')}</div>`;}}
function saveMe(){
  const y=+$('wxY').value,m=+$('wxM').value,d=+$('wxD').value;if(!y||!m||!d)return;
  ls.set('wx_me',{y,m,d});today();track('daily_setup',{});
}
function resetMe(){try{localStorage.removeItem('wx_me');}catch(_){}sheet(L4(DT.title),askHTML());}

/* ───────── 5) 보관함(이 기기에 자동 보관) ───────── */
const LIB_KEY='wx_lib',LIB_MAX=8,LIB_RAW=4;
const LT={title:{ko:'보관함',en:'Saved readings',ja:'保存した鑑定',zh:'我的收藏'},
 empty:{ko:'아직 보관된 풀이가 없어요.<br>풀이를 한 번 보면 여기에 자동으로 보관돼요.',en:'Nothing saved yet.<br>Your readings are saved here automatically.',ja:'まだ保存された鑑定はありません。<br>一度鑑定すると、ここに自動で保存されます。',zh:'还没有收藏。<br>查看过的解读会自动保存在这里。'},
 open:{ko:'다시 보기',en:'Open',ja:'開く',zh:'打开'},
 fine:{ko:'보관함은 이 기기(브라우저)에만 저장돼요. 브라우저 기록을 지우면 함께 지워져요.',en:'Saved on this device (browser) only. Clearing browser data removes them.',ja:'保存はこの端末（ブラウザ）のみです。閲覧データを消すと一緒に消えます。',zh:'仅保存在本设备（浏览器）中，清除浏览器数据会一并删除。'},
 compat:{ko:'궁합',en:'Compatibility',ja:'相性',zh:'合婚'},
 del:{ko:'삭제',en:'Delete',ja:'削除',zh:'删除'}};
function libList(){const a=ls.get(LIB_KEY,[]);return Array.isArray(a)?a:[];}
function libKey(s){const f=s.form||{};return [s.mode||'solo',f.date,f.gender,f.time,f.pdate||'',f.pgender||''].join('|');}
function libSave(){
  try{
    const raw=localStorage.getItem(SESS_KEY);if(!raw)return;
    const s=JSON.parse(raw);if(!s||!s.form||!s.form.date)return;
    const k=libKey(s);let a=libList().filter(e=>e.k!==k);
    const p=PRODUCTS.find(x=>x.id===cur)||PRODUCTS.find(x=>x.mode===(s.mode||'solo')&&x.concern===s.concern)||(s.mode==='compat'?P_BY.compat:P_BY.lifetime);
    a.unshift({k,ts:Date.now(),mode:s.mode||'solo',persona:s.persona,product:p.id,form:s.form,lang:s.lang,raw});
    a=a.slice(0,LIB_MAX);a.forEach((e,i)=>{if(i>=LIB_RAW)e.raw=null;});
    while(!ls.set(LIB_KEY,a)){const j=a.map((e,i)=>e.raw?i:-1).filter(i=>i>0).pop();if(j==null||j<0){a.pop();if(!a.length)break;}else a[j].raw=null;}
    renderBar();
  }catch(_){}
}
function libHTML(){
  const a=libList();
  if(!a.length)return `<div class="wx-empty">${L4(LT.empty)}</div><p class="wx-fine">${esc(L4(LT.fine))}</p>`;
  const fmt=ts=>{try{return new Intl.DateTimeFormat((FMT&&FMT().intl)||'ko-KR',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(ts));}catch(_){return '';}};
  return `<ul class="wx-lib">`+a.map((e,i)=>{const p=P_BY[e.product]||P_BY.lifetime;const f=e.form||{};
    const who=(f.hanja?esc(f.hanja)+' · ':'')+esc(f.date||'')+(e.mode==='compat'&&f.pdate?' × '+esc(f.pdate):'');
    return `<li class="wx-li"><span class="ava">${typeof avatar==='function'?avatar(e.persona||p.persona):''}</span>`+
     `<span class="wx-lit"><b>${esc(L4(p.k))}</b><span>${who}<br>${esc(fmt(e.ts))}</span></span>`+
     `<button type="button" class="wx-lio" onclick="WX.libOpen(${i})">${esc(L4(LT.open))}</button>`+
     `<button type="button" class="wx-lid" aria-label="${esc(L4(LT.del))}" onclick="WX.libDel(${i})">✕</button></li>`;}).join('')+`</ul><p class="wx-fine">${esc(L4(LT.fine))}</p>`;
}
function lib(){sheet(L4(LT.title),libHTML());track('library_open',{n:libList().length});}
function libOpen(i){
  const e=libList()[i];if(!e)return;
  const s=e.raw?e.raw:JSON.stringify({v:2,ts:e.ts,lang:e.lang,persona:e.persona,mode:e.mode,form:e.form,chat:[]});
  try{localStorage.setItem(SESS_KEY,s);}catch(_){}
  cur=e.product||null;close();
  try{restoreSession();}catch(_){}
  renderShelf();renderBar();track('library_restore',{product:e.product,full:!!e.raw});
}
function libDel(i){const a=libList();a.splice(i,1);ls.set(LIB_KEY,a);const b=$('wxSheetBody');if(b)b.innerHTML=libHTML();renderBar();}


/* ───────── 공유 버튼 수정(카톡·X·링크 복사) ─────────
   기존 문제: ① 카카오 SDK가 페이지에 없어서 카톡 버튼이 늘 '복사'로만 동작
   ② 링크 복사가 실패해도 '복사됨' 알림이 뜸(비동기 실패를 못 잡음, 인앱 브라우저에서 자주 실패)
   ③ 인앱 브라우저(인스타·틱톡·카톡)에서 X 새 창이 막힘 */
const SH={copied:{ko:'링크를 복사했어요',en:'Link copied',ja:'リンクをコピーしました',zh:'链接已复制'},
 copiedKakao:{ko:'링크를 복사했어요 — 카카오톡 대화창에 붙여넣어 보내세요',en:'Link copied — paste it into KakaoTalk',ja:'リンクをコピーしました — カカオトークに貼り付けてください',zh:'链接已复制 — 粘贴到KakaoTalk发送'},
 manual:{ko:'아래 내용을 길게 눌러 복사하세요',en:'Long-press to copy this',ja:'長押ししてコピーしてください',zh:'长按复制以下内容'}};
function shareText(){
  const g=c=>((document.querySelector(c)||{}).innerText||'').replace(/\s+/g,' ').trim();
  const hg=g('.knm-hangul'),hz=g('.knm-hanja'),ro=g('.knm-roman');
  const nm=LANG==='ko'?[hg,hz&&`(${hz})`].filter(Boolean).join(' '):[ro,hg,hz].filter(Boolean).join(' · ');
  const t={ko:`내 사주로 지은 한국 이름 ✨ ${nm}\n너도 받아 봐 👇`,
    en:`I got my Korean name from my birth chart ✨ ${nm}\nGet yours 👇`,
    ja:`四柱推命で私の韓国名がわかった ✨ ${nm}\nあなたも 👇`,
    zh:`用我的八字取的韩国名字 ✨ ${nm}\n你也来试试 👇`};
  return L4(t);
}
function shareUrl(via){const base=location.origin.indexOf('vercel.app')>=0||location.origin.indexOf('wheny')>=0?location.origin:'https://wheny.vercel.app';
  const l=LANG==='ko'?'/':'/'+LANG;return base+l+'?ref='+via;}
function openOut(u){ // noopener를 쓰면 새 창이 열려도 null이 돌아와 오판 → 열고 나서 opener만 끊는다
  let w=null;try{w=window.open(u,'_blank');}catch(_){}
  if(w){try{w.opener=null;}catch(_){}}else location.href=u; // 인앱 브라우저처럼 새 창이 막히면 같은 창에서 연다
}
async function copyText(text){
  try{if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(text);return true;}}catch(_){}
  try{const ta=document.createElement('textarea');ta.value=text;ta.setAttribute('readonly','');ta.style.cssText='position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(ta);ta.select();ta.setSelectionRange(0,text.length);const ok=document.execCommand('copy');ta.remove();if(ok)return true;}catch(_){}
  return false;
}
function manualCopy(text){sheet(L4(SH.manual),`<textarea readonly style="width:100%;min-height:110px;background:var(--card);color:var(--paper);border:1px solid var(--line);border-radius:12px;padding:12px;font:inherit;font-size:14px" onfocus="this.select()">${esc(text)}</textarea>`);}

// 나라별 공유 버튼: 한국=카톡 / 일본=LINE / 영어권=WhatsApp / 중화권(대만·홍콩)=LINE·WhatsApp. 'more'=휴대폰 공유 시트(인스타·메신저 등)
const SNS_SET={ko:['kakao','x','fb','copy'],ja:['line','x','more','copy'],en:['wa','x','more','copy'],zh:['line','wa','more','copy']};
const SNS_LB={kakao:{ko:'카톡'},x:{ko:'X'},fb:{ko:'Facebook'},line:{ko:'LINE'},wa:{ko:'WhatsApp'},
  more:{ko:'더보기',en:'More',ja:'その他',zh:'更多'},copy:{ko:'링크복사',en:'Copy link',ja:'リンクをコピー',zh:'复制链接'}};
function snsButtons(){return (SNS_SET[LANG]||SNS_SET.en).map(k=>`<button type="button" onclick="snsShare('${k}')">${esc(L4(SNS_LB[k]))}</button>`).join('');}
window.snsButtons=snsButtons;
async function newSnsShare(p){
  const txt=shareText(),url=shareUrl(p==='copy'?'link':p);
  track('share_click',{via:p});
  if(p==='x'){
    const u='https://x.com/intent/post?text='+encodeURIComponent(txt)+'&url='+encodeURIComponent(url);
    openOut(u); // 새 창이 막히면(인앱 브라우저) 같은 창에서 열기
    return;
  }
  if(p==='line'){const u='https://social-plugins.line.me/lineit/share?url='+encodeURIComponent(url)+'&text='+encodeURIComponent(txt);openOut(u);return;}
  if(p==='wa'){const u='https://wa.me/?text='+encodeURIComponent(txt+'\n'+url);openOut(u);return;}
  if(p==='more'){if(navigator.share){try{await navigator.share({title:'Wheny',text:txt,url});return;}catch(e){if(e&&e.name==='AbortError')return;}}
    if(await copyText(txt+'\n'+url))flash(L4(SH.copied));else manualCopy(txt+'\n'+url);return;}
  if(p==='fb'){const u='https://www.facebook.com/sharer/sharer.php?u='+encodeURIComponent(url);openOut(u);return;}
  if(p==='kakao'){
    // 카카오 SDK(JS 키)가 설정돼 있으면 카톡 공유창, 없으면 휴대폰 공유 시트(카톡 포함), 그것도 없으면 복사
    if(window.Kakao&&window.Kakao.isInitialized&&window.Kakao.isInitialized()&&window.Kakao.Share){
      try{window.Kakao.Share.sendDefault({objectType:'text',text:txt,link:{webUrl:url,mobileWebUrl:url},buttonTitle:LANG==='ko'?'내 한국 이름 보기':'Get my Korean name'});return;}catch(_){}
    }
    if(navigator.share){try{await navigator.share({title:'Wheny',text:txt,url});return;}catch(e){if(e&&e.name==='AbortError')return;}}
    if(await copyText(txt+'\n'+url))flash(L4(SH.copiedKakao));else manualCopy(txt+'\n'+url);
    return;
  }
  if(await copyText(txt+'\n'+url))flash(L4(SH.copied));else manualCopy(txt+'\n'+url);
}

/* ───────── 연결 ───────── */
function home(){close();window.scrollTo({top:0,behavior:'smooth'});}
window.WX={open,toForm,go,today,lib,libOpen,libDel,saveMe,resetMe,close,home};

function init(){
  const st=document.createElement('style');st.id='wxCss';st.textContent=css;document.head.appendChild(st);
  // 진입 시 ?topic= 이 있으면 그 상품을 선택 상태로
  const byConcern={love:'love',money:'money',job:'career',biz:'money',rel:'lifetime'};
  try{if(typeof TOPIC_FROM_URL!=='undefined'&&TOPIC_FROM_URL&&byConcern[TOPIC_FROM_URL])cur=byConcern[TOPIC_FROM_URL];}catch(_){}
  renderShelf();renderBar();watchResult();
  // 언어가 바뀌면 다시 그림
  if(typeof applyLang==='function'){const _al=applyLang;window.applyLang=applyLang=function(l){const r=_al.apply(this,arguments);try{renderShelf();renderBar();}catch(_){}return r;};}
  // 풀이가 저장될 때마다 보관함에도 넣기
  if(typeof saveSession==='function'){const _ss=saveSession;window.saveSession=saveSession=function(){const r=_ss.apply(this,arguments);libSave();return r;};}
  // 풀이를 보면 생년월일(양력)을 오늘의 운세용으로 기억
  if(typeof run==='function'){const _run=run;window.run=run=function(){const r=_run.apply(this,arguments);try{const b=myBirth();if(b&&!ls.get('wx_me',null)&&$('result').innerHTML.trim())ls.set('wx_me',b);}catch(_){}return r;};}
  window.snsShare=newSnsShare;try{snsShare=newSnsShare;}catch(_){}
  document.addEventListener('keydown',e=>{if(e.key==='Escape')close();});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
