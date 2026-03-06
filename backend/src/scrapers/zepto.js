/**
 * Zepto Scraper — Playwright edition
 *
 * Strategy:
 *  1. Inject Bengaluru address via localStorage + addInitScript so Zepto skips
 *     the "Select Location" prompt and loads products directly.
 *  2. Intercept network responses to find product JSON (cardData / discountedSellingPrice).
 *  3. Fall back to RSC payload parsing (page.content() scan).
 *  4. Final DOM fallback targeting only /pn/ product anchor links with strict name validation.
 */
const { launchPlaywright, autoScroll } = require('./playwrightConfig');

const ZEPTO_IMAGE_CDN = 'https://ik.imagekit.io/jupdt2k6txi/';
const MAX_PRODUCTS = parseInt(process.env.MAX_PRODUCTS || '20', 10);

// Zepto Bengaluru store data (injected into localStorage to skip location flow)
// storeId 1 = Bengaluru main store
const ZEPTO_LOCATION = JSON.stringify({
  addressLine1: 'Koramangala, Bengaluru',
  city: 'Bengaluru',
  pincode: '560034',
  lat: 12.9348,
  lng: 77.6146,
  storeId: '1',
});

const BAD_NAMES = new Set([
  'add', 'select location', 'search', 'close', 'back', 'menu',
  'cart', 'home', 'offers', 'login', 'signup', 'cancel', 'ok',
  'apply', 'view', 'see all', 'clear', 'sort', 'filter',
]);

function isValidProductName(name) {
  if (!name || name.length < 3) return false;
  const lower = name.trim().toLowerCase();
  if (BAD_NAMES.has(lower)) return false;
  if (/^showing results/i.test(lower)) return false;
  if (/^\d+$/.test(lower)) return false;
  if (/^[₹%\d\s]+$/.test(lower)) return false;
  return true;
}

async function scrapeZepto(query) {
  console.log(`[Zepto] Scraping: "${query}"`);
  let browser;

  try {
    // Zepto returns 502 to headless — visible mode required
    let context, page;
    ({ browser, context, page } = await launchPlaywright({ headless: false }));

    // Inject location data BEFORE navigation so Zepto skips the location picker
    await context.addInitScript((locationData) => {
      try {
        localStorage.setItem('__zepto_address__', locationData);
        localStorage.setItem('selectedAddress', locationData);
        localStorage.setItem('userAddress', locationData);
        // Zepto-specific key observed in network
        localStorage.setItem('store-id', '1');
        localStorage.setItem('storeId', '1');
      } catch { /* ignore */ }
    }, ZEPTO_LOCATION);

    const capturedProducts = [];

    // Strategy 1: Network interception
    page.on('response', async (response) => {
      try {
        const url = response.url();
        if (!url.includes('zepto.com')) return;
        if (response.status() !== 200) return;
        const ct = response.headers()['content-type'] || '';
        if (!ct.includes('json') && !ct.includes('text')) return;

        const text = await response.text().catch(() => '');
        if (!text.includes('cardData') && !text.includes('discountedSellingPrice')) return;

        let json;
        try { json = JSON.parse(text); } catch { return; }

        const parsed = parseZeptoApiJson(json, query);
        if (parsed.length > 0) {
          capturedProducts.push(...parsed);
          console.log(`[Zepto] API +${parsed.length} → total ${capturedProducts.length}`);
        }
      } catch { /* ignore */ }
    });

    const url = `https://www.zepto.com/search?query=${encodeURIComponent(query)}`;
    console.log(`[Zepto] → ${url}`);
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 40000 });
    } catch {
      console.log('[Zepto] Nav timeout — continuing');
    }
    await page.waitForTimeout(5000);
    await autoScroll(page);
    await page.waitForTimeout(2000);

    // Strategy 2: RSC payload from full page source
    if (capturedProducts.length === 0) {
      console.log('[Zepto] No API hit — RSC scan...');
      const rsc = await parseFromPageSource(page, query);
      capturedProducts.push(...rsc);
      console.log(`[Zepto] RSC: ${rsc.length} products`);
    }

    // Strategy 3: DOM — only product anchor /pn/ links with validated names
    if (capturedProducts.length === 0) {
      console.log('[Zepto] RSC empty — DOM fallback...');
      const dom = await extractFromDOM(page, query);
      capturedProducts.push(...dom);
      console.log(`[Zepto] DOM: ${dom.length} products`);
    }

    const results = dedupe(capturedProducts).slice(0, MAX_PRODUCTS);
    console.log(`[Zepto] Done: ${results.length} products`);
    return results;
  } catch (err) {
    console.error(`[Zepto] Error: ${err.message}`);
    return [];
  } finally {
    if (browser) await browser.close();
  }
}

// ── Parsers ───────────────────────────────────────────────────────────────────

function parseZeptoApiJson(json, query) {
  const products = [];
  const str = JSON.stringify(json);
  extractCardData(str, query, products);
  return products;
}

function extractCardData(str, query, products) {
  const regex = /"cardData"\s*:\s*\{/g;
  let match;
  while ((match = regex.exec(str)) !== null && products.length < MAX_PRODUCTS) {
    try {
      const start = match.index + match[0].length - 1;
      let depth = 0, i = start;
      const end = Math.min(start + 8000, str.length);
      for (; i < end; i++) {
        if (str[i] === '{') depth++;
        else if (str[i] === '}') { depth--; if (depth === 0) break; }
      }
      const card = JSON.parse(str.substring(start, i + 1));
      const p = parseZeptoCard(card, query);
      if (p) products.push(p);
    } catch { /* bad fragment */ }
  }
}

function parseZeptoCard(cardData, query) {
  const name = cardData?.product?.name;
  if (!isValidProductName(name)) return null;
  const variant = cardData?.productVariant;
  const unit = variant?.formattedPacksize || '';
  const imgPath = variant?.images?.[0]?.path;
  const image = imgPath ? ZEPTO_IMAGE_CDN + imgPath : null;
  const priceRaw = cardData?.discountedSellingPrice ?? cardData?.mrp;
  const price = priceRaw != null ? priceRaw / 100 : null;
  const available = cardData?.outOfStock !== true;
  const productId = variant?.id || cardData?.product?.id;
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const productUrl = productId
    ? `https://www.zepto.com/pn/${slug}/pvid/${productId}`
    : `https://www.zepto.com/search?query=${encodeURIComponent(query)}`;
  return { name: name.trim(), price, unit, image, available, platform: 'Zepto', productUrl };
}

async function parseFromPageSource(page, query) {
  const products = [];
  try {
    const html = await page.content();
    extractCardData(html, query, products);
  } catch { }
  return products;
}

async function extractFromDOM(page, query) {
  return page.evaluate(({ query, max }) => {
    const BAD = new Set(['add', 'select location', 'search', 'close', 'back',
      'cart', 'home', 'offers', 'login', 'cancel', 'apply', 'view', 'sort', 'filter']);
    function isGoodName(s) {
      if (!s || s.length < 4) return false;
      const l = s.trim().toLowerCase();
      if (BAD.has(l)) return false;
      if (/^showing results/i.test(l)) return false;
      if (/^[₹\d\s%]+$/.test(l)) return false;
      return true;
    }
    const results = [];
    const seen = new Set();
    // Only look at anchors pointing to product pages
    for (const a of document.querySelectorAll('a[href*="/pn/"]')) {
      if (results.length >= max) break;
      const text = (a.innerText || '').trim();
      const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
      const name = lines.find(l => isGoodName(l) && !l.includes('₹'));
      if (!name || seen.has(name)) continue;
      const priceMatch = text.match(/₹\s*(\d[\d,]*)/);
      const price = priceMatch ? parseFloat(priceMatch[1].replace(',', '')) : null;
      // Only accept lines that look like a quantity/weight (e.g. "200 g", "1 L", "500 ml", "6 pcs")
      // Reject discount badges like "OFF", "10% OFF", "SALE"
      const unitLine = lines.find(l => {
        if (l === name) return false;
        if (l.includes('₹')) return false;
        if (BAD.has(l.toLowerCase())) return false;
        if (/off|sale|deal|free|new|hot|%/i.test(l)) return false;
        // Must contain a number and a unit suffix, OR be a known quantity pattern
        return /\d\s*(g|kg|ml|l|ltr|litre|liter|pcs|pc|pieces?|pack|pouch|sachet|nos|units?|gm|grams?)\b/i.test(l)
          || /^\d+\s*(x\s*\d+)?\s*(g|kg|ml|l)\b/i.test(l);
      });
      const img = a.querySelector('img');
      const href = a.getAttribute('href') || '';
      const productUrl = href.startsWith('http') ? href : `https://www.zepto.com${href}`;
      seen.add(name);
      results.push({
        name, price, unit: unitLine || '',
        image: img ? img.src : null,
        available: !text.toLowerCase().includes('out of stock'),
        platform: 'Zepto', productUrl,
      });
    }
    return results;
  }, { query, max: MAX_PRODUCTS });
}

function dedupe(products) {
  const seen = new Set();
  return products.filter(p => {
    const k = p.name.toLowerCase().trim();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

module.exports = { scrapeZepto };
