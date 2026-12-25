// 암호화 쿠키 세션. 토큰은 서버에서만 읽을 수 있다 (HttpOnly, 브라우저 JavaScript에 노출되지 않음).
import { sealData, unsealData } from 'iron-session';
import { parseCookies, serializeCookie } from './http.js';

const TX_TTL = 600;                       // 로그인 진행 쿠키: 10분 (GitHub 인가 코드 유효 시간과 같다)
const FALLBACK_TTL = 30 * 24 * 3600;      // 만료 없는 토큰일 때 세션 유지 기간
const MAX_TTL = 200 * 24 * 3600;          // Refresh Token(6개월)보다 조금 길게
export const SKEW_MS = 2 * 60 * 1000;     // 만료 2분 전부터 미리 갱신

export const cookieNames = (cfg) => ({
  session: (cfg.secure ? '__Host-' : '') + 'inr_session',
  tx: (cfg.secure ? '__Host-' : '') + 'inr_oauth',
});

// ---------- 로그인 진행 쿠키 (state · PKCE verifier · 돌아갈 주소) ----------
export async function txCookie(cfg, data) {
  const value = await sealData({ ...data, iat: Date.now() }, { password: cfg.sessionSecret, ttl: TX_TTL });
  return serializeCookie(cookieNames(cfg).tx, value, { maxAge: TX_TTL, secure: cfg.secure, sameSite: 'Lax' });
}

export const clearTxCookie = (cfg) =>
  serializeCookie(cookieNames(cfg).tx, '', { maxAge: 0, secure: cfg.secure, sameSite: 'Lax' });

export async function readTx(request, cfg) {
  const raw = parseCookies(request)[cookieNames(cfg).tx];
  if (!raw) return null;
  const d = await unsealData(raw, { password: cfg.sessionSecret, ttl: TX_TTL });
  if (!d || typeof d.state !== 'string' || typeof d.verifier !== 'string' || typeof d.ret !== 'string') return null;
  if (typeof d.iat !== 'number' || Date.now() - d.iat > TX_TTL * 1000) return null;
  return d;
}

// ---------- 로그인 세션 ----------
// { v, at, atExp, rt, rtExp, scope, login, id, avatar, iat }
//   at/atExp: Access Token과 만료 시각(ms, 0이면 만료 없음)
//   rt/rtExp: Refresh Token과 만료 시각(ms)

export const accessUsable = (s, now = Date.now()) => !s.atExp || now < s.atExp - SKEW_MS;
export const accessAlive = (s, now = Date.now()) => !s.atExp || now < s.atExp;
export const canRefresh = (s, now = Date.now()) => !!s.rt && (!s.rtExp || now < s.rtExp - SKEW_MS);
export const isLoggedIn = (s, now = Date.now()) => accessAlive(s, now) || canRefresh(s, now);

function lifetimeSec(s, now = Date.now()) {
  let until;
  if (s.rt) until = s.rtExp || now + FALLBACK_TTL * 1000;
  else if (s.atExp) until = s.atExp;
  else until = (s.iat || now) + FALLBACK_TTL * 1000;
  return Math.min(MAX_TTL, Math.floor((until - now) / 1000));
}

export async function sessionCookie(cfg, s) {
  const ttl = lifetimeSec(s);
  if (ttl <= 60) return clearSessionCookie(cfg);
  const value = await sealData(s, { password: cfg.sessionSecret, ttl });
  return serializeCookie(cookieNames(cfg).session, value, { maxAge: ttl - 60, secure: cfg.secure, sameSite: 'Strict' });
}

export const clearSessionCookie = (cfg) =>
  serializeCookie(cookieNames(cfg).session, '', { maxAge: 0, secure: cfg.secure, sameSite: 'Strict' });

export const hasSessionCookie = (request, cfg) => !!parseCookies(request)[cookieNames(cfg).session];

// 세션을 읽는다. 없거나 깨졌거나 Refresh Token까지 만료됐으면 null.
export async function readSession(request, cfg) {
  const raw = parseCookies(request)[cookieNames(cfg).session];
  if (!raw) return null;
  const s = await unsealData(raw, { password: cfg.sessionSecret, ttl: MAX_TTL });
  if (!s || s.v !== 2 || typeof s.at !== 'string' || !s.at || typeof s.login !== 'string') return null;
  if (!isLoggedIn(s)) return null;
  return s;
}
