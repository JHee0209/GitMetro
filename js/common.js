// 공통 도구, 저장소·토큰, 화면 전체가 함께 쓰는 상태
'use strict';

const $=id=>document.getElementById(id),el=(tag,txt,cls)=>{const x=document.createElement(tag);if(txt!==undefined)x.textContent=txt;if(cls)x.className=cls;return x};
const safe=s=>({get(k){try{return s().getItem(k)}catch{return null}},set(k,v){try{s().setItem(k,v);return true}catch{return false}},del(k){try{s().removeItem(k)}catch{}}});
const store=safe(()=>localStorage),session=safe(()=>sessionStorage);
const CACHE='issue-map:v1:',RETRY='issue-map:retry',RECENT='issue-map:recent',TOKEN='issue-map:token',MAX_PAGES=20;
const COLORS=['#0052A4','#00A84D','#EF7C1C','#00A5DE','#996CAC','#CD7C2F','#747F00','#E6186C','#D4003B','#2E7D84','#5B4BB5','#8A6E00'];
let repo='',due='',list=[],loading=false,last='',retryAt=0,failures=0,capped=false,rateLeft=null,selected,people=[],palette={'?':'#8E969F'};
const avatars=new Map();let MAP=new Map();

// ---------- 저장소 · 토큰 ----------
function parseRepo(text){
  const s=(text||'').trim().replace(/\/+$/,'').replace(/\.git$/i,'');
  const m=s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)/i)||s.match(/^([\w-]+)\/([\w.-]+)$/);
  return m?m[1]+'/'+m[2].replace(/\.git$/i,''):'';
}
const getToken=()=>session.get(TOKEN)||store.get(TOKEN)||'';
function headers(){const h={Accept:'application/vnd.github+json'},t=getToken();if(t)h.Authorization='Bearer '+t;return h}
const api=()=>'https://api.github.com/repos/'+repo+'/issues';
const issueUrl=n=>'https://github.com/'+repo+'/issues/'+n;
function recent(){try{const r=JSON.parse(store.get(RECENT)||'[]');return Array.isArray(r)?r.filter(x=>typeof x==='string'):[]}catch{return []}}
function addRecent(r){store.set(RECENT,JSON.stringify([r,...recent().filter(x=>x.toLowerCase()!==r.toLowerCase())].slice(0,8)))}
const openRepo=(r,d)=>{const p=new URLSearchParams();p.set('repo',r);if(d)p.set('due',d);location.search=p.toString()};
