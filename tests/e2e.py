# 브라우저 테스트 (Playwright, Chromium). 실행: python3 tests/e2e.py
# 3100: 로그인 켜진 Vercel 흉내 / 3101: 환경변수 없는 Vercel 흉내 / 3102: 정적 파일만 (로그인 서버 없음)
import json, os, re, subprocess, sys, time, urllib.request
from urllib.parse import urlparse, parse_qs, unquote
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP, NOENV, STATIC, GH = 'http://localhost:3100', 'http://localhost:3101', 'http://localhost:3102', 'http://127.0.0.1:3200'
APPX = 'http://localhost:3103'  # GitHub App 방식
OUT = os.environ.get('E2E_OUT', '/tmp/e2e-shots'); os.makedirs(OUT, exist_ok=True)
results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), detail)); print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  -> ' + str(detail)))

# ---------- 테스트 데이터 ----------
def issue(n, title, who, state='open', body='', labels=()):
    return {'number': n, 'title': title, 'state': state, 'state_reason': 'completed' if state == 'closed' else None, 'body': body,
            'assignees': [{'login': w, 'avatar_url': 'https://avatars.githubusercontent.com/u/%d?v=4' % (1 if w == 'alice' else 2)} for w in who],
            'labels': [{'name': l} for l in labels]}
ISSUES = [issue(1, '[Feature] 로그인 API', ['alice'], 'closed'), issue(2, '[Feature] 이슈 조회', ['alice'], body='## 선행\n- #1'),
          issue(3, '[Feature] 노선 화면', ['bob'], body='## 선행\n- #2'), issue(4, '<img src=x onerror="window.__xss=1">', ['bob'], body='선행: #3'),
          issue(5, '[Feature] 브랜치 감지', ['alice'], body='## 선행\n- 없음'), issue(6, '문서 정리', [])]
ISSUES.append({**issue(7, 'PR: 이슈 조회', ['alice']), 'pull_request': {'url': 'x'}, 'body': 'Closes #2'})
BRANCHES = [{'name': 'main'}, {'name': '5-branch-detect'}]
def ctl(**c):
    urllib.request.urlopen(urllib.request.Request(GH + '/__control', data=json.dumps(c).encode(), method='POST')).read()
def mstate(): return json.loads(urllib.request.urlopen(GH + '/__state').read())

# ---------- 서버 띄우기 ----------
procs = []
def spawn(cmd, env=None):
    p = subprocess.Popen(cmd, cwd=ROOT, env={**os.environ, **(env or {})}, stdout=subprocess.PIPE, stderr=subprocess.STDOUT); procs.append(p); return p
spawn(['node', 'tests/mock-github.mjs'], {'MOCK_PORT': '3200'})
spawn(['node', 'tools/dev-server.mjs'], {'PORT': '3100', 'GITHUB_CLIENT_ID': 'test-client-id', 'GITHUB_CLIENT_SECRET': 'test-client-secret',
      'SESSION_SECRET': 'e2e-session-secret-0123456789-abcdefghijk', 'APP_BASE_URL': APP, 'GITHUB_WEB_BASE_URL': GH, 'GITHUB_API_BASE_URL': GH})
spawn(['node', 'tools/dev-server.mjs'], {'PORT': '3103', 'GITHUB_CLIENT_ID': 'test-client-id', 'GITHUB_CLIENT_SECRET': 'test-client-secret', 'GITHUB_APP_SLUG': 'issuro-e2e',
      'SESSION_SECRET': 'e2e-session-secret-0123456789-abcdefghijk', 'APP_BASE_URL': APPX, 'GITHUB_WEB_BASE_URL': GH, 'GITHUB_API_BASE_URL': GH})
spawn(['node', 'tools/dev-server.mjs'], {'PORT': '3101'})
spawn([sys.executable, '-m', 'http.server', '3102', '--bind', '127.0.0.1'])
time.sleep(1.5)
ctl(repo={'name': 't/r', 'issues': ISSUES, 'branches': BRANCHES}); ctl(repo={'name': 'acme/app', 'org': True, 'issues': [], 'branches': []}); ctl(privateOrgs=['u-swagger']); ctl(repo={'name': 'acme/hidden', 'org': True, 'issues': [], 'branches': [], 'private': True}); ctl(repo={'name': 't/secret', 'issues': [issue(1, '비공개 이슈', ['alice'])], 'branches': [], 'private': True})

# ---------- 브라우저가 직접 부르는 api.github.com 흉내 (로그인 안 함 · 개인 토큰) ----------
direct = {'used': 0, 'log': [], 'force': None}
REPOS = {'t/r': (ISSUES, BRANCHES, False), 't/secret': ([issue(1, '비공개 이슈', ['alice'])], [], True)}
CORS = {'access-control-allow-origin': '*', 'access-control-expose-headers': 'ETag, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, X-RateLimit-Used, Retry-After'}
RESET = int(time.time()) + 1800
def gh_route(route):
    req = route.request
    if req.method == 'OPTIONS':
        return route.fulfill(status=204, headers={**CORS, 'access-control-allow-headers': 'Authorization, If-None-Match, Accept', 'access-control-allow-methods': 'GET'})
    u = urlparse(req.url); m = re.match(r'^/repos/([^/]+)/([^/]+)/(issues|branches)$', u.path)
    auth = req.headers.get('authorization'); inm = req.headers.get('if-none-match')
    direct['log'].append({'auth': auth, 'path': u.path, 'inm': inm})
    limit = 5000 if auth else 60
    if not auth: direct['used'] += 1
    rh = {**CORS, 'x-ratelimit-limit': str(limit), 'x-ratelimit-remaining': str(max(0, limit - direct['used'])) if not auth else '4990', 'x-ratelimit-reset': str(RESET)}
    if direct['force'] == 'primary': return route.fulfill(status=403, headers={**rh, 'x-ratelimit-remaining': '0', 'content-type': 'application/json'}, body='{"message":"API rate limit exceeded"}')
    if direct['force'] == 'secondary': return route.fulfill(status=403, headers={**rh, 'retry-after': '30', 'content-type': 'application/json'}, body='{"message":"secondary"}')
    key = m.group(1) + '/' + m.group(2) if m else ''
    if key not in REPOS or (REPOS[key][2] and auth != 'Bearer pat-ok'): return route.fulfill(status=404, headers={**rh, 'content-type': 'application/json'}, body='{"message":"Not Found"}')
    page = int(parse_qs(u.query).get('page', ['1'])[0]); data = (REPOS[key][0] if m.group(3) == 'issues' else REPOS[key][1])[(page - 1) * 100: page * 100]
    etag = '"%x"' % (hash(json.dumps(data)) & 0xffffffff)
    if inm == etag: return route.fulfill(status=304, headers={**rh, 'etag': etag})
    route.fulfill(status=200, headers={**rh, 'etag': etag, 'content-type': 'application/json'}, body=json.dumps(data))

PNG = bytes.fromhex('89504e470d0a1a0a0000000d4948445200000001000000010806000000' '1f15c4890000000d49444154789c6360f8cfc0f01f0005000201e2a3f4' '0000000049454e44ae426082')
def setup_ctx(browser, vp=(1440, 900), bypass=True):
    # 테스트 도구(wait_for_function)가 문자열 평가를 쓰므로 테스트에서만 CSP를 우회한다. CSP 자체는 아래에서 따로 확인한다.
    ctx = browser.new_context(viewport={'width': vp[0], 'height': vp[1]}, permissions=['clipboard-read', 'clipboard-write'], bypass_csp=bypass)
    ctx.route('https://api.github.com/**', gh_route)
    ctx.route('https://avatars.githubusercontent.com/**', lambda r: r.fulfill(status=200, body=PNG, headers={'content-type': 'image/png'}))
    ctx.route('https://cdn.jsdelivr.net/**', lambda r: r.fulfill(status=200, body='', headers={'content-type': 'text/css'}))
    return ctx
def watch(page):
    page._errs, page._reqs = [], []
    page.on('pageerror', lambda e: page._errs.append(str(e)))
    page.on('console', lambda m: m.type == 'error' and page._errs.append(m.text))
    page.on('request', lambda r: page._reqs.append(r.url))
    return page
def loaded(page): page.wait_for_function("document.getElementById('status').textContent.includes('불러왔어요')||document.getElementById('status').textContent.includes('불러온 내용')||document.getElementById('status').classList.contains('error')", timeout=15000)
def no_hscroll(page): return page.evaluate('document.documentElement.scrollWidth<=window.innerWidth+1')

try:
  with sync_playwright() as pw:
    br = pw.chromium.launch()

    # ===== CSP를 켠 채로 실제 화면이 정상 동작하는지 =====
    ctx = setup_ctx(br, bypass=False); pg = watch(ctx.new_page())
    pg.goto(APP + '/?repo=t/r&due=2026-12-31'); pg.wait_for_selector('.line-row', timeout=15000); pg.wait_for_selector('#auth-slot .gh-login')
    csp = [e for e in pg._errs if 'Content Security Policy' in e]
    check('CSP 적용 상태에서 화면 · 로그인 버튼 정상, CSP 위반 없음', not csp and pg.locator('.line-row').count() >= 2, csp[:2])
    ctx.close()

    # ===== 정적 파일만: /api가 없다 =====
    ctx = setup_ctx(br); pg = watch(ctx.new_page())
    pg.goto(STATIC + '/?repo=t/r&due=2026-12-31'); loaded(pg)
    me_calls = [u for u in pg._reqs if '/api/auth/me' in u]
    check('정적 호스팅: 로그인 서버 확인은 한 번만 시도', len(me_calls) == 1, me_calls)
    check('정적 호스팅: 로그인 버튼 없음', pg.locator('.gh-login').count() == 0)
    check('정적 호스팅: 노선도 정상', pg.locator('.line-row').count() >= 2 and '이슈 6개' in pg.text_content('#status'), pg.text_content('#status'))
    check('정적 호스팅: 조회 한도 표시(응답 헤더 값)', re.search(r'남은 GitHub 조회\s*\d+ / 60회', pg.inner_text('#rate')) and '초기화 예정' in pg.inner_text('#rate'), pg.inner_text('#rate'))
    check('정적 호스팅: 같은 네트워크 안내 + 개인 토큰 안내', '같은 네트워크' in pg.inner_text('#rate') and '개인 토큰' in pg.inner_text('#rate'))
    pg._reqs.clear(); pg.reload(); loaded(pg)
    check('정적 호스팅: 새로고침 뒤 /api 요청 반복 없음', not [u for u in pg._reqs if '/api/' in u], [u for u in pg._reqs if '/api/' in u])
    check('정적 호스팅: 404 외 오류 없음', all('404' in e for e in pg._errs), pg._errs)
    ctx.close()

    # ===== 환경변수 없는 Vercel =====
    ctx = setup_ctx(br); pg = watch(ctx.new_page())
    pg.goto(NOENV + '/?repo=t/r'); loaded(pg)
    check('환경변수 없음: 로그인 버튼 없이 기존 기능', pg.locator('.gh-login').count() == 0 and pg.locator('.line-row').count() >= 2)
    check('환경변수 없음: 콘솔 오류 없음', not pg._errs, pg._errs)
    ctx.close()

    # ===== 로그인 켜진 Vercel =====
    ctx = setup_ctx(br); pg = watch(ctx.new_page())
    pg.goto(APP + '/?repo=t/r&due=2026-12-31'); loaded(pg)
    check('비로그인: 상단 GitHub로 로그인 버튼', pg.locator('#auth-slot .gh-login').count() == 1)
    check('비로그인: 공개 저장소를 브라우저가 직접 조회', any('api.github.com/repos/t/r/issues' in u for u in pg._reqs))
    check('비로그인: 조회 한도 안내 + 로그인 안내', '같은 네트워크' in pg.inner_text('#rate') and pg.locator('#rate .rate-login').count() >= 1, pg.inner_text('#rate'))
    check('XSS: 이슈 제목의 HTML이 실행되지 않음', pg.evaluate('window.__xss===undefined'))
    check('담당자 배지에 GitHub 프로필 사진 (미배정은 ?)', pg.locator('.line-row .badge.has-photo img').count() == 2 and pg.locator('.line-row .badge:not(.has-photo)').inner_text() == '?')
    check('프로필 사진은 GitHub 이미지 서버에서 직접 (서버 함수 · API 호출 없음)', any('avatars.githubusercontent.com/u/1' in u for u in pg._reqs) and not any('/api/' in u and 'avatar' in u for u in pg._reqs))
    pg.screenshot(path=OUT + '/1-anon-desktop.png')
    direct_before = len(direct['log'])

    pg.click('#auth-slot .gh-login'); pg.wait_for_url(re.compile(r'localhost:3100/\?repo='), timeout=15000); loaded(pg)
    q = parse_qs(urlparse(pg.url).query)
    check('로그인 후 같은 저장소 · 마감일로 복귀', q.get('repo') == ['t/r'] and q.get('due') == ['2026-12-31'] and 'auth' not in q, pg.url)
    check('로그인 성공 안내', '로그인했어요' in pg.text_content('#auth-notice'))
    check('로그인 상태: @아이디 + 프로필 사진', pg.inner_text('#auth-slot .profile').startswith('@alice') and pg.locator('#auth-slot .profile img').count() == 1, pg.inner_text('#auth-slot'))
    check('상단 프로필: 사진만 보이고 드롭다운 삼각형 없음 · 아이디는 메뉴 안에', pg.locator('#auth-slot .profile .pf-av').count() == 1 and pg.locator('#auth-slot .profile .caret').count() == 0 and not pg.locator('#auth-slot .profile .who-name').evaluate('e => e.getBoundingClientRect().width > 2'))
    check('로그인 후 조회는 서버(/api/github)를 거침', any('/api/github/issues' in u for u in pg._reqs) and len(direct['log']) == direct_before, (len(direct['log']), direct_before))
    pg.click('#auth-slot .profile'); pg.wait_for_timeout(150)
    check('저장소 바로가기: 글자로 표시하고 저장소로 이동', '저장소 바로가기' in pg.inner_text('#repo-link') and pg.get_attribute('#repo-link', 'href') == 'https://github.com/t/r')
    check('로그인 후 조회 한도: 프로필 메뉴에만 표시', re.search(r'남은 GitHub 조회\s*[\d,]+ / 5,000회', pg.inner_text('#auth-slot .menu-rate')) and not pg.inner_text('#rate').strip(), pg.inner_text('#rate'))
    pg.keyboard.press('Escape'); pg.mouse.click(5, 300); pg.wait_for_timeout(100)
    off = pg.locator('.line-row:not(.on)').first; k = off.get_attribute('data-k'); before = pg.evaluate('person'); bb = off.locator('.left').bounding_box()
    spot = "()=>[document.getElementById('lines').classList.contains('focus'),(document.querySelector('.line-row.hl')||{dataset:{}}).dataset.k||'']"
    pg.mouse.move(bb['x'] + 5, bb['y'] + 5); pg.wait_for_timeout(150); area = pg.evaluate(spot)
    pg.mouse.click(bb['x'] + 5, bb['y'] + 5); kept = pg.evaluate('person') == before
    check('담당자: 줄의 다른 곳에 올리거나 눌러도 반응 없음', area == [False, ''] and kept, (area, kept))
    row = pg.locator('.line-row[data-k="%s"]' % k); row.locator('.who').hover(); pg.wait_for_timeout(300)
    check('담당자: 프로필+이름에 올리면 그 줄만 스포트라이트', pg.evaluate(spot) == [True, k] and pg.evaluate("getComputedStyle(document.querySelector('.line-row:not(.hl) .who')).opacity") == '0.55', pg.evaluate(spot))
    row.locator('.who').click(); pg.mouse.move(5, 5); pg.wait_for_timeout(200)
    check('담당자: 누르면 그 줄이 골라지고, 벗어나면 스포트라이트는 꺼진다', pg.evaluate('person') == k and pg.evaluate(spot) == [False, ''], pg.evaluate(spot))
    pg.evaluate('p=>selectPerson(p)', before)
    check('D-Day 유지', 'D-' in pg.text_content('#due-btn') and '12월 31일 마감' in pg.text_content('#due-btn'), pg.text_content('#due-btn'))
    # 마감일 고치기 · 지우기 (다시 불러오지 않고 주소만 바뀜)
    n_api = len(pg._reqs)
    pg.click('#due-btn'); check('마감일 팝업 열림', pg.locator('#due-pop').is_visible() and pg.input_value('#due-edit') == '2026-12-31')
    pg.fill('#due-edit', '2027-01-10'); pg.click('#due-save')
    check('마감일 저장: 주소 · 표시 갱신', parse_qs(urlparse(pg.url).query).get('due') == ['2027-01-10'] and '1월 10일 마감' in pg.text_content('#due-btn') and pg.locator('#due-pop').is_hidden(), pg.url)
    pg.click('#due-btn'); pg.click('#due-clear')
    check('마감일 지우기', 'due' not in parse_qs(urlparse(pg.url).query) and '마감일 추가' in pg.text_content('#due-btn'), pg.url)
    pg.click('#due-btn'); pg.keyboard.press('Escape'); check('Esc로 마감일 팝업 닫힘', pg.locator('#due-pop').is_hidden())
    pg.click('#due-btn'); pg.fill('#due-edit', '2026-12-31'); pg.keyboard.press('Enter')
    check('마감일 바꿔도 GitHub 다시 조회 안 함', not any('/api/github' in u or 'api.github.com' in u for u in pg._reqs[n_api:]))
    check('역 상태가 구분됨 (완료 체크 · 진행 중 열차 · 담당자별 SVG 노선)', pg.locator('.track-svg .st.work .s-train').count() >= 1 and pg.locator('.track-svg .st.done .s-chk').count() >= 1 and pg.locator('.track-svg .track-line').count() >= 2)
    pg.locator('.track-svg .st').first.hover(); pg.wait_for_timeout(150)
    check('역 Hover: 흰 말풍선 툴팁 (상태 · 번호 · 제목 · 담당자)', pg.locator('#tip').is_visible() if pg.locator('#tip').count() else pg.locator('.tip').is_visible())
    check('로그인한 본인 노선 강조', pg.locator('.line-row.me').count() == 1 and pg.locator('.line-row.me').get_attribute('data-k') == 'alice')
    check('로그인하면 내 노선부터 열기', 'alice' in pg.inner_text('#person h3') and pg.locator('#tabs .me-tag').count() == 1)
    leak = pg.evaluate("JSON.stringify({c:document.cookie,l:{...localStorage},s:{...sessionStorage}})")
    check('토큰이 브라우저 JS에 노출되지 않음 (쿠키 · 저장소)', not re.search(r'ghu_|ghr_|inr_session', leak), leak[:300])
    n_auth = len(mstate()['authorizeLog'])
    pg.reload(); loaded(pg)
    check('새로고침 후 로그인 유지 (다시 인증하지 않음)', pg.inner_text('#auth-slot .profile').startswith('@alice') and len(mstate()['authorizeLog']) == n_auth)
    pg.click('#auth-slot .profile'); pg.wait_for_timeout(150)
    check('프로필 메뉴: 인증 상태 · 조회 한도 · 로그아웃', '로그인으로 조회' in pg.inner_text('#auth-slot .auth-menu') and '로그아웃' in pg.inner_text('#auth-slot .auth-menu') and '5,000회' in pg.inner_text('#auth-slot .auth-menu'), pg.inner_text('#auth-slot .auth-menu'))
    pg.screenshot(path=OUT + '/2-login-menu-desktop.png'); pg.keyboard.press('Escape')

    # 중복 클릭 · 30초 안 다시 누르기 · ETag 304
    pg.evaluate('lastFetchAt=0'); ctl(reset=True); pg._reqs.clear()
    pg.click('#refresh'); pg.click('#refresh', force=True); loaded(pg)
    calls = [u for u in pg._reqs if '/api/github/issues' in u]
    check('업데이트 연속 클릭: 요청 한 번만', len(calls) == 1, calls)
    pg.click('#refresh'); pg.wait_for_timeout(200)
    check('30초 안에 다시 누르면 기다리라고 안내', '방금 불러왔어요' in pg.text_content('#status'), pg.text_content('#status'))
    check('변경 없으면 ETag로 304 (조회 한도 아낌)', mstate()['counts']['api304'] >= 1, mstate()['counts'])

    # 저장소 바꾸기 · 링크 복사
    pg.click('#share'); pg.wait_for_timeout(200)
    check('링크 복사 동작', '복사했어요' in pg.text_content('#share') and 'repo=t%2Fr' in pg.evaluate('navigator.clipboard.readText()'))

    # 만료 토큰 자동 갱신 + 두 탭 동시 업데이트
    ctl(accessTtl=60, reset=True)
    pg.click('#auth-slot .profile'); pg.click('#auth-slot .menu-item.danger'); pg.wait_for_timeout(300)
    check('로그아웃: 로그인 버튼으로 돌아오고 데이터는 유지', pg.locator('#auth-slot .gh-login').count() == 1 and pg.locator('.line-row').count() >= 2)
    check('로그아웃: 서버에서 토큰 폐기', mstate()['counts']['revoke'] == 1, mstate()['counts'])
    pg.click('#auth-slot .gh-login'); pg.wait_for_url(re.compile(r'\?repo='), timeout=15000); loaded(pg)
    pg2 = watch(ctx.new_page()); pg2.goto(APP + '/?repo=t/r'); loaded(pg2)
    # 갱신으로 새로 받는 토큰은 실제처럼 길게(8시간) 두고, 지금 토큰만 만료시킨다
    ctl(accessTtl=28800); ctl(expireAccessOf='alice'); ctl(reset=True)
    pg.evaluate('lastFetchAt=0'); pg2.evaluate('lastFetchAt=0')
    pg.click('#refresh'); pg2.click('#refresh'); loaded(pg); loaded(pg2); pg.wait_for_timeout(300)
    c = mstate()['counts']
    check('만료된 Access Token을 자동 갱신 (재로그인 없음)', c['refresh'] >= 1 and '불러왔어요' in pg.text_content('#status') and '불러왔어요' in pg2.text_content('#status'), (c, pg.text_content('#status'), pg2.text_content('#status')))
    check('두 탭 동시 업데이트: 갱신 충돌 없음', c['refreshRejected'] == 0 and c['refresh'] == 1, c)
    pg2.close(); ctl(accessTtl=28800)

    # Refresh Token까지 폐기 → 그때만 재로그인 안내
    ctl(revokeUser='alice', expireAccessOf='alice')
    pg.evaluate('lastFetchAt=0'); pg.click('#refresh'); loaded(pg)
    check('Refresh Token 폐기 시 재로그인 안내', '로그인이 만료' in pg.text_content('#status') and pg.locator('#auth-slot .gh-login').count() == 1, pg.text_content('#status'))
    check('만료돼도 기존 데이터 유지', pg.locator('.line-row').count() >= 2)

    # 로그인 취소
    ctl(deny=True); pg.click('#auth-slot .gh-login'); pg.wait_for_url(re.compile(r'\?repo='), timeout=15000); pg.wait_for_timeout(300)
    check('로그인 취소: 안내 + 저장소 유지 + 비로그인', '취소' in pg.text_content('#auth-notice') and 'repo=t' in pg.url and pg.locator('#auth-slot .gh-login').count() == 1, pg.text_content('#auth-notice'))
    ctl(deny=False)

    # 개인 토큰과 충돌 방지: 저장된 토큰은 로그아웃 뒤 저절로 쓰지 않는다
    pg.evaluate("localStorage.setItem('issue-map:token','pat-ok')")
    pg.click('#auth-slot .gh-login'); pg.wait_for_url(re.compile(r'\?repo='), timeout=15000); loaded(pg)
    check('토큰이 있어도 방금 로그인하면 GitHub 로그인 사용', pg.inner_text('#auth-slot .profile').startswith('@alice'))
    pg.click('#auth-slot .profile'); pg.click('#auth-slot .menu-item.danger'); pg.wait_for_timeout(300)
    check('로그아웃 뒤 개인 토큰 자동 적용 안 함', pg.locator('#auth-slot .gh-login').count() == 1 and pg.locator('#rate >> text=저장된 개인 토큰 쓰기').count() == 1, pg.inner_text('#rate'))
    direct['log'].clear(); pg.evaluate('lastFetchAt=0'); pg.click('#refresh'); loaded(pg)
    check('로그아웃 뒤 요청에 토큰 없음', direct['log'] and all(x['auth'] is None for x in direct['log']), direct['log'][:2])
    pg.click('#rate >> text=저장된 개인 토큰 쓰기'); pg.wait_for_timeout(100)
    check('개인 토큰을 직접 고르면 상단에 「개인 토큰」 표시', '개인 토큰' in pg.inner_text('#auth-slot'), pg.inner_text('#auth-slot'))
    ctx.close()

    # ===== 개인 토큰으로 비공개 저장소 (기존 기능) =====
    ctx = setup_ctx(br); pg = watch(ctx.new_page())
    pg.goto(APP + '/'); pg.wait_for_selector('#setup:not([hidden])')
    check('시작 화면: GitHub로 로그인 버튼', pg.locator('#gh-login').is_visible() and pg.inner_text('#gh-login').strip() == 'GitHub로 로그인')
    check('시작 화면: 로그인을 쓸 수 있으면 주소 입력 없이 GitHub 로그인만', '우리 팀의 이슈를' in pg.inner_text('.h-title') and not pg.locator('#repo-input').is_visible() and not pg.locator('#token-box').is_visible() and pg.locator('#gh-login').is_visible())
    check('시작 화면: 헤더에 로그인 버튼 중복 없음 · 예시 보기 링크 · 움직임 멈추기 버튼 없음', pg.locator('.h-top .gh-login').count() == 0 and pg.locator('.h-nav a[href="/?example=1"]').count() == 0 and pg.locator('#map-pause').count() == 0)
    check('시작 화면: 스크롤 없이 한 화면', pg.evaluate('document.documentElement.scrollHeight <= innerHeight + 1'), pg.evaluate('[document.documentElement.scrollHeight, innerHeight]'))
    check('승차권 로고: GM 글자 대신 로고 심볼 · 로그인 전에도 같은 승차권 모양', pg.locator('.t-gm svg').count() == pg.locator('.t-gm').count() >= 1 and not any('GM' in t for t in pg.locator('.t-gm').all_text_contents()))
    check('IssuRO 브랜드: 탭 제목 · 로고 글자', pg.title() == 'IssuRO — GitHub 이슈 노선도' and pg.locator('.h-logo .brand-name').inner_text() == 'IssuRO' and pg.locator('.h-logo .brand-accent').inner_text() == 'RO')
    check('IssuRO 브랜드: 로고 RO 색 (흰 배경 보라 · 승차권 위 전부 흰색)', pg.evaluate("getComputedStyle(document.querySelector('.h-logo .brand-accent')).color") == 'rgb(88, 53, 237)' and pg.evaluate("getComputedStyle(document.querySelector('.t-brand .brand-accent')).color") == 'rgb(255, 255, 255)' and pg.evaluate("getComputedStyle(document.querySelector('.t-brand .brand-name')).color") == 'rgb(255, 255, 255)')
    check('IssuRO 브랜드: 설명 · 공유 메타데이터', 'GitHub 이슈를 지하철 노선도처럼' in pg.get_attribute('meta[name=description]', 'content') and pg.get_attribute('meta[property="og:title"]', 'content') == 'IssuRO — GitHub 이슈 노선도' and pg.get_attribute('meta[name="twitter:card"]', 'content') == 'summary')
    check('시작 화면: 하단 예시 노선도 (API 호출 없음)', pg.locator('#map-svg .st').count() >= 10 and not any('api.github.com' in u or '/api/github' in u for u in pg._reqs))
    pg.wait_for_timeout(1700)
    check('예시 노선도: 기본 툴팁 #9 검색 기능', '#9 검색 기능' in pg.inner_text('#map-tip'))
    pg.locator('#map-svg .st.k-xfer').hover(); pg.wait_for_timeout(200)
    check('예시 노선도: 병목 역 Hover 툴팁', '기다려요' in pg.inner_text('#map-tip'))
    pg.screenshot(path=OUT + '/3-setup-desktop.png')
    ex = watch(ctx.new_page()); ex.goto(APP + '/?example=1'); ex.wait_for_selector('.line-row')
    check('예시 보기: GitHub 조회 없이 예시 노선도', '예시 노선도' in ex.inner_text('#title') and ex.locator('.line-row').count() >= 3 and not any('api.github.com' in u or '/api/github' in u for u in ex._reqs) and ex.locator('.track-svg .st.done').count() and ex.locator('.track-svg .st.work').count() and ex.locator('.track-svg .st.blocked').count())
    check('IssuRO 브랜드: 노선도 화면 탭 제목 · 로고', ex.title() == '예시 노선도 | IssuRO' and ex.locator('#brand .brand-name').inner_text() == 'IssuRO')
    check('기본 화면: 요약 카드 3개 + 탭 3개', ex.locator('#lay-brief .brief-card').count() == 3 and ex.locator('.lay-tab').count() == 3 and not ex.locator('#sec-ranks').is_visible())
    ex.evaluate("selectPerson('minsu',undefined,false)"); ex.wait_for_timeout(200)
    check('같은 노선의 선행이 바로 위 역이면 카드로 다시 그리지 않음', ex.locator('#detail .xrow[data-n="12"] .feed').count() == 0 and ex.locator('#detail .xrow').evaluate_all('rs=>rs.map(r=>r.dataset.n)')[:2] == ['8', '12'])
    ex.evaluate("(()=>{const x=list.find(i=>i.number===14);x.assignees=[{login:'minsu'}];x.labels=['in progress'];render();selectPerson('minsu',undefined,false)})()"); ex.wait_for_timeout(200)
    check('사이에 다른 역이 끼면 선행을 카드로 보여 줌', '#8' in ex.locator('#detail .xrow[data-n="12"] .feed').first.inner_text())
    ex.reload(); ex.wait_for_selector('.line-row')
    check('예시: 이슈 정리 체크 (번호 못 찾음 · 서로 기다림 · 담당자 없음 · 선행 전 진행)', all(t in ex.inner_text('#check') for t in ['번호 오류', '서로 기다림', '담당자 없음', '선행보다 먼저 시작']))
    ex.click('.lay-tab[data-id="check-sec"]'); ex.wait_for_timeout(150); check('이슈 정리 자세히 탭: 자동으로 펼침 · 이슈 #99 · #18 ↔ #19 표시', '#99' in ex.inner_text('#check') and '#18 ↔ #19' in ex.inner_text('#check'))
    ex.click('.lay-tab[data-id="chain"]'); ex.locator('#pick-ui .pk-chip', has_text='@minsu').click(); ex.wait_for_timeout(100)
    check('이슈 고르기: 담당자 거르기 · 눌러서 고르기', ex.locator('#pick-ui .pk-item').count()>0 and all('MI' in t or 'minsu' in t for t in [ex.locator('#pick-ui .pk-item').nth(k).inner_text() for k in range(ex.locator('#pick-ui .pk-item').count())]) and (ex.locator('#pick-ui .pk-item', has_text='#12').click() or ex.input_value('#pick')=='12'))
    check('가는 길: 쉬운 문구 (한 걸음 문구 없음)', '한 걸음' not in ex.inner_text('#chain'))
    ex.fill('#pick-q', '알림'); ex.locator('#pick-ui .pk-chip', has_text='전체').first.click(); ex.wait_for_timeout(100)
    check('이슈 찾기: 제목으로 거르기', ex.locator('#pick-ui .pk-item').count()>0 and all('알림' in ex.locator('#pick-ui .pk-item').nth(k).inner_text() for k in range(ex.locator('#pick-ui .pk-item').count())))
    ex.fill('#pick-q', '#12'); ex.wait_for_timeout(100); check('이슈 찾기: 번호로 거르기', '#12' in ex.inner_text('#pick-ui .pk-grid'))
    ex.fill('#pick-q', '')
    ex.locator('.track-svg .st.work').first.hover(); ex.wait_for_timeout(150)
    check('말풍선은 짧게 (4줄 이하)', ex.locator('#tip > *').count() <= 5, ex.inner_text('#tip'))
    ex.close()
    pg.goto(STATIC + '/'); pg.wait_for_selector('#setup:not([hidden])')
    check('로그인이 없는 곳(정적 호스팅)에서는 주소 입력 · 개인 토큰 그대로', pg.locator('#repo-input').is_visible() and pg.locator('#token-box').is_visible() and pg.get_attribute('#repo-input', 'placeholder').startswith('GitHub 저장소 주소를 넣어'))
    pg.fill('#repo-input', 't/secret'); pg.click('#token-box summary'); pg.fill('#token-input', 'pat-ok'); pg.click('#setup-form .go-btn'); loaded(pg)
    check('개인 토큰: 비공개 저장소 조회', '이슈 1개' in pg.text_content('#status') and all(x['auth'] == 'Bearer pat-ok' for x in direct['log'][-2:]), pg.text_content('#status'))
    check('개인 토큰: 인증 방식 표시', '개인 토큰' in pg.inner_text('#auth-slot'))
    ctx.close()

    # ===== 로그인하면 내 저장소 목록에서 골라 열기 =====
    ctx = setup_ctx(br); pg = watch(ctx.new_page())
    ctl(nextUser='alice', reset=True)
    pg.goto(APP + '/?due=2026-12-31'); pg.wait_for_selector('#gh-login')
    pg.click('#gh-login'); pg.wait_for_selector('#ticket:not([hidden])', timeout=15000)
    check('로그인 후 같은 홈에서 승차권으로 바뀜', pg.locator('#setup-form').is_hidden() and '@alice' in pg.inner_text('#t-login') and pg.locator('#ticket.issuing').count() == 1)
    check('홈에서는 마감일을 고르지 않음 (노선도 화면에서 정함)', pg.locator('#ticket .due-field, #setup-form .due-field').count() == 0)
    pg.wait_for_timeout(1200)
    pg.click('#dd-btn'); pg.wait_for_selector('.dd-item', timeout=15000)
    names = pg.locator('.dd-item .dd-name').all_inner_texts()
    check('저장소 드롭다운: 내 저장소 목록 (비공개 제외)', any('t / r' in n for n in names) and not any('secret' in n for n in names), names)
    check('내 저장소 탭에는 조직 저장소가 섞이지 않음', not any('acme' in n for n in names), names)
    pg.click('.dd-src-b[data-src="org"]'); pg.wait_for_selector('.dd-org:has-text("u-swagger")', timeout=15000)
    check('조직 저장소 탭: read:org로 비공개 멤버십 조직까지 자동으로', 'acme' in pg.inner_text('#dd-orgs') and 'u-swagger' in pg.inner_text('#dd-orgs') and pg.locator('.dd-relogin:not(.dd-help)').count() == 0 and pg.locator('.dd-help').count() == 1)
    pg.locator('.dd-org', has_text='acme').click(); pg.wait_for_selector('.dd-item', timeout=15000)
    check('조직을 누르면 그 조직 저장소 (공개만)', any('acme / app' in n.replace('\n',' ') for n in pg.locator('.dd-item .dd-name').all_inner_texts()) and pg.locator('.dd-item', has_text='hidden').count() == 0)
    olog = [x for x in mstate()['apiLog'] if x['kind'] in ('user-orgs-all', 'org-repos')]
    check('조직 목록 · 조직 저장소는 서버가 사용자 토큰으로 조회', any(x['kind'] == 'user-orgs-all' for x in olog) and any(x['kind'] == 'org-repos' and x['org'] == 'acme' and 'type=public' in x['q'] for x in olog), olog)
    pg.locator('.dd-item', has_text='app').first.click()
    check('조직 저장소 고르기', 'acme / app' in pg.inner_text('#dd-val').replace('\n', ' '))
    pg.evaluate("setPicked('')"); pg.click('#dd-btn'); pg.click('.dd-src-b[data-src="mine"]'); pg.wait_for_selector('.dd-item')
    log = [x for x in mstate()['apiLog'] if x['kind'] == 'user-repos']
    check('저장소 목록은 서버가 사용자 토큰으로 1번 조회 (공개만 · 최근 작업 순)', len(log) == 1 and 'sort=pushed' in log[0]['q'] and 'affiliation=' in log[0]['q'], log)
    pg.fill('#dd-q', 'zzz'); check('검색 결과 없음 안내', pg.locator('.dd-item').count() == 0 and 'zzz' in pg.inner_text('#dd-list'))
    pg.fill('#dd-q', ''); pg.keyboard.press('Escape'); check('ESC로 드롭다운 닫힘', pg.locator('#dd-pop').is_hidden())
    pg.click('#ticket .go-btn'); check('저장소를 안 고르면 안내', '골라 주세요' in pg.inner_text('#ticket-error') and pg.locator('#dd-pop').is_visible())
    pg.fill('#dd-manual', 'https://github.com/t/r'); pg.click('#dd-manual-go')
    check('주소 직접 입력으로 고르기', 't / r' in pg.inner_text('#dd-val').replace('\n', ' '))
    pg.reload(); pg.wait_for_selector('#ticket:not([hidden])')
    check('새로고침하면 발급 효과는 다시 안 함 · 목록 재조회 없음', pg.locator('#ticket.issuing').count() == 0 and len([x for x in mstate()['apiLog'] if x['kind'] == 'user-repos']) == 1)
    pg.screenshot(path=OUT + '/5-ticket-desktop.png')
    pg.click('#dd-btn'); pg.locator('.dd-item', has_text='t / r').first.click(); pg.click('#ticket .go-btn'); loaded(pg)
    check('승차권에서 노선도 보기 → 실제 노선도 (마감일 유지)', 'repo=t%2Fr' in pg.url and 'due=2026-12-31' in pg.url and pg.locator('.line-row').count() >= 2, pg.url)
    pg.goto(APP + '/?repo=t/r'); loaded(pg)
    check('같은 저장소를 다시 열면 기억해 둔 마감일 복원', 'due=2026-12-31' in pg.url and 'D-' in pg.text_content('#due-btn'), pg.url)
    pg.click('.lay-tab[data-id="check-sec"]'); pg.wait_for_timeout(150)
    check('이슈 정리 체크: 열린 이슈 기준으로 표시', pg.locator('#check').is_visible() and ('정리하면 좋은 이슈' in pg.inner_text('#check') or '깔끔하게' in pg.inner_text('#check')))
    pg.goto(APP + '/'); pg.wait_for_selector('#ticket:not([hidden])'); had = pg.evaluate("Object.keys(sessionStorage).filter(k => /^issue-map:(repos|orgs|orgrepos):/.test(k)).length"); pg.click('#t-logout'); pg.wait_for_selector('#setup-form:not([hidden])')
    check('로그아웃하면 입력 카드로 돌아오고 계정 정보 비움', pg.locator('#ticket').is_hidden() and pg.inner_text('#t-login') == '' and pg.locator('.dd-item').count() == 0)
    check('로그아웃하면 이 탭에 둔 저장소 · 조직 목록도 지움', had > 0 and pg.evaluate("Object.keys(sessionStorage).filter(k => /^issue-map:(repos|orgs|orgrepos):/.test(k)).length") == 0, had)
    ctx.close()

    # ===== 사용자 격리 =====
    ctxA, ctxB = setup_ctx(br), setup_ctx(br)
    ctl(nextUser='alice'); a = watch(ctxA.new_page()); a.goto(APP + '/api/auth/login?return=' + '/%3Frepo%3Dt/r'); loaded(a)
    ctl(nextUser='bob'); b = watch(ctxB.new_page()); b.goto(APP + '/api/auth/login?return=' + '/%3Frepo%3Dt/r'); loaded(b)
    check('사용자 격리: 각자 자기 계정', a.inner_text('#auth-slot .profile').startswith('@alice') and b.inner_text('#auth-slot .profile').startswith('@bob'))
    keysA = a.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('issue-map:v2:'))")
    check('사용자 격리: 캐시를 계정별로 따로 보관', keysA == ['issue-map:v2:oauth:alice:t/r'], keysA)
    ctxA.close(); ctxB.close()

    # ===== 조회 한도 초과 (비로그인) =====
    ctx = setup_ctx(br); pg = watch(ctx.new_page())
    pg.goto(STATIC + '/?repo=t/r'); loaded(pg)
    direct['force'] = 'primary'; pg.evaluate('lastFetchAt=0'); pg.click('#refresh'); pg.wait_for_timeout(400)
    st = pg.text_content('#status')
    check('기본 한도 초과: 초기화 시각 · 남은 시간 안내', '조회 한도를 다 썼어요' in st and '초기화돼요' in st and '남음' in st, st)
    check('한도 초과에도 기존 데이터 유지', pg.locator('.line-row').count() >= 2)
    pg.evaluate("localStorage.removeItem('issue-map:retry:anon');localStorage.removeItem('issue-map:retry:anon:kind')")
    direct['force'] = 'secondary'; pg.click('#refresh'); pg.wait_for_timeout(400)
    check('일시적 요청 제한: 따로 안내 (약 30초)', '잠시 조회를 막았어요' in pg.text_content('#status') and '30초' in pg.text_content('#status'), pg.text_content('#status'))
    direct['force'] = None
    ctx.close()

    # ===== GitHub App 방식 =====
    ctl(repo={'name': 'acme/priv', 'org': True, 'issues': ISSUES[:6], 'branches': [], 'private': True})
    ctl(installs=[{'id': 11, 'account': 'alice', 'type': 'user', 'selection': 'all', 'repos': ['t/r']},
                  {'id': 22, 'account': 'acme', 'type': 'org', 'selection': 'selected', 'repos': ['acme/priv'], 'members': ['alice']},
                  {'id': 33, 'account': 'other', 'type': 'org', 'repos': ['t/secret'], 'members': ['bob']}])
    ctl(nextUser='alice')
    ctx = setup_ctx(br); pg = watch(ctx.new_page())
    pg.goto(APPX + '/api/auth/login?return=/'); pg.wait_for_selector('#dd-btn', state='visible', timeout=15000)
    pg.click('#dd-btn'); pg.wait_for_selector('.dd-inst:has-text("acme") ~ .dd-item', timeout=15000)
    pg.wait_for_selector('.dd-pub-title', timeout=15000)
    check('App 방식: 연결 안 한 조직(공개 멤버십)의 공개 저장소도 함께 나온다', pg.locator('.dd-pub-title ~ .dd-item:has-text("u-swagger"), .dd-pub-title ~ .dd-item:has-text("acme / app")').count() >= 1, pg.inner_text('#dd-list')[-300:])
    txt = pg.inner_text('#dd-list')
    groups = pg.locator('.dd-inst:not(.dd-pub)').all_inner_texts()
    check('App 방식: 설치한 계정 · 조직별로 저장소가 묶여 나온다', len(groups) == 2 and 'alice' in groups[0] and 'acme' in groups[1] and pg.locator('.dd-item:has-text("priv")').count() == 1 and pg.locator('.dd-item').count() >= 2, groups)
    check('App 방식: 내가 속하지 않은 설치는 안 보인다', 'other' not in txt and 'secret' not in txt)
    check('App 방식: 비공개 저장소 표시', pg.locator('.dd-item:has-text("priv") .dd-private').count() == 1)
    href = pg.get_attribute('.dd-app-foot .dd-install', 'href') or ''
    check('App 방식: 「조직 · 저장소 더 가져오기」는 설치(+로그인) 흐름으로', href.startswith('/api/auth/install?return='), href)
    check('App 방식: 내 저장소/조직 저장소 탭은 숨김, 주소 직접 입력은 남김', not pg.is_visible('.dd-src') and pg.is_visible('#dd-manual'))
    pg.screenshot(path=OUT + '/9-app-dropdown.png')
    pg.click('.dd-item:has-text("priv")'); pg.click('#ticket .go-btn'); loaded(pg)
    check('App 방식: 설치로 허용된 비공개 저장소 노선도', 'acme/priv' in unquote(pg.url) and pg.locator('#map-svg .st').count() > 0 and not pg.evaluate("document.getElementById('status').classList.contains('error')"), pg.url)
    pg.goto(APPX + '/?installation_id=22&setup_action=update'); loaded(pg)
    check('App 방식: 설치 후 돌아오면 주소의 설치 정보는 지운다', 'installation_id' not in pg.url and 'setup_action' not in pg.url, pg.url)
    pg.goto(APPX + '/'); pg.wait_for_selector('#dd-btn', state='visible', timeout=15000)
    pg.click('#dd-btn'); pg.wait_for_selector('.dd-inst', timeout=15000)
    keys = pg.evaluate("Object.keys(sessionStorage).filter(k=>k.startsWith('issue-map:installs:')).length")
    pg.evaluate('dropAccountLists()')
    left = pg.evaluate("Object.keys(sessionStorage).filter(k=>k.startsWith('issue-map:installs:')).length")
    check('App 방식: 설치 목록은 탭에만 두고 로그아웃 때 지운다', keys > 0 and left == 0, (keys, left))
    ctx.close()
    # 한 번에: 첫 화면 큰 버튼 → GitHub에서 조직 · 저장소 고르고 Install & Authorize → 로그인된 채 돌아와 그 저장소 노선도
    ctl(installs=[], installFlow={'callback': APPX + '/api/auth/callback', 'user': 'alice', 'action': 'install', 'install': {'id': 55, 'account': 'acme', 'type': 'org', 'selection': 'selected', 'repos': ['acme/priv'], 'members': ['alice']}})
    ctx = setup_ctx(br); pg = watch(ctx.new_page())
    pg.goto(APPX + '/'); pg.wait_for_selector('#gh-login', state='visible', timeout=15000)
    check('첫 화면 버튼은 「GitHub로 로그인」 하나', pg.inner_text('#gh-login').strip() == 'GitHub로 로그인' and pg.locator('#gh-login-only').count() == 0)
    pg.screenshot(path=OUT + '/9-app-start.png')
    pg.click('#gh-login'); loaded(pg)
    check('App 방식: GitHub에서 설치하면서 로그인까지 끝내고 돌아오면 그 저장소 노선도가 바로 열린다', 'acme/priv' in unquote(pg.url) and pg.locator('#map-svg .st').count() > 0 and 'installation_id' not in pg.url, pg.url)
    ctx.close()
    ctl(installFlow=None)
    ctl(installs=[], installFlow={'callback': APPX + '/', 'withAuth': False, 'user': 'alice', 'action': 'install', 'install': {'id': 56, 'account': 'acme', 'type': 'org', 'selection': 'selected', 'repos': ['acme/priv'], 'members': ['alice']}})
    ctx = setup_ctx(br); pg = watch(ctx.new_page())
    pg.goto(APPX + '/'); pg.click('#gh-login'); loaded(pg)
    check('App 방식: Setup URL로 돌아와도(앱 설정을 안 바꿔도) 로그인 한 번으로 저장소까지 열린다', 'acme/priv' in unquote(pg.url) and pg.locator('#map-svg .st').count() > 0, pg.url)
    ctx.close()
    ctl(installFlow=None, installs=[{'id': 11, 'account': 'alice', 'type': 'user', 'selection': 'all', 'repos': ['t/r']}, {'id': 22, 'account': 'acme', 'type': 'org', 'selection': 'selected', 'repos': ['acme/priv'], 'members': ['alice']}])
    # 설치하고 돌아오면(로그인 전, 예전에 '로그인 없음'을 기억해 둔 브라우저여도) 바로 로그인 → 설치한 저장소 노선도
    ctx = setup_ctx(br); pg = watch(ctx.new_page())
    pg.goto(APPX + '/'); pg.evaluate("localStorage.setItem('issue-map:noauth', String(Date.now()+600000))")
    pg.goto(APPX + '/?installation_id=22&setup_action=install'); loaded(pg)
    check('App 방식: 설치 후 돌아오면 자동 로그인하고 고른 저장소(하나)를 바로 연다', 'acme/priv' in unquote(pg.url) and pg.locator('#map-svg .st').count() > 0, pg.url)
    pg.goto(APPX + '/'); pg.wait_for_selector('#dd-btn', state='visible', timeout=15000)
    ctl(installs=[{'id': 11, 'account': 'alice', 'type': 'user', 'selection': 'selected', 'repos': ['t/r', 'acme/priv']}])
    pg.evaluate("for(const k of Object.keys(sessionStorage))if(k.startsWith('issue-map:installs:'))sessionStorage.removeItem(k)")
    pg.goto(APPX + '/?installation_id=11&setup_action=update'); pg.wait_for_selector('#dd-pop:not([hidden]) .dd-item', timeout=15000)
    check('App 방식: 고른 저장소가 여러 개면 첫 저장소를 골라 두고 목록을 연다', pg.locator('.dd-item.on').count() == 1, pg.inner_text('#dd-list')[:120])
    pg.goto(APPX + '/?setup_action=request'); pg.wait_for_selector('#dd-pop:not([hidden]) .dd-item', timeout=15000); pg.wait_for_timeout(300)
    check('App 방식: 조직에 설치를 요청만 하고 돌아오면 내 저장소로 넘어가지 않고 요청 안내를 보여 준다', '?repo=' not in pg.url and '설치를 요청' in pg.inner_text('#auth-notice'), pg.url)
    ctx.close()
    ctl(installs=[])

    # ===== 모바일 =====
    for label, base in [('비로그인', STATIC), ('로그인', APP)]:
        ctx = setup_ctx(br, (390, 844)); pg = watch(ctx.new_page())
        if label == '로그인': pg.goto(APP + '/api/auth/login?return=/%3Frepo%3Dt/r%26due%3D2026-12-31')
        else: pg.goto(base + '/?repo=t/r&due=2026-12-31')
        loaded(pg)
        check('모바일(' + label + '): 가로 스크롤 없음', no_hscroll(pg))
        pg.screenshot(path=OUT + '/4-mobile-' + ('anon' if label == '비로그인' else 'login') + '.png')
        if label == '로그인':
            pg.click('#auth-slot .profile'); pg.wait_for_timeout(150)
            box = pg.locator('#auth-slot .auth-menu').bounding_box()
            check('모바일: 프로필 메뉴가 화면 안에', box and box['x'] >= 0 and box['x'] + box['width'] <= 390, box)
            pg.screenshot(path=OUT + '/5-mobile-menu.png')
        ctx.close()
    br.close()
except Exception as e:
    import traceback; traceback.print_exc(); check('테스트 진행 중 예외', False, repr(e)[:300])
finally:
    for p in procs: p.terminate()
    logs = b''.join(p.stdout.read() or b'' for p in procs if p.stdout)
    check('서버 로그에 토큰 · 비밀값 없음', not re.search(rb'ghu_|ghr_|test-client-secret|e2e-session-secret', logs), logs[-300:])
    fails = [r for r in results if not r[1]]
    print('\n%d개 중 %d개 통과' % (len(results), len(results) - len(fails)))
    sys.exit(1 if fails else 0)
