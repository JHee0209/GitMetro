// GET /api/auth/me  로그인 상태만 알려 준다. 토큰은 절대 돌려주지 않는다.
import { getConfig, authActiveFor, setupIncomplete } from '../../server/config.js';
import { json, methodNotAllowed } from '../../server/http.js';
import { readSession, hasSessionCookie, clearSessionCookie } from '../../server/session.js';

// GitHub App 방식이면 설치 화면 주소를 알려 준다 (공개 정보)
const appInfo = (cfg) => (cfg.appSlug ? { mode: 'app', install_url: cfg.installUrl } : { mode: 'oauth' });

export default {
  async fetch(request) {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    const cfg = getConfig();
    if (!authActiveFor(request, cfg)) return json(setupIncomplete(cfg) ? { enabled: false, setup: 'incomplete' } : { enabled: false });
    const s = await readSession(request, cfg);
    if (!s) {
      const extra = hasSessionCookie(request, cfg) ? { 'Set-Cookie': clearSessionCookie(cfg) } : {};
      return json({ enabled: true, loggedIn: false, expired: !!extra['Set-Cookie'], ...appInfo(cfg) }, 200, { ...extra, Vary: 'Cookie' });
    }
    return json({ enabled: true, loggedIn: true, login: s.login, avatar_url: s.avatar, ...appInfo(cfg) }, 200, { Vary: 'Cookie' });
  },
};
