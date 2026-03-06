/**
 * Debug Scraper — uses Brave browser via puppeteer-core
 */

const { launchBrowser } = require('./browserConfig');
const fs = require('fs');
const path = require('path');

const DEBUG_DIR = path.join(__dirname, '../../data/debug');

const SEARCH_URLS = {
  blinkit: (q) => `https://blinkit.com/s/?q=${encodeURIComponent(q)}`,
  zepto: (q) => `https://www.zeptonow.com/search?query=${encodeURIComponent(q)}`,
  instamart: (q) => `https://www.swiggy.com/instamart/search?custom_back=true&query=${encodeURIComponent(q)}`,
};

async function debugScrape(platform, query) {
  const urlFn = SEARCH_URLS[platform];
  if (!urlFn) throw new Error(`Unknown platform: ${platform}`);

  const outDir = path.join(DEBUG_DIR, `${platform}_${query.replace(/\W/g, '_')}_${Date.now()}`);
  fs.mkdirSync(outDir, { recursive: true });

  const log = (...args) => {
    const msg = args.join(' ');
    console.log(msg);
    fs.appendFileSync(path.join(outDir, 'log.txt'), msg + '\n');
  };

  log(`[Debug] Platform: ${platform} | Query: "${query}"`);

  let browser;
  const networkLog = [];

  try {
    browser = await launchBrowser();
    const page = await browser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36');
    await page.setViewport({ width: 1280, height: 800 });

    page.on('request', (req) => networkLog.push({ type: 'REQ', url: req.url(), method: req.method() }));

    page.on('response', async (res) => {
      const url = res.url();
      const status = res.status();
      const ct = res.headers()['content-type'] || '';
      const entry = { type: 'RES', url, status, ct };

      if (ct.includes('json')) {
        try {
          const json = await res.json();
          entry.preview = JSON.stringify(json).substring(0, 200);
          if (url.includes('api') || url.includes('search') || url.includes('product')) {
            const fname = `api_${networkLog.length}.json`;
            fs.writeFileSync(path.join(outDir, fname), JSON.stringify(json, null, 2));
            log(`[Debug] Saved → ${fname} | ${url.substring(0, 80)}`);
          }
        } catch { /* ignore */ }
      }
      networkLog.push(entry);
    });

    const targetUrl = urlFn(query);
    log(`[Debug] Navigating → ${targetUrl}`);
    await page.goto(targetUrl, { waitUntil: 'networkidle2', timeout: 35000 });
    await new Promise(r => setTimeout(r, 4000));

    await page.screenshot({ path: path.join(outDir, 'screenshot.png'), fullPage: false });
    log('[Debug] Screenshot saved');

    const html = await page.content();
    fs.writeFileSync(path.join(outDir, 'page.html'), html);
    log(`[Debug] HTML saved (${html.length} chars)`);

    const title = await page.title();
    const finalUrl = page.url();
    log(`[Debug] Title: "${title}" | URL: ${finalUrl}`);

    const apiCalls = networkLog.filter(e => e.type === 'RES' && e.ct?.includes('json'));
    log(`[Debug] JSON API responses: ${apiCalls.length}`);
    apiCalls.forEach((c, i) => log(`  ${i + 1}. [${c.status}] ${c.url.substring(0, 100)}`));

    fs.writeFileSync(path.join(outDir, 'network.json'), JSON.stringify(networkLog, null, 2));

    return { platform, query, pageTitle: title, finalUrl, htmlSize: html.length, jsonApiResponses: apiCalls.length, apiUrls: apiCalls.map(c => ({ status: c.status, url: c.url })), outputDir: outDir };
  } finally {
    if (browser) await browser.close();
  }
}

module.exports = { debugScrape, SEARCH_URLS };
