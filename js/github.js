// GitHub에서 이슈 · PR · 브랜치 불러오기
'use strict';

// ---------- 진행 중 흔적: PR · 브랜치 ----------
const REF='(?:(?:[\\w.-]+/[\\w.-]+)?#\\d+|https://github\\.com/[\\w.-]+/[\\w.-]+/issues/\\d+)';
const CLOSE_RE=new RegExp('\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s*:?\\s+('+REF+'(?:\\s*(?:,|and)\\s*'+REF+')*)','gi');
function prTargets(pr){
  const out=new Set();
  for(const m of ((pr.title||'')+'\n'+(pr.body||'')).matchAll(CLOSE_RE))
    for(const r of m[1].matchAll(/(?:([\w.-]+\/[\w.-]+))?#(\d+)|github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)/gi)){
      const other=r[1]||r[3];if(other&&other.toLowerCase()!==repo.toLowerCase())continue;out.add(+(r[2]||r[4]));
    }
  return [...out];
}
const branchIssue=name=>+(name.match(/(?:^|\/)(?:issue[-_]?|gh-)?(\d{1,6})(?:[-_]|$)/i)?.[1]||0);

// ---------- 조회 한도 (마지막 응답 헤더 기준) ----------
let rate=null,waitKind='',waitTimer=0;
function readRate(id){try{const r=JSON.parse(store.get(RATE+id)||'null');return r&&typeof r.remaining==='number'?r:null}catch{return null}}
function noteRate(h){
  const rem=h.get('x-ratelimit-remaining');if(rem===null||!/^\d+$/.test(rem))return;
  const lim=h.get('x-ratelimit-limit'),rst=h.get('x-ratelimit-reset');
  rate={id:identity(),remaining:+rem,limit:/^\d+$/.test(lim||'')?+lim:null,reset:/^\d+$/.test(rst||'')?+rst*1000:null,at:Date.now()};
  store.set(RATE+rate.id,JSON.stringify(rate));renderRate();
}
function currentRate(){
  const id=identity(),r=rate&&rate.id===id?rate:readRate(id);
  if(!r)return null;
  if(r.reset&&r.reset<=Date.now())return {...r,stale:true};
  return r;
}

// ---------- 시간 · 숫자 표시 (한국 시간) ----------
function timeKo(ms){
  const p=Object.fromEntries(new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'numeric',minute:'2-digit',hour12:true}).formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
  const min=Number(p.minute);return (p.dayPeriod||'')+' '+p.hour+'시'+(min?' '+min+'분':'');
}
function waitKo(ms){const s=Math.max(1,Math.ceil(ms/1000));if(s<60)return s+'초';const m=Math.ceil(s/60);return m<60?m+'분':Math.floor(m/60)+'시간'+(m%60?' '+m%60+'분':'')}
const fmt=n=>Number(n).toLocaleString('ko-KR');

// ---------- 요청 ----------
// 로그인 사용자는 이 사이트의 서버를 거치고, 나머지는 브라우저가 GitHub에 바로 묻는다.
// 서버를 거치는 요청은 탭이 여러 개여도 한 번에 하나씩 보낸다 (토큰 갱신이 겹치지 않게).
function withLock(fn){return navigator.locks&&navigator.locks.request?navigator.locks.request('issue-map-github',fn):fn()}
async function ghGet(kind,page,etag){
  const extra=etag?{'If-None-Match':etag}:{};
  if(authMode()==='oauth'){
    const [owner,name]=repo.split('/');
    const url='/api/github/'+kind+'?owner='+encodeURIComponent(owner)+'&repo='+encodeURIComponent(name)+'&page='+page;
    return withLock(async()=>{
      let r=await fetch(url,{headers:extra,credentials:'same-origin',cache:'no-store'});
      if(r.status===409)r=await fetch(url,{headers:{...extra,'X-Auth-Retry':'1'},credentials:'same-origin',cache:'no-store'});
      return r;
    });
  }
  const q=kind==='issues'?'state=all&per_page=100&page='+page:'per_page=100&page='+page;
  return fetch('https://api.github.com/repos/'+repo+'/'+kind+'?'+q,{headers:{...headers(),...extra},cache:'no-store'});
}

class GhError extends Error{constructor(kind,message,until){super(message);this.kind=kind;this.until=until||0}}
async function toError(r){
  let body=null;try{body=await r.json()}catch{}
  const code=body&&typeof body.code==='string'?body.code:'',mode=authMode(),now=Date.now();
  const rem=r.headers.get('x-ratelimit-remaining'),ra=r.headers.get('retry-after'),rst=r.headers.get('x-ratelimit-reset');
  if(r.status===403||r.status===429){
    if(rem==='0')return new GhError('primary','',/^\d+$/.test(rst||'')?+rst*1000+1000:now+60000);
    if(ra!==null){const ms=/^\d+$/.test(ra)?+ra*1000:Math.max(0,Date.parse(ra)-now);return new GhError('secondary','',now+Math.max(1000,ms||60000))}
    // 헤더가 없으면 최소 1분을 쉬고, 거듭되면 대기를 늘린다.
    if(r.status===429||code==='secondary_rate_limited'||(mode!=='oauth'&&rem===null))return new GhError('secondary','',now+Math.min(15,2**Math.min(failures++,4))*60000);
    return new GhError('forbidden','이 저장소에 접근할 권한이 없어요.');
  }
  if(r.status===401){
    if(mode==='oauth')return new GhError('session','GitHub 로그인이 만료됐어요. 다시 로그인해 주세요.');
    return new GhError('token','개인 토큰이 올바르지 않거나 만료됐어요. 고급 설정에서 토큰을 다시 넣어 주세요.');
  }
  if(r.status===404)return new GhError('notfound',
    mode==='oauth'?'저장소를 찾지 못했어요. GitHub 로그인으로는 공개 저장소만 볼 수 있어요. 비공개 저장소라면 고급 설정에서 개인 토큰을 넣어 주세요.'
    :mode==='token'?'저장소가 없거나, 개인 토큰에 이 저장소를 읽을 권한이 없어요.'
    :'저장소를 찾지 못했어요. 이름을 확인하거나, 비공개 저장소라면 고급 설정에서 개인 토큰을 넣어 주세요.');
  if(r.status===410)return new GhError('gone','이 저장소는 이슈 기능이 꺼져 있어요.');
  if(body&&typeof body.message==='string'&&r.headers.get('content-type')?.includes('json')&&code)return new GhError('server',body.message);
  return new GhError('server','GitHub가 오류를 돌려줬어요 (HTTP '+r.status+').');
}

// ---------- 저장 (사람별 · 저장소별) ----------
const cacheKey=()=>CACHE+identity()+':'+repo.toLowerCase();
function readCache(){try{const c=JSON.parse(store.get(cacheKey())||'null');return c&&c.v===2&&Array.isArray(c.pages)?c:null}catch{return null}}
function assemble(pages,branches){
  const all=pages.flatMap(p=>p.items.map(i=>({...i})));
  const work=new Map(),add=(n,v)=>{if(!work.has(n))work.set(n,[]);work.get(n).push(v)};
  for(const p of pages)for(const pr of p.prs)for(const n of pr.t)add(n,{pr:pr.n,draft:pr.d});
  for(const b of branches)for(const name of b.names){const n=branchIssue(name);if(n)add(n,{br:name})}
  for(const i of all)if(i.state==='open'&&work.has(i.number))i.w=work.get(i.number);
  return all;
}

// ---------- 상태 문구 ----------
function setStatus(text,error){$('status').className='status'+(error?' error':'');$('status').textContent=text}
function showWait(){
  clearInterval(waitTimer);
  const tick=()=>{
    const left=retryAt-Date.now();
    if(left<=0){clearInterval(waitTimer);waitKind='';setStatus('다시 불러올 수 있어요. 「GitHub에서 업데이트」를 눌러 주세요.'+(last?' 지금 보이는 건 '+last+'에 불러온 내용이에요.':''));renderRate();return}
    const tail=last?' 지금 보이는 건 '+last+'에 불러온 내용이에요.':'';
    if(waitKind==='primary')setStatus('GitHub 조회 한도를 다 썼어요. '+timeKo(retryAt)+'에 초기화돼요 (약 '+waitKo(left)+' 남음).'+tail,true);
    else setStatus('요청이 한꺼번에 몰려 GitHub가 잠시 조회를 막았어요. 약 '+waitKo(left)+' 뒤에 다시 불러올 수 있어요.'+tail,true);
  };
  tick();waitTimer=setInterval(tick,15000);
}

// ---------- 불러오기 ----------
async function refresh(manual){
  if(loading||!repo)return;
  const id=identity();
  retryAt=Math.max(Number(store.get(RETRY+id))||0,0);waitKind=store.get(RETRY+id+':kind')||'secondary';
  if(Date.now()<retryAt){showWait();return}
  if(manual===true&&Date.now()-lastFetchAt<30000){
    setStatus('방금 불러왔어요. '+waitKo(30000-(Date.now()-lastFetchAt))+' 뒤에 다시 불러올 수 있어요.');return;
  }
  loading=true;$('refresh').disabled=true;$('refresh').classList.add('spin');$('refresh').querySelector('span').textContent='업데이트 중…';setStatus(repo+'의 이슈와 담당자를 불러오고 있어요.');
  try{
    const prev=readCache(),pages=[],branches=[];let page=1,cut=false;
    while(true){
      const old=prev&&prev.pages[page-1];
      const r=await ghGet('issues',page,old&&old.etag);noteRate(r.headers);
      let count;
      if(r.status===304&&old){pages.push(old);count=old.count}
      else if(r.ok){
        const x=await r.json();if(!Array.isArray(x))throw new GhError('server','GitHub 응답을 읽지 못했어요.');
        pages.push({etag:r.headers.get('etag')||'',count:x.length,items:x.filter(i=>!i.pull_request).map(slim),
          prs:x.filter(i=>i.pull_request&&i.state==='open').map(pr=>({n:pr.number,d:!!pr.draft,t:prTargets(pr)}))});
        count=x.length;
      }else throw await toError(r);
      if(count<100)break;
      if(++page>MAX_PAGES){cut=true;break}
    }
    // 브랜치는 진행 중 표시에만 쓰므로, 실패해도 이슈는 그대로 보여 준다.
    try{
      for(let p=1;p<=3;p++){
        const old=prev&&prev.branches&&prev.branches[p-1];
        const r=await ghGet('branches',p,old&&old.etag);noteRate(r.headers);
        if(r.status===304&&old){branches.push(old);if(old.count<100)break;continue}
        if(!r.ok)break;
        const x=await r.json();if(!Array.isArray(x))break;
        branches.push({etag:r.headers.get('etag')||'',count:x.length,names:x.map(b=>b&&b.name).filter(n=>typeof n==='string')});
        if(x.length<100)break;
      }
    }catch{}
    failures=0;capped=cut;list=assemble(pages,branches);last=new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});lastFetchAt=Date.now();
    store.set(cacheKey(),JSON.stringify({v:2,at:Date.now(),last,capped,pages,branches}));
    store.del(OLD_CACHE+repo.toLowerCase());store.del(RETRY+id);store.del(RETRY+id+':kind');
    addRecent(repo);render();
    setStatus(last+'에 불러왔어요. 이슈 '+list.length+'개'+(capped?' (이슈가 많아 최근 '+MAX_PAGES*100+'개만 봐요)':'')+'.');
  }catch(e){
    if(e instanceof GhError&&(e.kind==='primary'||e.kind==='secondary')){
      retryAt=e.until;waitKind=e.kind;store.set(RETRY+id,String(retryAt));store.set(RETRY+id+':kind',e.kind);showWait();
    }else{
      if(e instanceof GhError&&e.kind==='session'){auth.loggedIn=false;auth.expired=true;store.set(AUTHPREF,'none');renderAuth()}
      setStatus('불러오지 못했어요. '+(e instanceof GhError?e.message:e instanceof TypeError?'인터넷 연결을 확인해 주세요.':'잠시 뒤 다시 시도해 주세요.')+(last?' 지금 보이는 건 '+last+'에 불러온 내용이에요.':''),true);
    }
  }finally{loading=false;$('refresh').disabled=false;$('refresh').classList.remove('spin');$('refresh').querySelector('span').textContent='GitHub에서 업데이트';renderRate()}
}
