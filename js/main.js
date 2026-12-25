// 시작 화면, 버튼, 처음 실행
'use strict';

// ---------- 시작 화면 ----------
function showSetup(){
  $('setup').hidden=false;$('dash').hidden=true;document.title='이슈 노선도';
  const r=recent();$('repo-input').value=parseRepo(new URLSearchParams(location.search).get('repo')||'')||'';
  $('token-saved').hidden=!getToken();
  $('recent-wrap').hidden=!r.length;const box=$('recent');box.replaceChildren();
  for(const x of r){const b=el('button',x);b.type='button';b.onclick=()=>openRepo(x,$('due-input').value);box.append(b)}
  $('repo-input').focus();
}
$('setup-form').onsubmit=e=>{
  e.preventDefault();
  const r=parseRepo($('repo-input').value);
  if(!r){$('setup-error').textContent='owner/repo 형식(예: facebook/react)이나 GitHub 주소로 넣어 주세요.';$('repo-input').focus();return}
  const t=$('token-input').value.trim();
  if(t){dropCaches('token');if($('remember').checked){store.set(TOKEN,t);session.del(TOKEN)}else{session.set(TOKEN,t);store.del(TOKEN)}store.set(AUTHPREF,'token')}
  openRepo(r,$('due-input').value);
};
$('token-clear').onclick=clearToken;
$('change').onclick=()=>{location.search='?change=1&repo='+encodeURIComponent(repo)};
$('share').onclick=async()=>{
  const u=new URL(location.href);u.searchParams.delete('change');
  try{await navigator.clipboard.writeText(u.href);$('share').textContent='링크를 복사했어요'}catch{prompt('이 링크를 복사해서 공유하세요',u.href)}
  setTimeout(()=>$('share').textContent='링크 복사',2000);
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
$('pick').onchange=event=>selectIssue(Number(event.target.value),false);
$('refresh').onclick=()=>refresh(true);

// ---------- 시작 ----------
(async function boot(){
  const q=new URLSearchParams(location.search);
  // 로그인에서 돌아왔으면 결과만 읽고 주소에서는 지운다 (저장소 · 마감일은 그대로 둔다).
  const authResult=q.get('auth');
  if(authResult!==null){q.delete('auth');history.replaceState(null,'',location.pathname+(q.toString()?'?'+q:''))}
  repo=parseRepo(q.get('repo')||'');due=/^\d{4}-\d{2}-\d{2}$/.test(q.get('due')||'')?q.get('due'):'';
  await initAuth(authResult!==null);
  if(authResult==='ok'&&auth.loggedIn)store.set(AUTHPREF,'oauth');
  let notice=authResult==='ok'&&!auth.loggedIn?'error':authResult;
  if(auth.expired&&store.get(AUTHPREF)==='oauth'){store.set(AUTHPREF,'none');notice='session'}
  renderAuth();showAuthResult(notice);
  if(!repo||q.has('change')){showSetup();return}
  $('setup').hidden=true;$('dash').hidden=false;
  const name=repo.split('/')[1];document.title=name+' 이슈 노선도';$('title').textContent=name+' 이슈 노선도';
  const a=$('repo-link');a.href='https://github.com/'+repo+'/issues';a.textContent=repo;
  $('brand').href='?change=1&repo='+encodeURIComponent(repo);
  updateDeadline();renderRate();
  const cached=readCache();
  if(cached){
    list=assemble(cached.pages,cached.branches||[]);last=cached.last||'';capped=!!cached.capped;render();
    setStatus(last+'에 불러온 내용이에요. 최신으로 보려면 「GitHub에서 업데이트」를 눌러 주세요.');
    if(!(Date.now()-cached.at<30*60000))refresh();
  }else{render();refresh()}
})();
