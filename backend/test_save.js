const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const { scrapeBlinkit } = require('./src/scrapers/blinkit');
const { saveLiveData } = require('./src/services/storageService');

async function main() {
  const query = 'butter';
  console.log(`Scraping Blinkit for ${query}...`);
  const results = await scrapeBlinkit(query);
  console.log(`Scraped ${results.length} items. First item image: ${results[0]?.image}`);

  console.log(`Saving to DB...`);
  await saveLiveData('blinkit', query, results);

  const dbResults = await prisma.product.findMany({
    where: { platform: 'blinkit', search_query: query },
    take: 1
  });

  console.log(`DB item image_url: ${dbResults[0]?.image_url}`);
}

main().finally(() => setTimeout(() => process.exit(0), 1000));
