// 노선, 노선 자세히 보기, 가는 길, 표 그리기
'use strict';

// ---------- 노선 배지 ----------
const who=k=>k==='?'?'미배정':'@'+k;
const paint=(n,k)=>{n.style.setProperty('--line',palette[k]||palette['?']);return n};
// 담당자 배지: GitHub 프로필 사진(이미 받은 이슈 데이터의 주소, GitHub 이미지 서버에서 바로 받음) + 노선 색 테두리.
// 사진을 못 받으면 아이디 앞 두 글자로 보여 준다. 같은 주소를 써서 브라우저가 사진을 한 번만 받는다.
function badge(k,small){
  const txt=k==='?'?'?':k.replace(/[^A-Za-z0-9]/g,'').slice(0,2).toUpperCase()||'?';
  const b=paint(el('span',undefined,'badge'+(small?' sm':'')),k);b.title=who(k);b.setAttribute('aria-hidden','true');
  const url=k==='?'?'':safeAvatar(avatars.get(k));
  if(url){
    const img=new Image();img.alt='';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';
    img.src=url+(url.includes('?')?'&':'?')+'s=96';
    img.onerror=()=>{img.remove();b.classList.remove('has-photo');b.textContent=txt};
    b.classList.add('has-photo');b.append(img);
  }else b.textContent=txt;
  return b;
}

// ---------- 공통 조각 ----------
const tip=$('tip');
function showTip(e){
  const t=e.currentTarget,r=t.getBoundingClientRect(),d=t.dataset;
  const st=el('span',undefined,'tip-state ph-'+(d.ph||''));st.append(el('i'),el('span',d.state||''));
  tip.replaceChildren(st,el('strong',(d.code||'')+' '+(d.title||'')));
  if(d.who)tip.append(el('small',d.who));
  if(d.deps)tip.append(el('small',d.deps,'tip-deps'));
  if(d.wait)tip.append(el('small',d.wait,'tip-wait'));
  tip.hidden=false;
  const w=tip.offsetWidth/2,x=Math.min(Math.max(r.left+r.width/2,w+8),innerWidth-w-8);
  const above=r.top>tip.offsetHeight+24;
  tip.classList.toggle('below',!above);
  tip.style.left=x+'px';tip.style.top=(above?r.top-8:r.bottom+8)+'px';
}
const hideTip=()=>{tip.hidden=true};
addEventListener('scroll',hideTip,{passive:true});
function station(i,k,ph,interactive=true){
  const s=paint(el(interactive?'button':'span',undefined,'stn '+ph),k);
  if(interactive){
    s.type='button';s.dataset.code=code(i);s.dataset.title=bare(i);const pend=deps(i).filter(n=>!completed(MAP.get(n)));s.dataset.state=states[ph]+(ph==='work'?': '+workWhy(i):'')+(pend.length&&ph!=='done'?' · 기다리는 이슈: '+pend.map(withOwner).join(', '):'');
    s.setAttribute('aria-label',code(i)+' '+i.title+', '+states[ph]);
    s.onmouseenter=showTip;s.onfocus=showTip;s.onmouseleave=hideTip;s.onblur=hideTip;s.onclick=()=>{hideTip();selectIssue(i.number)};
  }else s.setAttribute('aria-hidden','true');
  return s;
}
let lastRanking=[],lastWaitRows=[],pickWho='all',pickState='all',pickQ='';
// 선행 이슈를 「#5 @jiwoo」처럼 번호와 담당자로 (담당자가 여러 명이면 모두)
const withOwner=n=>{const x=MAP.get(n);if(!x)return '#'+n;const a=assignees(x);return (a.length?a.map(k=>'@'+k).join(', ')+'의 ':'담당자 없는 ')+'#'+n};
// 진행 중으로 본 근거를 짧게: PR #12 / 브랜치 / 라벨
// 말풍선의 「진행 중」 근거: 무엇을 보고 진행 중이라고 판단했는지 짧고 알아보기 쉽게
const shortWhy=i=>{const w=workWhy(i);return w.startsWith('PR')?w:w.startsWith('브랜치')?'작업 브랜치 있음':w;};
// ---------- 담당자별 노선 SVG ----------
const SVGNS='http://www.w3.org/2000/svg';
const svgEl=(tag,attrs,parent)=>{const n=document.createElementNS(SVGNS,tag);for(const[k,v]of Object.entries(attrs||{}))n.setAttribute(k,v);if(parent)parent.append(n);return n};
const LEVEL={done:-7,work:0,mock:0,ready:0,unknown:7,blocked:7};
let tracksAnimated=false,prevPhase=new Map(),trackW=0;
// 범례 아이콘 (노선 위 역과 같은 모양)
function legendIcon(s){
  const svg=svgEl('svg',{viewBox:'-12 -12 24 24',class:'lg-ico','aria-hidden':'true'});
  stationShape(svg,s==='hub'?'hub':s,'#5035F5');return svg;
}
function stationShape(g,ph,color){
  if(ph==='hub'){svgEl('circle',{r:11,class:'s-hub-out',style:'stroke:'+color},g);svgEl('circle',{r:5,class:'s-hub-in',style:'fill:'+color},g);return}
  if(ph==='done'){svgEl('circle',{r:9,class:'s-done',style:'fill:'+color+';stroke:'+color},g);svgEl('path',{d:'M-4 0l2.8 2.8L4.2-3',class:'s-chk'},g);return}
  if(ph==='work'){svgEl('circle',{r:9,class:'s-work',style:'stroke:'+color},g);svgEl('circle',{r:3.6,class:'s-core',style:'fill:'+color},g);return}
  if(ph==='mock'){svgEl('circle',{r:8,class:'s-open',style:'stroke:'+color},g);svgEl('path',{d:'M0 -6A6 6 0 0 0 0 6Z',style:'fill:'+color},g);return}
  if(ph==='blocked'){svgEl('circle',{r:8,class:'s-wait'},g);return}
  if(ph==='unknown'){svgEl('circle',{r:8,class:'s-unknown'},g);return}
  svgEl('circle',{r:8,class:'s-open',style:'stroke:'+color},g);
}
function trackPath(pts){
  let d='M'+(pts[0].x-14)+' '+pts[0].y+' L'+pts[0].x+' '+pts[0].y;
  for(let n=1;n<pts.length;n++){
    const a=pts[n-1],b=pts[n];
    if(a.y===b.y){d+=' L'+b.x+' '+b.y;continue}
    const mid=(a.x+b.x)/2,h=Math.min(16,(b.x-a.x)/3);
    d+=' L'+(mid-h)+' '+a.y+' C'+mid+' '+a.y+' '+mid+' '+b.y+' '+(mid+h)+' '+b.y+' L'+b.x+' '+b.y;
  }
  const z=pts[pts.length-1];return d+' L'+(z.x+14)+' '+z.y;
}
function drawTracks(fromRender){
  const rows=[...document.querySelectorAll('#lines .line-row')];if(!rows.length)return;
  if(!$('lines').clientWidth){trackW=0;return}  // 아직 화면에 안 보이면 보일 때 그린다
  const animate=fromRender&&!tracksAnimated&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const newPhase=new Map();
  for(const row of rows){
    const track=row.querySelector('.track'),ord=row._ordered||[];
    if(!ord.length)continue;
    track.querySelector('svg')?.remove();
    const color=palette[row._k]||palette['?'],PAD=22,MIN=34,H=66,BASE=42;
    const avail=Math.max(120,track.clientWidth);
    const W=Math.max(avail,PAD*2+(ord.length-1)*MIN);
    const step=ord.length>1?(W-PAD*2)/(ord.length-1):0;
    const pts=ord.map(([i,ph],n)=>({x:Math.round(ord.length>1?PAD+n*step:W/2),y:BASE+LEVEL[ph],i,ph}));
    const svg=svgEl('svg',{class:'track-svg',width:W,height:H,viewBox:'0 0 '+W+' '+H,role:'group','aria-label':who(row._k)+' 노선'});
    const line=svgEl('path',{d:trackPath(pts),class:'track-line',style:'stroke:'+color},svg);
    if(animate){const L=line.getTotalLength();line.style.strokeDasharray=L;line.style.strokeDashoffset=L;line.classList.add('draw')}
    for(const p of pts){
      const {i,ph}=p,isHub=row._hub===i.number;
      const g=svgEl('g',{class:'stn st '+ph+(isHub?' hub':''),transform:'translate('+p.x+' '+p.y+')',tabindex:'0',role:'button','aria-label':code(i)+' '+i.title+', '+states[ph]+(isHub?', 다른 이슈가 가장 많이 기다리는 이슈':'')},svg);
      const pend=deps(i).filter(n=>!completed(MAP.get(n)));
      g.dataset.code=code(i);g.dataset.title=bare(i);g.dataset.ph=isHub?'hub':ph;
      // 말풍선은 짧게: 상태 / 번호 · 제목 / 담당자 · 근거 / 선행 / 기다리는 이슈 수
      g.dataset.state=states[ph];
      g.dataset.who=(row._k==='?'?'담당자 없음':'담당 @'+row._k)+(ph==='work'&&shortWhy(i)?' · '+shortWhy(i):'');
      const missing=deps(i).filter(n=>!MAP.get(n)),waiting=pend.filter(n=>MAP.get(n));
      g.dataset.deps=missing.length?'선행 '+missing.map(n=>'#'+n).join(', ')+' 번호를 못 찾았어요':waiting.length?'기다리는 이슈: '+waiting.map(withOwner).join(', '):deps(i).length?'선행 모두 끝남':'';
      if(isHub){g.dataset.hub='1';g.dataset.wait='이 이슈를 '+row._hubN+'개가 기다려요'}
      if(animate){g.style.animationDelay=Math.round(p.x/W*700+150)+'ms';g.classList.add('pop')}
      const prev=prevPhase.get(i.number);if(prev&&prev!==ph)g.classList.add('changed');
      newPhase.set(i.number,ph);
      if(ph==='work')svgEl('circle',{r:9,class:'s-pulse',style:'stroke:'+color},g);
      svgEl('circle',{r:16,class:'s-hit'},g);
      // 드문 상태는 가까운 모양으로 그린다: 목으로 시작 가능 → 바로 시작, 선행 확인 필요 → 기다리는 중
      stationShape(g,isHub&&ph!=='done'?'hub':ph==='mock'?'ready':ph==='unknown'?'blocked':ph,color);
      if(ph==='work'){
        // 진행 중인 이슈마다 그 역 위에 작은 열차 (움직이지 않음: 실제 진행 위치)
        const t=svgEl('g',{class:'s-train',transform:'translate(0 -25)'},g);
        svgEl('rect',{x:-11,y:-9,width:22,height:18,rx:5,style:'fill:'+color},t);
        svgEl('rect',{x:-6,y:-5.5,width:12,height:9,rx:2,class:'s-train-w'},t);
        svgEl('path',{d:'M-6 0.5h12M-4 6l-2 3M4 6l2 3',class:'s-train-l'},t);
      }
      g.addEventListener('mouseenter',showTip);g.addEventListener('focus',showTip);g.addEventListener('mouseleave',hideTip);g.addEventListener('blur',hideTip);
      g.addEventListener('click',()=>{hideTip();selectIssue(i.number)});
      g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();hideTip();selectIssue(i.number)}});
    }
    track.append(svg);
  }
  if(fromRender){if(prevPhase.size||!tracksAnimated)prevPhase=newPhase;tracksAnimated=true}
  trackW=$('lines').clientWidth;
}
let trackTimer=0;
// 노선 영역 너비가 바뀌면(처음 보일 때 포함) 다시 그린다
const onTrackResize=()=>{clearTimeout(trackTimer);trackTimer=setTimeout(()=>{if(!$('dash').hidden&&$('lines').clientWidth&&$('lines').clientWidth!==trackW)drawTracks(false)},120)};
if(window.ResizeObserver)new ResizeObserver(onTrackResize).observe($('lines'));else addEventListener('resize',onTrackResize);
function selectIssue(n,scroll=true){selected=n;$('pick').value=String(n);renderChain();renderPickUI();if(scroll)$('chain').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'})}
const nickOf=k=>k==='?'?'미배정':'@'+k;
function chip(i){
  const b=paint(el('button',undefined,'chip'),owner(i));
  b.type='button';b.title=i.title;b.append(badge(owner(i),true),el('span',nickOf(owner(i)),'c-who'),el('b',code(i)));
  b.onclick=()=>selectIssue(i.number);return b;
}
function jump(d){
  const b=chip(d);
  b.onclick=()=>{if(d.state==='open')selectPerson(group(d).includes(person)?person:owner(d),d.number,false);else selectIssue(d.number)};
  return b;
}
function missChip(n){const a=el('a','#'+n+' 확인 필요','miss');a.href=issueUrl(n);a.target='_blank';a.rel='noopener';return a}
const opensAfter=(n,next,m)=>(next.get(n)||[]).filter(d=>deps(d).every(x=>x===n||completed(m.get(x))));
function rootBlockers(issues,m){
  const out=new Map(),seen=new Set();
  function walk(n,top){
    if(seen.has(n))return;seen.add(n);
    const d=m.get(n);if(!d||completed(d))return;
    const pend=deps(d).filter(x=>m.get(x)&&!completed(m.get(x)));
    if(!top&&!pend.some(x=>m.get(x).state==='open')){if(d.state==='open')out.set(n,d);return}
    for(const x of pend)walk(x,false);
  }
  for(const i of issues)walk(i.number,true);
  return [...out.values()];
}
function ticket(i,m){
  const box=paint(el('article',undefined,'ticket'),owner(i));
  const b=el('button',undefined,'stop');b.type='button';b.onclick=()=>selectIssue(i.number);
  const head=el('span',undefined,'head');head.append(badge(owner(i),true),el('strong',code(i)),el('span',states[phase(i,m)],'state'));
  b.append(head,el('span',bare(i)));
  const a=el('a','GitHub에서 열기');a.href=issueUrl(i.number);a.target='_blank';a.rel='noopener';
  box.append(b,a);return box;
}
function graph(open){
  const next=new Map();
  for(const issue of open)for(const upstream of deps(issue)){if(!next.has(upstream))next.set(upstream,[]);next.get(upstream).push(issue)}
  const counts=new Map();
  function reach(n){
    if(counts.has(n))return counts.get(n);
    const seen=new Set([n]),stack=[n];
    while(stack.length)for(const issue of next.get(stack.pop())||[])if(!seen.has(issue.number)){seen.add(issue.number);stack.push(issue.number)}
    counts.set(n,seen.size-1);return seen.size-1;
  }
  return {next,reach};
}

// ---------- 노선 자세히 보기 ----------
let person;
const DETAIL_ORDER=['work','mock','ready','unknown','blocked'];
function selectPerson(k,focus,scroll=true){
  person=k;renderPerson(focus);
  if(scroll&&!focus)$('person').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
}
function markRows(){for(const r of document.querySelectorAll('.line-row')){const on=r.dataset.k===person;r.classList.toggle('on',on);r.querySelector('.who').setAttribute('aria-pressed',String(on))}}
function feedCard(n,m){
  const d=m.get(n);
  if(!d){const a=paint(el('a',undefined,'feed missing'),'?');a.href=issueUrl(n);a.target='_blank';a.rel='noopener';
    const top=el('span',undefined,'top');top.append(el('b','#'+n),el('em','목록에 없음'));a.append(top,el('span','GitHub에서 확인해 주세요','nm'));return a}
  const ph=phase(d,m),k=group(d).includes(person)?person:owner(d);
  const b=paint(el('button',undefined,'feed '+ph),owner(d));b.type='button';
  const top=el('span',undefined,'top');top.append(badge(owner(d),true),el('span',nickOf(owner(d)),'c-who'),el('b',code(d)),el('em',ph==='done'?'완료':states[ph]));
  b.append(top,el('span',bare(d),'nm'));
  const more=deps(d).filter(x=>!completed(m.get(x))).length;
  if(d.state==='open'&&more)b.append(el('span','이 이슈도 선행 '+more+'개를 기다려요','deep'));
  b.title=code(d)+' '+d.title;
  b.onclick=()=>{if(d.state==='open')selectPerson(k,d.number,false);else selectIssue(d.number)};
  return b;
}
function renderPerson(focus){
  const cycleOf=new Map();for(const g of issueCycles(list.filter(x=>x.state==='open')))for(const n of g)cycleOf.set(n,g);
  const m=byId(),open=list.filter(i=>i.state==='open'),{reach,next}=graph(open);
  const ks=[...people.filter(k=>open.some(i=>group(i).includes(k))),...(open.some(i=>owner(i)==='?')?['?']:[])];
  // 처음 열 때는 로그인한 사람의 노선부터
  if(!ks.includes(person)){const me=auth.loggedIn?ks.find(k=>k.toLowerCase()===auth.login.toLowerCase()):null;person=me||ks[0]}
  const meKey=auth.loggedIn?auth.login.toLowerCase():'';
  const tabs=$('tabs');tabs.replaceChildren();
  for(const k of ks){
    const n=open.filter(i=>group(i).includes(k)).length;
    const t=paint(el('button',undefined,'tab'),k);t.type='button';t.setAttribute('aria-pressed',String(k===person));
    const all=list.filter(i=>group(i).includes(k));t.append(badge(k,true),el('span',who(k)));if(k.toLowerCase()===meKey)t.append(el('em','나','me-tag'));t.append(el('small',all.filter(completed).length+'/'+all.length+' 완료'));t.onclick=()=>selectPerson(k,null,false);tabs.append(t);
  }
  markRows();
  const box=$('detail');box.replaceChildren();
  if(!person){box.append(el('p','열린 이슈가 없어요.','empty'));return}
  paint(box,person);
  const mine=open.filter(i=>group(i).includes(person)),done=list.filter(i=>group(i).includes(person)&&completed(i));
  const ph=new Map(mine.map(i=>[i.number,phase(i,m)]));
  const go=mine.filter(i=>['work','ready','mock'].includes(ph.get(i.number))).length,wait=mine.length-go;
  const head=el('div',undefined,'d-head'),txt=el('div');
  const allMine=list.filter(i=>group(i).includes(person));txt.append(el('h3',who(person)+' 노선'),el('p','전체 '+allMine.length+'개 중 '+done.length+'개 완료, '+mine.length+'개 남았어요. 남은 이슈 중 '+(go?go+'개는 지금 손댈 수 있고':'지금 손댈 수 있는 건 없고')+(wait?', '+wait+'개는 선행 이슈를 기다려요.':', 기다리는 이슈는 없어요.')));
  head.append(badge(person),txt);
  box.append(head);
  const nx=el('div',undefined,'nextup');nx.append(el('h4','다음에 할 일'));
  const cand=mine.filter(i=>['work','mock','ready'].includes(ph.get(i.number))).sort((a,b)=>(ph.get(a.number)==='work'?0:1)-(ph.get(b.number)==='work'?0:1)||opensAfter(b.number,next,m).length-opensAfter(a.number,next,m).length||reach(b.number)-reach(a.number)||a.number-b.number).slice(0,3);
  if(cand.length){
    const grid=el('div',undefined,'nx-list');
    for(const i of cand){
      const p=ph.get(i.number),ul=opensAfter(i.number,next,m),it=el('button',undefined,'nx-item');it.type='button';
      const t=el('span');t.append(el('b',code(i)),bare(i));
      const why=(p==='work'?'진행 중이에요 ('+workWhy(i)+'). ':p==='mock'?'선행이 안 끝났지만 계약이 있어 목으로 시작할 수 있어요. ':'')+
        (ul.length?'끝내면 '+ul.map(code).join(', ')+'을(를) 바로 시작할 수 있어요.':reach(i.number)?'끝내면 '+reach(i.number)+'개 이슈의 남은 선행이 줄어요.':'다른 이슈를 막고 있지는 않아요.');
      t.append(el('small',why));
      it.append(station(i,person,p,false),t);it.onclick=()=>selectPerson(person,i.number,false);grid.append(it);
    }
    nx.append(grid);
  }else{
    const roots=rootBlockers(mine,m);
    nx.append(el('p','지금 손댈 수 있는 이슈가 없어요.'+(roots.length?' 아래 이슈가 먼저 끝나야 이 노선이 움직여요.':'')));
    if(roots.length){const r=el('div',undefined,'rel');for(const d of roots)r.append(jump(d));nx.append(r)}
  }
  box.append(nx);
  const labelsRow=el('div',undefined,'xlabels');labelsRow.append(el('span','들어오는 선행 이슈'),el('span'),el('span','남은 이슈'));box.append(labelsRow);
  const xline=el('div',undefined,'xline');
  const sorted=[...mine].sort((a,b)=>DETAIL_ORDER.indexOf(ph.get(a.number))-DETAIL_ORDER.indexOf(ph.get(b.number))||reach(b.number)-reach(a.number)||a.number-b.number);
  // 같은 노선 안의 선행 이슈는 그 이슈보다 위에 오도록 순서를 맞춘다 (서로 기다리는 경우는 원래 순서대로)
  const inLine=new Set(sorted.map(x=>x.number)),rows=[],seen=new Set();
  const visit=(x,stack)=>{if(seen.has(x.number)||stack.has(x.number))return;stack.add(x.number);for(const d of deps(x))if(inLine.has(d)&&d!==x.number)visit(m.get(d),stack);stack.delete(x.number);if(!seen.has(x.number)){seen.add(x.number);rows.push(x)}};
  for(const x of sorted)visit(x,new Set());
  for(const i of rows){
    const p=ph.get(i.number),row=el('div',undefined,'xrow');row.dataset.n=i.number;
    const feeds=el('div',undefined,'feeds');
    const ds=[...deps(i)].sort((a,b)=>completed(m.get(a))-completed(m.get(b))||a-b);
    // 선행이 같은 노선의 바로 위 역이면 노선이 그대로 이어지니 카드로 또 그리지 않는다.
    // 사이에 다른 역이 끼어 있으면 그 역까지 끝내야 하는 것처럼 보이지 않게 카드로 보여 준다.
    const prevN=rows[rows.indexOf(i)-1]?.number,own=ds.filter(n=>n===prevN),outer=ds.filter(n=>n!==prevN);
    if(!ds.length)feeds.append(el('span','선행 이슈 없음','nofeed'));
    else if(!outer.length)feeds.append(el('span','바로 위 '+own.map(n=>'#'+n).join(', ')+' 다음','nofeed'));
    for(const n of outer)feeds.append(feedCard(n,m));
    const hub=el('div',undefined,'hub');hub.append(station(i,person,p));
    const dest=el('div',undefined,'dest'),card=el('div',undefined,'dcard');
    const top=el('div',undefined,'top'),idt=el('span',undefined,'d-id');idt.append(badge(person,true),el('span',nickOf(person),'c-who'),el('b',code(i)));top.append(idt,paint(el('span',states[p],'pill '+p),person));
    card.append(top,el('div',bare(i),'nm'));
    const loop=(cycleOf.get(i.number)||[]).filter(n=>n!==i.number);
    const pend=ds.filter(n=>!completed(m.get(n))),ul=opensAfter(i.number,next,m).filter(d=>!loop.includes(d.number));
    if(pend.length){const w=el('div',undefined,'rel wait');w.append(el('span','먼저 끝나야 하는 이슈','rl'));for(const n of pend)w.append(m.get(n)?jump(m.get(n)):missChip(n));card.append(w)}
    if(ul.length){const w=el('div',undefined,'rel open');w.append(el('span','이 이슈가 끝나면 시작할 수 있는 이슈','rl'));for(const d of ul)w.append(jump(d));card.append(w)}
    if(loop.length){const w=el('p',undefined,'loop-warn');w.append(el('b','서로 기다리고 있어요. '),code(i)+'와(과) '+loop.map(n=>'#'+n).join(', ')+'이(가) 서로를 선행으로 적어서 둘 다 시작할 수 없어요. 「이슈 정리 자세히」에서 한쪽의 선행을 지워 주세요.');card.append(w)}
    const acts=el('div',undefined,'acts'),btn=el('button','가는 길 보기');btn.type='button';btn.onclick=()=>selectIssue(i.number);
    const a=el('a','GitHub에서 열기');a.href=issueUrl(i.number);a.target='_blank';a.rel='noopener';acts.append(btn,a);card.append(acts);
    dest.append(card);
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('class','wires');svg.setAttribute('aria-hidden','true');
    row.append(svg,feeds,hub,dest);xline.append(row);
  }
  box.append(xline);
  if(done.length){
    const det=el('details',undefined,'donebox');det.append(el('summary','끝낸 이슈 '+done.length+'개 보기'));
    const ul=el('ul');for(const i of done){const li=el('li'),a=el('a',code(i)+'  '+bare(i)+(i.state_reason==='not_planned'?'  (계획 없음으로 닫힘)':i.state_reason==='duplicate'?'  (중복으로 닫힘)':''));a.href=issueUrl(i.number);a.target='_blank';a.rel='noopener';li.append(a);ul.append(li)}
    det.append(ul);box.append(det);
  }
  drawWires();
  if(focus){const r=box.querySelector('.xrow[data-n="'+focus+'"]');if(r){r.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'center'});r.classList.add('flash');setTimeout(()=>r.classList.remove('flash'),1800)}}
}
function drawWires(){
  const NS='http://www.w3.org/2000/svg';
  for(const row of document.querySelectorAll('#detail .xrow')){
    const svg=row.querySelector('.wires'),R=row.getBoundingClientRect(),S=row.querySelector('.hub .stn').getBoundingClientRect();
    svg.replaceChildren();svg.setAttribute('width',R.width);svg.setAttribute('height',R.height);
    const xs=S.left+S.width/2-R.left,ys=S.top+S.height/2-R.top;
    for(const c of row.querySelectorAll('.feed')){
      const b=c.getBoundingClientRect(),y=b.top+b.height/2-R.top;let d;
      if(b.right<=S.left){const x1=b.right-R.left,a=xs-30;d=a-26>x1?`M${x1} ${y} H${a-26} C${a} ${y} ${a} ${ys} ${a+18} ${ys} H${xs}`:`M${x1} ${y} L${xs} ${ys}`}
      else d=`M${xs} ${y} H${b.left-R.left}`;
      const path=document.createElementNS(NS,'path');
      path.setAttribute('d',d);path.setAttribute('fill','none');path.setAttribute('stroke-width','5');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');
      path.setAttribute('stroke',getComputedStyle(c).getPropertyValue('--line').trim()||'#8E969F');
      if(c.classList.contains('done')||c.classList.contains('closed')||c.classList.contains('missing')){path.setAttribute('stroke-dasharray','1 9');path.setAttribute('opacity','.6')}
      svg.append(path);
    }
  }
}
if('ResizeObserver' in window)new ResizeObserver(()=>drawWires()).observe($('detail'));
document.fonts?.ready.then(()=>drawWires());

// ---------- 이 이슈까지 가는 길 ----------
function renderChain(){
  const m=byId(),i=m.get(selected),panel=$('chain-body');panel.replaceChildren();
  if(!i){panel.append(el('p',list.length?'위에서 이슈를 골라 주세요.':'이슈를 불러오면 여기에 가는 길이 나와요.','note'));return}
  const levels=[],seen=new Map(),visiting=new Set(),finished=new Map(),missing=new Set();
  let cycle=false;
  function visit(n){
    if(visiting.has(n)){cycle=true;return -1}
    if(seen.has(n))return seen.get(n);
    const dep=m.get(n);
    if(completed(dep)){finished.set(n,dep);return -1}
    if(!dep){missing.add(n);return -1}
    visiting.add(n);
    const depth=Math.max(-1,...deps(dep).map(visit))+1;
    visiting.delete(n);seen.set(n,depth);(levels[depth]??=[]).push(dep);return depth;
  }
  visit(i.number);
  if(cycle)panel.append(el('p','선행 관계가 서로 꼬리를 물고 있어요. 이슈 본문의 선행 목록을 확인해 주세요.','note'));
  else if(missing.size)panel.append(el('p','완료됐는지 확인이 필요한 선행 이슈: '+[...missing].map(n=>'#'+n).join(', '),'note'));
  let step=0;
  for(const batch of levels){
    const prereqs=(batch||[]).filter(d=>d.number!==i.number);
    if(!prereqs.length)continue;
    const leg=el('div',undefined,'leg');leg.append(el('span',undefined,'mark'),el('h3',(++step)+'단계: 이 이슈들이 먼저 끝나야 해요'));
    const cards=el('div',undefined,'leg-cards');for(const dep of prereqs)cards.append(ticket(dep,m));
    leg.append(cards);panel.append(leg);
  }
  const end=el('div',undefined,'leg end');
  end.append(el('span',undefined,'mark'),el('h3',step?'도착: 고른 이슈':phase(i,m)==='ready'?'기다릴 것 없이 바로 시작할 수 있어요':'고른 이슈'));
  const cards=el('div',undefined,'leg-cards');cards.append(ticket(i,m));end.append(cards);panel.append(end);
  if(finished.size)panel.append(el('p','이미 끝난 선행: '+[...finished.values()].map(code).join(', '),'note'));
  const {next,reach}=graph(list.filter(x=>x.state==='open'));
  const downstream=next.get(i.number)||[];
  if(downstream.length){
    const row=el('div',undefined,'after'),opens=opensAfter(i.number,next,m),rest=downstream.filter(d=>!opens.includes(d));
    row.append(el('p','이 이슈가 끝나기를 직간접으로 '+reach(i.number)+'개 이슈가 기다리고 있어요.'));
    if(opens.length){const r=el('div',undefined,'rel open');r.append(el('span','끝나면 바로 시작','rl'));for(const d of opens)r.append(chip(d));row.append(r)}
    if(rest.length){const r=el('div',undefined,'rel wait');r.append(el('span','끝나도 다른 선행이 더 남은 이슈','rl'));for(const d of rest)r.append(chip(d));row.append(r)}
    panel.append(row);
  }
}

// ---------- 전체 그리기 ----------
function render(){
  computePeople();hideTip();
  const m=MAP=byId(),open=list.filter(i=>i.state==='open'),{reach}=graph(open);
  const count=(items,s)=>items.filter(i=>phase(i,m)===s).length;
  const doneAll=list.filter(completed).length,pct=list.length?Math.round(doneAll/list.length*100):0;
  const startable=['work','ready','mock'].reduce((n,s)=>n+count(open,s),0);
  const withDeps=list.some(i=>deps(i).length);
  const tot=$('totals');tot.replaceChildren();
  if(list.length){
    for(const [t,n] of [['전체 이슈',list.length],['완료',doneAll],['남음',open.length]]){const d=el('div',undefined,'tot-item');d.append(el('dt',t),el('dd',String(n)));tot.append(d)}
    const pr=el('div',undefined,'tot-prog'),bar=el('div',undefined,'track-bar'),bf=el('i');
    const lab=el('div',undefined,'tot-item');lab.append(el('dt','팀 진행률'),el('dd',pct+'%'));
    bar.setAttribute('role','progressbar');bar.setAttribute('aria-valuenow',String(pct));bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax','100');bar.setAttribute('aria-label','팀 진행률');
    bf.style.width=(tot.dataset.shown?pct:0)+'%';bar.append(bf);pr.append(lab,bar);tot.append(pr);
    if(!tot.dataset.shown){tot.dataset.shown='1';requestAnimationFrame(()=>requestAnimationFrame(()=>{bf.style.width=pct+'%'}))}
  }
  $('lede').textContent=!list.length?'아직 불러온 이슈가 없어요.':!open.length?'열린 이슈가 없어요. 이슈 '+list.length+'개가 모두 닫혔어요.':
    '남은 이슈 '+open.length+'개 중 '+startable+'개는 지금 바로 손댈 수 있어요.'+(withDeps?'':' 선행 관계가 적힌 이슈가 없어서, 열린 이슈는 모두 바로 시작할 수 있다고 봤어요.');

  // 가장 큰 병목: 다른 이슈가 가장 많이 기다리는 이슈 (실제 선행 관계가 있는 이슈만)
  const ranking=open.filter(i=>reach(i.number)).sort((a,b)=>reach(b.number)-reach(a.number)).slice(0,8);
  const hub=ranking.length&&reach(ranking[0].number)>=2?ranking[0].number:null;
  lastRanking=ranking.map(i=>({i,n:reach(i.number)}));

  // 범례 겸 집계: 네 가지 상태만. '목으로 시작 가능'은 바로 시작에, '선행 확인 필요'는 기다리는 중에 함께 센다 (말풍선에는 원래 상태를 보여 줌)
  const legend=$('legend');legend.replaceChildren();
  // 숫자는 팀 전체 합계라는 걸 앞에 밝힌다 (담당자별 숫자가 아님)
  {const t=el('li',undefined,'lg-all');t.append(el('span','전체'));t.title='팀 전체 이슈 기준 숫자예요';legend.append(t)}
  for(const [s,n,tipText] of [['done',doneAll,'이슈가 닫혔어요'],['work',count(open,'work'),'브랜치 · 열린 PR · GitHub 진행 중 라벨이 있어요'],['ready',count(open,'ready')+count(open,'mock'),'선행 이슈가 없거나 모두 끝났어요'+(count(open,'mock')?' (목으로 먼저 시작할 수 있는 이슈 포함)':'')],['blocked',count(open,'blocked')+count(open,'unknown'),'끝나지 않은 선행 이슈가 있어요'+(count(open,'unknown')?' (선행 번호를 확인해야 하는 이슈 포함)':'')]]){
    const li=el('li');li.title=tipText;li.append(legendIcon(s),el('span',states[s]),el('b',String(n)));legend.append(li);
  }

  // 노선: 담당자 한 명 = 노선 하나 (SVG)
  const lines=$('lines');lines.replaceChildren();
  const rows=[...people,...(list.some(i=>owner(i)==='?')?['?']:[])];
  const me=auth.loggedIn?auth.login.toLowerCase():'';
  for(const k of rows){
    const mine=list.filter(i=>group(i).includes(k));
    const left=mine.filter(i=>i.state==='open').length;
    const row=paint(el('div',undefined,'line-row'+(me&&k.toLowerCase()===me?' me':'')),k);
    const w=el('button',undefined,'who');w.type='button';const nm=el('span',undefined,'who-text');nm.append(el('strong',who(k)));
    if(me&&k.toLowerCase()===me)nm.append(el('span','나','me-tag'));
    w.append(badge(k),nm);w.onclick=()=>selectPerson(k);row.dataset.k=k;
    // 스포트라이트: 프로필+이름에 올렸을 때만 그 줄을 또렷하게, 나머지는 흐리게 (줄의 다른 곳에는 반응하지 않는다)
    const on=()=>{lines.classList.add('focus');row.classList.add('hl')},off=()=>{lines.classList.remove('focus');row.classList.remove('hl')};
    w.onmouseenter=on;w.onmouseleave=off;w.onfocus=()=>{if(w.matches(':focus-visible'))on()};w.onblur=off;
    const track=el('div',undefined,'track');
    row._ordered=mine.filter(i=>i.state==='open'||completed(i)).map(i=>[i,phase(i,m)]).sort((a,b)=>ORDER.indexOf(a[1])-ORDER.indexOf(b[1])||a[0].number-b[0].number);
    row._k=k;row._hub=hub;row._hubN=hub?reach(hub):0;
    if(!row._ordered.length)track.append(el('span','역이 없어요','line-empty'));
    const solved=mine.filter(completed).length,l=el('div',undefined,'left'),mini=el('div',undefined,'mini'),mf=el('i');
    mf.style.width=(mine.length?solved/mine.length*100:0)+'%';mini.append(mf);
    const top=el('div',undefined,'left-n');top.append(el('b',left),'개 남음');l.append(top,mini,el('div','전체 '+mine.length+'개 중 '+solved+'개 완료','left-sub'));
    row.append(w,track,l);lines.append(row);
  }
  if(!rows.length)lines.append(el('p','표시할 이슈가 없어요.','empty'));
  drawTracks(true);

  renderCheck(m,open);
  $('notice').hidden=!ranking.length;
  if(ranking.length){
    const top=ranking[0];paint($('notice'),owner(top));const t=$('notice-text');t.replaceChildren();
    t.append(el('b',code(top)+' '+bare(top)),' 이슈를 다른 이슈 '+reach(top.number)+'개가 기다리고 있어요. 이 이슈부터 끝내면 가장 많은 일이 풀려요.'+(hub?' 노선도에서는 이중 원으로 표시했어요.':''));
  }

  const ranks=$('ranks');ranks.replaceChildren();
  ranking.forEach((i,n)=>{
    const b=paint(el('button',undefined,'rank'),owner(i));b.type='button';
    const t=el('div',undefined,'t'),bar=el('div',undefined,'bar'),fill=el('i');
    fill.style.width=reach(i.number)/reach(ranking[0].number)*100+'%';bar.append(fill);
    t.append(el('span',code(i)+'  '+bare(i)),bar);
    b.append(el('span',n+1,'n'),badge(owner(i)),t,el('span',reach(i.number)+'개 대기','cnt'));
    b.onclick=()=>selectIssue(i.number);ranks.append(b);
  });
  if(!ranking.length)ranks.append(el('p',withDeps?'다른 이슈를 막고 있는 열린 이슈가 없어요.':'선행 관계가 적힌 이슈가 없어서 보여줄 게 없어요. 적는 법은 맨 아래에 있어요.','empty'));

  renderPerson();

  // 이슈 고르기
  const picker=$('pick');picker.replaceChildren();
  for(const i of [...list].sort((a,b)=>(b.state==='open')-(a.state==='open')||a.number-b.number)){
    const opt=el('option','#'+i.number+'  '+i.title+(i.state==='open'?'':'  [닫힘]'));opt.value=i.number;picker.append(opt);
  }
  if(!m.has(selected))selected=(ranking[0]||open[0]||list[0])?.number;
  if(selected!==undefined)picker.value=String(selected);renderChain();renderPickUI();

  // 누가 누구를 기다리나: 기다리는 관계만 화살표로 보여 준다 (기다리는 사람 → 기다려지는 사람)
  const box=$('waits');box.replaceChildren();
  const pairs=new Map();let selfWaits=0;
  for(const i of open)for(const d of deps(i)){
    const dep=m.get(d);if(!dep||dep.state!=='open')continue;
    for(const from of group(i))for(const to of group(dep)){
      if(from===to){selfWaits++;continue}
      const key=from+'\u0000'+to;if(!pairs.has(key))pairs.set(key,{from,to,items:[]});
      pairs.get(key).items.push([i,dep]);
    }
  }
  const waitRows=[...pairs.values()].sort((a,b)=>b.items.length-a.items.length||a.from.localeCompare(b.from));
  lastWaitRows=waitRows;
  if(!waitRows.length){
    box.append(el('p',list.length?'지금은 다른 사람의 이슈를 기다리는 이슈가 없어요. 모두 각자 진행할 수 있어요.':'이슈를 불러오면 누가 누구를 기다리는지 보여줘요.','wait-empty'));
    if(selfWaits)box.append(el('p','자기 이슈끼리 순서가 있는 경우 '+selfWaits+'개는 「담당자 노선 순서」에서 볼 수 있어요.','wait-foot'));
  }else{
    // 다른 사람이 가장 많이 기다리는 사람
    const blocked=new Map();
    for(const r of waitRows){const set=blocked.get(r.to)||new Set();r.items.forEach(([,dep])=>set.add(dep.number));blocked.set(r.to,set)}
    const top=[...blocked].sort((a,b)=>b[1].size-a[1].size).slice(0,3);
    const sum=el('div',undefined,'wait-sum');sum.append(el('p','먼저 끝내 주면 좋은 사람 (다른 사람이 이 사람의 이슈를 기다리고 있어요)','wait-sum-title'));
    const tl=el('div',undefined,'wait-top');
    for(const [k,set] of top){const t=paint(el('button',undefined,'wait-pill'),k);t.type='button';t.append(badge(k,true),el('b',who(k)),el('span','다른 사람이 기다리는 이슈 '+set.size+'개'));t.onclick=()=>selectPerson(k);tl.append(t)}
    sum.append(tl);box.append(sum);
    const ul=el('ul',undefined,'wait-list');
    const head=el('li',undefined,'wait-head');head.append(el('span','기다리는 사람'),el('span','기다려요 →','wait-head-mid'),el('span','먼저 끝내야 하는 사람'));ul.append(head);
    const owns=k=>k==='?'?'담당자 없는 이슈':'@'+k+'의 이슈';
    for(const r of waitRows){
      const li=paint(el('li',undefined,'wait-row'),r.to);
      const a=el('button',undefined,'wait-who');a.type='button';a.append(badge(r.from),el('span',who(r.from)));a.onclick=()=>selectPerson(r.from);
      const arrow=el('div',undefined,'wait-arrow');arrow.append(el('span','이슈 '+r.items.length+'개 대기','wait-count'));
      const b=el('button',undefined,'wait-who to');b.type='button';b.append(badge(r.to),el('span',who(r.to)));b.onclick=()=>selectPerson(r.to);
      const det=el('div',undefined,'wait-issues');
      const say=el('p',undefined,'wait-say');say.append(el('b',owns(r.from)),' '+r.items.length+'개가 ',el('b',owns(r.to)),'가 끝나기를 기다리고 있어요.');det.append(say);
      const cap=el('p',undefined,'wait-cap');cap.append(el('span','기다리는 이슈'),el('span','→','wait-mini'),el('span','먼저 끝나야 하는 이슈'));det.append(cap);
      for(const [i,dep] of r.items){
        const line=el('p',undefined,'wait-pair');
        const x=el('button',code(i)+' '+bare(i),'wait-issue');x.type='button';x.title=i.title;x.onclick=()=>selectIssue(i.number);
        const y=el('button',code(dep)+' '+bare(dep),'wait-issue');y.type='button';y.title=dep.title;y.onclick=()=>selectIssue(dep.number);
        line.append(x,el('span','→','wait-mini'),y);det.append(line);
      }
      li.append(a,arrow,b,det);ul.append(li);
    }
    box.append(ul);
    if(selfWaits)box.append(el('p','자기 이슈끼리 순서가 있는 경우 '+selfWaits+'개는 「담당자 노선 순서」에서 볼 수 있어요.','wait-foot'));
  }
}
function updateDeadline(){
  const b=$('due-btn');b.replaceChildren();b.classList.toggle('empty',!due);b.classList.remove('soon','over');
  if(!due){b.append(el('span','+ 마감일 추가','due-set'));b.title='프로젝트 마감일 정하기';b.setAttribute('aria-label','마감일 추가');return}
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const days=Math.round((Date.parse(due)-Date.parse(today))/86400000);
  const md=due.slice(5).replace('-','월 ').replace(/^0/,'').replace(/월 0/,'월 ')+'일 마감';
  b.append(el('span',days===0?'D-Day':days>0?'D-'+days:'D+'+Math.abs(days),'dday'),el('span',md,'due-date'),svgIcon('M11.3 2.3l2.4 2.4-7.9 7.9-3.1.7.7-3.1zM10 3.6l2.4 2.4','due-pen'));
  if(days<0)b.classList.add('over');else if(days<=3)b.classList.add('soon');
  b.title=md+' · 눌러서 고치기';b.setAttribute('aria-label',md+', 마감일 고치기');
}

// ---------- 이슈 정리 체크: 노선도가 정확하려면 확인할 것 ----------
let checkOpen=false;
function issueCycles(open){
  // 열린 이슈끼리 선행이 서로 물고 도는 묶음 (Tarjan SCC)
  const byN=new Map(open.map(i=>[i.number,i])),idx=new Map(),low=new Map(),on=new Set(),stack=[],out=[];let k=0;
  function visit(n){
    idx.set(n,k);low.set(n,k);k++;stack.push(n);on.add(n);
    for(const d of deps(byN.get(n)))if(byN.has(d)){if(!idx.has(d)){visit(d);low.set(n,Math.min(low.get(n),low.get(d)))}else if(on.has(d))low.set(n,Math.min(low.get(n),idx.get(d)))}
    if(low.get(n)===idx.get(n)){const g=[];let x;do{x=stack.pop();on.delete(x);g.push(x)}while(x!==n);if(g.length>1)out.push(g.sort((a,b)=>a-b))}
  }
  for(const i of open)if(!idx.has(i.number))visit(i.number);
  return out;
}
function renderCheck(m,open){
  const box=$('check');if(!box)return;
  const missing=open.map(i=>[i,deps(i).filter(n=>!m.get(n))]).filter(([,x])=>x.length);
  const cycles=issueCycles(open);
  const nobody=open.filter(i=>!assignees(i).length);
  const early=open.filter(i=>phase(i,m)==='work'&&deps(i).some(n=>m.get(n)&&!completed(m.get(n))));
  const groups=[
    ['선행 번호를 못 찾은 이슈',missing.map(([i,x])=>[i,'선행으로 적은 번호('+x.map(n=>'#'+n).join(', ')+')를 이 저장소에서 찾지 못했어요']),'오타, PR 번호, 다른 저장소의 이슈, 지워진 이슈일 수 있어요. 고치기 전까지는 기다리는 중으로 그려요.'+(capped?' 이슈가 많아 일부만 불러온 경우에도 이렇게 보일 수 있어요.':''),'번호 오류'],
    ['서로 기다리는 이슈',cycles.map(g=>[m.get(g[0]),g.map(n=>'#'+n).join(' ↔ ')+': 서로를 선행으로 적었어요']),'서로 끝나기를 기다려서 누구도 시작할 수 없어요. 한쪽의 선행을 지워 주세요.','서로 기다림'],
    ['담당자가 없는 이슈',nobody.map(i=>[i,'담당자가 지정되지 않았어요']),'노선도에서는 「미배정」 줄에 모여요.','담당자 없음'],
    ['선행이 안 끝났는데 진행 중인 이슈',early.map(i=>[i,'아직 열린 선행: '+deps(i).filter(n=>m.get(n)&&!completed(m.get(n))).map(withOwner).join(', ')]),'먼저 시작해도 되는지 확인해 보세요. 목(mock)으로 시작했다면 contract ready 라벨을 붙이면 돼요.','선행보다 먼저 시작'],
  ].filter(g=>g[1].length);
  const total=groups.reduce((n,g)=>n+g[1].length,0);
  box.hidden=!list.length;box.replaceChildren();
  const head=el('button',undefined,'check-head'+(total?'':' ok'));head.type='button';head.setAttribute('aria-expanded',String(checkOpen&&!!total));
  const ico=el('span',total?'!':'✓','check-ico');
  const txt=el('span',undefined,'check-txt');
  txt.append(el('b',total?'정리하면 좋은 이슈 '+total+'개':'이슈가 깔끔하게 적혀 있어요'),el('span',total?groups.map(g=>g[3]+' '+g[1].length).join(' · '):'선행 번호 · 담당자 · 순환 관계에 문제가 없어요.','check-sum'));
  head.append(ico,txt);if(total)head.append(el('span',checkOpen?'접기':'자세히','check-more'));
  box.append(head);
  if(!total)return;
  const body=el('div',undefined,'check-body');body.hidden=!checkOpen;
  for(const [title,items,help] of groups){
    const g=el('section',undefined,'check-group');g.append(el('h3',title+' '+items.length),el('p',help,'check-help'));
    const ul=el('ul');
    for(const [i,why] of items){
      const li=el('li'),b=paint(el('button',undefined,'check-item'),owner(i));b.type='button';
      b.append(badge(owner(i),true),el('b',code(i)),el('span',bare(i),'check-title'),el('span',why,'check-why'));
      b.onclick=()=>selectIssue(i.number);
      const a=el('a','GitHub에서 고치기 ↗','check-link');a.href=i.html_url||('https://github.com/'+repo+'/issues/'+i.number);a.target='_blank';a.rel='noopener';
      if(repo==='example/issuro')a.removeAttribute('href');
      li.append(b,a);ul.append(li);
    }
    g.append(ul);body.append(g);
  }
  box.append(body);
  head.onclick=()=>{checkOpen=!checkOpen;body.hidden=!checkOpen;head.setAttribute('aria-expanded',String(checkOpen));head.querySelector('.check-more').textContent=checkOpen?'접기':'자세히'};
}

// ---------- 이슈 고르기: 담당자 · 상태로 거르고 눌러서 고른다 ----------
function renderPickUI(){
  const box=$('pick-ui');if(!box)return;box.replaceChildren();
  if(!list.length)return;
  const m=MAP.size?MAP:byId();
  const phOf=i=>completed(i)?'done':i.state==='open'?phase(i,m):'closed';
  const rows=[...people,...(list.some(i=>owner(i)==='?')?['?']:[])];
  const mk=(label,on,click,extra)=>{const b=el('button',undefined,'pk-chip'+(on?' on':''));b.type='button';b.setAttribute('aria-pressed',String(on));if(extra)b.append(extra);b.append(el('span',label));b.onclick=click;return b};
  const r1=el('div',undefined,'pk-row');r1.append(el('span','담당자','pk-lab'));
  r1.append(mk('전체',pickWho==='all',()=>{pickWho='all';renderPickUI()}));
  for(const k of rows)r1.append(paint(mk(who(k),pickWho===k,()=>{pickWho=k;renderPickUI()},badge(k,true)),k));
  const r2=el('div',undefined,'pk-row');r2.append(el('span','상태','pk-lab'));
  for(const [k,l] of [['all','전체'],['work','진행 중'],['ready','바로 시작'],['blocked','기다리는 중'],['done','완료']])
    r2.append(mk(l,pickState===k,()=>{pickState=k;renderPickUI()},k==='all'?null:legendIcon(k)));
  const q=pickQ.trim().toLowerCase().replace(/^#/,''),hit=i=>!q||(/^\d+$/.test(q)?String(i.number).startsWith(q):i.title.toLowerCase().includes(q));
  const items=[...list].filter(hit).filter(i=>(pickWho==='all'||group(i).includes(pickWho))).filter(i=>{const p=phOf(i);return pickState==='all'||(pickState==='ready'?p==='ready'||p==='mock':pickState==='blocked'?p==='blocked'||p==='unknown':p===pickState)})
    .sort((a,b)=>(b.state==='open')-(a.state==='open')||a.number-b.number);
  const grid=el('div',undefined,'pk-grid');
  for(const i of items){
    const p=phOf(i),b=paint(el('button',undefined,'pk-item'+(i.number===selected?' on':'')),owner(i));b.type='button';b.title=i.title;
    b.append(legendIcon(p==='mock'?'ready':p==='unknown'||p==='closed'?'blocked':p),el('b',code(i)),el('span',bare(i),'pk-t'),badge(owner(i),true));
    b.onclick=()=>selectIssue(i.number,false);grid.append(b);
  }
  if(!items.length)grid.append(el('p',q?'「'+pickQ.trim()+'」에 맞는 이슈가 없어요.'+(pickWho!=='all'||pickState!=='all'?' 담당자 · 상태를 「전체」로 바꿔 보세요.':''):'조건에 맞는 이슈가 없어요.','pk-empty'));
  box.append(r1,r2,el('p',items.length+'개 이슈 · 누르면 아래에 가는 길이 나와요','pk-count'),grid);
}
{const q=document.getElementById('pick-q');if(q)q.addEventListener('input',()=>{pickQ=q.value;renderPickUI()});}
