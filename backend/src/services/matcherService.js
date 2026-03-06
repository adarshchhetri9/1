/**
 * matcherService.js
 *
 * Matches products across platforms by:
 *  1. Name similarity  (Dice coefficient on significant word tokens)
 *  2. Weight/count match (±15% tolerance after normalising to grams/pieces)
 *
 * Each returned row also carries:
 *  - canonicalName  – the clearest product name of all matched items
 *  - canonicalUnit  – the most informative unit (prefer "95 g" over "1 pack")
 *  - canonicalImage – first non-null image across platforms
 */

const STOP_WORDS = new Set([
  'instant', 'noodles', 'noodle', 'made', 'with', 'quality', 'spices', 'spice',
  'minute', 'minutes', 'and', 'the', 'for', 'of', 'in', 'a', 'an',
  'pack', 'packet', 'pouch', 'box', 'combo', 'offer', 'set',
  'original', 'special', 'new', 'best', 'pure', 'fresh', 'natural',
  'easy', 'cook', 'cooked', 'snack', 'food', 'product',
]);

const WEIGHT_RE = /(\d+\.?\d*)\s*(kg|g|gm|gram|grams|ml|l|litre|liter)/i;
const COUNT_RE  = /(\d+)\s*(pcs?|pieces?|eggs?|units?|nos?\.?|count|tabs?|capsules?)/i;

/** Normalise unit to a numeric gram/ml/piece value for comparison */
function normaliseUnit(unit) {
  if (!unit) return null;
  const s = unit.toLowerCase();

  const wm = s.match(WEIGHT_RE);
  if (wm) {
    const val = parseFloat(wm[1]);
    const u   = wm[2];
    if (u === 'kg') return { type: 'weight', val: val * 1000 };
    if (u === 'l' || u === 'litre' || u === 'liter') return { type: 'volume', val: val * 1000 };
    return { type: 'weight', val };
  }

  const cm = s.match(COUNT_RE);
  if (cm) return { type: 'count', val: parseFloat(cm[1]) };

  return null;
}

/** Is the unit string meaningful (not "1 pack", not empty)? */
function isInformativeUnit(unit) {
  if (!unit || unit.trim() === '') return false;
  return !/^(\d+\s*n|1\s*pack|pack|unit|pcs?|pieces?|\d+)$/i.test(unit.trim());
}

/** Tokenise name into meaningful lowercase words */
function tokenise(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1 && !STOP_WORDS.has(w));
}

/** Dice coefficient */
function dice(tokA, tokB) {
  if (!tokA.length && !tokB.length) return 1;
  if (!tokA.length || !tokB.length) return 0;
  const setA = new Set(tokA);
  const setB = new Set(tokB);
  let shared = 0;
  for (const t of setA) if (setB.has(t)) shared++;
  return (2 * shared) / (setA.size + setB.size);
}

/** Score how well two products match (0–1.3 range) */
function matchScore(a, b) {
  const nameSim = dice(tokenise(a.name), tokenise(b.name));

  const ua = normaliseUnit(a.unit);
  const ub = normaliseUnit(b.unit);

  let weightBonus = 0;
  if (ua && ub && ua.type === ub.type) {
    const ratio = Math.min(ua.val, ub.val) / Math.max(ua.val, ub.val);
    weightBonus = ratio > 0.85 ? 0.35   // weights match closely → big boost
               : ratio > 0.5  ? 0       // somewhat different → neutral
               : -0.25;                  // very different size → penalise
  }

  return nameSim + weightBonus;
}

/**
 * Pick the best canonical name from a group of matched products.
 * Prefer: shorter, title-cased names without excessive marketing words.
 */
function bestName(products) {
  return products
    .filter(Boolean)
    .map(p => p.name)
    .sort((a, b) => a.length - b.length)[0] || '';
}

/** Pick the most informative unit across matched products */
function bestUnit(products) {
  const informative = products.filter(Boolean).map(p => p.unit).filter(isInformativeUnit);
  if (!informative.length) return products.find(Boolean)?.unit || '';
  // Prefer weight/volume over piece count, shorter string wins ties
  return informative.sort((a, b) => {
    const aw = WEIGHT_RE.test(a), bw = WEIGHT_RE.test(b);
    if (aw && !bw) return -1;
    if (!aw && bw) return 1;
    return a.length - b.length;
  })[0];
}

/**
 * Match products across platforms and return enriched rows.
 * @param {Object} platformData  e.g. { blinkit: [...], zepto: [...], flipkart: [...] }
 * @returns {Array} rows with platform keys + canonicalName, canonicalUnit, canonicalImage
 */
function matchProducts(platformData) {
  const THRESHOLD = 0.35;
  const platforms = Object.keys(platformData);
  const pools     = {};
  const used      = {};
  for (const p of platforms) { pools[p] = [...platformData[p]]; used[p] = new Set(); }

  const rows   = [];
  const anchor = platforms[0];

  for (let ai = 0; ai < pools[anchor].length; ai++) {
    if (used[anchor].has(ai)) continue;
    const a   = pools[anchor][ai];
    const row = { [anchor]: a };
    used[anchor].add(ai);

    for (const p of platforms.slice(1)) {
      let bestScore = THRESHOLD, bestIdx = -1;
      for (let bi = 0; bi < pools[p].length; bi++) {
        if (used[p].has(bi)) continue;
        const score = matchScore(a, pools[p][bi]);
        if (score > bestScore) { bestScore = score; bestIdx = bi; }
      }
      if (bestIdx !== -1) { row[p] = pools[p][bestIdx]; used[p].add(bestIdx); }
    }

    // Attach canonical fields
    const matched = platforms.map(p => row[p]).filter(Boolean);
    row.canonicalName  = bestName(matched);
    row.canonicalUnit  = bestUnit(matched);
    row.canonicalImage = matched.find(p => p.image)?.image || null;

    rows.push(row);
  }

  // Unmatched products from non-anchor platforms
  for (const p of platforms.slice(1)) {
    for (let i = 0; i < pools[p].length; i++) {
      if (used[p].has(i)) continue;
      const item = pools[p][i];
      rows.push({
        [p]: item,
        canonicalName:  item.name,
        canonicalUnit:  item.unit,
        canonicalImage: item.image,
      });
    }
  }

  return rows;
}

/**
 * Build matched pairs using Gemini's grouping result.
 * Falls back to heuristic matchProducts() if geminiResult is null.
 *
 * @param {Object} platformData   { blinkit: [...], zepto: [...], flipkart: [...] }
 * @param {{ groups: string[][], index: Object } | null} geminiResult
 * @returns {Array} MatchedPair rows
 */
function matchProductsAI(platformData, geminiResult) {
  if (!geminiResult) {
    console.log('[Matcher] Using heuristic fallback');
    return matchProducts(platformData);
  }

  const { groups, index } = geminiResult;
  const usedKeys = new Set();
  const rows = [];

  for (const group of groups) {
    const row = {};

    for (const key of group) {
      const { platform, idx } = index[key];
      const product = platformData[platform]?.[idx];
      if (!product) continue;
      // Map internal platform key to frontend key
      const frontendKey = platform === 'flipkart' ? 'flipkart' : platform; // blinkit/zepto stay same
      row[frontendKey] = product;
      usedKeys.add(key);
    }

    if (Object.keys(row).length === 0) continue;

    const matched = Object.values(row).filter(Boolean);
    row.canonicalName  = bestName(matched);
    row.canonicalUnit  = bestUnit(matched);
    row.canonicalImage = matched.find(p => p.image)?.image || null;
    rows.push(row);
  }

  // Append any products Gemini didn't include in any group
  for (const [key, { platform, idx }] of Object.entries(index)) {
    if (usedKeys.has(key)) continue;
    const product = platformData[platform]?.[idx];
    if (!product) continue;
    const frontendKey = platform === 'flipkart' ? 'flipkart' : platform;
    rows.push({
      [frontendKey]: product,
      canonicalName:  product.name,
      canonicalUnit:  product.unit,
      canonicalImage: product.image,
    });
  }

  return rows;
}

module.exports = { matchProducts, matchProductsAI };
