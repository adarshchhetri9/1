const { scrapeBlinkit } = require('./src/scrapers/blinkit');
const { scrapeFlipkartMinutes } = require('./src/scrapers/flipkartMinutes');

async function run() {
  console.log('--- BLINKIT ---');
  try {
    const blinkitRes = await scrapeBlinkit('milk');
    console.log(JSON.stringify(blinkitRes.slice(0, 2), null, 2));
  } catch (e) { console.error('Blinkit Error:', e); }

  console.log('--- FLIPKART ---');
  try {
    const fkRes = await scrapeFlipkartMinutes('milk');
    console.log(JSON.stringify(fkRes.slice(0, 2), null, 2));
  } catch (e) { console.error('Flipkart Error:', e); }
  
  process.exit(0);
}
run();
