// GET /api/auth/callback  (GitHub OAuth App에 등록한 주소)
// state를 확인하고, 인가 코드와 PKCE verifier로 토큰을 받은 뒤 암호화 세션 쿠키에 저장한다.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { getConfig, authActiveFor } from '../../server/config.js';
import { redirect, methodNotAllowed } from '../../server/http.js';
import { withAuthResult } from '../../server/validate.js';
import { readTx, txCookie, clearTxCookie, sessionCookie } from '../../server/session.js';
import { exchangeCode, exchangeInstallCode, tokenFields, fetchUser, hasNoInstallations } from '../../server/github.js';

function sameString(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export default {
  async fetch(request) {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    const cfg = getConfig();
    if (!authActiveFor(request, cfg)) return redirect(withAuthResult('/', 'unavailable'));

    const p = new URL(request.url).searchParams;
    const tx = await readTx(request, cfg);
    const ret = tx ? tx.ret : '/';
    const clear = [clearTxCookie(cfg)];

    // GitHub App 설치 화면에서 돌아왔을 때: installation_id · setup_action은 IssuRO 화면에 넘겨 준다
    const iid = p.get('installation_id') || '';
    const action = p.get('setup_action') || '';
    const fromInstall = p.has('installation_id') || p.has('setup_action');
    const withInstall = (path) => {
      const u = new URL(path, 'http://local');
      if (/^\d{1,12}$/.test(iid)) u.searchParams.set('installation_id', iid);
      if (['install', 'update', 'request'].includes(action)) u.searchParams.set('setup_action', action);
      return u.pathname + u.search;
    };

    const error = p.get('error');
    if (error) return redirect(withAuthResult(ret, error === 'access_denied' ? 'cancelled' : 'error'), clear);
    if (fromInstall && !p.has('state')) {
      // 설치하면서 로그인까지 받은 경우(state 없음). 이 브라우저에서 IssuRO가 설치 화면으로 보낸 경우에만 로그인시킨다.
      // 그 밖에는(직접 GitHub에서 설치 등) 로그인 없이 돌려보내고, 화면이 보통 로그인(PKCE · state)으로 이어 준다.
      const code = p.get('code') || '';
      if (!tx || tx.kind !== 'install' || !code || code.length > 200) return redirect(withInstall(tx ? tx.ret : '/'), clear);
      const ex = await exchangeInstallCode(cfg, code);
      if (!ex.ok) return redirect(withInstall(withAuthResult(ret, ex.network ? 'network' : 'error')), clear);
      const tokens = tokenFields(ex.data);
      const user = await fetchUser(cfg, tokens.at);
      if (!user) return redirect(withInstall(withAuthResult(ret, 'error')), clear);
      const session = { v: 2, ...tokens, login: user.login, id: user.id, avatar: user.avatar, iat: Date.now() };
      return redirect(withInstall(withAuthResult(ret, 'ok')), [...clear, await sessionCookie(cfg, session)]);
    }
    if (!tx) return redirect(withAuthResult('/', 'expired'), clear);
    // 설치 흐름으로 시작한 표시로는 보통 로그인을 받지 않는다
    if (tx.kind === 'install') return redirect(withAuthResult(ret, 'state'), clear);
    if (!sameString(p.get('state') || '', tx.state)) return redirect(withAuthResult(ret, 'state'), clear);

    const code = p.get('code') || '';
    if (!code || code.length > 200) return redirect(withAuthResult(ret, 'error'), clear);

    const ex = await exchangeCode(cfg, code, tx.verifier);
    if (!ex.ok) return redirect(withAuthResult(ret, ex.network ? 'network' : 'error'), clear);

    const tokens = tokenFields(ex.data);
    const user = await fetchUser(cfg, tokens.at);
    if (!user) return redirect(withAuthResult(ret, 'error'), clear);

    const session = { v: 2, ...tokens, login: user.login, id: user.id, avatar: user.avatar, iat: Date.now() };
    // GitHub App 방식에서 연결된 계정 · 조직이 아직 없으면, IssuRO를 거치지 않고 GitHub의 조직 · 저장소 고르기 화면으로 바로 이어 준다.
    // (특정 저장소 노선도를 보다가 로그인한 경우는 그 노선도로 그대로 돌아간다)
    if (cfg.appSlug && !new URL(ret, 'http://local').searchParams.has('repo') && await hasNoInstallations(cfg, tokens.at)) {
      const mark = await txCookie(cfg, { kind: 'install', state: randomBytes(32).toString('base64url'), verifier: '', ret });
      return redirect(cfg.installUrl, [mark, await sessionCookie(cfg, session)]);
    }
    return redirect(withAuthResult(ret, 'ok'), [...clear, await sessionCookie(cfg, session)]);
  },
};
