// GET /api/auth/login?return=/?repo=owner/name&due=2026-12-31
// GitHub 공식 인증 페이지로 보낸다. state와 PKCE(S256)를 만들어 암호화 쿠키에 잠깐 보관한다.
import { randomBytes, createHash } from 'node:crypto';
import { getConfig, authActiveFor } from '../../server/config.js';
import { redirect, methodNotAllowed } from '../../server/http.js';
import { sanitizeReturnTo, withAuthResult } from '../../server/validate.js';
import { txCookie } from '../../server/session.js';

const b64url = (buf) => buf.toString('base64url');

export default {
  async fetch(request) {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    const cfg = getConfig();
    const url = new URL(request.url);
    const ret = sanitizeReturnTo(url.searchParams.get('return') || '/', url.origin);
    if (!authActiveFor(request, cfg)) return redirect(withAuthResult(ret, 'unavailable'));

    const state = b64url(randomBytes(32));
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash('sha256').update(verifier).digest());

    const auth = new URL(cfg.githubWeb + '/login/oauth/authorize');
    auth.searchParams.set('client_id', cfg.clientId);
    auth.searchParams.set('redirect_uri', cfg.callbackUrl);
    auth.searchParams.set('state', state);
    auth.searchParams.set('code_challenge', challenge);
    auth.searchParams.set('code_challenge_method', 'S256');
    // 권한은 read:org 하나만 요청한다: 내가 속한 조직 목록(비공개 멤버십 포함)을 읽기만 한다.
    // 저장소 · 이슈는 여전히 공개 정보만 읽고, 아무것도 바꿀 수 없다.
    // GitHub App은 scope로 권한을 정하지 않는다 (앱 설정의 권한을 따른다). OAuth App일 때만 read:org를 요청한다.
    if (!cfg.appSlug) auth.searchParams.set('scope', 'read:org');

    return redirect(auth.toString(), [await txCookie(cfg, { state, verifier, ret })]);
  },
};
