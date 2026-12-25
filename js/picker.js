// 첫 화면: GitHub로 로그인한 사람은 내 저장소 목록에서 골라 연다.
'use strict';

const REPOS='issue-map:repos:',REPOS_TTL=10*60*1000;
let pickerItems=[];

function agoKo(iso){
  const t=Date.parse(iso||'');if(!t)return '';
  const m=Math.round((Date.now()-t)/60000);
  if(m<1)return '방금';if(m<60)return m+'분 전';
  const h=Math.round(m/60);if(h<24)return h+'시간 전';
  const d=Math.round(h/24);if(d<31)return d+'일 전';
  const mo=Math.round(d/30);return mo<12?mo+'달 전':Math.round(mo/12)+'년 전';
}

// 목록은 계정별로 10분 동안 이 탭에 보관한다. 그 뒤에는 ETag로 바뀌었는지만 묻는다.
function readRepos(){try{const c=JSON.parse(session.get(REPOS+identity())||'null');return c&&Array.isArray(c.items)?c:null}catch{return null}}
async function fetchRepos(force){
  const cached=readRepos();
  if(cached&&!force&&Date.now()-cached.at<REPOS_TTL)return cached.items;
  const extra=cached&&cached.etag?{'If-None-Match':cached.etag}:{};
  const r=await withLock(async()=>{
    let x=await fetch('/api/github/repos?page=1',{headers:extra,credentials:'same-origin',cache:'no-store'});
    if(x.status===409)x=await fetch('/api/github/repos?page=1',{headers:{...extra,'X-Auth-Retry':'1'},credentials:'same-origin',cache:'no-store'});
    return x;
  });
  noteRate(r.headers);
  if(r.status===304&&cached){cached.at=Date.now();session.set(REPOS+identity(),JSON.stringify(cached));return cached.items}
  if(r.status===401){auth.loggedIn=false;store.set(AUTHPREF,'none');renderAuth();throw new Error('GitHub 로그인이 만료됐어요. 다시 로그인해 주세요.')}
  if(!r.ok){
    if(r.status===403||r.status===429)throw new Error('GitHub 조회 한도에 걸렸어요. 잠시 뒤 다시 시도해 주세요.');
    throw new Error('저장소 목록을 불러오지 못했어요.');
  }
  const items=(await r.json()).filter(x=>x&&typeof x.full_name==='string'&&parseRepo(x.full_name)===x.full_name);
  session.set(REPOS+identity(),JSON.stringify({at:Date.now(),etag:r.headers.get('etag'),items}));
  return items;
}

function drawPicker(){
  const q=$('picker-q').value.trim().toLowerCase(),list=$('picker-list');list.replaceChildren();
  const shown=pickerItems.filter(x=>!q||x.full_name.toLowerCase().includes(q)||(x.description||'').toLowerCase().includes(q));
  for(const x of shown){
    const li=el('li'),b=el('button',undefined,'picker-item');b.type='button';
    const [owner,name]=x.full_name.split('/');
    const top=el('span',undefined,'pi-name');top.append(el('span',owner+'/','pi-owner'),el('b',name));
    if(x.archived)top.append(el('span','보관됨','pi-tag'));
    const meta=el('span',undefined,'pi-meta');
    if(x.has_issues)meta.append(el('span','열린 이슈·PR '+x.open_issues));
    if(x.pushed_at)meta.append(el('span',agoKo(x.pushed_at)+' 작업'));
    b.append(top);if(x.description)b.append(el('span',x.description,'pi-desc'));b.append(meta);
    b.onclick=()=>openRepo(x.full_name,curDue());
    li.append(b);list.append(li);
  }
  $('picker-note').textContent=!pickerItems.length?'볼 수 있는 공개 저장소가 없어요. 아래에서 저장소 주소로 열어 주세요.':!shown.length?'「'+$('picker-q').value.trim()+'」에 맞는 저장소가 없어요.':'공개 저장소만 보여요. 비공개 저장소는 「다른 저장소 주소로 열기」에서 개인 토큰으로 열 수 있어요.';
}

async function renderPicker(){
  const gate=$('gate'),box=$('picker'),on=authMode()==='oauth'&&auth.loggedIn;
  gate.classList.toggle('logged',on);box.hidden=!on;
  if(!on){gate.classList.remove('show-form');return}
  $('picker-list').replaceChildren(el('li','내 저장소를 불러오는 중이에요…','picker-loading'));$('picker-note').textContent='';
  try{pickerItems=await fetchRepos(false);drawPicker()}
  catch(e){
    if(!auth.loggedIn){renderPicker();return}
    $('picker-list').replaceChildren();
    const li=el('li',undefined,'picker-loading');li.append(el('span',e.message+' '));
    const again=el('button','다시 불러오기','link-btn');again.type='button';again.onclick=async()=>{try{pickerItems=await fetchRepos(true);drawPicker()}catch(err){li.firstChild.textContent=err.message+' '}};
    li.append(again);$('picker-list').append(li);
  }
}
$('picker-q').oninput=drawPicker;
$('picker-other').onclick=()=>{const g=$('gate'),open=!g.classList.contains('show-form');g.classList.toggle('show-form',open);$('picker-other').setAttribute('aria-expanded',String(open));if(open)$('repo-input').focus()};
