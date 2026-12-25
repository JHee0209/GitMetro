// GET /api/auth/callback  (GitHub OAuth App에 등록한 주소)
// state를 확인하고, 인가 코드와 PKCE verifier로 토큰을 받은 뒤 암호화 세션 쿠키에 저장한다.
import { timingSafeEqual } from 'node:crypto';
import { getConfig, authActiveFor } from '../../server/config.js';
import { redirect, methodNotAllowed } from '../../server/http.js';
import { withAuthResult } from '../../server/validate.js';
import { readTx, clearTxCookie, sessionCookie } from '../../server/session.js';
import { exchangeCode, tokenFields, fetchUser } from '../../server/github.js';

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

    const error = p.get('error');
    if (error) return redirect(withAuthResult(ret, error === 'access_denied' ? 'cancelled' : 'error'), clear);
    if (!tx) return redirect(withAuthResult('/', 'expired'), clear);
    if (!sameString(p.get('state') || '', tx.state)) return redirect(withAuthResult(ret, 'state'), clear);

    const code = p.get('code') || '';
    if (!code || code.length > 200) return redirect(withAuthResult(ret, 'error'), clear);

    const ex = await exchangeCode(cfg, code, tx.verifier);
    if (!ex.ok) return redirect(withAuthResult(ret, ex.network ? 'network' : 'error'), clear);

    const tokens = tokenFields(ex.data);
    const user = await fetchUser(cfg, tokens.at);
    if (!user) return redirect(withAuthResult(ret, 'error'), clear);

    const session = { v: 2, ...tokens, login: user.login, id: user.id, avatar: user.avatar, iat: Date.now() };
    return redirect(withAuthResult(ret, 'ok'), [...clear, await sessionCookie(cfg, session)]);
  },
};
