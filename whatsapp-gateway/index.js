// PrintHub WhatsApp gateway: links ONE WhatsApp number (like WhatsApp Web) and sends messages Django asks for.
// Unofficial. Read README.md before using it with a number you care about.
import http from 'node:http';
import makeWASocket, { DisconnectReason, useMultiFileAuthState } from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';

const PORT = Number(process.env.PORT || 3001);
const KEY = process.env.GATEWAY_KEY || '';
const SITE = (process.env.SITE_URL || '').replace(/\/+$/, '');
const WORKER_KEY = process.env.WORKER_KEY || '';
const PULL = Boolean(SITE && WORKER_KEY); // pull mode: ask the site for messages, no tunnel needed
const PAIR_PHONE = (process.env.PAIR_PHONE || '').replace(/\D/g, ''); // link with a code instead of a QR
const MIN_GAP_MS = Number(process.env.MIN_GAP_MS || 3000); // slow and steady looks human, protects the number
if (!KEY && !PULL) { console.error('Set SITE_URL and WORKER_KEY (pull mode), or GATEWAY_KEY (push mode).'); process.exit(1); }

let sock = null;
let ready = false;
let lastSend = 0;
let chain = Promise.resolve();

async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  sock = makeWASocket({ auth: state, logger: pino({ level: 'silent' }), browser: ['PrintHub', 'Chrome', '1.0'] });
  sock.ev.on('creds.update', saveCreds);
  if (PAIR_PHONE && !state.creds.registered) {
    setTimeout(async () => {
      try { const code = await sock.requestPairingCode(PAIR_PHONE); console.log(`\nPairing code: ${code}\nOn the phone: WhatsApp > Linked devices > Link a device > Link with phone number instead.\n`); }
      catch (e) { console.log('Could not get a pairing code:', e.message); }
    }, 3000);
  }
  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr && !PAIR_PHONE) { console.log('\nScan this QR code in WhatsApp > Linked devices > Link a device:\n'); qrcode.generate(qr, { small: true }); }
    if (connection === 'open') { ready = true; console.log('WhatsApp connected. Ready to send.'); }
    if (connection === 'close') {
      ready = false;
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) { console.log('Logged out from the phone. Delete the auth folder and start again to re-link.'); process.exit(1); }
      console.log('Connection closed, retrying in 5 seconds...');
      setTimeout(connect, 5000);
    }
  });
}

function send(to, text) {
  // one message at a time, with a gap between them
  const job = chain.then(async () => {
    const wait = lastSend + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    await sock.sendMessage(`${to}@s.whatsapp.net`, { text });
    lastSend = Date.now();
  });
  chain = job.catch(() => {});
  return job;
}

const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

if (KEY) http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') return json(res, 200, { ready });
  if (req.method !== 'POST' || req.url !== '/send') return json(res, 404, { error: 'Not found' });
  if (req.headers['x-api-key'] !== KEY) return json(res, 401, { error: 'Bad key' });
  let raw = '';
  req.on('data', (c) => { raw += c; if (raw.length > 20000) req.destroy(); });
  req.on('end', async () => {
    try {
      const { to, text } = JSON.parse(raw);
      if (!/^\d{10,15}$/.test(String(to)) || !text) return json(res, 400, { error: 'Need "to" (digits only, with country code) and "text".' });
      if (!ready) return json(res, 503, { error: 'WhatsApp is not linked yet. Scan the QR code in the gateway window.' });
      const [exists] = await sock.onWhatsApp(`${to}@s.whatsapp.net`).catch(() => [{ exists: true }]);
      if (exists && exists.exists === false) return json(res, 400, { error: 'That number is not on WhatsApp.' });
      await send(String(to), String(text).slice(0, 1500));
      json(res, 200, { ok: true });
    } catch (e) { json(res, 500, { error: 'Could not send the message.' }); }
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Gateway listening on http://127.0.0.1:${PORT} (this device only)`));


async function pullOnce() {
  if (!ready) return;
  const H = { 'X-Worker-Key': WORKER_KEY, 'Content-Type': 'application/json' };
  const r = await fetch(`${SITE}/api/v1/worker/whatsapp/next/`, { headers: H });
  if (r.status === 401) { console.log('The site rejected WORKER_KEY. Check it matches the one on Render.'); return; }
  if (!r.ok) return;
  const { messages = [] } = await r.json();
  for (const m of messages) {
    let body = { ok: true };
    try {
      const [exists] = await sock.onWhatsApp(`${m.to}@s.whatsapp.net`).catch(() => [{ exists: true }]);
      if (exists && exists.exists === false) body = { ok: false, error: 'Not on WhatsApp', permanent: true };
      else await send(String(m.to), String(m.text).slice(0, 1500));
    } catch (e) { body = { ok: false, error: String(e.message || e).slice(0, 150) }; }
    await fetch(`${SITE}/api/v1/worker/whatsapp/${m.id}/done/`, { method: 'POST', headers: H, body: JSON.stringify(body) }).catch(() => {});
  }
}
if (PULL) {
  console.log(`Pull mode: asking ${SITE} for messages every 5 seconds.`);
  let busy = false;
  setInterval(async () => { if (busy) return; busy = true; try { await pullOnce(); } catch (e) { console.log('Poll failed:', e.message); } finally { busy = false; } }, 5000);
}

connect();
