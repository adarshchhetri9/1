/**
 * Server Entry Point
 * Express app with CORS, routes, and cron scheduler.
 */

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');

const searchRoutes = require('./src/routes/search');
const { startScheduler } = require('./src/scheduler');

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);
const SCRAPE_INTERVAL = parseInt(process.env.SCRAPE_INTERVAL_MINUTES || '60', 10);

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ─── Request logger ───────────────────────────────────────────────────────────
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({
    name: 'Product Search Backend',
    version: '1.0.0',
    status: 'running',
    description: 'Multi-platform quick-commerce scraper with Gemini AI Studio',
    endpoints: {
      'GET /api/search':    '?q=<query>&platforms=blinkit,zepto,instamart — Scrape and get AI summary',
      'GET /api/live':      '?platform=<name>&q=<query> — Get cached live data',
      'GET /api/history':   '?platform=<name>&q=<query>&limit=10 — Get historical snapshots',
      'GET /api/compare':   '?q=<query> — AI cross-platform comparison from live data',
      'GET /api/trends':    '?platform=<name>&q=<query> — AI price trend analysis',
      'GET /api/queries':   'List all tracked queries',
      'GET /api/platforms': 'List available platforms',
    },
    geminiConfigured: !!process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'your_gemini_api_key_here',
    scrapeIntervalMinutes: SCRAPE_INTERVAL,
  });
});

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api', searchRoutes);

// ─── 404 Handler ──────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.url}` });
});

// ─── Global Error Handler ─────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('[Server] Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error', message: err.message });
});

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('╔══════════════════════════════════════════════════════╗');
  console.log('║       Product Search Backend  ·  v1.0.0              ║');
  console.log(`║  Server running on  →  http://localhost:${PORT}         ║`);
  console.log('║  Platforms: Blinkit · Zepto · Flipkart Minutes      ║');
  console.log(`║  Gemini AI: ${process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'your_gemini_api_key_here' ? '✓ Configured' : '✗ Not configured — add to .env'}     ║`);
  console.log('╚══════════════════════════════════════════════════════╝');
  console.log('');

  if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === 'your_gemini_api_key_here') {
    console.warn('[Warning] GEMINI_API_KEY is not set. AI features will not work.');
    console.warn('[Warning] Copy .env.example to .env and add your key from https://aistudio.google.com/app/apikey\n');
  }

  // Start scheduled auto-scraping
  startScheduler(SCRAPE_INTERVAL);
});

module.exports = app;
