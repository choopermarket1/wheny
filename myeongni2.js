// myeongni2.js — 명리 심화 v2 (지장간·합충형파해·신강약 점수·조후)
// 자립형 모듈: index.html의 전역에 의존하지 않고 chart JSON(명식·대운·세운·해석)만 받아 보강한다.
// 사용: MY2.enrich(chart)  → chart.명리2 추가 + 세운/타이밍/대운에 합충 신호·등급 보정.
// 설계 원칙: 계산은 여기서 전부 결정론적으로, AI(reading.js)는 이 신호를 말로 옮기기만 한다.
"use strict";
const MY2 = (() => {

  /* ── 기본 표 ── */
  const SH = "甲乙丙丁戊己庚辛壬癸", SK = "갑을병정무기경신임계";
  const BH = "子丑寅卯辰巳午未申酉戌亥", BK = "자축인묘진사오미신유술해";
  const SEL = ["木","木","火","火","土","土","金","金","水","水"]; // 천간 오행
  const BEL = ["水","土","木","木","土","火","火","土","金","金","土","水"]; // 지지 오행
  const GEN = {木:"火",火:"土",土:"金",金:"水",水:"木"}, CON = {木:"土",土:"水",水:"火",火:"金",金:"木"};

  // 지장간(월률분야 근사): [천간idx, 비중] — 비중 합 = 30 (여기→중기→본기 순)
  const JANGGAN = [
    [[8,10],[9,20]],           // 子: 壬10 癸20
    [[9,9],[7,3],[5,18]],      // 丑: 癸9 辛3 己18
    [[4,7],[2,7],[0,16]],      // 寅: 戊7 丙7 甲16
    [[0,10],[1,20]],           // 卯: 甲10 乙20
    [[1,9],[9,3],[4,18]],      // 辰: 乙9 癸3 戊18
    [[4,7],[6,7],[2,16]],      // 巳: 戊7 庚7 丙16
    [[2,10],[5,10],[3,10]],    // 午: 丙10 己10 丁10
    [[3,9],[1,3],[5,18]],      // 未: 丁9 乙3 己18
    [[4,7],[8,7],[6,16]],      // 申: 戊7 壬7 庚16
    [[6,10],[7,20]],           // 酉: 庚10 辛20
    [[7,9],[3,3],[4,18]],      // 戌: 辛9 丁3 戊18
    [[4,7],[0,7],[8,16]],      // 亥: 戊7 甲7 壬16
  ];

  /* ── 관계 표 (지지 idx) ── */
  const YUKHAP = {0:[1,"土"],1:[0,"土"],2:[11,"木"],11:[2,"木"],3:[10,"火"],10:[3,"火"],
                  4:[9,"金"],9:[4,"金"],5:[8,"水"],8:[5,"水"],6:[7,"火"],7:[6,"火"]};
  const SAMHAP = [ [[8,0,4],"水"], [[2,6,10],"火"], [[5,9,1],"金"], [[11,3,7],"木"] ]; // 가운데=왕지
  const BANGHAP = [ [[2,3,4],"木"], [[5,6,7],"火"], [[8,9,10],"金"], [[11,0,1],"水"] ];
  const chung = b => (b+6)%12;
  const PAIRS = (arr) => { const m={}; for(const [a,b] of arr){ (m[a]=m[a]||[]).push(b); (m[b]=m[b]||[]).push(a); } return m; };
  const PA  = PAIRS([[0,9],[1,4],[2,11],[3,6],[5,8],[10,7]]);
  const HAE = PAIRS([[0,7],[1,6],[2,5],[3,4],[8,11],[9,10]]);
  const WONJIN = PAIRS([[0,7],[1,6],[2,9],[3,8],[4,11],[5,10]]);
  const HYEONG_SET = [ new Set([2,5,8]), new Set([1,10,7]) ]; // 寅巳申(무은지형)·丑戌未(지세지형)
  const HYEONG_PAIR = PAIRS([[0,3]]);                          // 子卯(무례지형)
  const SELF_HYEONG = new Set([4,6,9,11]);                     // 辰午酉亥 자형
  const HAPWHA = {0:[5,"土"],5:[0,"土"],1:[6,"金"],6:[1,"金"],2:[7,"水"],7:[2,"水"],
                  3:[8,"木"],8:[3,"木"],4:[9,"火"],9:[4,"火"]}; // 천간합

  /* ── 십신 ── */
  function sipsin(dS, oS){
    const me=SEL[dS], o=SEL[oS], same=(dS%2)===(oS%2);
    if(me===o) return same?"비견":"겁재";
    if(GEN[me]===o) return same?"식신":"상관";
    if(CON[me]===o) return same?"편재":"정재";
    if(CON[o]===me) return same?"편관":"정관";
    return same?"편인":"정인";
  }
  const GROUP = {비견:"비겁",겁재:"비겁",식신:"식상",상관:"식상",정재:"재성",편재:"재성",정관:"관성",편관:"관성",정인:"인성",편인:"인성"};

  /* ── 파서 ── */
  function parseGZ(str){
    if(typeof str!=="string"||str.length<2) return null;
    let s=SH.indexOf(str[0]); if(s<0) s=SK.indexOf(str[0]);
    let b=BH.indexOf(str[1]); if(b<0) b=BK.indexOf(str[1]);
    return (s>=0&&b>=0)?{s,b}:null;
  }
  const yearSB = Y => ({ s:((Y-4)%10+10)%10, b:((Y-4)%12+12)%12 });

  /* ── 원국 파싱: chart.명식 {년주,월주,일주,시주} (한자 or 한글) ── */
  function natalOf(chart){
    const m = chart&&chart.명식; if(!m) return null;
    const y=parseGZ(m.년주), mo=parseGZ(m.월주), d=parseGZ(m.일주), h=parseGZ(m.시주);
    if(!y||!mo||!d) return null;
    const pos=[["년",y],["월",mo],["일",d]]; if(h) pos.push(["시",h]);
    return { pos, dS:d.s, dB:d.b, noTime:!h };
  }

  /* ── 지장간 + 십신분포 ── */
  function jangganOf(natal){
    const out={};
    for(const [p,gz] of natal.pos)
      out[p+"지"] = JANGGAN[gz.b].map(([si])=>`${SH[si]}(${sipsin(natal.dS,si)})`).join("·");
    return out;
  }
  // 십신분포(%): 천간(일간 제외) + 지장간(비중 가중). 오행점수와 같은 무게.
  function sipsinDist(natal){
    const w={비겁:0,식상:0,재성:0,관성:0,인성:0};
    const PW={년:1,월:1,일:1,시:1}; // 오행점수와 같은 비중
    for(const [p,gz] of natal.pos){
      if(p!=="일") w[GROUP[sipsin(natal.dS,gz.s)]] += 10*(PW[p]||1);   // 천간
      const bw = 3;                               // 지지(지장간)
      for(const [si,ww] of JANGGAN[gz.b]) w[GROUP[sipsin(natal.dS,si)]] += ww*bw*(10/30);
    }
    const tot=Object.values(w).reduce((a,c)=>a+c,0)||1;
    const pct={}; for(const k in w) pct[k]=Math.round(w[k]/tot*100);
    return pct;
  }

  /* ── 오행 점수: 천간 10점(일간 제외) + 지지 30점(숨은 글자 비중대로). 시간을 알면 합 150 ── */
  function elScore(dS, gzs){ // gzs = [년,월,일(,시)] {s,b}
    const w={木:0,火:0,土:0,金:0,水:0};
    gzs.forEach((g,i)=>{ if(i!==2) w[SEL[g.s]]+=10; for(const [si,n] of JANGGAN[g.b]) w[SEL[si]]+=n; });
    return w;
  }
  // 강약은 한 곳에서만 정한다: 나와 같은 오행+나를 낳는 오행 : 나머지
  function strengthOf(natal){
    const w=elScore(natal.dS,natal.pos.map(([p,g])=>g)), me=SEL[natal.dS], mom=Object.keys(GEN).find(e=>GEN[e]===me);
    const 돕는=w[me]+w[mom], 쓰는=Object.values(w).reduce((a,c)=>a+c,0)-돕는, 비율=돕는/(돕는+쓰는);
    return { 판정:돕는>=쓰는?"신강":"신약", 돕는기운:돕는, 쓰는기운:쓰는,
      정도: Math.abs(비율-.5)<.05?"거의 반반(강약을 단정하지 말 것)":Math.abs(비율-.5)<.2?"보통":"뚜렷함" };
  }

  /* ── 조후 (계절 보정) ── */
  function johuOf(natal, chartEl){
    const mB = natal.pos.find(([p])=>p==="월")[1].b;
    const T = {
      겨울:{set:[11,0,1], need:["火"], why:"한랭한 겨울생 — 따뜻한 火 기운이 급선무"},
      여름:{set:[5,6,7], need:["水"], why:"조열한 여름생 — 식혀주는 水 기운이 급선무"},
      봄:{set:[2,3,4], need:[], why:"봄생 — 조후 부담 적음(억부 위주로 판단)"},
      가을:{set:[8,9,10], need:[], why:"가을생 — 조후 부담 적음(억부 위주로 판단)"},
    };
    for(const 계절 in T){ const t=T[계절];
      if(t.set.includes(mB)){
        const have = t.need.filter(e=>(chartEl&&chartEl[e])>0);
        return { 계절, 필요오행:t.need, 설명:t.why,
          충족: t.need.length? (have.length?`원국에 ${have.join("·")} 있음(숨통)`: "원국에 없음 — 해당 오행의 해·대운이 특히 잘 풀리는 때") : "—" };
      }
    }
    return null;
  }

  /* ── 관계 탐지: 두 지지 ── */
  function branchRels(a,b){
    const r=[];
    if(chung(a)===b) r.push("충");
    if(YUKHAP[a]&&YUKHAP[a][0]===b) r.push("육합");
    if(HYEONG_SET.some(s=>s.has(a)&&s.has(b)&&a!==b)||(HYEONG_PAIR[a]||[]).includes(b)||(a===b&&SELF_HYEONG.has(a))) r.push("형");
    if((PA[a]||[]).includes(b)) r.push("파");
    if((HAE[a]||[]).includes(b)) r.push("해");
    if((WONJIN[a]||[]).includes(b)) r.push("원진");
    return r;
  }
  const REL_MEAN = {충:"이동·변동·재편",육합:"결속·인연",형:"마찰·조정·관재 주의",파:"깨짐·수리",해:"방해·서운함",원진:"감정 소모"};

  /* ── 원국 내 합충 ── */
  function natalRels(natal){
    const out=[];
    // 천간합 (일간 포함 — 일간합은 별도 표기)
    for(let i=0;i<natal.pos.length;i++) for(let j=i+1;j<natal.pos.length;j++){
      const [pa,ga]=natal.pos[i], [pb,gb]=natal.pos[j];
      const h=HAPWHA[ga.s];
      if(h&&h[0]===gb.s) out.push(`${pa}-${pb} 천간합 ${SH[ga.s]}${SH[gb.s]}(合${h[1]})${pa==="일"||pb==="일"?" · 일간합":""}`);
    }
    // 지지 관계
    for(let i=0;i<natal.pos.length;i++) for(let j=i+1;j<natal.pos.length;j++){
      const [pa,ga]=natal.pos[i], [pb,gb]=natal.pos[j];
      for(const rel of branchRels(ga.b,gb.b))
        out.push(`${pa}-${pb} ${BH[ga.b]}${BH[gb.b]}${rel}(${REL_MEAN[rel]})`);
    }
    // 삼합·방합 (3지 완성/반합)
    const bs=natal.pos.map(([p,g])=>g.b);
    for(const [grp,el] of SAMHAP){
      const hit=grp.filter(x=>bs.includes(x));
      if(hit.length===3) out.push(`삼합 ${grp.map(x=>BH[x]).join("")}(${el}局) — ${el} 기운이 크게 뭉침`);
      else if(hit.length===2&&hit.includes(grp[1])) out.push(`반합 ${hit.map(x=>BH[x]).join("")}(${el}) — ${el} 기운 결집`);
    }
    for(const [grp,el] of BANGHAP)
      if(grp.every(x=>bs.includes(x))) out.push(`방합 ${grp.map(x=>BH[x]).join("")}(${el}方)`);
    return out;
  }

  /* ── 운(세운/대운) vs 원국: 타이밍 신호 ── */
  // 반환: {태그:[...], 보정:-2..+2}
  function transitSignal(natal, tS, tB, favSet){
    const tags=[]; let adj=0;
    // 천간합: 일간과 합 = 인연·제안·유혹의 해
    const h=HAPWHA[tS];
    if(h&&h[0]===natal.dS) tags.push(`일간합(${SH[tS]}${SH[natal.dS]}合${h[1]} — 제안·인연·유혹이 들어오는 때)`);
    // 지지 관계 (일지 최우선)
    for(const [p,gz] of natal.pos){
      for(const rel of branchRels(tB,gz.b)){
        if(rel==="충"){
          if(p==="일"){ tags.push(`일지충(${BH[tB]}${BH[gz.b]} — 이동·이별·환경 재편)`); adj-=1; }
          else if(p==="월"){ tags.push(`월지충(${BH[tB]}${BH[gz.b]} — 직장·집·기반 변동)`); adj-=1; }
          else tags.push(`${p}지충(${BH[tB]}${BH[gz.b]} — 변동)`);
        } else if(rel==="육합"&&p==="일"){ tags.push(`일지합(${BH[tB]}${BH[gz.b]} — 인연·결속)`); adj+=1; }
        else if(rel==="형"){ tags.push(`${p}지형(마찰·관재·건강 조심)`); if(adj>-2) adj-=1; }
        else if(rel==="원진"&&p==="일") tags.push(`일지원진(감정 소모 관계 주의)`);
      }
    }
    // 삼합 완성: 운 지지가 원국 2지와 국을 이룸
    const bs=natal.pos.map(([p,g])=>g.b);
    for(const [grp,el] of SAMHAP){
      if(grp.includes(tB)){
        const others=grp.filter(x=>x!==tB);
        if(others.every(x=>bs.includes(x))){
          const good = favSet&&favSet.has(el);
          tags.push(`삼합 ${el}局 완성(${grp.map(x=>BH[x]).join("")} — ${el} 대세${good?" · 용신 방향":""})`);
          if(good) adj+=1;
        }
      }
    }
    return { 태그:tags, 보정:Math.max(-2,Math.min(2,adj)) };
  }

  /* ── 메인: chart 보강 ── */
  function enrich(chart){
    const natal = natalOf(chart); if(!natal) return chart;
    const dist = sipsinDist(natal);
    const strength = strengthOf(natal), score = elScore(natal.dS,natal.pos.map(([p,g])=>g));
    const shown = new Set(natal.pos.flatMap(([p,g])=>[SEL[g.s],BEL[g.b]])), hiddenEl={};
    for(const e in score) if(!shown.has(e)&&score[e]>0) hiddenEl[e]=score[e];
    const johu = johuOf(natal, chart.오행분포);
    // 용신 방향: 억부(신강→설기/신약→부조)
    const dmEl=SEL[natal.dS];
    const eokbu = strength.판정==="신강" ? [GEN[dmEl],CON[dmEl],Object.keys(CON).find(e=>CON[e]===dmEl)]
                : [Object.keys(GEN).find(e=>GEN[e]===dmEl),dmEl];
    const fav = new Set(eokbu); // '명리.용신'과 항상 같은 답. 조후는 참고로만 싣는다

    chart.명리2 = {
      오행점수: score,
      ...(Object.keys(hiddenEl).length?{숨은오행:hiddenEl}:{}),
      지장간: jangganOf(natal),
      십신분포: dist,
      신강약: strength,
      ...(johu?{조후:johu}:{}),
      용신방향: [...fav],
      원국합충: natalRels(natal),
      해설:"오행점수=천간과 지지 속 숨은 글자까지 합한 세기. 숨은오행=겉의 여덟 글자에는 없지만 속에는 있는 오행. 지장간=지지 속 숨은 천간(겉으로 안 보이는 재성·관성도 여기 있으면 있는 것). 십신분포=천간+지장간 가중 백분율. 합충 태그는 변화가 생기기 쉬운 근거일 뿐, 그 일이 일어난다는 뜻이 아님.",
    };

    /* 세운(연도별)에 합충 신호 부착 */
    const seun = chart["세운(연도별)"];
    if(Array.isArray(seun)) for(const row of seun){
      const Y=row.연도; if(!Y) continue;
      const {s,b}=yearSB(Y);
      const sig=transitSignal(natal,s,b,fav);
      if(sig.태그.length) row.합충=sig.태그;
    }
    /* 해석.타이밍·대운흐름에 근거 태그(등급은 그대로) */
    const hs = chart.해석;
    if(hs){
      if(Array.isArray(hs.타이밍)) for(const t of hs.타이밍){
        const Y=t.연도; if(!Y) continue;
        const {s,b}=yearSB(Y);
        const sig=transitSignal(natal,s,b,fav);
        if(sig.태그.length){ t.특수=[...(t.특수||[]),...sig.태그]; }
      }
      if(Array.isArray(hs.대운흐름)) for(const dw of hs.대운흐름){
        const gz=parseGZ(dw.간지||""); if(!gz) continue;
        const sig=transitSignal(natal,gz.s,gz.b,fav);
        if(sig.태그.length){ dw.합충=sig.태그; }
      }
    }
    /* 대운 목록에도 (궁합·외국어 경로 포함) */
    if(Array.isArray(chart.대운)) for(const dw of chart.대운){
      const gz=parseGZ(dw.간지||""); if(!gz) continue;
      const sig=transitSignal(natal,gz.s,gz.b,fav);
      if(sig.태그.length) dw.합충=sig.태그;
    }
    return chart;
  }

  return { enrich, elScore, _internal:{ JANGGAN, sipsin, branchRels, transitSignal, natalOf, sipsinDist, strengthOf, johuOf, natalRels, parseGZ, yearSB, SH, BH, SEL, BEL } };
})();
if (typeof module !== "undefined" && module.exports) module.exports = MY2;
