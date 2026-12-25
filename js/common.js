// 공통 도구, 저장소·토큰, 화면 전체가 함께 쓰는 상태
'use strict';

const $=id=>document.getElementById(id),el=(tag,txt,cls)=>{const x=document.createElement(tag);if(txt!==undefined)x.textContent=txt;if(cls)x.className=cls;return x};
const safe=s=>({get(k){try{return s().getItem(k)}catch{return null}},set(k,v){try{s().setItem(k,v);return true}catch{return false}},del(k){try{s().removeItem(k)}catch{}}});
const store=safe(()=>localStorage),session=safe(()=>sessionStorage);
// 로그인한 사람의 저장소 · 조직 목록(비공개 멤버십 조직 이름 포함)은 이 탭에만 잠깐 둔다. 로그아웃 · 로그인 만료 때 지운다.
const JUSTINSTALLED='issue-map:justinstalled';
function dropAccountLists(){try{for(const k of Object.keys(sessionStorage))if(/^issue-map:(repos|orgs|orgrepos|installs|picked):/.test(k))sessionStorage.removeItem(k)}catch{}}
const CACHE='issue-map:v2:',OLD_CACHE='issue-map:v1:',RETRY='issue-map:retry:',RECENT='issue-map:recent',TOKEN='issue-map:token',MAX_PAGES=20;
const AUTHPREF='issue-map:authpref',NOAUTH='issue-map:noauth',RATE='issue-map:rate:';
// 담당자 노선 색: 인디고 · 민트 · 코랄 · 스카이블루 · 오렌지 · 핑크 · 틸 · 그 뒤 보조색
const COLORS=['#593CFF','#32C27A','#FF646D','#319DFF','#F5A30F','#E968B2','#13B8A6','#8B5CF6','#0EA5E9','#D97706','#DB2777','#65A30D'];
let repo='',due='',list=[],loading=false,last='',retryAt=0,failures=0,capped=false,lastFetchAt=0,selected,people=[],palette={'?':'#A3A0B5'};
// GitHub 로그인 상태. 토큰은 서버의 암호화 쿠키에만 있고, 여기에는 아이디와 프로필 사진만 둔다.
let auth={available:false,loggedIn:false,login:'',avatar:'',expired:false};
const avatars=new Map();let MAP=new Map();

// ---------- 저장소 · 토큰 ----------
function parseRepo(text){
  const s=(text||'').trim().replace(/\/+$/,'').replace(/\.git$/i,'');
  const m=s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)/i)||s.match(/^([\w-]+)\/([\w.-]+)$/);
  return m?m[1]+'/'+m[2].replace(/\.git$/i,''):'';
}
const getToken=()=>session.get(TOKEN)||store.get(TOKEN)||'';
// 지금 쓰는 인증 방식: 'oauth'(GitHub 로그인) · 'token'(개인 토큰) · 'none'(로그인 안 함)
// 둘 다 있으면 사용자가 마지막으로 고른 쪽을 쓴다. GitHub 로그아웃 뒤에는 개인 토큰을 저절로 쓰지 않는다.
function authMode(){
  const pref=store.get(AUTHPREF),tok=getToken();
  if(pref==='token')return tok?'token':'none';
  if(pref==='oauth'||pref==='none')return auth.loggedIn?'oauth':'none';
  if(tok)return 'token';
  return auth.loggedIn?'oauth':'none';
}
// 캐시 · 조회 한도 · 대기 시간을 사람(인증 방식)별로 따로 보관하기 위한 이름
function identity(){const m=authMode();return m==='oauth'?'oauth:'+auth.login.toLowerCase():m==='token'?'token':'anon'}
function headers(){const h={Accept:'application/vnd.github+json'},t=getToken();if(t&&authMode()==='token')h.Authorization='Bearer '+t;return h}
function dropCaches(prefix){try{for(const k of Object.keys(localStorage))if(k.startsWith(CACHE+prefix)||k.startsWith(RATE+prefix)||k.startsWith(RETRY+prefix))localStorage.removeItem(k)}catch{}}
const api=()=>'https://api.github.com/repos/'+repo+'/issues';
const issueUrl=n=>'https://github.com/'+repo+'/issues/'+n;
function recent(){try{const r=JSON.parse(store.get(RECENT)||'[]');return Array.isArray(r)?r.filter(x=>typeof x==='string'):[]}catch{return []}}
function addRecent(r){store.set(RECENT,JSON.stringify([r,...recent().filter(x=>x.toLowerCase()!==r.toLowerCase())].slice(0,8)))}
const curDue=()=>{const d=new URLSearchParams(location.search).get('due')||'';return /^\d{4}-\d{2}-\d{2}$/.test(d)?d:''};
const openRepo=(r,d)=>{const p=new URLSearchParams();p.set('repo',r);if(d)p.set('due',d);location.search=p.toString()};
