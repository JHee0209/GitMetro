// 환경변수 읽기. 값은 로그에 남기지 않는다.

// 테스트에서만 모의 GitHub 서버로 바꿔 쓰기 위한 주소. 운영에서는 비워 둔다.
const GITHUB_WEB = (process.env.GITHUB_WEB_BASE_URL || 'https://github.com').replace(/\/+$/, '');
const GITHUB_API = (process.env.GITHUB_API_BASE_URL || 'https://api.github.com').replace(/\/+$/, '');

function parseBaseUrl(raw) {
  if (!raw) return null;
  let u;
  try { u = new URL(raw.trim()); } catch { return null; }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null;
  if (u.pathname.replace(/\/+$/, '') !== '' || u.search || u.hash || u.username || u.password) return null;
  return u;
}

export function getConfig() {
  // 값을 붙여 넣을 때 섞인 앞뒤 공백 · 줄바꿈은 지운다
  const clientId = (process.env.GITHUB_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GITHUB_CLIENT_SECRET || '').trim();
  const sessionSecret = (process.env.SESSION_SECRET || '').trim();
  const base = parseBaseUrl(process.env.APP_BASE_URL || '');
  // GitHub App 이름(주소에 쓰는 slug). 넣으면 GitHub App 방식(설치한 계정 · 조직의 저장소 목록), 비우면 OAuth App 방식
  const appSlugRaw = (process.env.GITHUB_APP_SLUG || '').trim();
  const appSlug = /^[a-z0-9][a-z0-9-]{0,99}$/.test(appSlugRaw) ? appSlugRaw : '';
  const missing = [];
  if (!clientId) missing.push('GITHUB_CLIENT_ID');
  if (!clientSecret) missing.push('GITHUB_CLIENT_SECRET');
  if (sessionSecret.length < 32) missing.push('SESSION_SECRET');
  if (!base) missing.push('APP_BASE_URL');
  return {
    enabled: missing.length === 0,
    missing,
    clientId,
    clientSecret,
    sessionSecret,
    baseOrigin: base ? base.origin : '',
    secure: base ? base.protocol === 'https:' : true,
    callbackUrl: base ? base.origin + '/api/auth/callback' : '',
    appSlug,
    installUrl: appSlug ? `${GITHUB_WEB}/apps/${appSlug}/installations/select_target` : '',
    githubWeb: GITHUB_WEB,
    githubApi: GITHUB_API,
  };
}

// 요청이 APP_BASE_URL과 같은 주소로 들어왔을 때만 로그인을 켠다.
// (Vercel 미리보기 주소에서는 콜백 주소가 맞지 않아 로그인이 실패하므로 끈다.)
let warned = false;
export function authActiveFor(request, cfg) {
  if (!cfg.enabled) {
    // 운영 배포에서 설정이 빠졌으면 빠진 변수 '이름'만 한 번 남긴다 (값은 남기지 않음)
    if (process.env.VERCEL_ENV === 'production' && !warned) { warned = true; console.warn('[auth] 로그인 설정이 비어 있어 로그인을 끕니다. 확인할 환경변수: ' + cfg.missing.join(', ')); }
    return false;
  }
  return requestOrigin(request) === cfg.baseOrigin;
}

// 요청이 들어온 주소. Vercel은 원래 주소를 Host / X-Forwarded-Host 헤더로 넘겨준다.
export function requestOrigin(request) {
  try {
    const u = new URL(request.url);
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || u.host;
    const proto = (request.headers.get('x-forwarded-proto') || u.protocol.replace(':', '')).split(',')[0].trim();
    return proto + '://' + host.split(',')[0].trim();
  } catch { return ''; }
}

// 운영 배포인데 설정이 덜 됐는지 (빠진 이름은 알려 주지 않는다)
export const setupIncomplete = (cfg) => process.env.VERCEL_ENV === 'production' && !cfg.enabled;
