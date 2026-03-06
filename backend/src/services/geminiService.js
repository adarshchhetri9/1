const { GoogleGenAI } = require('@google/genai');

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const MODEL = 'gemini-2.5-flash';
const MAX_RETRIES = 3;

/**
 * Call Gemini with automatic retry on 429 rate-limit errors.
 * Respects the retryDelay hint from the API response body.
 */
async function callWithRetry(prompt, attempt = 0) {
  try {
    const response = await ai.models.generateContent({ model: MODEL, contents: prompt });
    return response.text;
  } catch (err) {
    const is429 = err?.message?.includes('429') || err?.message?.includes('RESOURCE_EXHAUSTED');
    if (is429 && attempt < MAX_RETRIES) {
      // Parse the suggested retry delay from the error message, e.g. "Please retry in 36.5s"
      const match = err.message?.match(/retry[^\d]*(\d+\.?\d*)/i);
      const waitSec = match ? (parseFloat(match[1]) + 2) : Math.pow(2, attempt + 1) * 10;
      console.warn(`[Gemini] 429 rate limit — retrying in ${waitSec}s (attempt ${attempt + 1}/${MAX_RETRIES})...`);
      await new Promise(r => setTimeout(r, waitSec * 1000));
      return callWithRetry(prompt, attempt + 1);
    }
    throw err;
  }
}

/**
 * Build a concise text summary of one platform's products.
 */
function formatProductsForPrompt(platform, products) {
  if (!products || products.length === 0) {
    return `${platform}: No products found.`;
  }
  const lines = products.slice(0, 10).map((p, i) => {
    const price = p.price ? `₹${p.price}` : 'Price N/A';
    const unit = p.unit || '';
    const avail = p.available === false ? '[OUT OF STOCK]' : '';
    return `  ${i + 1}. ${p.name} — ${price} ${unit} ${avail}`.trim();
  });
  return `${platform}:\n${lines.join('\n')}`;
}

/**
 * Analyze and compare products across multiple platforms using Gemini.
 *
 * @param {string} query        - The product query the user searched for
 * @param {Object} platformData - { blinkit: [...], zepto: [...], instamart: [...] }
 * @returns {Promise<string>}   - Gemini's analysis as a plain text string
 */
async function analyzeProducts(query, platformData) {
  const sections = Object.entries(platformData)
    .map(([platform, products]) => formatProductsForPrompt(platform, products))
    .join('\n\n');

  const prompt = `You are a smart shopping assistant. A user searched for: "${query}"

Here are the search results from different quick-commerce platforms in India:

${sections}

Please analyze these results and provide:
1. **Best Value Pick** – Which product+platform offers the best price per unit
2. **Price Comparison** – A brief table or summary comparing prices across platforms
3. **Recommendation** – Your recommendation in 2-3 sentences, including which platform to buy from and why
4. **Availability Summary** – Note any out-of-stock items

Keep your response concise and friendly. Use Indian Rupee (₹) for all prices.`;

  try {
    return await callWithRetry(prompt);
  } catch (err) {
    console.error('[Gemini] Error calling AI Studio:', err.message);
    throw new Error(`Gemini API error: ${err.message}`);
  }
}

/**
 * Let Gemini summarize historical price trends for a product on a platform.
 *
 * @param {string} query
 * @param {string} platform
 * @param {Array}  history - Array of historical snapshots (newest first)
 * @returns {Promise<string>}
 */
async function analyzeTrends(query, platform, history) {
  const snapshots = history.slice(0, 10).map((snap, i) => {
    const date = new Date(snap.scrapedAt).toLocaleString('en-IN');
    const products = (snap.products || []).slice(0, 5).map((p) => {
      const price = p.price ? `₹${p.price}` : 'N/A';
      return `    • ${p.name} — ${price} ${p.unit || ''}`;
    });
    return `Snapshot ${i + 1} (${date}):\n${products.join('\n')}`;
  });

  const prompt = `You are a price trend analyst for Indian quick-commerce platforms.

Product query: "${query}"
Platform: ${platform}

Here are historical price snapshots (newest first):

${snapshots.join('\n\n')}

Please provide:
1. **Price Trend** – Are prices going up, down, or stable?
2. **Notable Changes** – Any significant price changes between snapshots
3. **Best Time to Buy** – Based on trends, is now a good time to buy?

Keep your response concise (under 200 words).`;

  try {
    return await callWithRetry(prompt);
  } catch (err) {
    console.error('[Gemini] Error calling AI Studio:', err.message);
    throw new Error(`Gemini API error: ${err.message}`);
  }
}

/**
 * Ask Gemini to group equivalent products across platforms.
 *
 * Products are identified as:
 *   B0, B1 … = Blinkit products (index 0, 1 …)
 *   Z0, Z1 … = Zepto products
 *   F0, F1 … = Flipkart products
 *
 * Gemini returns a JSON array of groups, e.g.:
 *   [["B0","Z2","F1"], ["B1","Z0"], ["B3"]]
 *
 * Each group = same real-world product across any subset of platforms.
 * Returns null if Gemini fails or returns unparseable output.
 *
 * @param {string} query
 * @param {{ blinkit: Product[], zepto: Product[], flipkart: Product[] }} platformData
 * @returns {Promise<string[][]|null>}
 */
async function matchProductsWithGemini(query, platformData) {
  const PREFIX = { blinkit: 'B', zepto: 'Z', flipkart: 'F' };

  // Build compact product list for the prompt
  const lines = [];
  const index = {}; // e.g. { B0: { platform:'blinkit', idx:0 } }

  for (const [platform, products] of Object.entries(platformData)) {
    const pfx = PREFIX[platform] || platform[0].toUpperCase();
    for (let i = 0; i < products.length; i++) {
      const key = `${pfx}${i}`;
      const p = products[i];
      const unit = p.unit ? ` (${p.unit})` : '';
      lines.push(`${key}: ${p.name}${unit}`);
      index[key] = { platform, idx: i };
    }
  }

  if (lines.length === 0) return null;

  const prompt = `You are a strict product-matching engine for Indian grocery apps.

User searched for: "${query}"

Products scraped from Blinkit (B), Zepto (Z), Flipkart (F):
${lines.join('\n')}

MATCHING RULES — follow these exactly:
1. Only group products that are the IDENTICAL real-world SKU: same brand, same variant/flavour/type, same or near-identical quantity (within 10%).
2. If one product says "Fresh", "Classic", "Lite", "Low Fat", "Full Cream", "Smoked", "Flavoured", or any other qualifier that the other does NOT have — they are DIFFERENT products. Do NOT group them.
3. Never put two products from the same platform (same prefix B/Z/F) in the same group.
4. Every product ID must appear in exactly one group (even if it has no match — make it a solo group).
5. When in doubt, do NOT group — keep them separate.

Reply with ONLY a valid JSON array of groups. Each group is an array of product IDs.
Example: [["B0","Z1","F0"],["B1"],["Z2"],["F1"]]
No explanation, no markdown, just the raw JSON array.`;

  try {
    const raw = await callWithRetry(prompt);
    // Strip any accidental markdown fences
    const cleaned = raw.replace(/```json|```/gi, '').trim();
    // Find the JSON array in the response
    const match = cleaned.match(/\[[\s\S]*\]/);
    if (!match) return null;
    const groups = JSON.parse(match[0]);
    if (!Array.isArray(groups)) return null;
    // Validate: each group is an array of known keys
    const validKeys = new Set(Object.keys(index));
    const validGroups = groups.filter(
      g => Array.isArray(g) && g.length > 0 && g.every(k => validKeys.has(k))
    );
    console.log(`[Matcher] Gemini matched ${validGroups.length} groups for "${query}"`);
    return { groups: validGroups, index };
  } catch (err) {
    console.warn(`[Matcher] Gemini matching failed (${err.message}) — falling back to heuristic`);
    return null;
  }
}

/**
 * Ask Gemini to rank a list of canonical product names by relevance to the user's query.
 * Returns the names sorted from most to least relevant (most likely user intent first).
 * Returns null if Gemini fails.
 *
 * @param {string}   query  - The user's search query, e.g. "maggi"
 * @param {string[]} names  - Canonical product names from matched pairs
 * @returns {Promise<string[]|null>}
 */
async function rankByRelevance(query, names) {
  if (!names || names.length === 0) return null;

  const numbered = names.map((n, i) => `${i}: ${n}`).join('\n');

  const prompt = `A user searched for: "${query}"

Here is a list of products found on Indian grocery apps:
${numbered}

Your job: rank these products from MOST to LEAST relevant to what the user most likely wanted.
For example, if they searched "maggi", Masala Noodles should come before Ketchup or Pasta.

Reply with ONLY a JSON array of the original index numbers in your preferred order.
Example: [2, 0, 4, 1, 3]
No explanation, no markdown — just the raw JSON array.`;

  try {
    const raw = await callWithRetry(prompt);
    const cleaned = raw.replace(/```json|```/gi, '').trim();
    const match = cleaned.match(/\[[\s\S]*\]/);
    if (!match) return null;
    const ranked = JSON.parse(match[0]);
    if (!Array.isArray(ranked)) return null;
    // Map indices back to names, skip invalid indices
    const result = ranked
      .filter(i => typeof i === 'number' && i >= 0 && i < names.length)
      .map(i => names[i]);
    // Append any names that Gemini missed (safety net)
    const seen = new Set(result);
    names.forEach(n => { if (!seen.has(n)) result.push(n); });
    console.log(`[Gemini] Relevance ranking done for "${query}"`);
    return result;
  } catch (err) {
    console.warn(`[Gemini] rankByRelevance failed (${err.message}) — skipping`);
    return null;
  }
}

module.exports = { analyzeProducts, analyzeTrends, matchProductsWithGemini, rankByRelevance };

