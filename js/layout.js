// 노선도 아래 영역 배치 시안: ?layout=tabs | fold | brief (없으면 지금처럼 길게)
'use strict';
const SLIM=new URLSearchParams(location.search).has('slim');
const LAYOUT=(()=>{const v=new URLSearchParams(location.search).get('layout');return ['tabs','fold','brief'].includes(v)?v:''})();
const SECS=[['sec-ranks','먼저 풀 이슈'],['person','노선 자세히'],['chain','담당자 이슈 전체 보기'],['sec-waits','누가 누구를 기다리나'],['check','이슈 정리 자세히']];
let layoutTab='sec-ranks';
function layoutSummary(id){
  // 접힌 상태에서 보여 줄 한 줄 요약 (이미 그려진 화면에서 읽는다)
  if(id==='sec-ranks'){const r=document.querySelectorAll('#ranks .rank');return r.length?r[0].querySelector('.t span')?.textContent+(r.length>1?' 외 '+(r.length-1)+'개':''):'기다리는 이슈가 없어요'}
  if(id==='person'){const t=document.querySelector('#detail h3');return t?t.textContent:''}
  if(id==='chain'){const p=$('pick');return p&&p.selectedIndex>=0?'고른 이슈: '+p.options[p.selectedIndex].text:''}
  if(id==='sec-waits'){const n=document.querySelectorAll('#waits .wait-row').length;return n?n+'가지 대기 관계':'다른 사람을 기다리는 이슈가 없어요'}
  if(id==='check'){const b=document.querySelector('#check .check-txt b');return b?b.textContent:''}
  return '';
}
function showTab(id,scroll){
  layoutTab=id;
  for(const [sid] of SECS){const sec=$(sid);if(sec)sec.classList.toggle('lay-off',sid!==id)}
  for(const b of document.querySelectorAll('.lay-tab'))b.setAttribute('aria-selected',String(b.dataset.id===id));
  if(id==='check-sec'){const h=document.querySelector('#check .check-head');if(h&&h.getAttribute('aria-expanded')!=='true')h.click()}
  if(scroll)$('lay-nav').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
}
function openFold(id){for(const d of document.querySelectorAll('.lay-fold'))d.open=d.dataset.id===id}
function refreshLayout(){
  if(LAYOUT==='fold')for(const d of document.querySelectorAll('.lay-fold[data-id]')){const s=d.querySelector(':scope>summary .lay-sum');if(s)s.textContent=layoutSummary(d.dataset.id)}
  if(LAYOUT==='tabs'||LAYOUT==='brief'){
    for(const b of document.querySelectorAll('.lay-tab')){const n=b.querySelector('.lay-n');if(!n)continue;
      const id=b.dataset.id;const c=id==='sec-ranks'?document.querySelectorAll('#ranks .rank').length:id==='sec-waits'?document.querySelectorAll('#waits .wait-row').length:id==='check'?(document.querySelector('#check .check-txt b')?.textContent.match(/\d+/)||[''])[0]:'';n.textContent=c||'';n.hidden=!c}
  }
  if(LAYOUT==='brief')drawBrief();
}
function drawBrief(){
  const box=$('lay-brief');if(!box)return;box.replaceChildren();
  const N=SLIM?5:3;
  const card=(title,sub,id,body,more)=>{const c=el('div',undefined,'brief-card');c.append(el('h3',title));if(sub)c.append(el('p',sub,'brief-sub'));c.append(body);if(more&&!(SLIM&&id!=='check-sec')){const b=el('button',more,'brief-more');b.type='button';b.onclick=()=>showTab(id,true);c.append(b)}box.append(c)};
  const nick=k=>k==='?'?'미배정':'@'+k;
  // 1) 가장 많이 기다리는 이슈: 담당자 사진 · 닉네임 + 이슈 번호 · 제목
  const ul=el('ol',undefined,'brief-list rank-list');
  for(const {i,n} of lastRanking.slice(0,N)){
    const k=owner(i),li=paint(el('li',undefined,'go'),k);
    li.append(badge(k,true),el('span',nick(k),'b-who'),el('span',code(i)+' '+bare(i),'b-title'),el('b',n+'개 대기'));
    li.title=i.title;li.onclick=()=>selectIssue(i.number);ul.append(li);
  }
  if(!ul.childNodes.length)ul.append(el('li','다른 이슈를 막고 있는 이슈가 없어요','b-empty'));
  card('가장 많이 기다리는 이슈','이 이슈를 끝내면 많은 이슈가 풀려요','sec-ranks',ul,'전체 순위 보기');
  // 3) 누가 먼저 끝내야 하나: 먼저 끝내야 하는 사람 → 그 사람을 기다리는 사람들
  const by=new Map();
  for(const r of lastWaitRows){const g=by.get(r.to)||{to:r.to,waiters:new Map(),mine:new Set(),count:0};g.waiters.set(r.from,(g.waiters.get(r.from)||0)+r.items.length);r.items.forEach(([,dep])=>g.mine.add(dep.number));g.count+=r.items.length;by.set(r.to,g)}
  const rows=[...by.values()].sort((a,b)=>b.count-a.count).slice(0,N);
  const wl=el('ul',undefined,'brief-list first-list');
  for(const g of rows){
    const li=paint(el('li',undefined,'go'),g.to);
    const lead=el('span',undefined,'f-lead');lead.append(badge(g.to,true),el('span',nick(g.to),'b-who strong'),el('span','먼저','f-tag'));
    const arrow=el('span','','f-arrow');arrow.setAttribute('aria-hidden','true');
    const ws=el('span',undefined,'f-wait');for(const k of [...g.waiters.keys()].slice(0,3))ws.append(paint(badge(k,true),k));
    if(g.waiters.size>3)ws.append(el('span','+'+(g.waiters.size-3),'f-more'));
    li.append(lead,arrow,ws,el('b',g.count+'개 대기'));
    li.title=nick(g.to)+'의 '+[...g.mine].map(n=>'#'+n).join(', ')+'이(가) 끝나야 '+[...g.waiters.keys()].map(nick).join(', ')+'이(가) 시작할 수 있어요';
    li.setAttribute('aria-label',li.title);
    li.onclick=()=>selectPerson(g.to);wl.append(li);
  }
  if(!wl.childNodes.length)wl.append(el('li','다른 사람을 기다리는 이슈가 없어요','b-empty'));
  card('누가 먼저 끝내야 하나','왼쪽 사람이 끝내야 오른쪽 사람들이 시작할 수 있어요','sec-waits',wl,'전체 관계 보기');
  // 2) 이슈 정리
  const chk=el('div',undefined,'brief-check');const b=document.querySelector('#check .check-txt b'),sm=document.querySelector('#check .check-sum');
  chk.append(el('strong',b?b.textContent:'-'),el('p',sm?sm.textContent:''));
  card('이슈 정리','노선도를 정확하게 그리려면 확인해 주세요','check-sec',chk,'자세히 보기');
}
function setupLayout(){
  if(!LAYOUT)return;
  const dash=$('dash');dash.classList.add('layout-'+LAYOUT);
  const main=dash.querySelector('main'),hero=main.querySelector('.hero'),foot=main.querySelector('footer');
  // 병목 안내는 「먼저 풀 이슈」 1위와 같은 정보라 시안에서는 뺀다
  $('notice').classList.add('lay-hide');
  // 정리 체크를 아래 영역으로 옮긴다
  const chk=$('check');const chkSec=el('section',undefined,'block lay-check');chkSec.id='check-sec';
  if(LAYOUT!=='fold')chkSec.append(el('h2','이슈 정리 자세히'),el('p','노선도를 정확하게 그리려면 확인해 주세요.','desc'));
  chkSec.append(chk);foot.before(chkSec);
  SECS[4][0]='check-sec';
  if(LAYOUT==='fold'){
    for(const [id,title] of SECS){const sec=$(id);const d=document.createElement('details');d.className='lay-fold';d.dataset.id=id;
      const s=document.createElement('summary');s.append(el('b',title),el('span','','lay-sum'));d.append(s);sec.before(d);d.append(sec);
      d.addEventListener('toggle',()=>{if(d.open)for(const o of document.querySelectorAll('.lay-fold'))if(o!==d)o.open=false})}
    const wrap=el('div',undefined,'lay-folds');document.querySelector('.lay-fold').before(wrap);for(const d of document.querySelectorAll('.lay-fold'))wrap.append(d);
    wrap.before(el('h2','자세히 보기','lay-h'));
  }else{
    const nav=el('nav',undefined,'lay-nav');nav.id='lay-nav';nav.setAttribute('role','tablist');
    const tabs=LAYOUT==='brief'?(SLIM?[SECS[1],SECS[2],SECS[4]]:[SECS[1],SECS[2],SECS[0],SECS[3],SECS[4]]):SECS;
    if(SLIM)for(const id of ['sec-ranks','sec-waits'])$(id).classList.add('lay-hide');
    for(const [id,title] of tabs){const b=el('button',undefined,'lay-tab');b.type='button';b.dataset.id=id;b.setAttribute('role','tab');b.append(el('span',title),el('span','','lay-n'));b.onclick=()=>showTab(id,false);nav.append(b)}
    const first=$(tabs[0][0]);first.before(nav);
    if(LAYOUT==='brief'){const bx=el('div',undefined,'lay-brief');bx.id='lay-brief';nav.before(bx);bx.before(el('h2','지금 확인할 것','lay-h'))}
    showTab(tabs[0][0],false);
  }
  // 노선도에서 이름 · 역을 누르면 해당 칸을 열고 그곳으로 이동
  const oi=selectIssue,op=selectPerson;
  selectIssue=function(n,scroll=true){if(LAYOUT==='fold')openFold('chain');else showTab('chain',false);return oi(n,scroll)};
  selectPerson=function(k,focus,scroll=true){if(scroll&&!focus){if(LAYOUT==='fold')openFold('person');else showTab('person',false)}return op(k,focus,scroll)};
  const or=render;render=function(){const r=or.apply(this,arguments);refreshLayout();return r};
}
setupLayout();
