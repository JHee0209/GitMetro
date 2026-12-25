// 로그인 사용자의 GitHub 조회를 대신한다. 정해진 조회(이슈 · 브랜치 · 내 저장소 · 내 조직 · 조직 저장소)만 허용한다.
import { getConfig, authActiveFor } from './config.js';
import { json, notModified, methodNotAllowed, isSameOrigin } from './http.js';
import { repoQuery, pageQuery, orgQuery, installQuery, validEtag } from './validate.js';
import {
  readSession, sessionCookie, clearSessionCookie, hasSessionCookie,
  accessUsable, accessAlive, canRefresh,
} from './session.js';
import { refreshTokens, tokenFields, apiHeaders } from './github.js';

const hasOrgScope = (s) => typeof s?.scope === 'string' && s.scope.split(/[\s,]+/).includes('read:org');

const KINDS = {
  issues: { maxPage: 20, query: (p) => `state=all&per_page=100&page=${p}` },
  branches: { maxPage: 3, query: (p) => `per_page=100&page=${p}` },
  // 내가 소유했거나 협업자 · 조직 멤버인 저장소. 권한(scope)을 요청하지 않으므로 GitHub가 공개 저장소만 돌려준다.
  repos: { maxPage: 3, user: true, query: (p) => `affiliation=owner,collaborator,organization_member&sort=pushed&per_page=100&page=${p}` },
  // 내가 속한 조직. read:org 권한이 있으면 비공개 멤버십까지(/user/orgs), 예전 로그인처럼 권한이 없으면 공개 멤버십만(/users/{login}/orgs).
  orgs: { maxPage: 1, user: true, path: (q, s) => (hasOrgScope(s) ? '/user/orgs' : `/users/${encodeURIComponent(s.login)}/orgs`), query: (p) => `per_page=100&page=${p}` },
  // GitHub App: 내가 볼 수 있는 설치(계정 · 조직)와 설치마다 허용된 저장소 (비공개 포함, 읽기 전용)
  installs: { maxPage: 1, user: true, path: () => '/user/installations', query: (p) => `per_page=100&page=${p}` },
  installrepos: { maxPage: 5, install: true, path: (q) => `/user/installations/${q.id}/repositories`, query: (p) => `per_page=100&page=${p}` },
  // 내 계정의 공개 저장소. GitHub App 사용자 토큰은 설치 없이도 공개 정보는 읽을 수 있다.
  pubrepos: { maxPage: 1, user: true, path: (q, s) => `/users/${encodeURIComponent(s.login)}/repos`, query: (p) => `type=owner&sort=pushed&per_page=100&page=${p}` },
  // 고른 조직의 공개 저장소 (최근 작업 순)
  orgrepos: { maxPage: 3, org: true, path: (q) => `/orgs/${encodeURIComponent(q.org)}/repos`, query: (p) => `type=public&sort=pushed&per_page=100&page=${p}` },
};
const PASS_HEADERS = ['etag', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'x-ratelimit-used', 'x-ratelimit-resource', 'retry-after'];
const BODY_LIMIT = 30000;

function passHeaders(res) {
  const out = { Vary: 'Cookie' };
  for (const k of PASS_HEADERS) { const v = res.headers.get(k); if (v !== null) out[k] = v; }
  return out;
}

// 화면에 필요한 값만 보낸다 (전송량 절약).
function slimIssues(list) {
  return list.map((i) => ({
    number: i.number,
    title: typeof i.title === 'string' ? i.title : '',
    state: i.state,
    state_reason: i.state_reason ?? null,
    body: typeof i.body === 'string' ? i.body.slice(0, BODY_LIMIT) : '',
    assignees: (i.assignees || []).map((a) => ({ login: a?.login, avatar_url: a?.avatar_url })).filter((a) => typeof a.login === 'string'),
    labels: (i.labels || []).map((l) => (typeof l === 'string' ? l : l?.name)).filter((n) => typeof n === 'string'),
    ...(i.pull_request ? { pull_request: true } : {}),
    ...(i.draft ? { draft: true } : {}),
  }));
}
const slimRepos = (list) => list
  .filter((r) => typeof r?.full_name === 'string' && !r.private)
  .map((r) => ({
    full_name: r.full_name,
    owner_type: r.owner?.type === 'Organization' ? 'org' : 'user',
    description: typeof r.description === 'string' ? r.description.slice(0, 140) : '',
    pushed_at: typeof r.pushed_at === 'string' ? r.pushed_at : null,
    open_issues: Number.isFinite(r.open_issues_count) ? r.open_issues_count : 0,
    has_issues: r.has_issues !== false,
    archived: !!r.archived,
    fork: !!r.fork,
  }));
const slimOrgs = (list) => list
  .filter((o) => typeof o?.login === 'string')
  .map((o) => ({ login: o.login, avatar_url: typeof o.avatar_url === 'string' ? o.avatar_url : '' }));
// 설치: 계정 이름 · 종류 · 사진과 「전체 / 일부 저장소」만
const slimInstalls = (data) => (Array.isArray(data?.installations) ? data.installations : [])
  .filter((x) => Number.isInteger(x?.id) && typeof x?.account?.login === 'string' && !x.suspended_at)
  .map((x) => ({ id: x.id, account: x.account.login, type: x.account.type === 'Organization' ? 'org' : 'user', avatar_url: typeof x.account.avatar_url === 'string' ? x.account.avatar_url : '', selection: x.repository_selection === 'all' ? 'all' : 'selected' }));
// 설치 저장소: 비공개도 포함한다 (로그인한 사람이 실제로 볼 수 있는 것만 GitHub가 돌려준다)
const slimInstallRepos = (data) => (Array.isArray(data?.repositories) ? data.repositories : [])
  .filter((r) => typeof r?.full_name === 'string')
  .map((r) => ({
    full_name: r.full_name,
    private: !!r.private,
    description: typeof r.description === 'string' ? r.description.slice(0, 140) : '',
    pushed_at: typeof r.pushed_at === 'string' ? r.pushed_at : null,
    owner_type: r.owner?.type === 'Organization' ? 'org' : 'user',
    archived: !!r.archived,
  }));
const slimBranches = (list) => list.map((b) => ({ name: b?.name })).filter((b) => typeof b.name === 'string');

async function callGitHub(cfg, url, token, etag) {
  try {
    return await fetch(url, {
      headers: apiHeaders(token, etag ? { 'If-None-Match': etag } : {}),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return null;
  }
}

const expired = (cfg) => json(
  { code: 'session_expired', message: 'GitHub 로그인이 만료됐어요. 다시 로그인해 주세요.' },
  401, { 'Set-Cookie': clearSessionCookie(cfg), Vary: 'Cookie' },
);
// 다른 요청이 먼저 토큰을 갱신했을 수 있다. 브라우저가 새 쿠키로 한 번만 다시 시도하게 한다.
const retryWithNewCookie = () => json(
  { code: 'auth_retry', message: '로그인 정보를 새로 고치는 중이에요. 다시 시도해 주세요.' },
  409, { Vary: 'Cookie' },
);
const refreshUnavailable = () => json(
  { code: 'refresh_unavailable', message: 'GitHub 로그인 갱신에 잠시 실패했어요. 잠시 뒤 다시 시도해 주세요.' },
  502, { Vary: 'Cookie' },
);

export async function handleRepoList(request, kind) {
  const spec = KINDS[kind];
  const cfg = getConfig();
  if (request.method !== 'GET') return methodNotAllowed('GET');
  if (!authActiveFor(request, cfg)) return json({ code: 'auth_disabled', message: '이 주소에서는 GitHub 로그인을 쓸 수 없어요.' }, 404);
  if (!isSameOrigin(request)) return json({ code: 'forbidden_origin' }, 403);

  const url = new URL(request.url);
  if ((kind === 'installs' || kind === 'installrepos') && !cfg.appSlug) return json({ code: 'not_app', message: 'GitHub App 방식이 아니에요.' }, 404);
  const q = spec.install ? installQuery(url.searchParams, spec.maxPage) : spec.org ? orgQuery(url.searchParams, spec.maxPage) : spec.user ? pageQuery(url.searchParams, spec.maxPage) : repoQuery(url.searchParams, spec.maxPage);
  if (!q) return json({ code: 'bad_request', message: '저장소 · 조직 이름이나 페이지 번호가 올바르지 않아요.' }, 400);
  const isRetry = request.headers.get('x-auth-retry') === '1';

  let s = await readSession(request, cfg);
  if (!s) {
    return hasSessionCookie(request, cfg) ? expired(cfg) : json({ code: 'login_required', message: 'GitHub 로그인이 필요해요.' }, 401, { Vary: 'Cookie' });
  }

  const cookies = [];
  let refreshed = false;

  // 갱신: 성공하면 새 토큰으로 바꾸고, 실패하면 무엇을 할지 돌려준다.
  async function refresh() {
    if (!canRefresh(s)) return 'expired';
    const r = await refreshTokens(cfg, s.rt);
    if (r.ok) {
      s = { ...s, ...tokenFields(r.data) };
      cookies.length = 0;
      cookies.push(await sessionCookie(cfg, s));
      refreshed = true;
      return 'ok';
    }
    if (r.network) return 'network';
    return 'rejected';
  }

  if (!accessUsable(s)) {
    const r = await refresh();
    if (r === 'network') { if (!accessAlive(s)) return refreshUnavailable(); }
    else if (r === 'expired') { if (!accessAlive(s)) return expired(cfg); }
    else if (r === 'rejected') {
      // 아직 예전 Access Token이 살아 있으면 그대로 쓴다. 아니면 새 쿠키로 한 번 더 시도하게 한다.
      if (!accessAlive(s)) return isRetry ? expired(cfg) : retryWithNewCookie();
    }
  }

  const target = spec.path
    ? `${cfg.githubApi}${spec.path(q, s)}?${spec.query(q.page)}`
    : spec.user
    ? `${cfg.githubApi}/user/repos?${spec.query(q.page)}`
    : `${cfg.githubApi}/repos/${encodeURIComponent(q.owner)}/${encodeURIComponent(q.repo)}/${kind}?${spec.query(q.page)}`;
  const inm = request.headers.get('if-none-match');
  const etag = validEtag(inm) ? inm : null;

  // 조직 목록은 ETag를 쓰지 않는다 (두 곳의 결과를 합치므로)
  let gh = await callGitHub(cfg, target, s.at, kind === 'orgs' ? null : etag);
  if (gh && gh.status === 401 && !refreshed) {
    const r = await refresh();
    if (r === 'ok') gh = await callGitHub(cfg, target, s.at, etag);
    else if (r === 'network') return refreshUnavailable();
    else if (r === 'rejected') return isRetry ? expired(cfg) : retryWithNewCookie();
    else return expired(cfg);
  }
  if (!gh) return json({ code: 'upstream_unreachable', message: 'GitHub에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.' }, 502, { 'Set-Cookie': cookies, Vary: 'Cookie' });

  const headers = { ...passHeaders(gh), 'Set-Cookie': cookies };
  // 조직 목록이 전체인지(read:org) 공개 멤버십만인지 알려 준다. 화면은 공개만일 때 다시 로그인하라고 안내한다.
  if (kind === 'orgs') headers['X-GitMetro-Orgs'] = hasOrgScope(s) ? 'all' : 'public';
  if (gh.status === 401) return expired(cfg);
  if (gh.status === 304) return notModified(headers);
  if (gh.status === 200) {
    let data;
    try { data = await gh.json(); } catch { data = null; }
    if (kind === 'installs' || kind === 'installrepos') {
      if (!data || typeof data !== 'object') return json({ code: 'upstream_error', message: 'GitHub 응답을 읽지 못했어요.' }, 502, headers);
      return json(kind === 'installs' ? slimInstalls(data) : slimInstallRepos(data), 200, headers);
    }
    if (!Array.isArray(data)) return json({ code: 'upstream_error', message: 'GitHub 응답을 읽지 못했어요.' }, 502, headers);
    // 조직이 OAuth 앱 접근을 제한하면(새 조직은 기본으로 켜져 있음) /user/orgs에 그 조직이 빠진다.
    // 공개로 표시한 멤버십은 제한과 상관없이 보이므로 함께 합친다.
    if (kind === 'orgs' && hasOrgScope(s)) {
      const pub = await callGitHub(cfg, `${cfg.githubApi}/users/${encodeURIComponent(s.login)}/orgs?per_page=100&page=1`, s.at, null);
      if (pub && pub.status === 200) {
        let extra = null;
        try { extra = await pub.json(); } catch { /* 무시 */ }
        if (Array.isArray(extra)) {
          const seen = new Set(data.map((o) => String(o?.login).toLowerCase()));
          for (const o of extra) if (o && typeof o.login === 'string' && !seen.has(o.login.toLowerCase())) { seen.add(o.login.toLowerCase()); data.push(o); }
        }
      }
    }
    const slim = kind === 'issues' ? slimIssues : kind === 'repos' || kind === 'orgrepos' || kind === 'pubrepos' ? slimRepos : kind === 'orgs' ? slimOrgs : slimBranches;
    return json(slim(data), 200, headers);
  }
  if (gh.status === 403 || gh.status === 429) {
    const remaining = gh.headers.get('x-ratelimit-remaining');
    const retryAfter = gh.headers.get('retry-after');
    const code = remaining === '0' ? 'rate_limited' : retryAfter !== null || gh.status === 429 ? 'secondary_rate_limited' : 'forbidden';
    // GitHub App으로 바꾸기 전에 받은 OAuth App 토큰은 설치 목록을 못 읽는다 → 다시 로그인하게 한다
    if (kind === 'installs' && code === 'forbidden') return expired(cfg);
    return json({ code }, gh.status, headers);
  }
  if (gh.status === 404) return json({ code: 'not_found' }, 404, headers);
  if (gh.status === 410) return json({ code: 'gone' }, 410, headers);
  return json({ code: 'upstream_error', status: gh.status }, 502, headers);
}
