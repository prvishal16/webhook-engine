/**
 * In-memory data store (pure JS, no native modules).
 * For local dev: data lives as long as the process runs.
 * For persistence across restarts, swap this with a SQLite/Postgres adapter.
 */

// Global store so hot-reloads don't wipe data during development
if (!global.__webhookDb) {
  global.__webhookDb = {
    events: new Map(),   // Map<id, eventRow>
    attempts: new Map(), // Map<eventId, attempt[]>
  };
}

const store = global.__webhookDb;

function getDb() {
  return {
    // Events
    insertEvent(ev) {
      store.events.set(ev.id, { ...ev });
    },
    updateEvent(id, fields) {
      const ev = store.events.get(id);
      if (ev) store.events.set(id, { ...ev, ...fields });
    },
    getEvent(id) {
      return store.events.get(id) || null;
    },
    getAllEvents() {
      return [...store.events.values()].sort((a, b) =>
        b.created_at.localeCompare(a.created_at)
      );
    },
    getPendingDue(now) {
      return [...store.events.values()].filter(
        (ev) =>
          ev.status === 'pending' &&
          (ev.next_attempt_at === null || ev.next_attempt_at <= now)
      );
    },

    // Attempts
    insertAttempt(eventId, attempt) {
      if (!store.attempts.has(eventId)) store.attempts.set(eventId, []);
      store.attempts.get(eventId).push({ ...attempt });
    },
    getAttempts(eventId) {
      return (store.attempts.get(eventId) || []).slice().sort((a, b) =>
        a.attempted_at.localeCompare(b.attempted_at)
      );
    },
    countAttempts(eventId) {
      return (store.attempts.get(eventId) || []).length;
    },
  };
}

module.exports = { getDb };
