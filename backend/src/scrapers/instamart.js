/**
 * Instamart (Swiggy) Scraper — Playwright edition
 *
 * Intercepts Swiggy JSON API calls that return product listings.
 * Product shape (card.info): { name, price, defaultPrice, imageId, quantity, inStock }
 */
const { launchPlaywright, autoScroll } = require('./playwrightConfig');

const MAX_PRODUCTS = parseInt(process.env.MAX_PRODUCTS || '20', 10);

async function scrapeInstamart(query) {
  console.log(`[Instamart] Scraping: "${query}"`);
  let browser;

  try {
    let context, page;
    ({ browser, context, page } = await launchPlaywright({ headless: true }));

    const capturedProducts = [];

    page.on('response', async (response) => {
      try {
        const url = response.url();
        if (!url.includes('swiggy.com')) return;
        if (response.status() !== 200) return;
        const ct = response.headers()['content-type'] || '';
        if (!ct.includes('json')) return;
        const json = await response.json().catch(() => null);
        if (!json) return;
        const products = extractInstamartProducts(json);
        if (products.length > 0) {
          capturedProducts.push(...products);
          console.log(`[Instamart] API +${products.length} → total ${capturedProducts.length}`);
        }
      } catch { /* ignore */ }
    });

    const url = `https://www.swiggy.com/instamart/search?custom_back=true&query=${encodeURIComponent(query)}`;
    console.log(`[Instamart] → ${url}`);
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 35000 });
    } catch {
      console.log(`[Instamart] Nav timeout — ${capturedProducts.length} products so far`);
    }
    await page.waitForTimeout(4000);

    // Dismiss close buttons / login modals
    try {
      const close = await page.$('button[class*="close"], button[aria-label*="close"], button[aria-label*="Close"]');
      if (close) { await close.click(); await page.waitForTimeout(500); }
    } catch { /* none */ }

    // Click "Try Again" if error page
    try {
      const tryAgain = await page.getByText(/try again/i).first();
      if (tryAgain) {
        console.log('[Instamart] Clicking "Try Again"...');
        await tryAgain.click();
        await page.waitForTimeout(5000);
      }
    } catch { /* none */ }

    await autoScroll(page);
    await page.waitForTimeout(2000);

    if (capturedProducts.length === 0) {
      console.log('[Instamart] No API hits — DOM fallback');
      capturedProducts.push(...(await domFallback(page, 'Instamart')));
    }

    const results = capturedProducts.slice(0, MAX_PRODUCTS);
    console.log(`[Instamart] Done: ${results.length} products`);
    return results;
  } catch (err) {
    console.error(`[Instamart] Error: ${err.message}`);
    return [];
  } finally {
    if (browser) await browser.close();
  }
}

function extractInstamartProducts(json) {
  const products = [];
  const candidates = [
    ...(json?.data?.products || []),
    ...(json?.products || []),
    ...(json?.data?.stores?.[0]?.groupedItemsV2 || []).flatMap(g => g?.itemCards || []),
    ...(json?.data?.groupedItemsV2 || []).flatMap(g => g?.itemCards || []),
    ...(json?.statusPayload?.data?.products || []),
  ];
  for (const item of candidates) {
    if (!item || typeof item !== 'object') continue;
    const p = item?.card?.info || item?.productInfo?.value || item?.value || item;
    const name = p.name || p.title || p.productTitle;
    if (!name) continue;
    const rawPrice = p.price ?? p.defaultPrice ?? p.inStock?.price;
    const price = rawPrice != null ? parseFloat(String(rawPrice).replace(/[^0-9.]/g, '')) / 100 : null;
    const productId = p.id || p.productId || p.itemId || null;
    const productUrl = productId
      ? `https://www.swiggy.com/instamart/item/${productId}`
      : `https://www.swiggy.com/instamart/search?custom_back=true&query=${encodeURIComponent(String(name).trim())}`;
    products.push({
      name: String(name).trim(), price: price || null,
      unit: p.quantity || p.unit || p.subtitle || '',
      image: p.imageId ? `https://media-assets.swiggy.com/swiggy/image/upload/${p.imageId}` : (p.image || null),
      available: p.inStock !== false && !p.outOfStock,
      platform: 'Instamart', productUrl,
    });
  }
  return products;
}

async function domFallback(page, platform) {
  return page.evaluate(({ platform, max }) => {
    const results = [];
    const all = [...document.querySelectorAll('div, a')].filter(el => {
      const t = el.innerText || '';
      return t.includes('₹') && el.querySelector('img') && t.trim().length > 5;
    });
    for (const el of all.slice(0, max * 3)) {
      if (results.length >= max) break;
      const lines = (el.innerText || '').split('\n').map(l => l.trim()).filter(Boolean);
      const name = lines[0];
      if (!name || name.length < 2) continue;
      const m = el.innerText.match(/₹\s*(\d[\d,]*)/);
      const price = m ? parseFloat(m[1].replace(',', '')) : null;
      const img = el.querySelector('img');
      const anchor = el.tagName === 'A' ? el : el.closest('a');
      const href = anchor?.getAttribute('href') || '';
      const productUrl = href ? (href.startsWith('http') ? href : `https://www.swiggy.com${href}`) : null;
      results.push({ name, price, unit: lines[1] && !lines[1].includes('₹') ? lines[1] : '', image: img ? img.src : null, available: !el.innerText.toLowerCase().includes('out of stock'), platform, productUrl });
    }
    return results;
  }, { platform, max: MAX_PRODUCTS });
}

module.exports = { scrapeInstamart };
