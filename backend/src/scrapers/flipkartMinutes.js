/**
 * Flipkart Minutes Scraper — Playwright edition
 *
 * Flow:
 *  1. Attach response listener BEFORE navigation (catches every API hit)
 *  2. Navigate to HYPERLOCAL search URL
 *  3. Click "Use my current location" if shown
 *  4. Wait + scroll → listener accumulates all PRODUCT_SUMMARY_EXTENDED products
 *  5. Retry up to 2 times if 0 products collected
 */
const { launchPlaywright } = require('./playwrightConfig');

const MAX_PRODUCTS = parseInt(process.env.MAX_PRODUCTS || '20', 10);

const BENGALURU = { latitude: 12.9716, longitude: 77.5946, accuracy: 10 };

async function scrapeFlipkartMinutes(query) {
  console.log(`[FlipkartMinutes] Scraping: "${query}"`);

  const MAX_ATTEMPTS = 2;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const result = await _scrapeOnce(query, attempt);
    if (result.length > 0) return result;
    if (attempt < MAX_ATTEMPTS) {
      console.log(`[FlipkartMinutes] Attempt ${attempt} got 0 products — retrying...`);
      await new Promise(r => setTimeout(r, 3000));
    }
  }
  console.log('[FlipkartMinutes] All attempts returned 0 products.');
  return [];
}

async function _scrapeOnce(query, attempt) {
  let browser;
  try {
    let context, page;
    ({ browser, context, page } = await launchPlaywright({
      headless: true,
      geolocation: BENGALURU,
      permissions: ['geolocation'],
    }));

    // ── Attach listener BEFORE navigation ────────────────────────────────────
    const collected = [];
    const listener = async (response) => {
      try {
        const url = response.url();
        // Catch all Flipkart API subdomains (rome.api, api, etc.)
        if (!url.includes('api.flipkart.com') && !url.includes('flipkart.com/api')) return;
        if (response.status() !== 200) return;
        const json = await response.json().catch(() => null);
        if (!json) return;
        const parsed = parseFlipkartProducts(json);
        if (parsed.length > 0) {
          collected.push(...parsed);
          console.log(`[FlipkartMinutes] Listener +${parsed.length} (total: ${collected.length})`);
        }
      } catch { }
    };
    page.on('response', listener);

    // ── Navigate ──────────────────────────────────────────────────────────────
    const url = `https://www.flipkart.com/search?q=${encodeURIComponent(query)}&marketplace=HYPERLOCAL&as-show=on&as=off`;
    console.log(`[FlipkartMinutes] Attempt ${attempt} → ${url}`);
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    } catch {
      console.log('[FlipkartMinutes] Nav timeout — continuing');
    }
    await page.waitForTimeout(4000);

    // ── Click "Use my current location" if shown ──────────────────────────────
    let locationClicked = false;
    const locationSelectors = [
      page.getByText(/use my current location/i).first(),
      page.locator('button, div[role="button"]').filter({ hasText: /current location|detect|use my/i }).first(),
    ];
    for (const sel of locationSelectors) {
      try {
        if (await sel.isVisible({ timeout: 4000 }).catch(() => false)) {
          await sel.click();
          locationClicked = true;
          console.log('[FlipkartMinutes] Clicked location CTA');
          break;
        }
      } catch { }
    }

    if (!locationClicked) {
      console.log('[FlipkartMinutes] No location CTA — scraping current page');
    }

    // ── Scroll to load more products ──────────────────────────────────────────
    await page.waitForTimeout(5000);
    const SCROLL_PASSES = 6;
    for (let pass = 0; pass < SCROLL_PASSES; pass++) {
      if (collected.length >= MAX_PRODUCTS) break;
      console.log(`[FlipkartMinutes] Scroll pass ${pass + 1} (${collected.length} so far)...`);
      for (let i = 0; i < 12; i++) {
        await page.mouse.wheel(0, 500);
        await page.waitForTimeout(150);
      }
      await page.waitForTimeout(2500);
    }

    page.off('response', listener);

    const results = collected.slice(0, MAX_PRODUCTS);
    console.log(`[FlipkartMinutes] Attempt ${attempt} done: ${results.length} products`);
    return results;

  } catch (err) {
    console.error(`[FlipkartMinutes] Attempt ${attempt} error: ${err.message}`);
    return [];
  } finally {
    if (browser) await browser.close();
  }
}

function parseFlipkartProducts(json) {
  const products = [];
  try {
    const slots = json?.RESPONSE?.slots || [];
    for (const slot of slots) {
      if (slot?.widget?.type !== 'PRODUCT_SUMMARY_EXTENDED') continue;
      const items = slot?.widget?.data?.products || [];
      for (const item of items) {
        const val = item?.productInfo?.value;
        if (!val) continue;

        const titles = val.titles || {};
        const name = titles.title || titles.newTitle || titles.superTitle;
        if (!name || name.trim().length < 2) continue;

        const unit = titles.subtitle || '';
        const finalPrice = val.pricing?.finalPrice?.decimalValue ?? val.pricing?.finalPrice?.value;
        const price = finalPrice != null ? parseFloat(String(finalPrice).replace(/[^0-9.]/g, '')) : null;

        const rawImg = val.media?.images?.[0]?.url || null;
        const image = rawImg
          ? rawImg.replace('{@width}', '300').replace('{@height}', '300').replace('{@quality}', '80')
          : null;

        const rawAction = item?.productInfo?.action;
        const actionStr = typeof rawAction === 'string'
          ? rawAction
          : (rawAction && typeof rawAction === 'object')
            ? (rawAction.url || rawAction.originalUrl || '')
            : '';
        const urlMatch = actionStr ? actionStr.match(/url=([^;]+)/) : null;
        const rawPath = urlMatch?.[1] || val.baseUrl || '';
        const productUrl = rawPath
          ? (rawPath.startsWith('http') ? rawPath : `https://www.flipkart.com${rawPath}`)
          : null;

        const avail = val.maxOrderQuantityAllowed !== 0;
        products.push({
          name: name.trim(),
          price: isNaN(price) ? null : price,
          unit: unit.trim(),
          image,
          available: avail,
          platform: 'FlipkartMinutes',
          productUrl,
        });
        if (products.length >= MAX_PRODUCTS) break;
      }
      if (products.length >= MAX_PRODUCTS) break;
    }
  } catch (e) {
    console.error('[FlipkartMinutes] parse error:', e.message);
  }
  return products;
}

module.exports = { scrapeFlipkartMinutes };
