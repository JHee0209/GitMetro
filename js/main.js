// 시작 화면, 버튼, 처음 실행
'use strict';

// ---------- 시작 화면 ----------
function showSetup(){
  $('setup').hidden=false;$('dash').hidden=true;document.title='IssuRO — GitHub 이슈 노선도';
  $('repo-input').value=parseRepo(new URLSearchParams(location.search).get('repo')||'')||'';
  $('token-saved').hidden=!getToken();
  renderHome();
}
$('setup-form').onsubmit=e=>{
  e.preventDefault();
  const r=parseRepo($('repo-input').value);
  if(!r){$('setup-error').textContent='저장소 주소를 확인해 주세요. owner/repo 형식(예: facebook/react)이나 GitHub 주소로 넣으면 돼요.';$('repo-input').focus();return}
  const t=$('token-input').value.trim();
  if(t){dropCaches('token');if($('remember').checked){store.set(TOKEN,t);session.del(TOKEN)}else{session.set(TOKEN,t);store.del(TOKEN)}store.set(AUTHPREF,'token')}
  goRepo(r,e.submitter||$('setup-form').querySelector('.go-btn'));
};
$('token-clear').onclick=clearToken;
$('change').onclick=()=>{location.search='?change=1&repo='+encodeURIComponent(repo)};
$('share').onclick=async()=>{
  const u=new URL(location.href);u.searchParams.delete('change');
  try{await navigator.clipboard.writeText(u.href);$('share').querySelector('.share-t').textContent='링크를 복사했어요'}catch{prompt('이 링크를 복사해서 공유하세요',u.href)}
  setTimeout(()=>$('share').querySelector('.share-t').textContent='링크 복사',2000);
};
const guide=$('guide');
for(const b of document.querySelectorAll('[data-guide]'))b.onclick=()=>{if(guide.showModal)guide.showModal();else guide.setAttribute('open','')};
$('guide-close').onclick=()=>guide.close?guide.close():guide.removeAttribute('open');
guide.addEventListener('click',e=>{if(e.target===guide)guide.close()});
for(const b of document.querySelectorAll('[data-copy]'))b.onclick=async()=>{
  const t=$(b.dataset.copy).textContent;
  try{await navigator.clipboard.writeText(t);b.textContent='복사했어요'}catch{const r=document.createRange();r.selectNodeContents($(b.dataset.copy));getSelection().removeAllRanges();getSelection().addRange(r);b.textContent='선택했어요'}
  setTimeout(()=>b.textContent='복사',1800);
};
// 마감일 고치기: 주소의 due 값만 바꾸고 다시 불러오지 않는다
function setDue(v){
  due=/^\d{4}-\d{2}-\d{2}$/.test(v||'')?v:'';
  saveDue();
  const q=new URLSearchParams(location.search);if(due)q.set('due',due);else q.delete('due');
  history.replaceState(null,'',location.pathname+'?'+q.toString());updateDeadline();
  $('due-pop').hidden=true;$('due-btn').setAttribute('aria-expanded','false');
}
$('due-btn').onclick=e=>{e.stopPropagation();const p=$('due-pop'),open=p.hidden;closeMenus();p.hidden=!open;$('due-btn').setAttribute('aria-expanded',String(open));if(open){$('due-edit').value=due;$('due-edit').focus()}};
$('due-pop').onclick=e=>e.stopPropagation();
$('due-save').onclick=()=>setDue($('due-edit').value);
$('due-clear').onclick=()=>setDue('');
$('due-edit').onkeydown=e=>{if(e.key==='Enter')setDue($('due-edit').value)};
document.addEventListener('click',()=>{if(!$('due-pop').hidden){$('due-pop').hidden=true;$('due-btn').setAttribute('aria-expanded','false')}});
$('pick').onchange=event=>selectIssue(Number(event.target.value),false);
$('refresh').onclick=()=>refresh(true);

// 마감일은 저장소마다 이 브라우저에 기억해 둔다 (다음에 같은 저장소를 열면 그대로)
const DUEKEY='issue-map:due:';
function saveDue(){if(!repo||repo==='example/gitmetro')return;if(due)store.set(DUEKEY+repo.toLowerCase(),due);else store.del(DUEKEY+repo.toLowerCase())}
// ---------- 시작 ----------
(async function boot(){
  const q=new URLSearchParams(location.search);
  // 로그인에서 돌아왔으면 결과만 읽고 주소에서는 지운다 (저장소 · 마감일은 그대로 둔다).
  // GitHub App 설치 · 설정을 마치고 돌아오면(Setup URL) 저장소 목록을 새로 받는다
  let justInstalled=false;
  if(q.has('installation_id')||q.has('setup_action')){
    justInstalled=true;
    // 방금 설치한 곳의 저장소를 로그인 뒤 바로 고르기 위해 이 탭에 잠시 기억해 둔다
    // 조직 멤버가 설치를 '요청'만 하고 돌아오면 installation_id 없이 setup_action=request로 온다
    const iid=q.get('installation_id')||'';session.set(JUSTINSTALLED,q.get('setup_action')==='request'?'request':/^\d{1,12}$/.test(iid)?iid:'any');
    q.delete('installation_id');q.delete('setup_action');q.delete('code');q.delete('state');
    history.replaceState(null,'',location.pathname+(q.toString()?'?'+q:''));
    try{for(const k of Object.keys(sessionStorage))if(k.startsWith('issue-map:installs:'))sessionStorage.removeItem(k)}catch{}
  }
  const authResult=q.get('auth');
  if(authResult!==null){q.delete('auth');history.replaceState(null,'',location.pathname+(q.toString()?'?'+q:''))}
  repo=parseRepo(q.get('repo')||'');due=/^\d{4}-\d{2}-\d{2}$/.test(q.get('due')||'')?q.get('due'):'';
  await initAuth(authResult!==null||justInstalled);
  // 설치하고 돌아왔는데 로그인 전이면 바로 GitHub 로그인으로 이어 준다 (설치만으로는 로그인되지 않는다)
  if(justInstalled&&auth.available&&auth.mode==='app'&&!auth.loggedIn&&!repo){location.replace(loginHref());return}
  if((authResult==='ok'||justInstalled)&&auth.loggedIn)store.set(AUTHPREF,'oauth');
  let notice=authResult==='ok'&&!auth.loggedIn?'error':authResult;
  if(auth.expired&&store.get(AUTHPREF)==='oauth'){store.set(AUTHPREF,'none');notice='session'}
  if(authResult==='ok'&&auth.loggedIn)justLoggedIn=true;
  renderAuth();showAuthResult(notice);
  if(q.has('example')||window.GITMETRO_EXAMPLE){showExample();return}
  if(!repo||q.has('change')){showSetup();return}
  $('setup').hidden=true;$('dash').hidden=false;
  const name=repo.split('/')[1];document.title=name+' 노선도 | IssuRO';$('title').textContent=name+' 노선도';
  const a=$('repo-link');a.href='https://github.com/'+repo;a.replaceChildren(el('span',repo.replace('/',' / '),'crumb-repo'),el('span','저장소 바로가기','crumb-go'));a.title='GitHub에서 저장소 열기 (새 창)';
  if(!due){const d=store.get(DUEKEY+repo.toLowerCase())||'';if(/^\d{4}-\d{2}-\d{2}$/.test(d)){due=d;const u=new URLSearchParams(location.search);u.set('due',d);history.replaceState(null,'',location.pathname+'?'+u.toString())}}
  else saveDue();
  updateDeadline();renderRate();
  const cached=readCache();
  if(cached){
    list=assemble(cached.pages,cached.branches||[]);last=cached.last||'';capped=!!cached.capped;render();
    setStatus(last+'에 불러온 내용이에요. 최신으로 보려면 「업데이트」를 눌러 주세요.');
    if(!(Date.now()-cached.at<30*60000))refresh();
  }else{render();refresh()}
})();
