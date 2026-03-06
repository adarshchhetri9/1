const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const { scrapeBlinkit } = require('./src/scrapers/blinkit');
const { scrapeZepto } = require('./src/scrapers/zepto');
const { scrapeFlipkartMinutes } = require('./src/scrapers/flipkartMinutes');
const { saveLiveData } = require('./src/services/storageService');

async function main() {
  const query = 'milk';
  console.log('Clearing DB for query = milk');
  await prisma.product.deleteMany({ where: { search_query: query } });

  console.log(`Scraping Zepto...`);
  try {
    const zeptoRes = await scrapeZepto(query);
    console.log(`Zepto first image: ${zeptoRes[0]?.image}`);
    await saveLiveData('zepto', query, zeptoRes);
  } catch (e) {
    console.error('Zepto error:', e.message);
  }

  console.log(`Scraping Flipkart...`);
  try {
    const fkRes = await scrapeFlipkartMinutes(query);
    console.log(`Flipkart first image: ${fkRes[0]?.image}`);
    await saveLiveData('flipkart', query, fkRes);
  } catch (e) {
    console.error('Flipkart error:', e.message);
  }

  const dbResults = await prisma.product.findMany({
    where: { search_query: query },
    select: { platform: true, name: true, image_url: true }
  });

  const nullImagesCount = dbResults.filter(r => !r.image_url).length;
  console.log(`Total items saved for '${query}': ${dbResults.length}`);
  console.log(`Null images count: ${nullImagesCount}`);

  for (const plat of ['zepto', 'flipkart']) {
    const platItems = dbResults.filter(r => r.platform === plat);
    const nulls = platItems.filter(r => !r.image_url).length;
    console.log(`Platform ${plat}: ${platItems.length} items, ${nulls} null images`);
  }
}

main().finally(() => setTimeout(() => process.exit(0), 1000));
