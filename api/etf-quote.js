// Vercel Serverless Function: Live ETF quote proxy (GPW Warsaw: ETFSP500.WA)

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const rawSymbol = typeof req.query?.symbol === 'string' ? req.query.symbol.trim() : 'ETFSP500.WA';
  // Allow only safe ticker characters
  const symbol = /^[A-Za-z0-9.^_-]{1,20}$/.test(rawSymbol) ? rawSymbol : 'ETFSP500.WA';

  const endpoints = [
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`,
    `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`,
  ];

  let lastError = 'Nie udało się pobrać kursu.';

  for (const url of endpoints) {
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'application/json',
        },
      });

      if (!response.ok) {
        lastError = `HTTP ${response.status}`;
        continue;
      }

      const json = await response.json();
      const meta = json?.chart?.result?.[0]?.meta;
      const price = Number(meta?.regularMarketPrice ?? meta?.fulldayPrice);

      if (!meta || !Number.isFinite(price) || price <= 0) {
        lastError = 'Brak poprawnej ceny w odpowiedzi.';
        continue;
      }

      const changePercent = Number(meta.regularMarketChangePercent ?? meta.fulldayChangePercent ?? 0);
      const change = Number(meta.fulldayChange ?? (Number.isFinite(changePercent) ? (price * changePercent) / (100 + changePercent) : 0));
      const previousClose = Number(meta.chartPreviousClose ?? price - change);

      // Edge cache 3 min, stale-while-revalidate 10 min
      res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=600');
      return res.status(200).json({
        symbol: meta.symbol || symbol,
        name: meta.shortName || meta.longName || symbol,
        exchange: meta.exchangeName || 'WSE',
        currency: meta.currency || 'PLN',
        price: Math.round(price * 100) / 100,
        change: Math.round(change * 100) / 100,
        changePercent: Math.round(changePercent * 100) / 100,
        previousClose: Math.round(previousClose * 100) / 100,
        marketTime: meta.regularMarketTime || Math.floor(Date.now() / 1000),
        fetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      lastError = err?.message || 'Błąd połączenia';
    }
  }

  return res.status(502).json({ error: lastError });
}
