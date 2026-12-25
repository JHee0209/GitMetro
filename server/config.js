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
  const clientId = process.env.GITHUB_CLIENT_ID || '';
  const clientSecret = process.env.GITHUB_CLIENT_SECRET || '';
  const sessionSecret = process.env.SESSION_SECRET || '';
  const base = parseBaseUrl(process.env.APP_BASE_URL || '');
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
    githubWeb: GITHUB_WEB,
    githubApi: GITHUB_API,
  };
}

// 요청이 APP_BASE_URL과 같은 주소로 들어왔을 때만 로그인을 켠다.
// (Vercel 미리보기 주소에서는 콜백 주소가 맞지 않아 로그인이 실패하므로 끈다.)
export function authActiveFor(request, cfg) {
  if (!cfg.enabled) return false;
  try { return new URL(request.url).origin === cfg.baseOrigin; } catch { return false; }
}
