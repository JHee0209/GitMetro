// POST /api/auth/logout  같은 사이트에서 보낸 요청만 받는다.
import { getConfig, authActiveFor } from '../../server/config.js';
import { json, methodNotAllowed, isSameOrigin } from '../../server/http.js';
import { readSession, clearSessionCookie } from '../../server/session.js';
import { revokeToken } from '../../server/github.js';

export default {
  async fetch(request) {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    const cfg = getConfig();
    if (!authActiveFor(request, cfg)) return json({ ok: true });
    if (!isSameOrigin(request)) return json({ code: 'forbidden_origin' }, 403);
    const s = await readSession(request, cfg);
    if (s) await revokeToken(cfg, s.at);
    return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(cfg), Vary: 'Cookie' });
  },
};
