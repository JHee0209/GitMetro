import { requestOrigin } from './config.js';
// 응답 · 쿠키 · 같은 출처 확인 도구

const BASE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function buildHeaders(extra = {}) {
  const h = new Headers(BASE_HEADERS);
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) v.forEach((x) => h.append(k, x));
    else h.set(k, String(v));
  }
  return h;
}

export function json(data, status = 200, extra = {}) {
  const h = buildHeaders({ 'Content-Type': 'application/json; charset=utf-8', ...extra });
  return new Response(JSON.stringify(data), { status, headers: h });
}

export function redirect(location, cookies = []) {
  const h = buildHeaders({ Location: location });
  cookies.forEach((c) => h.append('Set-Cookie', c));
  return new Response(null, { status: 303, headers: h });
}

export function notModified(extra = {}) {
  return new Response(null, { status: 304, headers: buildHeaders(extra) });
}

export const methodNotAllowed = (allow) => json({ code: 'method_not_allowed' }, 405, { Allow: allow });

export function parseCookies(request) {
  const out = {};
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    if (!name || name in out) continue;
    let value = part.slice(i + 1).trim();
    try { value = decodeURIComponent(value); } catch { /* 그대로 둔다 */ }
    out[name] = value;
  }
  return out;
}

export function serializeCookie(name, value, { maxAge, secure, sameSite = 'Lax' }) {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', `SameSite=${sameSite}`];
  if (secure) parts.push('Secure');
  if (maxAge !== undefined) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
    if (maxAge <= 0) parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  }
  return parts.join('; ');
}

// 브라우저가 같은 사이트 페이지에서 보낸 요청인지 확인한다 (CSRF 방어).
export function isSameOrigin(request) {
  let own;
  own = requestOrigin(request); if (!own) return false;
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = request.headers.get('origin');
  if (origin) return origin === own;
  const referer = request.headers.get('referer');
  if (referer) { try { return new URL(referer).origin === own; } catch { return false; } }
  return false;
}
