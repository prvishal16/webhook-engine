const crypto = require('crypto');

// Signing key — set via env var WEBHOOK_SECRET or use this default for local dev
const SIGNING_KEY = process.env.WEBHOOK_SECRET || 'whsec_nestack_super_secret_key_2024';

/**
 * Signs a payload with HMAC-SHA256.
 * The signature is computed over the raw JSON string of the payload.
 * Header: X-Webhook-Signature: sha256=<hex_digest>
 */
function sign(payload) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const hmac = crypto.createHmac('sha256', SIGNING_KEY);
  hmac.update(body, 'utf8');
  return 'sha256=' + hmac.digest('hex');
}

/**
 * Verifies an incoming X-Webhook-Signature header against the raw body.
 * Usage on the receiving server:
 *   const sig = req.headers['x-webhook-signature'];
 *   const valid = verify(req.rawBody, sig);
 */
function verify(rawBody, signature) {
  const expected = sign(rawBody);
  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected, 'utf8'),
      Buffer.from(signature, 'utf8')
    );
  } catch {
    return false;
  }
}

module.exports = { sign, verify, SIGNING_KEY };
