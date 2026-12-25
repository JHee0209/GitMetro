// 홈: 저장소 입력 카드 / 로그인 승차권, 마감일, 저장소 목록, 하단 예시 노선도, 예시 보기
'use strict';

let justLoggedIn=false,picked='',homeRepos=[],homeReposState='idle',homeShownTicket=null;
const REPOS='issue-map:repos:',REPOS_TTL=10*60*1000,PICKED='issue-map:picked:',DDSRC='issue-map:ddsrc:',ORGS='issue-map:orgs:',ORGREPOS='issue-map:orgrepos:';
let ddSrc='mine',ddOrg='',homeOrgs=[],homeOrgsState='idle',homeOrgsPublicOnly=false;
// GitHub App 방식: 설치(계정 · 조직)마다 허용된 저장소
let homeInstalls=[],homeInstallsState='idle',homePub=[];const INSTALLS='issue-map:installs:';const orgRepos=new Map();
const reduceMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- 화면 전환 ----------
function renderHome(){
  const logged=authMode()==='oauth'&&auth.loggedIn;
  $('setup-form').hidden=logged;$('ticket').hidden=!logged;
  $('or-wrap').hidden=logged||!auth.available;
  // 로그인을 쓸 수 있는 곳(Vercel)에서는 GitHub 로그인 하나만 보여 준다. 로그인이 없는 곳(정적 파일만 올린 곳)은 주소 입력을 그대로 둔다.
  const loginOnly=!logged&&auth.available;
  $('setup-form').classList.toggle('login-only',loginOnly);
  // GitHub App 방식: 큰 버튼은 GitHub에서 조직 · 저장소 고르기와 로그인을 한 번에, 작은 링크는 로그인만
  const appMode=auth.mode==='app';
  $('gh-login').href=appMode?installHref():loginHref();
  $('gh-login-web').textContent=appMode?'GitHub에서 조직 · 저장소 고르고 시작하기':'GitHub로 로그인하고 내 저장소 선택';
  $('gh-login-mob').textContent=appMode?'GitHub에서 저장소 고르기':'GitHub로 로그인';
  $('gh-login-only').hidden=!appMode;$('gh-login-only').href=loginHref();
  // 최근 저장소: 비로그인 카드 아래에만 (로그인하면 목록 안 「최근 선택」에 보여 준다)
  const r=recent(),box=$('recent');box.replaceChildren();
  for(const x of r.slice(0,6)){const b=el('button',x);b.type='button';b.onclick=()=>{if(loginOnly)goRepo(x);else{$('repo-input').value=x;$('repo-input').focus()}};box.append(b)}
  $('recent-wrap').hidden=logged||!r.length;
  $('token-box').hidden=logged||loginOnly;
  requestAnimationFrame(placeTip);if(document.fonts)document.fonts.ready.then(()=>placeTip());
  if(logged){
    if(homeShownTicket!==auth.login){
      homeShownTicket=auth.login;
      fillTicket();
      if(justLoggedIn&&!reduceMotion()){justLoggedIn=false;const t=$('ticket');t.classList.remove('issuing');void t.offsetWidth;t.classList.add('issuing');setTimeout(()=>t.classList.remove('issuing'),1100)}
      if(auth.mode==='app')loadInstalls(false);else loadRepos(false);
    }
  }else if(homeShownTicket!==null){
    // 로그아웃: 다른 계정 정보가 남지 않게 비운다
    homeShownTicket=null;homeRepos=[];picked='';homeReposState='idle';
    $('t-login').textContent='';$('t-avatar').replaceChildren();$('dd-list').replaceChildren();setPicked('');closeDd();homeOrgs=[];homeOrgsState='idle';homeOrgsPublicOnly=false;orgRepos.clear();homeInstalls=[];homeInstallsState='idle';ddOrg='';ddSrc='mine';
    const c=$('setup-form');c.classList.remove('back');void c.offsetWidth;if(!reduceMotion())c.classList.add('back');
  }
}

function fillTicket(){
  $('t-login').textContent='@'+auth.login;
  const box=$('t-avatar');box.replaceChildren();
  const fallback=()=>{box.replaceChildren();box.append(svgIcon('M8 1.8a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM2.5 14c.7-2.7 2.8-4.3 5.5-4.3s4.8 1.6 5.5 4.3z','t-avatar-ico'))};
  if(auth.avatar){const img=new Image();img.alt='';img.width=44;img.height=44;img.src=auth.avatar+(auth.avatar.includes('?')?'&':'?')+'s=96';img.onerror=fallback;box.append(img)}else fallback();
  const last=store.get(PICKED+identity())||'';
  setPicked(parseRepo(last)||'');
}
$('t-logout').onclick=()=>logout();

// ---------- 노선도 보기 ----------
let going=false;
function goRepo(r,btn){
  if(going)return;going=true;
  if(btn){btn.classList.add('loading');btn.disabled=true;btn.querySelector('.go-text').textContent='불러오는 중…'}
  addRecent(r);
  // 마감일은 노선도 화면에서 정한다. 저장소마다 이 브라우저에 기억해 둔 값을 노선도가 다시 불러온다.
  openRepo(r,curDue());
}
$('ticket').onsubmit=e=>{
  e.preventDefault();
  if(!picked){$('ticket-error').textContent='노선도를 볼 저장소를 골라 주세요.';openDd();return}
  store.set(PICKED+identity(),picked);
  goRepo(picked,$('ticket').querySelector('.go-btn'));
};
// 뒤로 가기로 돌아왔을 때 버튼이 「불러오는 중」에 멈춰 있지 않게
addEventListener('pageshow',e=>{if(e.persisted){going=false;for(const b of document.querySelectorAll('.go-btn')){b.classList.remove('loading');b.disabled=false;b.querySelector('.go-text').textContent='노선도 보기'}}});

// ---------- 저장소 목록 (로그인 사용자) ----------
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
  if(r.status===401){dropAccountLists();auth.loggedIn=false;store.set(AUTHPREF,'none');renderAuth();showAuthResult('session');throw new Error('session')}
  if(!r.ok)throw new Error(r.status===403||r.status===429?'GitHub 조회 한도에 걸렸어요. 잠시 뒤 다시 시도해 주세요.':'저장소 목록을 불러오지 못했어요.');
  const items=(await r.json()).filter(x=>x&&typeof x.full_name==='string'&&parseRepo(x.full_name)===x.full_name);
  session.set(REPOS+identity(),JSON.stringify({at:Date.now(),etag:r.headers.get('etag'),items}));
  return items;
}
// 조직 목록 · 조직 저장소: 10분 동안 이 탭에 저장해 두고 다시 쓴다
async function fetchList(url,key,label){
  try{const c=JSON.parse(session.get(key)||'null');if(c&&Array.isArray(c.items)&&Date.now()-c.at<REPOS_TTL)return {items:c.items,meta:c.meta||''}}catch{}
  const r=await withLock(async()=>{
    let x=await fetch(url,{credentials:'same-origin',cache:'no-store'});
    if(x.status===409)x=await fetch(url,{headers:{'X-Auth-Retry':'1'},credentials:'same-origin',cache:'no-store'});
    return x;
  });
  noteRate(r.headers);
  if(r.status===401){dropAccountLists();auth.loggedIn=false;store.set(AUTHPREF,'none');renderAuth();showAuthResult('session');throw new Error('session')}
  if(r.status===404)throw new Error(url.includes('install')?'연결 정보가 바뀌었어요. 목록을 새로고침해 주세요.':'조직을 찾지 못했어요. 이름을 확인해 주세요.');
  if(!r.ok)throw new Error(r.status===403||r.status===429?'GitHub 조회 한도에 걸렸어요. 잠시 뒤 다시 시도해 주세요.':label+'을(를) 불러오지 못했어요.');
  const items=await r.json(),meta=r.headers.get('x-gitmetro-orgs')||'';session.set(key,JSON.stringify({at:Date.now(),items,meta}));return {items,meta};
}
// 조직: 공개로 속한 조직 + 내 저장소 목록에 보이는 조직 (비공개 멤버십도 저장소가 보이면 포함)
function orgList(){
  const m=new Map();
  for(const o of homeOrgs)if(o&&typeof o.login==='string'&&/^[A-Za-z0-9-]{1,39}$/.test(o.login))m.set(o.login.toLowerCase(),{login:o.login,avatar:safeAvatar(o.avatar_url)});
  for(const x of homeRepos)if(x.owner_type==='org'){const o=x.full_name.split('/')[0];if(!m.has(o.toLowerCase()))m.set(o.toLowerCase(),{login:o,avatar:''})}
  if(ddOrg&&!m.has(ddOrg.toLowerCase()))m.set(ddOrg.toLowerCase(),{login:ddOrg,avatar:'',typed:true});
  return [...m.values()];
}
async function loadOrgs(){
  if(homeOrgsState==='ok'||homeOrgsState==='loading')return;
  homeOrgsState='loading';drawDd();
  try{const o=await fetchList('/api/github/orgs',ORGS+identity(),'조직 목록');homeOrgs=o.items;homeOrgsPublicOnly=o.meta==='public';homeOrgsState='ok'}
  catch(e){if(e.message==='session')return;homeOrgsState=e.message}
  if(!ddOrg){const l=orgList();if(l.length===1)ddOrg=l[0].login}
  if(ddOrg)loadOrgRepos(ddOrg);else drawDd();
}
async function loadOrgRepos(org){
  const k=org.toLowerCase(),cur=orgRepos.get(k);
  if(cur&&(cur.state==='ok'||cur.state==='loading')){drawDd();return}
  orgRepos.set(k,{state:'loading',items:[]});drawDd();
  try{const items=(await fetchList('/api/github/org-repos?org='+encodeURIComponent(org)+'&page=1',ORGREPOS+identity()+':'+k,'조직 저장소')).items.filter(x=>x&&typeof x.full_name==='string'&&parseRepo(x.full_name)===x.full_name);orgRepos.set(k,{state:'ok',items})}
  catch(e){if(e.message==='session')return;orgRepos.set(k,{state:e.message,items:[]})}
  drawDd();
}
// ---------- GitHub App 방식: 설치한 계정 · 조직의 저장소 ----------
async function loadInstalls(force){
  if(homeInstallsState==='loading')return;
  if(force){try{for(const k of Object.keys(sessionStorage))if(k.startsWith(INSTALLS+identity()))sessionStorage.removeItem(k)}catch{}}
  homeInstallsState='loading';drawDd();
  const pubTask=loadPublic();pubTask.catch(()=>{});
  try{
    const list=(await fetchList('/api/github/installs',INSTALLS+identity(),'설치 목록')).items.filter(x=>x&&Number.isInteger(x.id)&&typeof x.account==='string');
    homeInstalls=list.map(x=>({...x,repos:[],state:'loading'}));drawDd();
    await Promise.all(homeInstalls.map(async x=>{
      try{x.repos=(await fetchList('/api/github/install-repos?id='+x.id+'&page=1',INSTALLS+identity()+':'+x.id,'저장소 목록')).items.filter(r=>r&&typeof r.full_name==='string'&&parseRepo(r.full_name)===r.full_name);x.state='ok'}
      catch(e){if(e.message==='session')throw e;x.state=e.message}
    }));
    await pubTask;
    homeInstallsState='ok';
  }catch(e){if(e.message==='session')return;homeInstallsState=e.message}
  drawDd();
  if(homeInstallsState==='ok')autoPickInstalled();
}
// 설치할 때 고른 저장소를 그대로 가져온다.
// 방금 설치하고 돌아왔으면: 저장소가 하나면 바로 노선도로, 여러 개면 그 계정의 첫 저장소를 골라 두고 목록을 연다.
// 평소에는: 아직 고른 저장소가 없고 연결된 저장소가 딱 하나면 미리 골라 둔다.
function autoPickInstalled(){
  const just=session.get(JUSTINSTALLED);session.del(JUSTINSTALLED);
  const all=homeInstalls.flatMap(x=>x.repos.map(r=>r.full_name));
  if(just==='request'){showAuthResult('requested');openDd();return}
  if(just){
    // 방금 설치한 곳을 정확히 찾았을 때만 그 저장소로 바로 간다 (다른 계정 저장소로 잘못 넘어가지 않게)
    const ins=homeInstalls.find(x=>String(x.id)===just);
    const list=ins?ins.repos.map(r=>r.full_name):[];
    if(list.length===1){setPicked(list[0]);goRepo(list[0],$('ticket').querySelector('.go-btn'));return}
    if(list.length)setPicked(list[0]);
    openDd();return;
  }
  if(!picked&&all.length===1)setPicked(all[0]);
}
// 설치하지 않아도 볼 수 있는 공개 저장소: 내 계정 + 공개로 표시한 조직 멤버십 (조직은 최대 12곳)
async function loadPublic(){
  const ok=r=>r&&typeof r.full_name==='string'&&parseRepo(r.full_name)===r.full_name&&!r.archived;
  const groups=[];
  try{groups.push({account:auth.login,type:'user',repos:(await fetchList('/api/github/public-repos?page=1',INSTALLS+identity()+':pub','저장소 목록')).items.filter(ok)})}catch(e){if(e.message==='session')throw e}
  try{
    const orgs=(await fetchList('/api/github/orgs',INSTALLS+identity()+':orgs','조직 목록')).items.filter(o=>o&&typeof o.login==='string'&&/^[A-Za-z0-9-]{1,39}$/.test(o.login)).slice(0,12);
    const lists=await Promise.all(orgs.map(o=>fetchList('/api/github/org-repos?org='+encodeURIComponent(o.login)+'&page=1',INSTALLS+identity()+':org:'+o.login.toLowerCase(),'조직 저장소').then(x=>x.items.filter(ok)).catch(e=>{if(e.message==='session')throw e;return []})));
    orgs.forEach((o,i)=>groups.push({account:o.login,type:'org',avatar_url:o.avatar_url,repos:lists[i]}));
  }catch(e){if(e.message==='session')throw e}
  homePub=groups;
}
function installButton(text,cls){const a=el('a',undefined,cls);a.href=installHref();a.append(el('span',text));return a}
function drawInstalls(list,q,match,none){
  const box=$('dd-orgs');box.hidden=true;box.replaceChildren();
  if(homeInstallsState==='loading'&&!homeInstalls.length){list.append(el('p','설치한 계정 · 조직의 저장소를 불러오는 중이에요…','dd-msg'));return}
  if(homeInstallsState!=='ok'&&homeInstallsState!=='loading'&&homeInstallsState!=='idle'){const m=el('p',homeInstallsState+' ','dd-msg');const b=el('button','다시 불러오기','dd-retry');b.type='button';b.onclick=()=>loadInstalls(true);m.append(b);list.append(m);return}
  // 설치한 곳의 저장소와 겹치지 않는 공개 저장소만 따로 묶는다
  const seen=new Set(homeInstalls.flatMap(x=>x.repos.map(r=>r.full_name.toLowerCase())));
  const pub=homePub.map(g=>({...g,repos:g.repos.filter(r=>!seen.has(r.full_name.toLowerCase()))})).filter(g=>g.repos.length);
  if(homeInstallsState==='ok'&&!homeInstalls.length&&!pub.length){
    const e=el('div',undefined,'dd-empty-app');
    e.append(el('p','아직 IssuRO에 연결한 저장소가 없어요.','dd-empty-t'),el('p','GitHub에서 내 계정이나 조직을 고르고, 노선도로 볼 저장소를 선택해 주세요. 비공개 저장소도 읽기 전용으로 볼 수 있어요.','dd-empty-s'),installButton('GitHub에서 저장소 고르기','dd-install primary'));
    list.append(e);return;
  }
  const known=new Map();for(const x of [...homePub,...homeInstalls])for(const r of x.repos)known.set(r.full_name.toLowerCase(),r);
  const recentPicks=[...new Set([store.get(PICKED+identity())||'',...recent()].filter(Boolean))].slice(0,3).map(n=>known.get(n.toLowerCase())||{full_name:n,description:''}).filter(match);
  if(recentPicks.length){list.append(el('p','최근 선택한 저장소','dd-group'));for(const x of recentPicks)list.append(repoButton(x))}
  let shown=0;
  for(const x of homeInstalls){
    const items=x.repos.filter(match);if(q&&!items.length)continue;
    const h=el('p',undefined,'dd-group dd-inst');const av=el('span',undefined,'dd-org-av');
    const src=safeAvatar(x.avatar_url);if(src){const img=document.createElement('img');img.src=src;img.alt='';img.referrerPolicy='no-referrer';av.append(img)}else av.textContent=x.account.slice(0,1).toUpperCase();
    h.append(av,el('span',x.account),el('small',x.type==='org'?'조직':'내 계정'));list.append(h);
    if(x.state==='loading'&&!items.length)list.append(el('p','불러오는 중이에요…','dd-msg'));
    else if(x.state!=='ok'&&!items.length)list.append(el('p',x.state,'dd-msg'));
    else if(!items.length)list.append(el('p','고른 저장소가 없어요.','dd-msg'));
    for(const r of items){shown++;list.append(repoButton(r))}
  }
  const pubShown=pub.map(g=>({...g,items:g.repos.filter(match)})).filter(g=>g.items.length);
  if(pubShown.length){
    list.append(el('p','공개 저장소 · 연결 없이 볼 수 있어요','dd-group dd-pub-title'));
    for(const g of pubShown){
      const h=el('p',undefined,'dd-group dd-inst dd-pub');const av=el('span',undefined,'dd-org-av');
      const src=safeAvatar(g.avatar_url);if(src){const img=document.createElement('img');img.src=src;img.alt='';img.referrerPolicy='no-referrer';av.append(img)}else av.textContent=g.account.slice(0,1).toUpperCase();
      h.append(av,el('span',g.account),el('small',g.type==='org'?'조직 · 공개':'내 계정 · 공개'));list.append(h);
      for(const r of g.items){shown++;list.append(repoButton(r))}
    }
  }
  if(q&&!shown&&!recentPicks.length)list.append(none());
  const foot=el('div',undefined,'dd-app-foot');
  foot.append(installButton('+ 조직 · 저장소 더 가져오기','dd-install'));
  const rf=el('button','목록 새로고침','dd-retry dd-refresh');rf.type='button';rf.onclick=()=>loadInstalls(true);foot.append(rf);
  foot.prepend(el('p','조직의 비공개 저장소나 목록에 없는 조직은 그 조직에 IssuRO를 연결하면 보여요. 관리자는 바로 설치하고, 멤버는 설치를 요청할 수 있어요.','dd-org-help'));
  list.append(foot);
}

function setSrc(src){
  ddSrc=src;store.set(DDSRC+identity(),src+(ddOrg?':'+ddOrg:''));$('dd-q').value='';
  if(src==='org')loadOrgs();
  drawDd();
}
function pickOrg(org){ddOrg=org;store.set(DDSRC+identity(),'org:'+org);$('dd-q').value='';loadOrgRepos(org)}
for(const b of document.querySelectorAll('.dd-src-b'))b.onclick=()=>setSrc(b.dataset.src);

async function loadRepos(force){
  homeReposState='loading';drawDd();
  try{homeRepos=await fetchRepos(force);homeReposState='ok'}
  catch(e){if(e.message==='session')return;homeReposState=e.message}
  drawDd();
}

function setPicked(r){
  picked=r;const v=$('dd-val');v.replaceChildren();
  if(r){const [o,n]=r.split('/');v.append(el('span',o+' / ','dd-owner'),el('b',n));v.classList.remove('empty');$('ticket-error').textContent=''}
  else{v.textContent='저장소를 선택하세요';v.classList.add('empty')}
}
function openDd(){const p=$('dd-pop');if(!p.hidden)return;if(auth.mode!=='app'){const v=(store.get(DDSRC+identity())||'mine').split(':');ddSrc=v[0]==='org'?'org':'mine';if(v[1]&&/^[A-Za-z0-9-]{1,39}$/.test(v[1]))ddOrg=v[1];if(ddSrc==='org')loadOrgs()}p.hidden=false;$('dd').classList.add('open');$('dd-btn').setAttribute('aria-expanded','true');$('dd-q').value='';drawDd();setTimeout(()=>$('dd-q').focus(),0)}
function closeDd(){const p=$('dd-pop');if(p.hidden)return;p.hidden=true;$('dd').classList.remove('open');$('dd-btn').setAttribute('aria-expanded','false')}
$('dd-btn').onclick=e=>{e.stopPropagation();$('dd-pop').hidden?openDd():closeDd()};
$('dd-pop').onclick=e=>e.stopPropagation();
document.addEventListener('click',closeDd);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('dd-pop').hidden){closeDd();$('dd-btn').focus()}});
$('dd-q').oninput=drawDd;
$('dd-q').onkeydown=e=>{if(e.key==='ArrowDown'){e.preventDefault();const f=$('dd-list').querySelector('.dd-item');if(f)f.focus()}};
$('dd-list').onkeydown=e=>{
  if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return;e.preventDefault();
  const items=[...$('dd-list').querySelectorAll('.dd-item')],i=items.indexOf(document.activeElement);
  const n=e.key==='ArrowDown'?Math.min(items.length-1,i+1):i-1;if(n<0)$('dd-q').focus();else items[n].focus();
};
function pickManual(){
  const r=parseRepo($('dd-manual').value);
  if(!r){$('dd-manual').focus();$('ticket-error').textContent='owner/repo 형식이나 GitHub 주소로 넣어 주세요.';return}
  $('dd-manual').value='';setPicked(r);closeDd();$('ticket').querySelector('.go-btn').focus();
}
$('dd-manual-go').onclick=pickManual;
$('dd-manual').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();pickManual()}};

function repoButton(x){
  const b=el('button',undefined,'dd-item'+(x.full_name===picked?' on':''));b.type='button';b.setAttribute('role','option');b.setAttribute('aria-selected',String(x.full_name===picked));
  const [o,n]=x.full_name.split('/');const t=el('span',undefined,'dd-name');t.append(el('span',o+' / ','dd-owner'),el('b',n));b.append(t);
  if(x.private)t.append(el('span','비공개','dd-private'));
  if(x.description)b.append(el('span',x.description,'dd-desc'));
  b.onclick=()=>{setPicked(x.full_name);closeDd();$('ticket').querySelector('.go-btn').focus()};
  return b;
}
function drawOrgs(){
  const box=$('dd-orgs');box.replaceChildren();box.hidden=ddSrc!=='org';if(ddSrc!=='org')return;
  const orgs=orgList();
  if(homeOrgsState==='loading'&&!orgs.length){box.append(el('p','조직을 불러오는 중이에요…','dd-msg'));return}
  if(homeOrgsState!=='ok'&&homeOrgsState!=='loading'&&homeOrgsState!=='idle'){const m=el('p',homeOrgsState+' ','dd-msg');const b=el('button','다시 불러오기','dd-retry');b.type='button';b.onclick=()=>{homeOrgsState='idle';loadOrgs()};m.append(b);box.append(m)}
  const row=el('div',undefined,'dd-org-row');
  for(const o of orgs){
    const b=el('button',undefined,'dd-org'+(ddOrg.toLowerCase()===o.login.toLowerCase()?' on':''));b.type='button';b.setAttribute('aria-pressed',String(ddOrg.toLowerCase()===o.login.toLowerCase()));
    const av=el('span',undefined,'dd-org-av');if(o.avatar){const img=document.createElement('img');img.src=o.avatar;img.alt='';img.referrerPolicy='no-referrer';av.append(img)}else av.textContent=o.login.slice(0,1).toUpperCase();
    b.append(av,el('span',o.login));b.onclick=()=>pickOrg(o.login);row.append(b);
  }
  const f=el('div',undefined,'dd-org-add');const inp=document.createElement('input');inp.type='text';inp.placeholder='조직 이름 직접 입력';inp.setAttribute('aria-label','조직 이름 직접 입력');inp.autocomplete='off';inp.spellcheck=false;
  const go=el('button','열기');go.type='button';
  f.append(inp,go);inp.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();go.click()}};go.onclick=()=>{const v=inp.value.trim().replace(/^@/,'').replace(/^https?:\/\/github\.com\//i,'').replace(/\/.*$/,'');if(!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(v)){inp.focus();$('ticket-error').textContent='조직 이름을 확인해 주세요.';return}$('ticket-error').textContent='';pickOrg(v)};
  row.append(f);box.append(row);
  if(homeOrgsPublicOnly){const n=el('p','공개로 표시한 조직만 보여요. ','dd-relogin');const a=el('a','다시 로그인하면 내 조직이 모두 나와요');a.href=loginHref();n.append(a);box.append(n)}
  else if(homeOrgsState==='ok'){
    // 조직이 OAuth 앱 접근을 막아 두면(새 조직은 기본으로 켜져 있음) 목록에 안 나온다. 허용받는 방법을 알려 준다.
    const n=el('p',orgs.length?'다른 조직이 안 보이면 그 조직이 외부 앱 접근을 막아 둔 거예요. ':'조직이 안 보이면 그 조직이 외부 앱 접근을 막아 둔 거예요. ','dd-relogin dd-help');
    const a=el('a','GitHub에서 IssuRO 접근 허용하기');a.href='https://github.com/settings/applications';a.target='_blank';a.rel='noopener';
    n.append(a,el('span',' (Authorized OAuth Apps → IssuRO → 조직 옆 Request, 관리자는 Grant)','dd-help-sub'));box.append(n);
  }
}
function drawDd(){
  const appMode=auth.mode==='app';$('dd').classList.toggle('app-mode',appMode);
  for(const b of document.querySelectorAll('.dd-src-b')){const on=b.dataset.src===ddSrc;b.classList.toggle('on',on);b.setAttribute('aria-checked',String(on))}
  drawOrgs();
  const list=$('dd-list');list.replaceChildren();
  const q=$('dd-q').value.trim().toLowerCase(),me=(auth.login||'').toLowerCase();
  const match=x=>!q||x.full_name.toLowerCase().includes(q)||(x.description||'').toLowerCase().includes(q);
  const none=()=>el('p','「'+$('dd-q').value.trim()+'」에 맞는 저장소가 없어요. 아래에 주소를 직접 넣어 보세요.','dd-msg');
  if(appMode){$('dd-q').placeholder='저장소 검색';drawInstalls(list,q,match,none);return}
  if(ddSrc==='org'){
    $('dd-q').placeholder=ddOrg?ddOrg+' 저장소 검색':'저장소 검색';
    if(!ddOrg){if(homeOrgsState==='ok'||homeOrgsState==='idle')list.append(el('p',orgList().length?'위에서 조직을 골라 주세요.':'불러온 조직이 없어요. 조직 이름을 직접 넣으면 그 조직의 공개 저장소를 볼 수 있어요.','dd-msg'));return}
    const st=orgRepos.get(ddOrg.toLowerCase())||{state:'idle',items:[]};
    if(st.state==='loading'||st.state==='idle'){list.append(el('p',ddOrg+' 저장소를 불러오는 중이에요…','dd-msg'));return}
    if(st.state!=='ok'){const m=el('p',st.state+' ','dd-msg');const b=el('button','다시 불러오기','dd-retry');b.type='button';b.onclick=()=>{orgRepos.delete(ddOrg.toLowerCase());loadOrgRepos(ddOrg)};m.append(b);list.append(m);return}
    const items=st.items.filter(match);
    if(items.length){list.append(el('p',ddOrg+' 저장소','dd-group'));for(const x of items)list.append(repoButton(x))}
    else list.append(q?none():el('p',ddOrg+'에 볼 수 있는 공개 저장소가 없어요.','dd-msg'));
    list.append(el('p','조직의 공개 저장소만 보여요.','dd-note'));
    return;
  }
  $('dd-q').placeholder='저장소 검색';
  if(homeReposState==='loading'&&!homeRepos.length){list.append(el('p','내 저장소를 불러오는 중이에요…','dd-msg'));return}
  if(homeReposState!=='ok'&&homeReposState!=='loading'&&homeReposState!=='idle'){
    const m=el('p',homeReposState+' ','dd-msg');const b=el('button','다시 불러오기','dd-retry');b.type='button';b.onclick=()=>loadRepos(true);m.append(b);list.append(m);return;
  }
  const known=new Map(homeRepos.map(x=>[x.full_name.toLowerCase(),x]));
  const recentPicks=[...new Set([store.get(PICKED+identity())||'',...recent()].filter(Boolean))].slice(0,3).map(n=>known.get(n.toLowerCase())||{full_name:n,description:'',recent:true}).filter(match);
  const mine=homeRepos.filter(x=>x.full_name.split('/')[0].toLowerCase()===me&&match(x));
  const others=homeRepos.filter(x=>x.full_name.split('/')[0].toLowerCase()!==me&&x.owner_type!=='org'&&match(x));
  const group=(title,items)=>{if(!items.length)return;list.append(el('p',title,'dd-group'));for(const x of items)list.append(repoButton(x))};
  group('최근 선택한 저장소',recentPicks);group('내 저장소',mine);group('협업 저장소',others);
  if(!list.childNodes.length)list.append(q?none():el('p','볼 수 있는 공개 저장소가 없어요. 조직 저장소에서 고르거나 아래에 주소를 직접 넣어 보세요.','dd-msg'));
  list.append(el('p','공개 저장소만 보여요.','dd-note'));
}

// ---------- 하단 예시 노선도 (실제 데이터와 무관한 그림) ----------
const MAP_ST=[
  {x:150,y:162,line:'indigo',kind:'done',no:3,name:'로그인',label:[158,90],state:'완료'},
  {x:251,y:310,line:'coral',kind:'open',no:2,name:'DB 설계',state:'바로 시작'},
  {x:325,y:166,line:'mint',kind:'open',no:4,name:'디자인 시스템',state:'바로 시작'},
  {x:430,y:226,line:'indigo',kind:'done',no:7,name:'인증',label:[436,128],state:'완료'},
  {x:632,y:242,line:'all',kind:'xfer',no:8,name:'공통 API',state:'세 노선이 이 이슈를 기다려요'},
  {x:805,y:312,line:'mint',kind:'open',no:11,name:'알림',state:'기다리는 중'},
  {x:837,y:202,line:'indigo',kind:'work',no:9,name:'검색 기능',state:'진행 중',main:true},
  {x:1056,y:203,line:'indigo',kind:'open',no:12,name:'결제',label:[1062,132],state:'바로 시작'},
  {x:1145,y:268,line:'coral',kind:'open',no:13,name:'정산',state:'기다리는 중'},
  {x:1358,y:320,line:'coral',kind:'open',no:16,name:'모니터링',state:'기다리는 중'},
  {x:1440,y:184,line:'indigo',kind:'done',no:15,name:'배포',label:[1444,116],state:'완료'},
];
const LINE_COLOR={indigo:'#5035F5',mint:'#3FC97A',coral:'#FF6F79',all:'#5035F5'};
const NS='http://www.w3.org/2000/svg';
const sv=(tag,attrs,parent)=>{const n=document.createElementNS(NS,tag);for(const[k,v]of Object.entries(attrs||{}))n.setAttribute(k,v);if(parent)parent.append(n);return n};
let mapTip=null,mapReady=false;

function buildMap(){
  const g=$('map-sts');if(!g||mapReady)return;mapReady=true;
  const color=s=>s.line==='mint'&&s.x>900?LINE_COLOR.coral:LINE_COLOR[s.line];
  for(const s of MAP_ST){
    const st=sv('g',{class:'st k-'+s.kind,tabindex:'0',role:'button','aria-label':'#'+s.no+' '+s.name+', '+s.state,'data-line':s.line,style:'--c:'+color(s)+';--d:'+Math.round(s.x/1585*1100+200)+'ms'},g);
    st._s=s;
    if(s.label){
      sv('line',{x1:s.x,y1:s.label[1]+14,x2:s.x,y2:s.y-24,class:'stem'},st);
      const t=sv('text',{x:s.label[0],y:s.label[1],'text-anchor':'middle',class:'lbl'},st);t.textContent='#'+s.no+' '+s.name;
    }
    if(s.main)sv('line',{x1:s.x,y1:176,x2:s.x,y2:s.y-22,class:'stem'},st);
    const dot=sv('g',{class:'dot',transform:'translate('+s.x+' '+s.y+')'},st);
    if(s.kind==='xfer'){sv('circle',{r:34,class:'halo'},dot);sv('circle',{r:22,class:'ring-out'},dot);sv('circle',{r:12,class:'ring-in'},dot)}
    else if(s.kind==='done'){sv('circle',{r:19,class:'fill'},dot);sv('path',{d:'M-8 0l5.5 5.5L8.5-5.5',class:'chk'},dot)}
    else if(s.kind==='work'){sv('circle',{r:16,class:'work'},dot)}
    else sv('circle',{r:12,class:'open'},dot);
    sv('circle',{r:30,class:'hit'},dot);
    const show=()=>showMapTip(st),hide=()=>showMapTip(null);
    st.addEventListener('mouseenter',show);st.addEventListener('mouseleave',hide);
    st.addEventListener('focus',show);st.addEventListener('blur',hide);
    st.addEventListener('click',e=>{e.stopPropagation();mapTip===st?showMapTip(null):showMapTip(st)});
    st.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();showMapTip(st)}else if(e.key==='Escape'){showMapTip(null);st.blur()}});
  }
  $('hmap').addEventListener('click',()=>showMapTip(null));
  addEventListener('resize',()=>placeTip());
  fitMap();matchMedia('(max-width:760px)').addEventListener('change',fitMap);
  showMapTip(null);
  startMapAnimation();
}

// 툴팁: 기본은 진행 중인 #9, 다른 역에 올리면 그 역으로 옮긴다
function showMapTip(st){
  const svg=$('map-svg');mapTip=st;
  for(const x of svg.querySelectorAll('.st'))x.classList.toggle('hot',x===st);
  svg.classList.remove('dim-indigo','dim-mint','dim-coral','xfer-on');
  if(st){const l=st._s.line;if(l==='all')svg.classList.add('xfer-on');else for(const k of ['indigo','mint','coral'])if(k!==l)svg.classList.add('dim-'+k)}
  const s=st?st._s:MAP_ST.find(x=>x.main);
  $('mt-state').textContent=s.state;$('mt-name').textContent='#'+s.no+' '+s.name;
  $('map-tip').className='map-tip'+($('map-tip').classList.contains('ready')?' ready':'')+(s.kind==='work'?' is-work':s.kind==='done'?' is-done':s.kind==='xfer'?' is-xfer':s.state==='기다리는 중'?' is-wait':' is-open')+(st&&!st._s.main?' moved':'');
  // 라벨이 있는 역이나 기본 #9 위에 다른 라벨이 겹치지 않게 기본 라벨 숨김
  svg.classList.toggle('tip-other',!!st&&!st._s.main);
  placeTip();
}
// 모바일에서는 노선도 가운데(환승역 · 진행 중 역)만 크게 보여 준다
const MOBILE_Q='(max-width:760px)';
function fitMap(){
  const svg=$('map-svg'),m=matchMedia(MOBILE_Q).matches;if(!svg)return;
  svg.setAttribute('viewBox',m?'500 70 620 290':'0 0 1585 400');
  const inp=$('repo-input');if(inp)inp.placeholder=m?'저장소 주소를 넣어 주세요':'GitHub 저장소 주소를 넣어 주세요 (예: owner/repo)';
  placeTip();
}
function placeTip(){
  const svg=$('map-svg'),tip=$('map-tip'),sec=$('hmap');if(!svg||!svg.getScreenCTM())return;
  const s=mapTip?mapTip._s:MAP_ST.find(x=>x.main);
  const m=svg.getScreenCTM(),p=svg.createSVGPoint();p.x=s.x;p.y=s.y;const q=p.matrixTransform(m),r=sec.getBoundingClientRect();
  const off=(s.kind==='xfer'?30:s.kind==='done'?24:20)+ (s.main&&!mapTip?14:8);
  let x=q.x-r.left;const half=tip.offsetWidth/2;x=Math.max(half+8,Math.min(r.width-half-8,x));
  tip.style.left=x+'px';tip.style.top=(q.y-r.top-off*m.a)+'px';
  // 노선이 다 그려진 뒤(또는 움직임 줄이기)에 툴팁을 보여 준다
  if(r.width&&(!svg.classList.contains('enter')||svg.classList.contains('train-on')))requestAnimationFrame(()=>tip.classList.add('ready'));
}

// 열차: 인디고 노선의 실제 경로를 따라 움직이고, 역에서 잠깐 선다
let trainRaf=0,trainPaused=false,trainVisible=true,trainT0=0,trainElapsed=0,trainPlan=null;
function planTrain(){
  const path=$('indigo-path'),L=path.getTotalLength();
  const at=x=>{let lo=0,hi=L;for(let i=0;i<30;i++){const mid=(lo+hi)/2;if(path.getPointAtLength(mid).x<x)lo=mid;else hi=mid}return (lo+hi)/2};
  const stops=[0,...MAP_ST.filter(s=>s.line==='indigo'||s.line==='all').map(s=>at(s.x)),L];
  stops.sort((a,b)=>a-b);
  const segs=[];let t=0;const speed=(L)/17000; // 이동만 약 17초 + 정차
  for(let i=0;i<stops.length-1;i++){
    const d=stops[i+1]-stops[i];if(d<1)continue;
    const dur=Math.max(500,d/speed);segs.push({a:stops[i],b:stops[i+1],t0:t,t1:t+dur});t+=dur;
    if(i+1<stops.length-1){segs.push({a:stops[i+1],b:stops[i+1],t0:t,t1:t+750});t+=750}
  }
  return {path,segs,total:t};
}
const ease=u=>u<.5?2*u*u:1-Math.pow(-2*u+2,2)/2;
function trainFrame(now){
  trainRaf=0;if(trainPaused||!trainVisible||document.hidden)return;
  const plan=trainPlan,t=(trainElapsed+(now-trainT0))%plan.total;
  const seg=plan.segs.find(s=>t>=s.t0&&t<s.t1)||plan.segs[plan.segs.length-1];
  const u=seg.t1>seg.t0?ease((t-seg.t0)/(seg.t1-seg.t0)):0;
  const p=plan.path.getPointAtLength(seg.a+(seg.b-seg.a)*u);
  $('map-train').setAttribute('transform','translate('+p.x.toFixed(1)+' '+p.y.toFixed(1)+')');
  trainRaf=requestAnimationFrame(trainFrame);
}
function runTrain(){if(trainRaf||trainPaused||!trainVisible||document.hidden||!trainPlan)return;trainT0=performance.now();trainRaf=requestAnimationFrame(trainFrame)}
function stopTrain(){if(trainRaf){cancelAnimationFrame(trainRaf);trainRaf=0}trainElapsed+=performance.now()-trainT0}
function startMapAnimation(){
  const svg=$('map-svg');
  if(reduceMotion()){svg.classList.add('static');return}
  // 노선이 왼쪽에서 오른쪽으로 그려지고, 역이 차례로 나타난 뒤 열차가 출발한다
  for(const p of svg.querySelectorAll('.ln')){const L=Math.ceil(p.getTotalLength());p.style.strokeDasharray=L;p.style.strokeDashoffset=L}
  svg.classList.add('enter');
  requestAnimationFrame(()=>requestAnimationFrame(()=>svg.classList.add('drawn')));
  trainPlan=planTrain();
  trainElapsed=trainPlan.segs.find(s=>s.a<=trainPlan.path.getTotalLength()*0.62&&s.b>=trainPlan.path.getTotalLength()*0.62)?.t0||0;
  setTimeout(()=>{svg.classList.add('train-on');placeTip();runTrain()},1500);
  if('IntersectionObserver' in window)new IntersectionObserver(es=>{trainVisible=es[0].isIntersecting;trainVisible?runTrain():stopTrain()}).observe($('hmap'));
  document.addEventListener('visibilitychange',()=>document.hidden?stopTrain():runTrain());
}

// ---------- 예시 보기: API 없이 샘플 데이터로 실제 노선도 화면 ----------
function exampleData(){
  const P=(login,id)=>({login,avatar_url:''});
  const I=(n,title,who,state,body,labels)=>({number:n,title,state:state||'open',state_reason:state==='closed'?'completed':null,body:body||'',assignees:who?[P(who)]:[],labels:labels||[]});
  const dep=(...n)=>'### 선행\n'+n.map(x=>'- #'+x).join('\n');
  const items=[
    I(1,'서비스 기획 확정','minsu','closed'),
    I(2,'DB 스키마 설계','jiwoo','closed'),
    I(3,'로그인 화면','seoyeon','closed',dep(1)),
    I(4,'디자인 시스템 정리','seoyeon','closed',dep(1)),
    I(5,'회원가입 API','jiwoo','open',dep(2),['in progress']),
    I(6,'회원가입 화면','seoyeon','open',dep(4,5)),
    I(7,'인증 미들웨어','jiwoo','closed',dep(2)),
    I(8,'공통 API 클라이언트','minsu','open',dep(7),['in progress']),
    I(9,'검색 기능','dohyun','open',dep(8)),
    I(10,'검색 결과 화면','seoyeon','open',dep(8,9),['in progress']),
    I(11,'알림 설정','dohyun','open',dep(8)),
    I(12,'결제 연동','minsu','open',dep(8),['contract ready']),
    I(13,'정산 리포트','jiwoo','open',dep(12)),
    I(14,'관리자 대시보드','dohyun','open'),
    I(15,'배포 파이프라인','minsu','open',dep(99)),
    I(16,'모니터링 알림','jiwoo','open'),
    I(17,'접근성 점검',null,'open'),
    I(18,'알림 템플릿','dohyun','open',dep(19)),
    I(19,'알림 문구 정리','seoyeon','open',dep(18)),
  ];
  return {pages:[{etag:'',count:items.length,items:items.map(slim),prs:[{n:20,d:false,t:[14]}]}],branches:[{names:['11-notification']}]};
}
function showExample(){
  repo='example/gitmetro';
  $('setup').hidden=true;$('dash').hidden=false;$('dash').classList.add('is-example');
  document.title='예시 노선도 | IssuRO';$('title').textContent='예시 노선도';
  const a=$('repo-link');a.removeAttribute('href');a.textContent='예시 노선도 · 실제 저장소가 아니에요';
  for(const id of ['refresh','share'])$(id).hidden=true;
  $('change').textContent='내 저장소로 보기';$('change').onclick=()=>{location.href=window.GITMETRO_HOME||'/'};
  updateDeadline();
  const d=exampleData();list=assemble(d.pages,d.branches);capped=false;render();
  setStatus('예시 데이터로 그린 노선도예요. GitHub를 조회하지 않아요.');
  const r=$('rate');if(r)r.replaceChildren();
}

if($('map-svg'))buildMap();
