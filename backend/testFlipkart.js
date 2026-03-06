/**
 * Quick test: run the Flipkart Minutes scraper for a search query
 * Usage: node testFlipkart.js [query]
 */
const { scrapeFlipkartMinutes } = require('./src/scrapers/flipkartMinutes');

const query = process.argv[2] || 'bread';

console.log(`\n========================================`);
console.log(` Flipkart Minutes scraper test`);
console.log(` Query: "${query}"`);
console.log(`========================================\n`);

scrapeFlipkartMinutes(query).then(products => {
  if (products.length === 0) {
    console.log('\n❌ No products returned!');
  } else {
    console.log(`\n✅ ${products.length} products found:\n`);
    products.forEach((p, i) => {
      console.log(`  [${i + 1}] ${p.name}`);
      console.log(`       Unit  : ${p.unit || '—'}`);
      console.log(`       Price : ₹${p.price ?? 'N/A'}`);
      console.log(`       Avail : ${p.available}`);
      console.log(`       URL   : ${p.productUrl || '—'}`);
    });
  }
}).catch(err => {
  console.error('\n❌ Error:', err.message);
});
