# Webhook Delivery Engine

A production-grade webhook delivery system built with **Node.js** and **Express**. It accepts events, delivers them via HTTP POST with HMAC-SHA256 signing, retries on failure using a fixed schedule, and exposes REST endpoints for status inspection.

> **No queue library is used.** Retry scheduling is implemented from scratch using a `setInterval` polling loop over an in-memory store.

---

## Live Deployment

**Base URL:** `https://<your-vercel-app>.vercel.app`

> Replace with your actual Vercel URL after running `vercel --prod`.

---

## Setup & Run (Local)

### Prerequisites

- Node.js >= 18
- npm

### Install

```bash
npm install
```

### Start

```bash
npm start
```

Both the API server and the background delivery engine start in a **single process**:

```
[engine] Delivery engine started
[engine] Poll: 2000ms | Timeout: 10000ms
[engine] Retry schedule: 30s → 5min → 30min
[server] Webhook Delivery Engine running on port 3000
```

### Development (auto-reload)

```bash
npm run dev
```

---

## Environment Variables

| Variable         | Default                             | Description                  |
|------------------|-------------------------------------|------------------------------|
| `PORT`           | `3000`                              | HTTP server port             |
| `WEBHOOK_SECRET` | `whsec_nestack_super_secret_key_2024` | HMAC signing key           |

---

## API Reference

### `POST /events`

Create a new event and queue it for immediate delivery.

**Request body:**
```json
{
  "type": "payment.failed",
  "payload": { "amount": 4999, "currency": "USD", "user_id": "u_123" },
  "webhook_url": "https://your-server.com/webhook"
}
```

**Response `201`:**
```json
{
  "id": "a1b2c3d4-...",
  "type": "payment.failed",
  "payload": { "amount": 4999, "currency": "USD", "user_id": "u_123" },
  "webhook_url": "https://your-server.com/webhook",
  "status": "pending",
  "created_at": "2024-01-15T10:00:00.000Z",
  "next_attempt_at": null,
  "attempts": []
}
```

---

### `GET /events`

List all events with their attempt history.

**Response `200`:** Array of event objects.

---

### `GET /events/:id`

Get a single event with its full attempt history.

**Response `200`:**
```json
{
  "id": "a1b2c3d4-...",
  "type": "payment.failed",
  "payload": { ... },
  "webhook_url": "https://...",
  "status": "delivered",
  "created_at": "2024-01-15T10:00:00.000Z",
  "next_attempt_at": null,
  "attempts": [
    {
      "attempted_at": "2024-01-15T10:00:01.000Z",
      "http_status": 200,
      "outcome": "success"
    }
  ]
}
```

---

### `POST /events/:id/retry`

Manually re-queue a `dead` event for immediate re-delivery.

- **`200`** — event re-queued (only when status is `dead`)
- **`400`** — event is not dead

---

## Status Transitions

```
pending  →  delivered   (any attempt returns 2xx)
pending  →  pending     (failure, retries remain; next_attempt_at is set)
pending  →  dead        (4th consecutive failure; no more automatic retries)
dead     →  pending     (manual /events/:id/retry called)
```

---

## HMAC Signature

Every outgoing webhook POST is signed with **HMAC-SHA256**.

### Header sent

```
X-Webhook-Signature: sha256=<hex_digest>
```

### What is signed

The signature is computed over the **raw JSON string** of the delivery body:

```
HMAC-SHA256(WEBHOOK_SECRET, JSON.stringify(deliveryBody))
```

`deliveryBody`:
```json
{
  "id": "<event_id>",
  "type": "<event_type>",
  "payload": { ... },
  "created_at": "<iso_timestamp>"
}
```

### Verification on your receiving server

```js
const crypto = require('crypto');

function verifyWebhook(rawBody, signatureHeader, secret) {
  const expected =
    'sha256=' +
    crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');

  return crypto.timingSafeEqual(
    Buffer.from(expected, 'utf8'),
    Buffer.from(signatureHeader, 'utf8')
  );
}

// Express example — use express.raw() to preserve the raw body string:
app.post('/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const sig = req.headers['x-webhook-signature'];
  if (!verifyWebhook(req.body.toString(), sig, process.env.WEBHOOK_SECRET)) {
    return res.status(401).send('Invalid signature');
  }
  res.sendStatus(200);
});
```

**Default signing key (local/demo):** `whsec_nestack_super_secret_key_2024`

In production set `WEBHOOK_SECRET` to a long random string via an environment variable.

---

## Retry Schedule

| Attempt | When                          | Delay from previous failure |
|---------|-------------------------------|-----------------------------|
| 1       | Immediately on ingestion      | —                           |
| 2       | After attempt 1 fails         | 30 seconds                  |
| 3       | After attempt 2 fails         | 5 minutes                   |
| 4       | After attempt 3 fails         | 30 minutes                  |
| —       | After attempt 4 also fails    | Event marked **dead**       |

A failure is: non-2xx HTTP response, connection timeout (10 s), or any network error.

### Implementation (no queue library)

The retry engine uses **zero external scheduling libraries**. It works entirely with:

1. **In-memory `next_attempt_at` timestamp** — set on the event object after each failure.
2. **`setInterval` polling loop (every 2 s)** — picks up any event where:
   - `status === 'pending'`
   - `next_attempt_at` is `null` (immediate) or `<= Date.now()`
3. **`inFlight` Set** — prevents the same event from being processed concurrently.

No Celery, BullMQ, RQ, Bull, Bee-Queue, or any equivalent is used anywhere.

---

## Server Restart Behaviour

The store is **in-memory**. A server restart clears all events and in-progress retry timers.

**What this means in practice:**
- Events that were pending or scheduled for retry are lost on restart.
- Any in-progress HTTP delivery is abandoned; no duplicate delivery occurs.
- The engine picks up correctly from a clean slate on restart.

**For production durability**, the in-memory store (`src/db.js`) can be swapped for a persistent backend (Postgres, Redis, or SQLite with `better-sqlite3`) with no changes to the engine or route logic. The `getDb()` interface is the only thing that changes.

---

## Quick Test with curl

```bash
BASE=http://localhost:3000

# 1. Create an event — use https://webhook.site to get a live test URL
curl -s -X POST $BASE/events \
  -H "Content-Type: application/json" \
  -d '{"type":"user.signup","payload":{"email":"alice@example.com"},"webhook_url":"https://webhook.site/YOUR-UUID"}' | jq

# 2. List all events
curl -s $BASE/events | jq

# 3. Get a single event with attempts
curl -s $BASE/events/<id> | jq

# 4. Retry a dead event
curl -s -X POST $BASE/events/<id>/retry | jq

# 5. Health check
curl -s $BASE/health | jq
```

---

## Project Structure

```
webhook-engine/
├── api/
│   └── index.js        # Vercel serverless entry (self-contained)
├── src/
│   ├── server.js       # Express app bootstrap + startup
│   ├── db.js           # In-memory data store
│   ├── engine.js       # Background delivery engine (polling + retry)
│   ├── routes.js       # Express route handlers
│   └── hmac.js         # HMAC-SHA256 sign + verify
├── vercel.json         # Vercel deployment config
├── package.json
├── .gitignore
└── README.md
```
