// PrintHub WhatsApp gateway: links ONE WhatsApp number (like WhatsApp Web) and sends messages Django asks for.
// Unofficial. Read README.md before using it with a number you care about.
import http from 'node:http';
import makeWASocket, { DisconnectReason, useMultiFileAuthState } from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';

const PORT = Number(process.env.PORT || 3001);
const KEY = process.env.GATEWAY_KEY || '';
const MIN_GAP_MS = Number(process.env.MIN_GAP_MS || 3000); // slow and steady looks human, protects the number
if (!KEY) { console.error('Set GATEWAY_KEY (the same value as WHATSAPP_GATEWAY_KEY in Django).'); process.exit(1); }

let sock = null;
let ready = false;
let lastSend = 0;
let chain = Promise.resolve();

async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  sock = makeWASocket({ auth: state, logger: pino({ level: 'silent' }), browser: ['PrintHub', 'Chrome', '1.0'] });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) { console.log('\nScan this QR code in WhatsApp > Linked devices > Link a device:\n'); qrcode.generate(qr, { small: true }); }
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

http.createServer((req, res) => {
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

connect();
