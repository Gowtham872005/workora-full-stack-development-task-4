// Quote Keeper: a quote of the day and new quotes from an outside quote service, plus a list of saved
// quotes you can search, copy and remove. Start it with "npm run dev", then open http://localhost:3000

const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { createStore } = require('./store');

const app = express();
const PORT = process.env.PORT || 3000;

// The outside quote service (DummyJSON: free, no sign-up). It answers { id, quote, author }.
// Set QUOTES_API_URL to use another address, for example to test what happens when it is down.
const QUOTES_API_URL = process.env.QUOTES_API_URL || 'https://dummyjson.com/quotes/random';
const TIMEOUT_MS = 3000;                     // give up on the service after 3 seconds

const BUILT_IN = require('./data/quotes.seed.json');          // used when the service does not answer
const favorites = createStore(path.join(__dirname, 'data', 'favorites.json'), []);
const daily = createStore(path.join(__dirname, 'data', 'today.json'), {});   // the quote of the day

app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Trim the ends and squeeze inner spaces (done).
function cleanText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

// The same key for texts that differ only in capitals, spaces or punctuation (done):
// textKey('Measure twice,  cut once.') === textKey('measure twice cut once')
function textKey(text) {
  return cleanText(text).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/ +/g, ' ').trim();
}

// Today's date in India as YYYY-MM-DD, so "today" changes at midnight in India wherever the server runs (done).
function indiaDate(now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

// A quote from the built-in list (done). Give it a date and the same date always gives the same quote.
function builtInQuote(date) {
  const i = date ? Math.floor(Date.parse(date) / 86400000) % BUILT_IN.length : crypto.randomInt(BUILT_IN.length);
  return { text: BUILT_IN[i].text, author: BUILT_IN[i].author, source: 'built-in' };
}

// TODO 1: get one quote from the outside service.
async function fetchQuote() {
  try {
    const res = await fetch(QUOTES_API_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const text = cleanText(data?.quote ?? data?.text);
    const author = cleanText(data?.author) || 'Unknown';
    if (!text || text.length > 500) {
      throw new Error('Invalid quote payload from external API');
    }
    return { text, author, source: 'api' };
  } catch (err) {
    console.warn(`fetchQuote fallback: ${err.message}`);
    return builtInQuote();
  }
}

// GET /api/quotes/random: a new quote every time (done).
app.get('/api/quotes/random', async (req, res) => {
  res.json(await fetchQuote());
});

// GET /api/quotes/today: the same quote for everyone, all day.
app.get('/api/quotes/today', async (req, res) => {
  const date = indiaDate();
  const saved = daily.all();
  if (saved && saved.date === date && saved.text) {
    return res.json(saved);
  }

  let quote = await fetchQuote();
  if (quote.source === 'built-in') {
    quote = builtInQuote(date);
  }

  const record = {
    date,
    text: quote.text,
    author: quote.author,
    source: quote.source,
  };
  daily.save(record);
  return res.json(record);
});

// GET /api/favorites?q=words: the saved quotes, newest first. q searches the text and the author (done).
app.get('/api/favorites', (req, res) => {
  const q = cleanText(req.query.q).toLowerCase();
  const list = favorites.all()
    .filter((f) => !q || `${f.text} ${f.author}`.toLowerCase().includes(q))
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  res.json(list);
});

// POST /api/favorites: save a quote. Send { text, author }.
app.post('/api/favorites', (req, res) => {
  const text = cleanText(req.body?.text);
  const author = cleanText(req.body?.author) || 'Unknown';

  if (!text) {
    return res.status(400).json({ error: 'Quote text is required.' });
  }
  if (text.length > 500) {
    return res.status(400).json({ error: 'Quote text must be 500 characters or fewer.' });
  }
  if (author.length > 100) {
    return res.status(400).json({ error: 'Author must be 100 characters or fewer.' });
  }

  const list = favorites.all();
  const key = textKey(text);
  const duplicate = list.find((item) => textKey(item.text) === key);
  if (duplicate) {
    return res.status(409).json({
      error: 'This quote is already saved in favorites.',
      favorite: duplicate,
    });
  }

  const entry = {
    id: crypto.randomUUID(),
    text,
    author,
    savedAt: new Date().toISOString(),
  };

  list.unshift(entry);
  favorites.save(list);
  return res.status(201).json(entry);
});

// DELETE /api/favorites/:id: remove one saved quote.
app.delete('/api/favorites/:id', (req, res) => {
  const id = req.params.id;
  const list = favorites.all();
  const next = list.filter((item) => item.id !== id);
  if (next.length === list.length) {
    return res.status(404).json({ error: 'Favorite quote not found.' });
  }
  favorites.save(next);
  return res.status(204).send();
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'There is no API route at this address.' });
});

app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server.' : err.message });
});

app.listen(PORT, () => {
  console.log(`Quote Keeper is running at http://localhost:${PORT}`);
});