const NodeCache = require('node-cache');

// Create a local cache with a standard TTL of 5 hours (18000 seconds)
// and check for expired keys every 2 minutes (120 seconds).
const cache = new NodeCache({ stdTTL: 18000, checkperiod: 120 });

module.exports = cache;
