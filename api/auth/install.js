// GET /api/auth/install?return=/
// GitHub App 설치 화면(계정 · 조직 → 저장소 고르기)으로 보낸다.
// 앱 설정에서 「Request user authorization (OAuth) during installation」을 켜 두면
// GitHub에서 설치를 마치면서 로그인까지 함께 끝나고, 인가 코드와 installation_id를 들고 callback으로 돌아온다.
// 이 흐름에서는 GitHub가 state를 돌려주지 않으므로, 이 브라우저에서 시작했다는 표시를 암호화 쿠키로 남겨 callback에서 확인한다.
import { randomBytes } from 'node:crypto';
import { getConfig, authActiveFor } from '../../server/config.js';
import { redirect, methodNotAllowed } from '../../server/http.js';
import { sanitizeReturnTo, withAuthResult } from '../../server/validate.js';
import { txCookie } from '../../server/session.js';

export default {
  async fetch(request) {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    const cfg = getConfig();
    const url = new URL(request.url);
    const ret = sanitizeReturnTo(url.searchParams.get('return') || '/', url.origin);
    if (!authActiveFor(request, cfg)) return redirect(withAuthResult(ret, 'unavailable'));
    // OAuth App 방식에는 설치 화면이 없다 → 보통 로그인으로
    if (!cfg.appSlug) return redirect('/api/auth/login?return=' + encodeURIComponent(ret));
    const state = randomBytes(32).toString('base64url');
    return redirect(cfg.installUrl, [await txCookie(cfg, { kind: 'install', state, verifier: '', ret })]);
  },
};
