/**
 * Storage Service
 * Handles reading and writing live product data to Supabase (Prisma PostgreSQL).
 */

const prisma = require('../db/prisma');

/**
 * Save the latest scrape results to the Database for this platform+query.
 */
async function saveLiveData(platform, query, results) {
  try {
    // Delete existing records for this query + platform
    await prisma.product.deleteMany({
      where: {
        platform: platform,
        search_query: query
      }
    });

    // Insert new records
    const productsToInsert = results.map(r => ({
      platform: platform,
      search_query: query,
      platform_product_id: r.id || r.productUrl || Buffer.from(r.name || '').toString('base64').substring(0, 50),
      name: r.name || 'Unknown',
      size: r.unit || r.size || null,
      price: typeof r.price === 'number' && !isNaN(r.price) ? r.price : 0,
      mrp: typeof r.mrp === 'number' && !isNaN(r.mrp) ? r.mrp : null,
      stock_status: r.available === false ? 'Out of Stock' : 'In Stock',
      image_url: r.image || null,
      product_url: r.productUrl || null
    }));
    
    if (productsToInsert.length > 0) {
       await prisma.product.createMany({
         data: productsToInsert,
         skipDuplicates: true
       });
       console.log(`[Storage] Saved ${productsToInsert.length} products to DB for ${platform} - ${query}`);
    }
  } catch (err) {
    console.error(`[Storage/DB Error] Failed to save live data to DB:`, err);
  }
}

/**
 * Get the current live data for a platform+query from the Database.
 * Returns null if no data exists.
 */
async function getLiveData(platform, query) {
  try {
    const products = await prisma.product.findMany({
      where: {
        platform: platform,
        search_query: query
      }
    });

    if (!products || products.length === 0) {
      return null;
    }

    return {
      platform,
      query,
      scrapedAt: products[0].last_updated.toISOString(),
      count: products.length,
      // Map Prisma model back to standard object for frontend/Gemini
      products: products.map(p => ({
        name: p.name,
        price: p.price,
        unit: p.size,
        available: p.stock_status === 'Out of Stock' ? false : true,
        platform: p.platform,
        productUrl: p.product_url || p.platform_product_id,
        image: p.image_url
      }))
    };
  } catch (err) {
    console.error(`[Storage/DB Error] Failed to get live data from DB:`, err);
    return null;
  }
}

/**
 * Now obsolete without file system / dedicated snapshot table.
 * Maintained as empty hooks to prevent API breaking.
 */
function saveHistoricalData(platform, query, results) {
  return;
}

function getHistory(platform, query) {
  return [];
}

/**
 * List all unique platform+query pairs that have live data in Supabase.
 */
async function listLiveQueries() {
  try {
    const unique = await prisma.product.findMany({
      distinct: ['platform', 'search_query'],
      select: { platform: true, search_query: true, last_updated: true }
    });
    return unique.map(u => ({
      platform: u.platform,
      query: u.search_query,
      scrapedAt: u.last_updated.toISOString()
    }));
  } catch (err) {
    return [];
  }
}

module.exports = {
  saveLiveData,
  saveHistoricalData,
  getLiveData,
  getHistory,
  listLiveQueries,
};
