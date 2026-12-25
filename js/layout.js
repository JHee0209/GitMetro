// 노선도 아래 영역: 요약 카드 3개 + 탭 3개 (담당자 노선 순서 · 이슈 전체 보기 · 이슈 정리 자세히)
'use strict';
const TABS=[['person','담당자 노선 순서'],['chain','이슈 전체 보기'],['check-sec','이슈 정리 자세히']];
let layoutTab='person';
function showTab(id,scroll){
  layoutTab=id;
  for(const [sid] of TABS){const sec=$(sid);if(sec)sec.classList.toggle('lay-off',sid!==id)}
  for(const b of document.querySelectorAll('.lay-tab'))b.setAttribute('aria-selected',String(b.dataset.id===id));
  if(id==='check-sec'){const h=document.querySelector('#check .check-head');if(h&&h.getAttribute('aria-expanded')!=='true')h.click()}
  if(scroll)$('lay-nav').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
}
function drawBrief(){
  const box=$('lay-brief');if(!box)return;box.replaceChildren();
  const N=5;
  // 좁은 화면에서는 카드마다 핵심 하나만 보여 주는 작은 칸(mini)을 가로로 세 개 놓는다
  const miniBox=(label,main,sub,go)=>{const m=el('button',undefined,'brief-mini');m.type='button';const v=el('span',undefined,'bm-main');v.append(...main);m.append(el('span',label,'bm-label'),v,el('span',sub,'bm-sub'));if(go)m.onclick=go;else m.disabled=true;return m};
  const card=(title,sub,id,body,more,mini)=>{const c=el('div',undefined,'brief-card');c.append(el('h3',title));if(sub)c.append(el('p',sub,'brief-sub'));c.append(body);if(more&&id==='check-sec'){const b=el('button',more,'brief-more');b.type='button';b.onclick=()=>showTab(id,true);c.append(b)}if(mini)c.append(mini);box.append(c)};
  const nick=k=>k==='?'?'미배정':'@'+k;
  // 1) 가장 많이 기다리는 이슈: 담당자 사진 · 닉네임 + 이슈 번호 · 제목
  const ul=el('ol',undefined,'brief-list rank-list');
  for(const {i,n} of lastRanking.slice(0,N)){
    const k=owner(i),li=paint(el('li',undefined,'go'),k);
    li.append(badge(k,true),el('span',nick(k),'b-who'),el('span',code(i)+' '+bare(i),'b-title'),el('b',n+'개 대기'));
    li.title=i.title;li.onclick=()=>selectIssue(i.number);ul.append(li);
  }
  if(!ul.childNodes.length)ul.append(el('li','다른 이슈를 막고 있는 이슈가 없어요','b-empty'));
  const r0=lastRanking[0];
  card('가장 많이 기다리는 이슈','이 이슈를 끝내면 많은 이슈가 풀려요','sec-ranks',ul,'전체 순위 보기',
    r0?miniBox('많이 기다리는 이슈',[paint(badge(owner(r0.i),true),owner(r0.i)),el('b',code(r0.i))],r0.n+'개 대기',()=>selectIssue(r0.i.number)):miniBox('많이 기다리는 이슈',[el('b','없음')],'막힌 이슈 없음'));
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
  const g0=rows[0];
  card('누가 먼저 끝내야 하나','왼쪽 사람이 끝내야 오른쪽 사람들이 시작할 수 있어요','sec-waits',wl,'전체 관계 보기',
    g0?miniBox('먼저 끝낼 사람',[paint(badge(g0.to,true),g0.to),el('b',nick(g0.to),'bm-nick')],g0.count+'개 대기',()=>selectPerson(g0.to)):miniBox('먼저 끝낼 사람',[el('b','없음')],'기다림 없음'));
  // 2) 이슈 정리
  const chk=el('div',undefined,'brief-check');const b=document.querySelector('#check .check-txt b'),sm=document.querySelector('#check .check-sum');
  chk.append(el('strong',b?b.textContent:'-'),el('p',sm?sm.textContent:''));
  const cn=((b&&b.textContent)||'').match(/(\d+)개/);
  card('이슈 정리','노선도를 정확하게 그리려면 확인해 주세요','check-sec',chk,'자세히 보기',
    miniBox('이슈 정리',[el('b',cn?cn[1]+'개':'0개')],cn?'확인 필요':'깔끔해요',()=>showTab('check-sec',true)));
}
function setupLayout(){
  const dash=$('dash');dash.classList.add('layout-brief');
  const main=dash.querySelector('main'),foot=main.querySelector('footer');
  // 병목 안내 · 먼저 풀 이슈 · 누가 누구를 기다리나는 요약 카드와 같은 정보라 숨긴다
  $('notice').classList.add('lay-hide');
  for(const id of ['sec-ranks','sec-waits'])$(id).classList.add('lay-hide');
  // 이슈 정리를 탭 영역으로 옮긴다
  const chk=$('check');const chkSec=el('section',undefined,'block lay-check');chkSec.id='check-sec';
  chkSec.append(el('h2','이슈 정리 자세히'),el('p','노선도를 정확하게 그리려면 확인해 주세요.','desc'),chk);foot.before(chkSec);
  const nav=el('nav',undefined,'lay-nav');nav.id='lay-nav';nav.setAttribute('role','tablist');
  for(const [id,title] of TABS){const b=el('button',undefined,'lay-tab');b.type='button';b.dataset.id=id;b.setAttribute('role','tab');b.append(el('span',title));b.onclick=()=>showTab(id,false);nav.append(b)}
  $('person').before(nav);
  const bx=el('div',undefined,'lay-brief');bx.id='lay-brief';nav.before(bx);bx.before(el('h2','지금 확인할 것','lay-h'));
  showTab('person',false);
  // 노선도에서 이름 · 역을 누르면 해당 탭을 열고 그곳으로 이동
  const oi=selectIssue,op=selectPerson;
  selectIssue=function(n,scroll=true){showTab('chain',false);return oi(n,scroll)};
  selectPerson=function(k,focus,scroll=true){if(scroll&&!focus)showTab('person',false);return op(k,focus,scroll)};
  const or=render;render=function(){const r=or.apply(this,arguments);drawBrief();return r};
}
setupLayout();
