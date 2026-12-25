// node --test tests/api.test.mjs
// 실제 api/*.js 함수를 로컬 서버로 띄우고 모의 GitHub와 연결해 OAuth 흐름 전체를 시험한다.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { createMock } from './mock-github.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import net from 'node:net';
// 다른 프로그램이 쓰는 포트와 겹치지 않게 빈 포트를 고른다
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const [P_APP, P_NOENV, P_GH, P_GHAPP] = [await freePort(), await freePort(), await freePort(), await freePort()];
const APP = `http://localhost:${P_APP}`, GH = `http://127.0.0.1:${P_GH}`, NOENV = `http://localhost:${P_NOENV}`, GHAPP = `http://localhost:${P_GHAPP}`;
const SECRET = 'test-session-secret-0123456789-abcdefghij';
const mock = createMock({ port: P_GH });
const servers = []; let logs = '';

function startServer(port, env) {
  // 비밀값이 섞이지 않도록 실행에 꼭 필요한 시스템 변수만 넘긴다 (Windows는 SystemRoot 등이 없으면 실행이 안 됨)
  const base = {};
  for (const k of ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ComSpec']) if (process.env[k] !== undefined) base[k] = process.env[k];
  const p = spawn(process.execPath, ['tools/dev-server.mjs'], { cwd: ROOT, env: { ...base, PORT: String(port), ...env } });
  p.stdout.on('data', (d) => { logs += d; }); p.stderr.on('data', (d) => { logs += d; });
  servers.push(p);
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('개발 서버가 시작되지 않았어요 (포트 ' + port + ')\n' + logs)), 10000);
    p.stdout.once('data', () => { clearTimeout(t); res(); });
    p.once('exit', (code) => { clearTimeout(t); rej(new Error('개발 서버가 종료됐어요 (코드 ' + code + ')\n' + logs)); });
  });
}
const control = (c) => fetch(GH + '/__control', { method: 'POST', body: JSON.stringify(c) });
const state = () => fetch(GH + '/__state').then((r) => r.json());

before(async () => {
  await mock.listen();
  await control({ repo: { name: 't/r', issues: Array.from({ length: 3 }, (_, i) => ({ number: i + 1, title: 'Issue ' + (i + 1), state: 'open', state_reason: null, body: '## 선행\n- #1', user: { login: 'x' }, assignees: [{ login: 'alice', avatar_url: 'https://avatars.githubusercontent.com/u/1' }], labels: [{ name: 'bug' }], reactions: { '+1': 0 } })), branches: [{ name: 'main' }, { name: '2-fix' }] } });
  await control({ repo: { name: 't/secret', issues: [], branches: [], private: true } });
  await startServer(P_APP, { GITHUB_CLIENT_ID: 'test-client-id', GITHUB_CLIENT_SECRET: 'test-client-secret', SESSION_SECRET: SECRET, APP_BASE_URL: APP, GITHUB_WEB_BASE_URL: GH, GITHUB_API_BASE_URL: GH });
  await startServer(P_NOENV, {});
  // GitHub App 방식 (GITHUB_APP_SLUG만 더 넣은 같은 설정)
  await startServer(P_GHAPP, { GITHUB_CLIENT_ID: 'test-client-id', GITHUB_CLIENT_SECRET: 'test-client-secret', SESSION_SECRET: SECRET, APP_BASE_URL: GHAPP, GITHUB_WEB_BASE_URL: GH, GITHUB_API_BASE_URL: GH, GITHUB_APP_SLUG: 'issuro-test' });
});
after(async () => { servers.forEach((p) => p.kill()); await mock.close(); });

// 브라우저처럼 쿠키를 기억하는 간단한 클라이언트
class Jar {
  constructor() { this.c = new Map(); }
  header() { return [...this.c].map(([k, v]) => `${k}=${v}`).join('; '); }
  take(res) {
    for (const sc of res.headers.getSetCookie()) {
      const [nv] = sc.split(';'); const i = nv.indexOf('=');
      const k = nv.slice(0, i), v = nv.slice(i + 1);
      if (/Max-Age=0/.test(sc) || v === '') this.c.delete(k); else this.c.set(k, v);
    }
    return res;
  }
  async get(url, headers = {}) { return this.take(await fetch(url, { redirect: 'manual', headers: { cookie: this.header(), 'sec-fetch-site': 'same-origin', ...headers } })); }
  async post(url, headers = {}) { return this.take(await fetch(url, { method: 'POST', redirect: 'manual', headers: { cookie: this.header(), 'sec-fetch-site': 'same-origin', ...headers } })); }
}

async function login(user = 'alice', ret = '/?repo=t/r&due=2026-12-31', base = APP) {
  await control({ nextUser: user, deny: false });
  const jar = new Jar();
  const r1 = await jar.get(base + '/api/auth/login?return=' + encodeURIComponent(ret));
  assert.equal(r1.status, 303);
  const authorize = new URL(r1.headers.get('location'));
  const r2 = await fetch(authorize, { redirect: 'manual' });
  const callback = r2.headers.get('location');
  const r3 = await jar.get(callback);
  return { jar, authorize, r1, r3, callback };
}
const issues = (jar, extra = '', headers = {}) => jar.get(APP + '/api/github/issues?owner=t&repo=r&page=1' + extra, headers);

test('로그인 전: 상태만 알려 주고 캐시하지 않는다', async () => {
  const r = await fetch(APP + '/api/auth/me');
  assert.deepEqual(await r.json(), { enabled: true, loggedIn: false, expired: false, mode: 'oauth' });
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('로그인: PKCE S256 · state · read:org 권한만 · 정해진 콜백 주소', async () => {
  const { jar, authorize, r1, r3 } = await login();
  const q = authorize.searchParams;
  assert.equal(authorize.origin + authorize.pathname, GH + '/login/oauth/authorize');
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.match(q.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.ok(q.get('state').length >= 32);
  assert.equal(q.get('scope'), 'read:org', '조직 목록 읽기 권한 하나만 요청한다');
  assert.equal(q.get('redirect_uri'), APP + '/api/auth/callback');
  const tx = r1.headers.getSetCookie()[0];
  assert.match(tx, /HttpOnly/); assert.match(tx, /SameSite=Lax/);
  assert.equal(r3.status, 303);
  assert.equal(r3.headers.get('location'), '/?repo=t%2Fr&due=2026-12-31&auth=ok', '저장소와 마감일을 그대로 두고 돌아간다');
  const sc = r3.headers.getSetCookie().join('\n');
  assert.match(sc, /inr_session=.*HttpOnly.*SameSite=Strict/);
  assert.ok(!/ghu_|ghr_/.test(sc), '쿠키에 토큰 평문 없음');
  const me = await jar.get(APP + '/api/auth/me');
  const text = await me.text();
  assert.deepEqual(JSON.parse(text), { enabled: true, loggedIn: true, login: 'alice', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4', mode: 'oauth' });
  assert.ok(!/ghu_|ghr_|token/i.test(text), '응답에 토큰 없음');
});

test('로그인 취소 · state 위조 · 진행 쿠키 없음', async () => {
  await control({ deny: true });
  let jar = new Jar();
  let r = await jar.get(APP + '/api/auth/login?return=' + encodeURIComponent('/?repo=t/r'));
  let back = await fetch(r.headers.get('location'), { redirect: 'manual' });
  r = await jar.get(back.headers.get('location'));
  assert.equal(r.headers.get('location'), '/?repo=t%2Fr&auth=cancelled');
  assert.equal(jar.c.size, 0, '세션이 생기지 않는다');
  await control({ deny: false });

  jar = new Jar();
  r = await jar.get(APP + '/api/auth/login?return=/');
  back = await fetch(r.headers.get('location'), { redirect: 'manual' });
  const cb = new URL(back.headers.get('location')); cb.searchParams.set('state', 'forged-state-value');
  r = await jar.get(cb);
  assert.equal(r.headers.get('location'), '/?auth=state');
  assert.ok(![...jar.c.keys()].some((k) => k.includes('session')));

  r = await fetch(APP + '/api/auth/callback?code=x&state=y', { redirect: 'manual' });
  assert.equal(r.headers.get('location'), '/?auth=expired');
});

test('PKCE: 다른 challenge로 받은 코드는 토큰으로 바꿀 수 없다 · 코드는 1회용', async () => {
  const jar = new Jar();
  const r = await jar.get(APP + '/api/auth/login?return=/');
  const a = new URL(r.headers.get('location'));
  const otherChallenge = createHash('sha256').update(randomBytes(32).toString('base64url')).digest('base64url');
  a.searchParams.set('code_challenge', otherChallenge);
  const back = await fetch(a, { redirect: 'manual' });
  const cb = await jar.get(back.headers.get('location'));
  assert.equal(cb.headers.get('location'), '/?auth=error');
  assert.ok(![...jar.c.keys()].some((k) => k.includes('session')));

  // 같은 콜백 주소를 다시 열어도(진행 쿠키를 되살려도) 코드는 다시 쓸 수 없다
  const fresh = new Jar();
  const start = await fresh.get(APP + '/api/auth/login?return=/');
  const auth2 = new URL(start.headers.get('location'));
  const back2 = await fetch(auth2, { redirect: 'manual' });
  const cbUrl = back2.headers.get('location');
  const savedTx = fresh.header();
  assert.equal((await fresh.get(cbUrl)).headers.get('location'), '/?auth=ok');
  const replayJar = new Jar(); replayJar.c = new Map(savedTx.split('; ').map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]));
  const replay = await replayJar.get(cbUrl);
  assert.equal(replay.headers.get('location'), '/?auth=error', '이미 쓴 코드는 거절된다');
});

test('Open Redirect: 다른 사이트 주소로는 돌아가지 않는다', async () => {
  for (const ret of ['https://evil.com/', '//evil.com', '/\\evil.com']) {
    const { r3 } = await login('alice', ret);
    assert.equal(r3.headers.get('location'), '/?auth=ok', ret);
  }
});

test('조회 대행: 정해진 경로 · 입력 검증 · 같은 출처 · 로그인 필요', async () => {
  const { jar } = await login();
  const r = await issues(jar);
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.equal(data.length, 3);
  assert.deepEqual(Object.keys(data[0]).sort(), ['assignees', 'body', 'labels', 'number', 'state', 'state_reason', 'title']);
  assert.equal(r.headers.get('x-ratelimit-limit'), '5000');
  assert.ok(r.headers.get('x-ratelimit-remaining'));
  assert.match(r.headers.get('vary'), /Cookie/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const etag = r.headers.get('etag');
  const before = (await state()).counts.api304;
  const r304 = await issues(jar, '', { 'if-none-match': etag });
  assert.equal(r304.status, 304);
  assert.equal((await state()).counts.api304, before + 1);
  assert.equal((await jar.get(APP + '/api/github/branches?owner=t&repo=r&page=1')).status, 200);

  assert.equal((await jar.get(APP + '/api/github/issues?owner=..&repo=r&page=1')).status, 400);
  assert.equal((await jar.get(APP + '/api/github/issues?owner=t&repo=r&page=21')).status, 400);
  assert.equal((await jar.get(APP + '/api/github/branches?owner=t&repo=r&page=4')).status, 400);
  assert.equal((await jar.get(APP + '/api/github/issues?owner=t&repo=r&page=1&url=https://evil.com')).status, 200, '추가 값은 무시하고 정해진 주소만 부른다');
  assert.equal((await issues(jar, '', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await new Jar().get(APP + '/api/github/issues?owner=t&repo=r&page=1')).status, 401);
  assert.equal((await jar.post(APP + '/api/github/issues?owner=t&repo=r&page=1')).status, 405);
  const priv = await jar.get(APP + '/api/github/issues?owner=t&repo=secret&page=1');
  assert.equal(priv.status, 404, 'scope 없는 로그인으로는 비공개 저장소를 볼 수 없다');
});

test('토큰 갱신: Access Token이 곧 끝나면 Refresh Token으로 바꾸고 쿠키를 교체한다', async () => {
  await control({ accessTtl: 60, reset: true });
  const { jar } = await login();
  const old = jar.header();
  const r = await issues(jar);
  assert.equal(r.status, 200);
  assert.equal((await state()).counts.refresh, 1);
  assert.match(r.headers.getSetCookie().join(), /inr_session=/);
  assert.notEqual(jar.header(), old, '새 세션 쿠키로 바뀐다');
  await control({ accessTtl: 28800 });
  // 새 Access Token은 길게 유효 → 다시 갱신하지 않는다
  await control({ accessTtl: 28800 });
});

test('동시 갱신: 같은 쿠키로 두 요청이 겹쳐도 로그아웃되지 않는다', async () => {
  await control({ accessTtl: 60, reset: true });
  const { jar } = await login();
  const [a, b] = await Promise.all([issues(jar), issues(jar)]);
  const statuses = [a.status, b.status].sort();
  console.log('# 동시 요청 결과:', statuses.join(', '));
  assert.ok(statuses.every((s) => s === 200 || s === 409), String(statuses));
  const s = await state();
  assert.ok(s.counts.refresh >= 1);
  if (statuses.includes(409)) {
    const retry = await issues(jar, '', { 'x-auth-retry': '1' });   // 브라우저가 새 쿠키로 한 번 더
    assert.equal(retry.status, 200);
  }
  assert.equal((await (await jar.get(APP + '/api/auth/me')).json()).loggedIn, true);
  await control({ accessTtl: 28800 });
});

test('Refresh Token까지 폐기되면 그때만 다시 로그인하게 한다', async () => {
  const { jar } = await login('bob');
  assert.equal((await issues(jar)).status, 200);
  await control({ revokeUser: 'bob', expireAccessOf: 'bob' });
  const first = await issues(jar);
  assert.equal(first.status, 409, '먼저 새 쿠키로 다시 시도하게 한다');
  const second = await issues(jar, '', { 'x-auth-retry': '1' });
  assert.equal(second.status, 401);
  assert.equal((await second.json()).code, 'session_expired');
  assert.match(second.headers.getSetCookie().join(), /Max-Age=0/);
  assert.equal((await (await jar.get(APP + '/api/auth/me')).json()).loggedIn, false);
});

test('로그아웃: 같은 사이트 요청만 받고, 토큰을 폐기하고, 쿠키를 지운다', async () => {
  await control({ reset: true });
  const { jar } = await login();
  assert.equal((await jar.post(APP + '/api/auth/logout', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await jar.get(APP + '/api/auth/logout')).status, 405);
  const r = await jar.post(APP + '/api/auth/logout');
  assert.equal(r.status, 200);
  assert.match(r.headers.getSetCookie().join(), /Max-Age=0/);
  assert.equal((await state()).counts.revoke, 1);
  assert.equal((await (await jar.get(APP + '/api/auth/me')).json()).loggedIn, false);
});

test('사용자 격리: 각자 자기 토큰으로만 조회한다', async () => {
  await control({ reset: true });
  const A = (await login('alice')).jar, B = (await login('bob')).jar;
  await issues(A); await issues(B); await issues(A);
  const users = (await state()).apiLog.filter((x) => x.kind === 'issues').map((x) => x.user);
  assert.deepEqual(users, ['alice', 'bob', 'alice']);
  assert.equal((await (await A.get(APP + '/api/auth/me')).json()).login, 'alice');
  assert.equal((await (await B.get(APP + '/api/auth/me')).json()).login, 'bob');
});

test('미리보기 주소 · 환경변수 없음: 로그인을 끄고 기존 기능에 맡긴다', async () => {
  assert.deepEqual(await (await fetch(`http://127.0.0.1:${P_APP}/api/auth/me`)).json(), { enabled: false });
  assert.deepEqual(await (await fetch(NOENV + '/api/auth/me')).json(), { enabled: false });
  const r = await fetch(NOENV + '/api/auth/login?return=' + encodeURIComponent('/?repo=t/r'), { redirect: 'manual' });
  assert.equal(r.headers.get('location'), '/?repo=t%2Fr&auth=unavailable');
  assert.equal((await fetch(NOENV + '/api/github/issues?owner=t&repo=r&page=1', { headers: { 'sec-fetch-site': 'same-origin' } })).status, 404);
  const page = await fetch(NOENV + '/');
  assert.equal(page.status, 200);
});

test('서버 로그에 토큰 · 비밀값이 남지 않는다', () => {
  assert.ok(!/ghu_|ghr_|test-client-secret|test-session-secret/.test(logs), logs.slice(0, 500));
});

test('내 저장소 목록: 로그인해야 하고, 공개 저장소만 필요한 값만 돌려준다', async () => {
  const anon = await fetch(APP + '/api/github/repos?page=1', { headers: { 'sec-fetch-site': 'same-origin' } });
  assert.equal(anon.status, 401);
  assert.equal((await fetch(APP + '/api/github/repos?page=9', { headers: { 'sec-fetch-site': 'same-origin' } })).status, 400);
  const { jar } = await login('alice');
  const r = await jar.get(APP + '/api/github/repos?page=1');
  assert.equal(r.status, 200);
  const list = await r.json();
  assert.ok(list.some((x) => x.full_name === 't/r'));
  assert.ok(!list.some((x) => x.full_name === 't/secret'));
  assert.deepEqual(Object.keys(list[0]).sort(), ['archived', 'description', 'fork', 'full_name', 'has_issues', 'open_issues', 'owner_type', 'pushed_at']);
  assert.ok(r.headers.get('x-ratelimit-limit'));
  const cross = await jar.get(APP + '/api/github/repos?page=1', { 'sec-fetch-site': 'cross-site' });
  assert.equal(cross.status, 403);
});

test('조직 목록 · 조직 저장소: 로그인해야 하고, 공개 저장소만 필요한 값만 돌려준다', async () => {
  await control({ repo: { name: 'acme/app', org: true, description: '조직 앱', issues: [], branches: [] } });
  await control({ repo: { name: 'acme/hidden', org: true, issues: [], branches: [], private: true } });
  assert.equal((await fetch(APP + '/api/github/orgs', { headers: { 'sec-fetch-site': 'same-origin' } })).status, 401);
  // 예전 로그인처럼 read:org 없이 받은 토큰: 공개 멤버십만
  await control({ grantScope: false, privateOrgs: ['u-swagger'] });
  const old = (await login('alice')).jar;
  const po = await old.get(APP + '/api/github/orgs');
  assert.equal(po.status, 200);
  assert.equal(po.headers.get('x-gitmetro-orgs'), 'public');
  assert.deepEqual((await po.json()).map((x) => x.login), ['acme']);
  // read:org를 받은 로그인: 비공개 멤버십 조직까지
  await control({ grantScope: true });
  const { jar } = await login('alice');
  const o = await jar.get(APP + '/api/github/orgs');
  assert.equal(o.status, 200);
  assert.equal(o.headers.get('x-gitmetro-orgs'), 'all');
  const orgs = await o.json();
  assert.deepEqual(orgs.map((x) => x.login).sort(), ['acme', 'u-swagger']);
  // 접근 제한이 걸려 /user/orgs에서 빠진 조직도, 공개 멤버십이면 함께 보여 준다
  await control({ restrictedOrgs: ['acme'] });
  const rr = await jar.get(APP + '/api/github/orgs');
  assert.deepEqual((await rr.json()).map((x) => x.login).sort(), ['acme', 'u-swagger']);
  await control({ restrictedOrgs: [] });
  assert.deepEqual(Object.keys(orgs[0]).sort(), ['avatar_url', 'login']);
  assert.equal((await jar.get(APP + '/api/github/org-repos?org=bad%2Fname&page=1')).status, 400);
  assert.equal((await jar.get(APP + '/api/github/org-repos?page=1')).status, 400);
  const r = await jar.get(APP + '/api/github/org-repos?org=acme&page=1');
  assert.equal(r.status, 200);
  const list = await r.json();
  assert.deepEqual(list.map((x) => x.full_name), ['acme/app']);
  assert.equal((await jar.get(APP + '/api/github/org-repos?org=acme&page=1', { 'sec-fetch-site': 'cross-site' })).status, 403);
});


test('GitHub App 방식: scope 없이 로그인, 설치한 계정 · 조직의 저장소(비공개 포함)를 보여 준다', async () => {
  await control({ repo: { name: 'team/web', org: true, issues: [{ number: 1, title: 'A', state: 'open', state_reason: null, body: '', user: { login: 'x' }, assignees: [], labels: [] }], branches: [], private: true } });
  await control({ installs: [
    { id: 11, account: 'alice', type: 'user', selection: 'all', repos: ['t/r'] },
    { id: 22, account: 'team', type: 'org', selection: 'selected', repos: ['team/web'], members: ['alice'] },
    { id: 33, account: 'other', type: 'org', repos: ['t/secret'], members: ['bob'] },
  ] });
  const { jar, authorize } = await login('alice', '/', GHAPP);
  assert.equal(authorize.searchParams.get('scope'), null, 'GitHub App은 scope를 보내지 않는다');
  const me = await (await jar.get(GHAPP + '/api/auth/me')).json();
  assert.equal(me.mode, 'app');
  assert.equal(me.install_url, GH + '/apps/issuro-test/installations/select_target');
  const ins = await (await jar.get(GHAPP + '/api/github/installs')).json();
  assert.deepEqual(ins.map((x) => [x.id, x.account, x.type]), [[11, 'alice', 'user'], [22, 'team', 'org']]);
  assert.deepEqual(Object.keys(ins[0]).sort(), ['account', 'avatar_url', 'id', 'selection', 'type']);
  const rr = await jar.get(GHAPP + '/api/github/install-repos?id=22&page=1');
  assert.equal(rr.status, 200);
  const repos = await rr.json();
  assert.deepEqual(repos.map((x) => [x.full_name, x.private]), [['team/web', true]]);
  assert.equal((await jar.get(GHAPP + '/api/github/install-repos?id=33&page=1')).status, 404, '내가 속하지 않은 설치는 못 본다');
  assert.equal((await jar.get(GHAPP + '/api/github/install-repos?id=abc&page=1')).status, 400);
  // 설치된 비공개 저장소의 이슈도 사용자 토큰으로 읽힌다
  const iss = await jar.get(GHAPP + '/api/github/issues?owner=team&repo=web&page=1');
  assert.equal(iss.status, 200);
  assert.equal((await iss.json()).length, 1);
  // 설치 없이 볼 수 있는 내 공개 저장소
  await control({ repo: { name: 'alice/blog', issues: [], branches: [] } });
  const pub = await jar.get(GHAPP + '/api/github/public-repos?page=1');
  assert.equal(pub.status, 200);
  assert.ok((await pub.json()).some((r) => r.full_name === 'alice/blog'));
  // OAuth App 방식 서버에서는 설치 목록 주소가 없다
  const { jar: j2 } = await login('alice');
  assert.equal((await j2.get(APP + '/api/github/installs')).status, 404);
  assert.equal((await (await j2.get(APP + '/api/auth/me')).json()).mode, 'oauth');
  // OAuth App 토큰으로 설치 목록을 물으면(앱 방식으로 바꾼 직후) 세션을 끝내고 다시 로그인하게 한다
  await control({ installsForbidden: true });
  const old = await jar.get(GHAPP + '/api/github/installs');
  assert.equal(old.status, 401);
  assert.match(old.headers.get('set-cookie') || '', /Max-Age=0|Expires=Thu, 01 Jan 1970/i);
  await control({ installsForbidden: false, installs: [] });
});

test('GitHub App 설치하면서 로그인: IssuRO에서 시작한 설치만 로그인시키고, 설치 정보를 화면에 넘긴다', async () => {
  await control({ repo: { name: 'team/web', org: true, issues: [], branches: [], private: true } });
  await control({ installs: [], installFlow: { callback: GHAPP + '/api/auth/callback', user: 'alice', action: 'install', install: { id: 44, account: 'team', type: 'org', repos: ['team/web'], members: ['alice'] } } });
  const jar = new Jar();
  const r1 = await jar.get(GHAPP + '/api/auth/install?return=' + encodeURIComponent('/'));
  assert.equal(r1.status, 303);
  assert.equal(r1.headers.get('location'), GH + '/apps/issuro-test/installations/select_target');
  const back = await fetch(r1.headers.get('location'), { redirect: 'manual' });
  const cbUrl = back.headers.get('location');
  const cb = new URL(cbUrl);
  assert.equal(cb.searchParams.get('state'), null, '설치 흐름에서는 GitHub가 state를 주지 않는다');
  // 다른 브라우저(설치 시작 표시 없음)가 같은 콜백 주소를 열면 로그인시키지 않는다
  const other = new Jar();
  const o = await other.get(cbUrl);
  assert.equal(o.headers.get('location'), '/?installation_id=44&setup_action=install');
  assert.ok(![...other.c.keys()].some((k) => k.includes('session')));
  // 시작한 브라우저는 로그인되고, 화면이 방금 설치한 곳을 알 수 있다
  const r3 = await jar.get(cbUrl);
  assert.equal(r3.headers.get('location'), '/?auth=ok&installation_id=44&setup_action=install');
  const me = await (await jar.get(GHAPP + '/api/auth/me')).json();
  assert.equal(me.loggedIn, true);
  assert.equal(me.login, 'alice');
  const ins = await (await jar.get(GHAPP + '/api/github/installs')).json();
  assert.ok(ins.some((x) => x.id === 44 && x.account === 'team'));
  // 설치 시작 표시로 보통 로그인(state 있는 콜백)을 받지 않는다
  const j3 = new Jar();
  await j3.get(GHAPP + '/api/auth/install?return=/');
  const fake = await j3.get(GHAPP + '/api/auth/callback?code=x&state=y');
  assert.equal(fake.headers.get('location'), '/?auth=state');
  // OAuth App 방식 서버에서는 설치 화면 대신 보통 로그인으로
  const j4 = new Jar();
  const r4 = await j4.get(APP + '/api/auth/install?return=/');
  assert.match(r4.headers.get('location'), /^\/api\/auth\/login\?return=/);
  // 보통 로그인: 연결된 곳이 없으면 로그인된 채 바로 설치 화면으로, 있으면 IssuRO로
  await control({ installs: [] });
  const first = await login('alice', '/', GHAPP);
  assert.equal(first.r3.headers.get('location'), GH + '/apps/issuro-test/installations/select_target');
  assert.equal((await (await first.jar.get(GHAPP + '/api/auth/me')).json()).loggedIn, true);
  const onMap = await login('alice', '/?repo=t/r', GHAPP);
  assert.match(onMap.r3.headers.get('location'), /auth=ok/);
  await control({ installs: [{ id: 44, account: 'team', type: 'org', repos: ['team/web'], members: ['alice'] }] });
  assert.equal((await login('alice', '/', GHAPP)).r3.headers.get('location'), '/?auth=ok');
  await control({ installs: [], installFlow: null });
});

test('배포 한도: Vercel Hobby 요금제는 함수 12개까지, 모르는 조회 주소는 404', async () => {
  const { readdirSync } = await import('node:fs');
  const n = readdirSync(new URL('../api/', import.meta.url), { recursive: true }).filter((f) => String(f).endsWith('.js')).length;
  assert.ok(n <= 12, `api/ 함수가 ${n}개예요 (최대 12개)`);
  assert.equal((await fetch(APP + '/api/github/nope')).status, 404);
  assert.equal((await fetch(APP + '/api/github/constructor')).status, 404);
});
