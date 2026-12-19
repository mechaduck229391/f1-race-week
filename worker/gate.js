// Secret-link access: only people with the link can open the site.
// A link with ?key=<ACCESS_KEY> sets a cookie and redirects to the same URL without the key.
// A matching cookie passes; anything else gets a 404.

export const COOKIE = 'raceweek_key';
const ONE_YEAR = 60 * 60 * 24 * 365;

function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function readCookie(header, name) {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

/** @returns {{kind:'pass'} | {kind:'redirect', location:string, cookie:string} | {kind:'deny'}} */
export function gate(url, cookieHeader, accessKey) {
  // No key configured (local dev): leave the site open.
  if (!accessKey) return { kind: 'pass' };
  const fromLink = url.searchParams.get('key');
  if (fromLink !== null && same(fromLink, accessKey)) {
    const clean = new URL(url);
    clean.searchParams.delete('key');
    return {
      kind: 'redirect',
      location: clean.pathname + clean.search + clean.hash,
      cookie: `${COOKIE}=${accessKey}; Path=/; Max-Age=${ONE_YEAR}; HttpOnly; Secure; SameSite=Lax`,
    };
  }
  const fromCookie = readCookie(cookieHeader, COOKIE);
  if (fromCookie !== null && same(fromCookie, accessKey)) return { kind: 'pass' };
  return { kind: 'deny' };
}
