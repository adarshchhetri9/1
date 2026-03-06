# 🛒 Product Search Backend

Multi-platform quick-commerce scraper with **Google AI Studio (Gemini)** integration.
Scrapes **Blinkit**, **Zepto**, and **Flipkart Minutes** and uses Gemini AI to compare prices.

## Getting Started

### 1. Install dependencies
```bash
npm install
```

### 2. Configure your Gemini API Key
```bash
copy .env.example .env
# Then open .env and set GEMINI_API_KEY to your key from:
# https://aistudio.google.com/app/apikey
```

### 3. Start the server
```bash
node server.js
# or for auto-restart during development:
npm run dev
```

Server starts at **http://localhost:3000**

---

## API Endpoints

| Endpoint | Method | Description |
|---|---|---|
| `/api/search?q=milk&platforms=blinkit,zepto` | GET | Scrape platforms and get AI summary |
| `/api/live?platform=blinkit&q=milk` | GET | Get cached live data |
| `/api/history?platform=blinkit&q=milk` | GET | Get all historical snapshots |
| `/api/compare?q=milk` | GET | AI cross-platform comparison from live data |
| `/api/trends?platform=blinkit&q=milk` | GET | AI price trend analysis |
| `/api/queries` | GET | List all tracked queries |
| `/api/platforms` | GET | List available platforms |

---

## Data Storage

All data is stored locally as JSON files:
- `data/live/` — Latest scrape per platform+query (overwritten each time)
- `data/history/` — Timestamped snapshots for trend analysis

---

## Project Structure

```
├── server.js                   # Entry point
├── src/
│   ├── scrapers/
│   │   ├── blinkit.js
│   │   ├── zepto.js
│   │   └── flipkartMinutes.js
│   ├── services/
│   │   ├── storageService.js
│   │   └── geminiService.js
│   ├── routes/
│   │   └── search.js
│   └── scheduler.js
├── data/
│   ├── live/
│   └── history/
├── .env.example
└── package.json
```

---

## Notes
- Scrapers use **Puppeteer** (headless Chrome) + stealth plugin to bypass bot detection
- Gemini model: `gemini-1.5-flash` (free tier: 15 req/min, 1500 req/day)
- Set `PUPPETEER_HEADLESS=false` in `.env` to see the browser window while debugging
- Set `SCRAPE_INTERVAL_MINUTES=0` to disable auto-scheduling
