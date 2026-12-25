// GET /api/auth/me  로그인 상태만 알려 준다. 토큰은 절대 돌려주지 않는다.
import { getConfig, authActiveFor, setupIncomplete } from '../../server/config.js';
import { json, methodNotAllowed } from '../../server/http.js';
import { readSession, hasSessionCookie, clearSessionCookie } from '../../server/session.js';

export default {
  async fetch(request) {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    const cfg = getConfig();
    if (!authActiveFor(request, cfg)) return json(setupIncomplete(cfg) ? { enabled: false, setup: 'incomplete' } : { enabled: false });
    const s = await readSession(request, cfg);
    if (!s) {
      const extra = hasSessionCookie(request, cfg) ? { 'Set-Cookie': clearSessionCookie(cfg) } : {};
      return json({ enabled: true, loggedIn: false, expired: !!extra['Set-Cookie'] }, 200, { ...extra, Vary: 'Cookie' });
    }
    return json({ enabled: true, loggedIn: true, login: s.login, avatar_url: s.avatar }, 200, { Vary: 'Cookie' });
  },
};
