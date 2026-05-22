const express = require('express');
const { getDb } = require('./db');
const eventsRouter = require('./routes');
const { startEngine } = require('./engine');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use((req, res, next) => {
  console.log(`[http] ${req.method} ${req.path}`);
  next();
});

app.use('/events', eventsRouter);

app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err, req, res, next) => {
  console.error('[error]', err);
  res.status(500).json({ error: 'Internal server error' });
});

// Initialize store
getDb();

// Start background delivery engine (setInterval-based, no queue lib)
startEngine();

app.listen(PORT, () => {
  console.log(`[server] Webhook Delivery Engine running on port ${PORT}`);
  console.log(`[server] Health: http://localhost:${PORT}/health`);
  console.log(`[server] Events: http://localhost:${PORT}/events`);
});

module.exports = app;
