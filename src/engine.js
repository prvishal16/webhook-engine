/**
 * Delivery Engine
 * ───────────────
 * No queue libraries. Retry scheduling via setInterval polling + next_attempt_at timestamps.
 *
 * Retry schedule (spec):
 *   Attempt 1 — immediate (on ingestion)
 *   Attempt 2 — 30 s after failure
 *   Attempt 3 — 5 min after failure
 *   Attempt 4 — 30 min after failure
 *   → dead after 4th failure
 */

const fetch = require('node-fetch');
const { getDb } = require('./db');
const { sign } = require('./hmac');

const RETRY_DELAYS_MS = [
  30 * 1000,       // retry 1: 30 seconds
  5 * 60 * 1000,   // retry 2: 5 minutes
  30 * 60 * 1000,  // retry 3: 30 minutes
];
const MAX_ATTEMPTS = 4;
const POLL_INTERVAL_MS = 2000;
const DELIVERY_TIMEOUT_MS = 10000;

const inFlight = new Set();

async function deliverEvent(event) {
  if (inFlight.has(event.id)) return;
  inFlight.add(event.id);

  const db = getDb();

  const bodyStr = JSON.stringify({
    id: event.id,
    type: event.type,
    payload: event.payload,
    created_at: event.created_at,
  });

  const signature = sign(bodyStr);
  const attemptedAt = new Date().toISOString();

  let httpStatus = null;
  let outcome = 'failed';

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);
    const response = await fetch(event.webhook_url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Signature': signature,
        'X-Event-Id': event.id,
        'X-Event-Type': event.type,
      },
      body: bodyStr,
      signal: controller.signal,
    });
    clearTimeout(timer);
    httpStatus = response.status;
    if (response.ok) outcome = 'success';
  } catch (err) {
    // timeout or network error — httpStatus stays null
    outcome = 'failed';
  }

  db.insertAttempt(event.id, { attempted_at: attemptedAt, http_status: httpStatus, outcome });
  const totalAttempts = db.countAttempts(event.id);

  if (outcome === 'success') {
    db.updateEvent(event.id, { status: 'delivered', next_attempt_at: null });
    console.log(`[engine] ✓ Delivered event ${event.id} (attempt ${totalAttempts})`);
  } else if (totalAttempts >= MAX_ATTEMPTS) {
    db.updateEvent(event.id, { status: 'dead', next_attempt_at: null });
    console.log(`[engine] ✗ Event ${event.id} → dead after ${totalAttempts} attempts`);
  } else {
    const delayMs = RETRY_DELAYS_MS[totalAttempts - 1];
    const nextAt = new Date(Date.now() + delayMs).toISOString();
    db.updateEvent(event.id, { status: 'pending', next_attempt_at: nextAt });
    console.log(`[engine] ↺ Event ${event.id} failed (attempt ${totalAttempts}), retry at ${nextAt}`);
  }

  inFlight.delete(event.id);
}

function pollAndDeliver() {
  const db = getDb();
  const now = new Date().toISOString();
  const due = db.getPendingDue(now);
  for (const event of due) {
    deliverEvent(event);
  }
}

function startEngine() {
  console.log('[engine] Delivery engine started');
  console.log(`[engine] Poll: ${POLL_INTERVAL_MS}ms | Timeout: ${DELIVERY_TIMEOUT_MS}ms`);
  console.log('[engine] Retry schedule: 30s → 5min → 30min');
  pollAndDeliver();
  return setInterval(pollAndDeliver, POLL_INTERVAL_MS);
}

module.exports = { startEngine, deliverEvent };
