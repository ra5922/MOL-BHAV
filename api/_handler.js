// Shared /api/chat logic (Groq proxy + rate limiting).
// Used by api/chat.js (Vercel) and Server.js (local).
// Files starting with "_" inside api/ are NOT turned into Vercel endpoints.

const WINDOW_MS = 60 * 1000;      // 1 minute window
const MAX_PER_WINDOW = 20;        // max AI calls per person per minute
const MAX_PER_DAY = 300;          // max AI calls per person per day
const MAX_MESSAGES = 14;          // chat history messages accepted per call
const MAX_CHARS = 1500;           // max length of any one message
const MAX_SYSTEM_CHARS = 4000;

// In-memory counters. On Vercel each warm server instance keeps its own,
// so this stops spam/loops but is not a hard global limit.
const hits = new Map();

function getIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function checkLimit(ip) {
  const now = Date.now();
  let e = hits.get(ip);
  if (!e) { e = { recent: [], dayStart: now, dayCount: 0 }; hits.set(ip, e); }
  if (now - e.dayStart > 24 * 60 * 60 * 1000) { e.dayStart = now; e.dayCount = 0; }
  e.recent = e.recent.filter(function (t) { return now - t < WINDOW_MS; });
  if (e.recent.length >= MAX_PER_WINDOW) {
    return { ok: false, retryAfter: Math.ceil((WINDOW_MS - (now - e.recent[0])) / 1000) };
  }
  if (e.dayCount >= MAX_PER_DAY) return { ok: false, retryAfter: 3600 };
  e.recent.push(now);
  e.dayCount++;
  if (hits.size > 5000) { // keep memory small
    hits.forEach(function (v, k) { if (now - v.dayStart > 24 * 60 * 60 * 1000) hits.delete(k); });
  }
  return { ok: true };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });

  const limit = checkLimit(getIp(req));
  if (!limit.ok) {
    res.setHeader('Retry-After', String(limit.retryAfter));
    return res.status(429).json({ error: 'Too many requests. Slow down a little.', retryAfter: limit.retryAfter });
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'Missing GROQ_API_KEY' });

  try {
    const body = req.body || {};
    const system = typeof body.system === 'string' ? body.system.slice(0, MAX_SYSTEM_CHARS) : '';
    const incoming = Array.isArray(body.messages) ? body.messages : [];
    if (!system || incoming.length === 0) return res.status(400).json({ error: 'Bad request' });

    const messages = incoming
      .filter(function (m) { return m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string'; })
      .slice(-MAX_MESSAGES)
      .map(function (m) { return { role: m.role, content: m.content.slice(0, MAX_CHARS) }; });
    if (messages.length === 0) return res.status(400).json({ error: 'Bad request' });

    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({
        model: 'openai/gpt-oss-120b',
        max_completion_tokens: 300,
        reasoning_effort: 'low',
        messages: [{ role: 'system', content: system }].concat(messages)
      })
    });

    const data = await response.json();
    if (!response.ok) {
      console.error('Groq API error:', data);
      return res.status(response.status).json(data);
    }
    const msg = data.choices && data.choices[0] && data.choices[0].message;
    res.json({ content: [{ text: (msg && msg.content) || '' }] });
  } catch (err) {
    console.error('Proxy error:', err);
    res.status(500).json({ error: err.message });
  }
};
