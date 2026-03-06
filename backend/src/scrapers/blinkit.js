/**
 * Blinkit Scraper — Playwright edition
 *
 * Intercepts: blinkit.com/v1/layout/search or /v2/layout/search
 * Product shape: response.snippets[].data.{ identity.id, name.text, variant.text, normal_price.text, image.url }
 */
const { launchPlaywright, autoScroll } = require('./playwrightConfig');

const MAX_PRODUCTS = parseInt(process.env.MAX_PRODUCTS || '20', 10);
const DEFAULT_PINCODE = process.env.DEFAULT_PINCODE || '110001';

async function scrapeBlinkit(query) {
  console.log(`[Blinkit] Scraping: "${query}"`);
  let browser;

  try {
    let context, page;
    ({ browser, context, page } = await launchPlaywright({ headless: true }));

    const capturedProducts = [];

    // Intercept API responses
    page.on('response', async (response) => {
      try {
        const url = response.url();
        if (!url.includes('blinkit.com/v1/layout/search') && !url.includes('blinkit.com/v2/layout/search')) return;
        if (response.status() !== 200) return;
        const json = await response.json().catch(() => null);
        if (!json) return;
        const products = extractBlinkitProducts(json);
        if (products.length > 0) {
          capturedProducts.push(...products);
          console.log(`[Blinkit] API +${products.length} → total ${capturedProducts.length}`);
        }
      } catch { /* ignore */ }
    });

    const url = `https://blinkit.com/s/?q=${encodeURIComponent(query)}`;
    console.log(`[Blinkit] → ${url}`);
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 35000 });
    } catch {
      console.log(`[Blinkit] Nav timeout — ${capturedProducts.length} products so far`);
    }
    await page.waitForTimeout(4000);

    // Handle pincode prompt if shown
    try {
      const input = await page.$('input[placeholder*="pincode"], input[placeholder*="location"]');
      if (input) {
        await input.type(DEFAULT_PINCODE, { delay: 80 });
        await page.keyboard.press('Enter');
        await page.waitForTimeout(3000);
      }
    } catch { /* no prompt */ }

    await autoScroll(page);
    await page.waitForTimeout(2000);

    if (capturedProducts.length === 0) {
      console.log('[Blinkit] No API hits — DOM fallback');
      capturedProducts.push(...(await domFallback(page, 'Blinkit')));
    }

    const results = dedupe(capturedProducts).slice(0, MAX_PRODUCTS);
    console.log(`[Blinkit] Done: ${results.length} products`);
    return results;
  } catch (err) {
    console.error(`[Blinkit] Error: ${err.message}`);
    return [];
  } finally {
    if (browser) await browser.close();
  }
}

function extractBlinkitProducts(json) {
  const snippets = json?.response?.snippets || [];
  const products = [];
  for (const snippet of snippets) {
    const d = snippet?.data;
    if (!d) continue;
    const id = d?.identity?.id;
    if (!id || isNaN(Number(id))) continue;
    const name = d?.name?.text;
    if (!name) continue;
    const priceText = d?.normal_price?.text || d?.price?.text || '';
    const price = priceText ? parseFloat(priceText.replace(/[₹,\s]/g, '')) : null;
    const unit = d?.variant?.text || d?.unit?.text || '';
    const image = d?.image?.url || null;
    const outOfStock = d?.add_to_cart_button?.cta_type === 'out_of_stock' || d?.inventory === 0 || d?.is_available === false;
    const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const productUrl = `https://blinkit.com/prn/${slug}/prid/${id}`;
    products.push({ name: name.trim(), price: isNaN(price) ? null : price, unit, image, available: !outOfStock, platform: 'Blinkit', productUrl });
  }
  return products;
}

function dedupe(products) {
  const seen = new Set();
  return products.filter(p => { if (seen.has(p.name)) return false; seen.add(p.name); return true; });
}

async function domFallback(page, platform) {
  return page.evaluate(({ platform, max }) => {
    const results = [];
    const els = [...document.querySelectorAll('div, a')].filter(el => {
      const t = el.innerText || '';
      return t.includes('₹') && el.querySelector('img') && t.trim().length > 5;
    });
    for (const el of els.slice(0, max * 3)) {
      if (results.length >= max) break;
      const lines = (el.innerText || '').split('\n').map(l => l.trim()).filter(Boolean);
      const name = lines[0];
      if (!name || name.length < 2) continue;
      const m = el.innerText.match(/₹\s*(\d[\d,]*)/);
      const price = m ? parseFloat(m[1].replace(',', '')) : null;
      const img = el.querySelector('img');
      const anchor = el.tagName === 'A' ? el : el.closest('a');
      const href = anchor?.getAttribute('href') || '';
      const productUrl = href ? (href.startsWith('http') ? href : `https://blinkit.com${href}`) : null;
      results.push({ name, price, unit: '', image: img ? img.src : null, available: !el.innerText.toLowerCase().includes('out of stock'), platform, productUrl });
    }
    return results;
  }, { platform, max: MAX_PRODUCTS });
}

module.exports = { scrapeBlinkit };
