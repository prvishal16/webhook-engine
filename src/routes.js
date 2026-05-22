const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb } = require('./db');

const router = express.Router();

function buildEventObject(event, attempts) {
  return {
    id: event.id,
    type: event.type,
    payload: event.payload,
    webhook_url: event.webhook_url,
    status: event.status,
    created_at: event.created_at,
    next_attempt_at: event.next_attempt_at || null,
    attempts: (attempts || []).map((a) => ({
      attempted_at: a.attempted_at,
      http_status: a.http_status !== undefined ? a.http_status : null,
      outcome: a.outcome,
    })),
  };
}

// POST /events
router.post('/', (req, res) => {
  const { type, payload, webhook_url } = req.body;
  if (!type || payload === undefined || !webhook_url) {
    return res.status(400).json({ error: 'Missing required fields: type, payload, webhook_url' });
  }
  try { new URL(webhook_url); } catch {
    return res.status(400).json({ error: 'Invalid webhook_url' });
  }

  const db = getDb();
  const event = {
    id: uuidv4(),
    type,
    payload,
    webhook_url,
    status: 'pending',
    created_at: new Date().toISOString(),
    next_attempt_at: null,
  };
  db.insertEvent(event);
  console.log(`[api] New event: ${event.id} (type: ${type})`);
  return res.status(201).json(buildEventObject(event, []));
});

// GET /events
router.get('/', (req, res) => {
  const db = getDb();
  const events = db.getAllEvents();
  const result = events.map((e) => buildEventObject(e, db.getAttempts(e.id)));
  return res.status(200).json(result);
});

// GET /events/:id
router.get('/:id', (req, res) => {
  const db = getDb();
  const event = db.getEvent(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found' });
  return res.status(200).json(buildEventObject(event, db.getAttempts(event.id)));
});

// POST /events/:id/retry
router.post('/:id/retry', (req, res) => {
  const db = getDb();
  const event = db.getEvent(req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found' });
  if (event.status !== 'dead') {
    return res.status(400).json({
      error: `Cannot retry event with status "${event.status}". Only dead events can be retried.`,
    });
  }
  db.updateEvent(event.id, { status: 'pending', next_attempt_at: null });
  const updated = db.getEvent(event.id);
  console.log(`[api] Manual retry triggered: ${event.id}`);
  return res.status(200).json(buildEventObject(updated, db.getAttempts(event.id)));
});

module.exports = router;
