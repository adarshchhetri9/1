/**
 * Debug script: Flipkart Minutes — set location, then search
 * Run: node src/scrapers/debugFlipkart.js
 */
const { launchBrowser } = require('./browserConfig');
const fs = require('fs');
const path = require('path');

const SAVE_DIR = path.join(__dirname, '../../data');
fs.mkdirSync(SAVE_DIR, { recursive: true });

async function clickTextButton(page, patterns) {
  try {
    const handle = await page.evaluateHandle((patterns) => {
      const all = [...document.querySelectorAll('button, a, span, div')];
      return all.find(el => {
        const t = (el.innerText || el.textContent || '').trim().toLowerCase();
        return patterns.some(p => t.includes(p)) && t.length < 80;
      });
    }, patterns);
    const el = handle.asElement();
    if (el) {
      const text = await page.evaluate(e => (e.innerText || e.textContent || '').trim(), el);
      console.log(`  [Click] "${text}"`);
      await el.click();
      return true;
    }
  } catch {}
  return false;
}

async function debug() {
  console.log('[Debug] Launching Brave...');
  const browser = await launchBrowser(false);

  const context = browser.defaultBrowserContext();
  await context.overridePermissions('https://www.flipkart.com', ['geolocation']);

  const page = await browser.newPage();
  await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36');
  await page.setViewport({ width: 1280, height: 900 });

  // Inject Bengaluru location via CDP (Flipkart Minutes most serviceable city)
  const client = await page.createCDPSession();
  await client.send('Emulation.setGeolocationOverride', {
    latitude: 12.9716, longitude: 77.5946, accuracy: 10, // Bengaluru
  });
  console.log('[Debug] Geolocation set to Bengaluru via CDP');

  let fileCount = 0;
  const productResponses = [];

  page.on('response', async (response) => {
    try {
      const url = response.url();
      if (!url.includes('flipkart.com') && !url.includes('rome.api')) return;
      if (response.status() !== 200) return;
      const ct = response.headers()['content-type'] || '';
      if (!ct.includes('json')) return;
      const json = await response.json().catch(() => null);
      if (!json) return;
      const str = JSON.stringify(json);
      if (str.length < 500) return;

      fileCount++;
      const fname = path.join(SAVE_DIR, `fk3_${fileCount}.json`);
      fs.writeFileSync(fname, JSON.stringify(json, null, 2));
      console.log(`[API] ${url.substring(0, 90)} → ${str.length}b → ${path.basename(fname)}`);

      // Check if this looks like a product listing response
      if (str.includes('"productInfo"') || str.includes('"finalPrice"') ||
          str.includes('"spn"') || str.includes('"listingId"')) {
        productResponses.push({ fname, url, size: str.length });
        console.log(`  ^^ ✅ LOOKS LIKE PRODUCT DATA`);
      }
    } catch {}
  });

  // Phase 1: navigate to trigger address sheet
  const searchUrl = 'https://www.flipkart.com/search?q=paneer&marketplace=HYPERLOCAL&as-show=on&as=off';
  console.log(`\n[Phase 1] Navigate → ${searchUrl}`);
  try { await page.goto(searchUrl, { waitUntil: 'load', timeout: 35000 }); } catch {}
  await new Promise(r => setTimeout(r, 3000));

  // Phase 2: click "Use my current location"
  console.log('\n[Phase 2] Looking for location CTA...');
  const clicked = await clickTextButton(page, [
    'use my current location', 'detect my location', 'use current location',
    'locate me', 'use my location',
  ]);
  if (clicked) {
    console.log('[Phase 2] Location clicked — waiting 12s for page to reload with products...');
    await new Promise(r => setTimeout(r, 12000));
  } else {
    console.log('[Phase 2] No location CTA found');
  }

  // Phase 3: scroll to trigger product lazy loads
  console.log('\n[Phase 3] Auto-scroll...');
  await page.evaluate(async () => {
    await new Promise(resolve => {
      let total = 0;
      const t = setInterval(() => { window.scrollBy(0, 500); total += 500; if (total >= 5000) { clearInterval(t); resolve(); } }, 300);
    });
  });
  await new Promise(r => setTimeout(r, 4000));

  // Phase 4: DOM analysis
  const dom = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button, [role="button"]')]
      .map(b => (b.innerText || '').trim()).filter(t => t && t.length < 80);

    const priceEls = [...document.querySelectorAll('*')].filter(el => {
      const t = el.innerText || '';
      return t.includes('₹') && t.length < 200 && !el.querySelector('*');
    }).slice(0, 10).map(el => el.innerText.trim());

    const links = [...document.querySelectorAll('a[href*="/p/"]')].slice(0, 5)
      .map(a => ({ href: a.getAttribute('href').substring(0, 80), txt: (a.innerText || '').substring(0, 60).trim() }));

    return {
      title: document.title,
      h1: document.querySelector('h1')?.innerText || '',
      buttons: buttons.slice(0, 15),
      priceTexts: priceEls,
      productLinks: links,
    };
  });

  console.log('\n[DOM] title:', dom.title);
  console.log('[DOM] h1:', dom.h1);
  console.log('[DOM] buttons:', JSON.stringify(dom.buttons));
  console.log('[DOM] prices found:', JSON.stringify(dom.priceTexts));
  console.log('[DOM] product links:', JSON.stringify(dom.productLinks));
  console.log(`\n[Summary] API files: ${fileCount}, Product responses: ${productResponses.length}`);
  if (productResponses.length > 0) {
    console.log('[Summary] Product files:', productResponses.map(r => r.fname));
  }

  await new Promise(r => setTimeout(r, 5000));
  await browser.close();
}

debug().catch(console.error);
