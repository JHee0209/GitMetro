// GitHub OAuth 토큰 교환 · 갱신 · 사용자 정보 · 토큰 폐기
const UA = 'github-issue-route';
const API_VERSION = '2022-11-28';

async function postToken(cfg, params) {
  let r;
  try {
    r = await fetch(cfg.githubWeb + '/login/oauth/access_token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': UA },
      body: JSON.stringify({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    return { ok: false, network: true };
  }
  let data = null;
  try { data = await r.json(); } catch { /* 빈 응답 */ }
  if (!r.ok || !data) return { ok: false, error: 'http_' + r.status, network: r.status >= 500 };
  if (data.error) return { ok: false, error: String(data.error).slice(0, 60) };
  if (typeof data.access_token !== 'string' || !data.access_token) return { ok: false, error: 'no_token' };
  return { ok: true, data };
}

// 토큰 응답을 세션 필드로 바꾼다. expires_in은 문자열로 올 때도 있다.
export function tokenFields(data, now = Date.now()) {
  const ein = Number(data.expires_in);
  const rein = Number(data.refresh_token_expires_in);
  const rt = typeof data.refresh_token === 'string' ? data.refresh_token : '';
  // 실제로 받은 권한 (사용자가 일부만 허용할 수도 있어서 응답 값을 그대로 기록한다)
  const scope = typeof data.scope === 'string' ? data.scope.slice(0, 200) : '';
  return {
    at: data.access_token,
    scope,
    atExp: ein > 0 ? now + ein * 1000 : 0,
    rt,
    rtExp: rt && rein > 0 ? now + rein * 1000 : 0,
  };
}

export const exchangeCode = (cfg, code, verifier) =>
  postToken(cfg, { code, redirect_uri: cfg.callbackUrl, code_verifier: verifier });

// GitHub App 설치와 함께 받은 인가 코드: GitHub가 시작한 흐름이라 PKCE · redirect_uri가 없다.
export const exchangeInstallCode = (cfg, code) => postToken(cfg, { code });

// Refresh Token은 한 번만 쓸 수 있다. 쓰고 나면 예전 Access Token과 Refresh Token은 둘 다 쓸 수 없다.
export const refreshTokens = (cfg, refreshToken) =>
  postToken(cfg, { grant_type: 'refresh_token', refresh_token: refreshToken });

export function apiHeaders(token, extra = {}) {
  return {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': API_VERSION,
    'User-Agent': UA,
    Authorization: 'Bearer ' + token,
    ...extra,
  };
}

// GitHub App이 연결된(설치된) 계정 · 조직이 하나도 없는지. 확인하지 못하면 false (로그인은 그대로 진행)
export async function hasNoInstallations(cfg, token) {
  try {
    const r = await fetch(cfg.githubApi + '/user/installations?per_page=1', { headers: apiHeaders(token), signal: AbortSignal.timeout(8000) });
    return r.ok && (await r.json()).total_count === 0;
  } catch { return false; }
}

export async function fetchUser(cfg, token) {
  let r;
  try {
    r = await fetch(cfg.githubApi + '/user', { headers: apiHeaders(token), signal: AbortSignal.timeout(10000) });
  } catch { return null; }
  if (!r.ok) return null;
  let u;
  try { u = await r.json(); } catch { return null; }
  if (!u || typeof u.login !== 'string' || !/^[A-Za-z0-9-]{1,39}$/.test(u.login)) return null;
  const avatar = typeof u.avatar_url === 'string' && u.avatar_url.startsWith('https://avatars.githubusercontent.com/') ? u.avatar_url : '';
  return { login: u.login, id: Number(u.id) || 0, avatar };
}

// 로그아웃할 때 현재 Access Token을 폐기한다. 실패해도 로그아웃은 진행한다.
export async function revokeToken(cfg, token) {
  try {
    await fetch(`${cfg.githubApi}/applications/${encodeURIComponent(cfg.clientId)}/token`, {
      method: 'DELETE',
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': API_VERSION,
        'User-Agent': UA,
        'Content-Type': 'application/json',
        Authorization: 'Basic ' + Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64'),
      },
      body: JSON.stringify({ access_token: token }),
      signal: AbortSignal.timeout(5000),
    });
  } catch { /* 무시 */ }
}
