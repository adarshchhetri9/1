/**
 * Scheduler
 * Uses node-cron to periodically re-scrape all previously searched queries.
 *
 * Runs a full multi-platform scrape (same platforms as the search route)
 * for every unique query that has existing live data.
 */

const cron = require('node-cron');
const { scrapeBlinkit } = require('./scrapers/blinkit');
const { scrapeZepto } = require('./scrapers/zepto');
const { scrapeFlipkartMinutes } = require('./scrapers/flipkartMinutes');
const { saveLiveData, saveHistoricalData, listLiveQueries } = require('./services/storageService');

// Keep this in sync with the SCRAPERS map in routes/search.js
const SCRAPERS = {
  blinkit:  scrapeBlinkit,
  zepto:    scrapeZepto,
  flipkart: scrapeFlipkartMinutes,
};

let scheduledTask = null;

/**
 * Re-scrape all unique queries that have existing live data,
 * running every active platform for each query.
 */
async function runScheduledScrape() {
  const savedItems = listLiveQueries(); // [{ platform, query }]
  if (savedItems.length === 0) {
    console.log('[Scheduler] No saved queries to re-scrape.');
    return;
  }

  // Deduplicate: only scrape each query once (not once per saved platform)
  const uniqueQueries = [...new Set(savedItems.map(i => i.query.toLowerCase()))];
  console.log(`[Scheduler] Re-scraping ${uniqueQueries.length} unique query/queries across all platforms...`);

  for (const query of uniqueQueries) {
    for (const [platform, scraper] of Object.entries(SCRAPERS)) {
      try {
        console.log(`[Scheduler] Scraping ${platform} for "${query}"...`);
        const results = await scraper(query);
        if (results.length > 0) {
          saveLiveData(platform, query, results);
          saveHistoricalData(platform, query, results);
          console.log(`[Scheduler] ✓ ${platform} "${query}" → ${results.length} products`);
        } else {
          console.log(`[Scheduler] ⚠ ${platform} "${query}" → 0 products (skipping save)`);
        }
      } catch (err) {
        console.error(`[Scheduler] ✗ ${platform} "${query}" failed:`, err.message);
      }

      // Small delay between platform scrapes
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }

  console.log('[Scheduler] Scheduled scrape complete.');
}

/**
 * Start the cron scheduler.
 * @param {number} intervalMinutes - How often to re-scrape (0 = disabled)
 */
function startScheduler(intervalMinutes) {
  if (!intervalMinutes || intervalMinutes <= 0) {
    console.log('[Scheduler] Auto-scraping disabled (SCRAPE_INTERVAL_MINUTES=0).');
    return;
  }

  const cronExpression = `*/${intervalMinutes} * * * *`;
  console.log(`[Scheduler] Auto-scraping every ${intervalMinutes} minute(s) [cron: ${cronExpression}]`);

  scheduledTask = cron.schedule(cronExpression, () => {
    console.log('[Scheduler] Cron triggered — starting scheduled scrape...');
    runScheduledScrape().catch((err) => {
      console.error('[Scheduler] Scrape job error:', err.message);
    });
  });
}

/**
 * Stop the cron scheduler.
 */
function stopScheduler() {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
    console.log('[Scheduler] Stopped.');
  }
}

module.exports = { startScheduler, stopScheduler, runScheduledScrape };
