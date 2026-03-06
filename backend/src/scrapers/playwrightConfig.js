/**
 * Shared Playwright browser factory.
 *
 * Uses Playwright's bundled Chromium with full browser simulation:
 * - Real Chrome user-agent
 * - Realistic viewport
 * - Geolocation permissions pre-granted
 * - Anti-detection patches (webdriver flag hidden)
 */
const { chromium } = require('playwright');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * Launch a Playwright browser context ready for scraping.
 *
 * @param {object} opts
 * @param {boolean} [opts.headless=true]
 * @param {{ latitude, longitude, accuracy }} [opts.geolocation]
 * @param {string[]} [opts.permissions=['geolocation']]
 * @param {string}   [opts.locale='en-IN']
 * @returns {Promise<{ browser, context, page }>}
 */
async function launchPlaywright({
  headless = true,
  geolocation = null,
  permissions = [],
  locale = 'en-IN',
} = {}) {
  const browser = await chromium.launch({
    headless,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--disable-infobars',
    ],
  });

  const contextOptions = {
    userAgent: USER_AGENT,
    viewport: { width: 1280, height: 900 },
    locale,
    timezoneId: 'Asia/Kolkata',
  };

  if (geolocation) {
    contextOptions.geolocation = geolocation;
    contextOptions.permissions = ['geolocation', ...permissions];
  } else if (permissions.length) {
    contextOptions.permissions = permissions;
  }

  const context = await browser.newContext(contextOptions);

  // Hide webdriver / automation flags
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    Object.defineProperty(navigator, 'languages', { get: () => ['en-IN', 'en'] });
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3] });
  });

  const page = await context.newPage();
  return { browser, context, page };
}

/**
 * Auto-scroll the page to trigger lazy-loaded content.
 */
async function autoScroll(page, { distance = 400, steps = 10, delay = 300 } = {}) {
  for (let i = 0; i < steps; i++) {
    await page.evaluate((d) => window.scrollBy(0, d), distance);
    await page.waitForTimeout(delay);
  }
}

module.exports = { launchPlaywright, autoScroll };
