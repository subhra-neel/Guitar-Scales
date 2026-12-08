// Checks a Google Play purchase on the server, so the unlock can't be faked in the browser.
// Needs two environment variables on the store Vercel project:
//   PLAY_PACKAGE   e.g. com.subhraneel.guitarpath
//   PLAY_SA_JSON   the Google Cloud service-account key (the whole JSON, as-is or base64)
// The personal project has neither set, so it answers "not configured" and is never called there.
const crypto = require('crypto');

const ALLOWED_SKUS = new Set(['full_unlock']);
let cached = { token: null, exp: 0 };

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function serviceAccount() {
  let raw = process.env.PLAY_SA_JSON || '';
  if (!raw.trim().startsWith('{')) raw = Buffer.from(raw, 'base64').toString('utf8');
  return JSON.parse(raw);
}

async function accessToken() {
  if (cached.token && Date.now() < cached.exp) return cached.token;
  const sa = serviceAccount();
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600
  }));
  const sig = b64url(crypto.createSign('RSA-SHA256').update(head + '.' + claim).sign(sa.private_key));
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: head + '.' + claim + '.' + sig })
  });
  const j = await r.json();
  if (!j.access_token) throw new Error('auth failed');
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000 };
  return cached.token;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  const pkg = process.env.PLAY_PACKAGE;
  if (!pkg || !process.env.PLAY_SA_JSON) return res.status(503).json({ ok: false, error: 'not configured' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const token = body && body.token;
  const sku = (body && body.sku) || 'full_unlock';
  if (!token || typeof token !== 'string' || token.length > 4096 || !ALLOWED_SKUS.has(sku)) {
    return res.status(400).json({ ok: false });
  }

  try {
    const at = await accessToken();
    const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(sku)}/tokens/${encodeURIComponent(token)}`;
    const r = await fetch(base, { headers: { Authorization: 'Bearer ' + at } });
    if (r.status === 404 || r.status === 400 || r.status === 410) return res.status(200).json({ ok: false });
    if (!r.ok) return res.status(502).json({ ok: null });
    const p = await r.json();
    const ok = p.purchaseState === 0;              // 0 = purchased, 1 = cancelled/refunded, 2 = pending
    if (ok && p.acknowledgementState === 0) {      // Google refunds unacknowledged purchases after 3 days
      await fetch(base + ':acknowledge', { method: 'POST', headers: { Authorization: 'Bearer ' + at, 'Content-Type': 'application/json' }, body: '{}' });
    }
    return res.status(200).json({ ok });
  } catch (e) {
    return res.status(502).json({ ok: null });     // null = couldn't check; the app keeps its last answer
  }
};
