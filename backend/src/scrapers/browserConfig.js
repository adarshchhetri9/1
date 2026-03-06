/**
 * Shared browser launcher using puppeteer-core + system Brave browser.
 * No Chromium download needed — uses your installed Brave.
 */

const puppeteerExtra = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const fs = require('fs');

puppeteerExtra.use(StealthPlugin());

const BROWSER_CANDIDATES = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  'C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);

function findBrowser() {
  for (const p of BROWSER_CANDIDATES) {
    if (fs.existsSync(p)) {
      console.log(`[Browser] Using: ${p}`);
      return p;
    }
  }
  throw new Error('No browser found! Set PUPPETEER_EXECUTABLE_PATH in .env');
}

const EXECUTABLE_PATH = findBrowser();
const HEADLESS = process.env.PUPPETEER_HEADLESS !== 'false';

const LAUNCH_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--window-size=1280,800',
  '--disable-blink-features=AutomationControlled',
];

/**
 * Launch a stealth Puppeteer browser using the system Brave/Chrome.
 * @param {boolean} [forceHeadless] - override global HEADLESS setting
 */
async function launchBrowser(forceHeadless) {
  const useHeadless = forceHeadless !== undefined ? forceHeadless : HEADLESS;
  return puppeteerExtra.launch({
    executablePath: EXECUTABLE_PATH,
    headless: useHeadless ? 'new' : false,
    args: LAUNCH_ARGS,
  });
}

module.exports = { launchBrowser, HEADLESS };
