// 입력값 검증

export const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
export const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const ETAG_RE = /^(W\/)?"[\x21\x23-\x7E]{1,200}"$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validRepo(owner, repo) {
  return typeof owner === 'string' && typeof repo === 'string'
    && OWNER_RE.test(owner) && REPO_RE.test(repo) && repo !== '.' && repo !== '..';
}

// ?owner=&repo=&page= 를 검사한다. 틀리면 null.
export function repoQuery(searchParams, maxPage) {
  const owner = searchParams.get('owner');
  const repo = searchParams.get('repo');
  const pageRaw = searchParams.get('page') || '1';
  if (!validRepo(owner, repo)) return null;
  if (!/^\d{1,3}$/.test(pageRaw)) return null;
  const page = Number(pageRaw);
  if (page < 1 || page > maxPage) return null;
  return { owner, repo, page };
}

// 저장소와 상관없는 목록(내 저장소)용: 페이지 번호만 확인한다.
export function pageQuery(searchParams, maxPage) {
  const pageRaw = searchParams.get('page') || '1';
  if (!/^\d{1,3}$/.test(pageRaw)) return null;
  const page = Number(pageRaw);
  if (page < 1 || page > maxPage) return null;
  return { page };
}

export function orgQuery(searchParams, maxPage) {
  const org = searchParams.get('org') || '';
  if (!OWNER_RE.test(org)) return null;
  const p = pageQuery(searchParams, maxPage);
  return p ? { org, page: p.page } : null;
}

export function installQuery(searchParams, maxPage) {
  const raw = searchParams.get('id') || '';
  if (!/^\d{1,12}$/.test(raw)) return null;
  const p = pageQuery(searchParams, maxPage);
  return p ? { id: Number(raw), page: p.page } : null;
}

export function validEtag(value) {
  return typeof value === 'string' && ETAG_RE.test(value);
}

// 로그인 뒤 돌아갈 주소. 같은 사이트의 첫 화면만 허용하고, 정해진 값만 남긴다 (Open Redirect 방지).
export function sanitizeReturnTo(raw, origin) {
  if (typeof raw !== 'string' || raw.length > 500) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/';
  let u;
  try { u = new URL(raw, origin); } catch { return '/'; }
  if (u.origin !== origin) return '/';
  if (u.pathname !== '/' && u.pathname !== '/index.html') return '/';
  const out = new URLSearchParams();
  const repo = u.searchParams.get('repo');
  if (repo) {
    const [owner, name, ...rest] = repo.split('/');
    if (!rest.length && validRepo(owner, name)) out.set('repo', `${owner}/${name}`);
  }
  const due = u.searchParams.get('due');
  if (due && DATE_RE.test(due)) out.set('due', due);
  if (u.searchParams.get('change') === '1') out.set('change', '1');
  const qs = out.toString();
  return '/' + (qs ? '?' + qs : '');
}

export function withAuthResult(path, result) {
  const u = new URL(path, 'http://local');
  u.searchParams.set('auth', result);
  return u.pathname + u.search;
}
