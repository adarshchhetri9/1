/**
 * Search API Routes
 *
 * GET /api/search?q=milk&platforms=blinkit,zepto,instamart
 *   -> Scrapes given platforms, saves data, returns results + Gemini AI summary
 *
 * GET /api/live?platform=blinkit&q=milk
 *   -> Returns cached live data from local storage
 *
 * GET /api/history?platform=blinkit&q=milk&limit=5
 *   -> Returns historical snapshots for a platform+query
 *
 * GET /api/compare?q=milk
 *   -> AI comparison using latest live data from all platforms
 *
 * GET /api/trends?platform=blinkit&q=milk
 *   -> AI price trend analysis from history data
 *
 * GET /api/queries
 *   -> List all tracked queries that have live data
 */

const express = require('express');
const router = express.Router();
const cache = require('../cache/localCache');

const { scrapeBlinkit } = require('../scrapers/blinkit');
const { scrapeZepto } = require('../scrapers/zepto');
const { scrapeFlipkartMinutes } = require('../scrapers/flipkartMinutes');
const { saveLiveData, saveHistoricalData, getLiveData, getHistory, listLiveQueries } = require('../services/storageService');
const { analyzeProducts, analyzeTrends, matchProductsWithGemini, rankByRelevance } = require('../services/geminiService');
const { matchProducts, matchProductsAI } = require('../services/matcherService');

// Map of platform names to scraper functions
const SCRAPERS = {
  blinkit: scrapeBlinkit,
  zepto: scrapeZepto,
  flipkart: scrapeFlipkartMinutes,
};

// ─── GET /api/search ──────────────────────────────────────────────────────────
router.get('/search', async (req, res) => {
  const { q, platforms } = req.query;

  if (!q || q.trim().length === 0) {
    return res.status(400).json({ error: 'Query parameter "q" is required.' });
  }

  const query = q.trim();
  const requestedPlatforms = platforms
    ? platforms.split(',').map((p) => p.trim().toLowerCase()).filter((p) => SCRAPERS[p])
    : Object.keys(SCRAPERS);

  if (requestedPlatforms.length === 0) {
    return res.status(400).json({
      error: `Invalid platforms. Valid options: ${Object.keys(SCRAPERS).join(', ')}`,
    });
  }

  // 1. Check in-memory Cache
  const cacheKey = `search_${query}_${requestedPlatforms.sort().join(',')}`;
  const cachedResponse = cache.get(cacheKey);
  
  if (cachedResponse) {
    console.log(`[Cache Hit] /search q="${query}" platforms="${requestedPlatforms.join(',')}"`);
    return res.json(cachedResponse);
  }

  console.log(`[Route] /search q="${query}" platforms="${requestedPlatforms.join(',')}"`);

  // 2. Check Database for recent data (within 10 mins)
  const platformData = {};
  const errors = {};
  let requiresScraping = [];

  for (const p of requestedPlatforms) {
    const data = await getLiveData(p, query);
    // Data is fresh if it exists and was scraped within last 5 hours
    if (data && new Date() - new Date(data.scrapedAt) < 5 * 60 * 60 * 1000) {
        platformData[p] = data.products;
        console.log(`[DB Hit] Fresh database data found for ${p}`);
    } else {
        requiresScraping.push(p);
    }
  }

  // 3. Fallback: Run scrapers for missing/stale platforms
  if (requiresScraping.length > 0) {
    console.log(`[Scraping Required] For platforms: ${requiresScraping.join(', ')}`);
    const scrapeResults = await Promise.allSettled(
      requiresScraping.map(async (platform) => {
        const scraper = SCRAPERS[platform];
        const results = await scraper(query);
        // Save to DB and historical files
        if (results.length > 0) {
          await saveLiveData(platform, query, results);
          saveHistoricalData(platform, query, results); // synchronous file op for history
        }
        return { platform, results };
      })
    );

    // Collect results
    scrapeResults.forEach((settled, i) => {
      const platform = requiresScraping[i];
      if (settled.status === 'fulfilled') {
        platformData[platform] = settled.value.results;
      } else {
        errors[platform] = settled.reason?.message || 'Scrape failed';
        platformData[platform] = [];
      }
    });
  }

  const totalProducts = Object.values(platformData).reduce((sum, arr) => sum + arr.length, 0);

  // Run Gemini product matcher — the only blocking Gemini call
  // analyzeProducts runs in the background and is NOT awaited (saves ~15-20 s)
  let geminiSummary = null;
  let geminiMatchResult = null;
  let geminiError = null;

  if (totalProducts > 0) {
    // Fire-and-forget: summary is stored but NOT awaited before response
    analyzeProducts(query, platformData)
      .then(s => { geminiSummary = s; })
      .catch(e => console.warn('[Gemini] summary error (non-blocking):', e.message));

    // Only the matcher is awaited
    try {
      geminiMatchResult = await matchProductsWithGemini(query, platformData);
    } catch (e) {
      console.warn('[Gemini] matcher error:', e.message);
      geminiError = e.message;
    }
  }

  // Build matched pairs — AI-powered with heuristic fallback
  const matchedPairs = matchProductsAI(platformData, geminiMatchResult);

  // ── Rank matched pairs ───────────────────────────────────────────────────
  const PLATFORMS = ['blinkit', 'zepto', 'flipkart'];

  /** Parse unit string → grams/ml for price-per-unit comparison */
  function parseUnitToGrams(unit) {
    if (!unit) return null;
    const s = unit.toLowerCase().replace(/\s+/g, '');
    const num = parseFloat(s);
    if (isNaN(num)) return null;
    if (s.includes('kg'))  return num * 1000;
    if (s.includes('g'))   return num;
    if (s.includes('l') && !s.includes('ml')) return num * 1000;
    if (s.includes('ml'))  return num;
    if (s.includes('pack') || s.includes('pcs') || s.includes('piece')) return num * 100;
    return num;
  }

  /** Best (lowest) price-per-gram for a matched pair. Returns null if unparseable. */
  function pricePerUnit(pair) {
    const prices = PLATFORMS.map(p => pair[p]).filter(Boolean)
      .filter(p => p.available && p.price != null).map(p => p.price);
    const minPrice = prices.length ? Math.min(...prices) : null;
    const grams = parseUnitToGrams(pair.canonicalUnit);
    if (!minPrice || !grams || grams === 0) return null;
    return minPrice / grams;
  }

  // Split into multi-platform and single-platform groups
  const multi  = matchedPairs.filter(p => PLATFORMS.filter(pl => p[pl]).length >= 2);
  const single = matchedPairs.filter(p => PLATFORMS.filter(pl => p[pl]).length === 1);

  // Best price-per-unit across all multi-platform pairs
  const multiPPUs = multi.map(pricePerUnit).filter(v => v !== null);
  const bestMultiPPU = multiPPUs.length ? Math.min(...multiPPUs) : null;

  // Tag single-platform pairs that are >20% cheaper per unit than best multi
  single.forEach(pair => {
    const ppu = pricePerUnit(pair);
    if (ppu !== null && bestMultiPPU !== null && ppu < bestMultiPPU * 0.95) {
      pair.bestValue = true;
    }
  });

  // If no multi-platform products at all, tag the top 3 singles by price-per-unit
  if (multi.length === 0) {
    const sortedByPPU = [...single].sort((a, b) => {
      const pa = pricePerUnit(a) ?? Infinity;
      const pb = pricePerUnit(b) ?? Infinity;
      return pa - pb;
    });
    sortedByPPU.slice(0, 3).forEach(pair => { pair.bestValue = true; });
  }

  // Among multi-platform products, tag top 3 that are 5%+ better than the average PPU
  if (multi.length > 0 && multiPPUs.length > 0) {
    const avgMultiPPU = multiPPUs.reduce((s, v) => s + v, 0) / multiPPUs.length;
    const topMulti = [...multi]
      .filter(p => {
        const ppu = pricePerUnit(p);
        return ppu !== null && ppu < avgMultiPPU * 0.95; // 5% better than average
      })
      .sort((a, b) => (pricePerUnit(a) ?? Infinity) - (pricePerUnit(b) ?? Infinity))
      .slice(0, 3);
    topMulti.forEach(pair => { pair.bestValue = true; });
  }

  const promoted = single.filter(p => p.bestValue);
  const demoted  = single.filter(p => !p.bestValue);

  // Sort multi-platform pairs: Gemini relevance first, price-per-unit as tiebreaker
  const names = multi.map(p => p.canonicalName);
  let relevanceOrder = null;
  try {
    relevanceOrder = await rankByRelevance(query, names);
  } catch { /* fall back to ppu sort */ }

  const sortByPPU = (a, b) => {
    const pa = pricePerUnit(a) ?? Infinity;
    const pb = pricePerUnit(b) ?? Infinity;
    return pa - pb;
  };

  if (relevanceOrder) {
    const rankMap = new Map(relevanceOrder.map((name, i) => [name, i]));
    multi.sort((a, b) => {
      const ra = rankMap.get(a.canonicalName) ?? 9999;
      const rb = rankMap.get(b.canonicalName) ?? 9999;
      return ra !== rb ? ra - rb : sortByPPU(a, b);
    });
  } else {
    multi.sort(sortByPPU);
  }

  // Final order: multi → promoted singles → demoted singles
  promoted.sort(sortByPPU);
  demoted.sort(sortByPPU);
  matchedPairs.length = 0;
  matchedPairs.push(...multi, ...promoted, ...demoted);

  const responseJson = {
    query,
    platforms: requestedPlatforms,
    scrapedAt: new Date().toISOString(),
    totalProducts,
    results: platformData,
    matchedPairs,
    geminiSummary,
    ...(Object.keys(errors).length > 0 && { errors }),
    ...(geminiError && { geminiError }),
  };

  // 4. Save to in-memory Cache for 10 minutes
  cache.set(cacheKey, responseJson);

  res.json(responseJson);
});

// ─── GET /api/live ────────────────────────────────────────────────────────────
router.get('/live', async (req, res) => {
  const { platform, q } = req.query;

  if (!platform || !q) {
    return res.status(400).json({ error: 'Both "platform" and "q" are required.' });
  }

  const data = await getLiveData(platform.toLowerCase().trim(), q.trim());
  if (!data) {
    return res.status(404).json({
      error: `No live data found for platform="${platform}" query="${q}". Run /api/search first.`,
    });
  }

  res.json(data);
});

// ─── GET /api/history ─────────────────────────────────────────────────────────
router.get('/history', (req, res) => {
  const { platform, q, limit } = req.query;

  if (!platform || !q) {
    return res.status(400).json({ error: 'Both "platform" and "q" are required.' });
  }

  const history = getHistory(platform.toLowerCase().trim(), q.trim());
  const maxResults = parseInt(limit || '10', 10);

  res.json({
    platform,
    query: q,
    totalSnapshots: history.length,
    snapshots: history.slice(0, maxResults),
  });
});

// ─── GET /api/compare ─────────────────────────────────────────────────────────
router.get('/compare', async (req, res) => {
  const { q } = req.query;

  if (!q) {
    return res.status(400).json({ error: 'Query parameter "q" is required.' });
  }

  const query = q.trim();

  // Load latest live data for all platforms
  const platformData = {};
  let anyData = false;
  for (const platform of Object.keys(SCRAPERS)) {
    const data = await getLiveData(platform, query);
    platformData[platform] = data ? data.products : [];
    if (data && data.products.length > 0) anyData = true;
  }

  if (!anyData) {
    return res.status(404).json({
      error: `No live data found for "${query}". Run /api/search?q=${encodeURIComponent(query)} first.`,
    });
  }

  try {
    const geminiSummary = await analyzeProducts(query, platformData);
    res.json({ query, platforms: Object.keys(SCRAPERS), platformData, geminiSummary });
  } catch (err) {
    res.status(500).json({ error: `Gemini API error: ${err.message}`, platformData });
  }
});

// ─── GET /api/trends ──────────────────────────────────────────────────────────
router.get('/trends', async (req, res) => {
  const { platform, q } = req.query;

  if (!platform || !q) {
    return res.status(400).json({ error: 'Both "platform" and "q" are required.' });
  }

  const history = getHistory(platform.toLowerCase().trim(), q.trim());

  if (history.length < 2) {
    return res.status(400).json({
      error: `Not enough historical data for trends analysis. Need at least 2 snapshots, found ${history.length}.`,
    });
  }

  try {
    const trendAnalysis = await analyzeTrends(q, platform, history);
    res.json({ platform, query: q, totalSnapshots: history.length, trendAnalysis });
  } catch (err) {
    res.status(500).json({ error: `Gemini API error: ${err.message}` });
  }
});

// ─── GET /api/queries ─────────────────────────────────────────────────────────
router.get('/queries', (req, res) => {
  const queries = listLiveQueries();
  res.json({ total: queries.length, queries });
});

// ─── GET /api/platforms ───────────────────────────────────────────────────────
router.get('/platforms', (req, res) => {
  res.json({ platforms: Object.keys(SCRAPERS) });
});

module.exports = router;

