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
async function branchNames(){
  const names=[];
  for(let page=1;page<=3;page++){
    const r=await fetch('https://api.github.com/repos/'+repo+'/branches?per_page=100&page='+page,{headers:headers(),cache:'no-store'});
    if(!r.ok)break;const left=r.headers.get('x-ratelimit-remaining');if(left!==null)rateLeft=+left;
    const x=await r.json();if(!Array.isArray(x))break;names.push(...x.map(b=>b?.name).filter(n=>typeof n==='string'));if(x.length<100)break;
  }
  return names;
}

// ---------- 불러오기 ----------
function setStatus(text,error){$('status').className='status'+(error?' error':'');$('status').textContent=text}
function showWait(){
  setStatus('GitHub 조회 한도에 걸렸어요. '+new Date(retryAt).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul'})+'(한국 시간) 이후에 다시 불러올 수 있어요.'+(getToken()?'':' 토큰을 넣으면 한도가 늘어나요.')+(last?' 지금 보이는 건 '+last+'에 불러온 내용이에요.':''),true);
}
async function refresh(){
  if(loading||!repo)return;
  retryAt=Math.max(retryAt,Number(store.get(RETRY))||0);
  if(Date.now()<retryAt){showWait();return}
  loading=true;$('refresh').disabled=true;$('refresh').textContent='업데이트 중…';setStatus(repo+'의 이슈와 담당자를 불러오고 있어요.');
  try{
    let page=1,all=[],prs=[],cut=false;
    while(true){
      const r=await fetch(api()+'?state=all&per_page=100&page='+page,{headers:headers(),cache:'no-store'});
      const left=r.headers.get('x-ratelimit-remaining');if(left!==null)rateLeft=+left;
      const retryAfter=r.headers.get('retry-after');
      if(r.status===429||(r.status===403&&(left==='0'||left===null||retryAfter!==null))){
        const now=Date.now();
        const serverRetry=retryAfter===null?0:(/^\d+$/.test(retryAfter)?now+Number(retryAfter)*1000:Date.parse(retryAfter));
        const reset=left==='0'?Number(r.headers.get('x-ratelimit-reset'))*1000:0;
        const fallback=now+Math.min(60,10*2**Math.min(failures++,3))*60000;
        const serverWait=Math.max(serverRetry||0,reset||0);
        retryAt=serverWait>now?serverWait+1000:fallback;store.set(RETRY,String(retryAt));
        showWait();return;
      }
      if(r.status===401)throw Error('토큰이 올바르지 않거나 만료됐어요. 「저장소 바꾸기」에서 토큰을 다시 넣어 주세요.');
      if(r.status===403)throw Error('이 저장소에 접근할 권한이 없어요.');
      if(r.status===404)throw Error(getToken()?'저장소가 없거나, 토큰에 이 저장소를 읽을 권한이 없어요.':'저장소를 찾지 못했어요. 이름을 확인하거나, 비공개 저장소라면 토큰을 넣어 주세요.');
      if(r.status===410)throw Error('이 저장소는 이슈 기능이 꺼져 있어요.');
      if(!r.ok)throw Error('GitHub가 오류를 돌려줬어요 (HTTP '+r.status+').');
      const x=await r.json();if(!Array.isArray(x))throw Error('GitHub 응답을 읽지 못했어요.');
      all.push(...x.filter(i=>!i.pull_request).map(slim));prs.push(...x.filter(i=>i.pull_request&&i.state==='open'));
      if(x.length<100)break;
      if(++page>MAX_PAGES){cut=true;break}
    }
    const work=new Map(),add=(n,v)=>{if(!work.has(n))work.set(n,[]);work.get(n).push(v)};
    for(const pr of prs)for(const n of prTargets(pr))add(n,{pr:pr.number,draft:!!pr.draft});
    try{for(const b of await branchNames()){const n=branchIssue(b);if(n)add(n,{br:b})}}catch{}
    for(const i of all)if(i.state==='open'&&work.has(i.number))i.w=work.get(i.number);
    failures=0;capped=cut;list=all;last=new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
    store.set(CACHE+repo.toLowerCase(),JSON.stringify({list,last,capped,at:Date.now()}));addRecent(repo);
    render();
    setStatus(last+'에 불러왔어요. 이슈 '+list.length+'개'+(capped?' (이슈가 많아 최근 '+MAX_PAGES*100+'개만 봐요)':'')+(rateLeft!==null?', 남은 GitHub 조회 '+rateLeft+'번':'')+'.');
  }catch(e){
    setStatus('불러오지 못했어요. '+(e instanceof TypeError?'인터넷 연결을 확인해 주세요.':e.message)+(last?' 지금 보이는 건 '+last+'에 불러온 내용이에요.':''),true);
  }finally{loading=false;$('refresh').disabled=false;$('refresh').textContent='GitHub에서 업데이트'}
}
