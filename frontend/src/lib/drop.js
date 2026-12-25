// Device-to-device file transfer. The server only introduces the two devices; files go straight
// from one to the other over a WebRTC data channel and are never uploaded to PrintHub.
import { api } from './api';

const ICE = [{ urls: 'stun:stun.l.google.com:19302' }];
const CHUNK = 16 * 1024;
const HIGH = 4 * 1024 * 1024;
export const MAX_TOTAL = 500 * 1024 * 1024;

export const rtcSupported = () => typeof RTCPeerConnection !== 'undefined';
export const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const newTid = () => Math.random().toString(36).slice(2, 10);

/** One engine per page. `emit(tid, patch)` reports progress; `onFile(tid, file)` hands over a received file. */
export function createEngine({ session, emit, onFile }) {
  const conns = new Map();
  const send = (to, kind, payload) => api.post('/drop/signal/', { id: session.id, secret: session.secret, to, kind, payload: JSON.stringify(payload) }).catch(() => {});

  function open(tid, peer) {
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const c = { pc, peer, queue: [], ready: false, files: [], dc: null, closed: false };
    pc.onicecandidate = (e) => { if (e.candidate) send(peer, 'ice', { tid, c: e.candidate }); };
    pc.onconnectionstatechange = () => {
      if (['failed', 'disconnected'].includes(pc.connectionState) && !c.closed) emit(tid, { status: 'failed', note: 'Could not connect directly. Make sure both devices are on the same Wi-Fi.' });
    };
    conns.set(tid, c);
    return c;
  }
  const close = (tid) => { const c = conns.get(tid); if (c) { c.closed = true; try { c.dc?.close(); c.pc.close(); } catch { /* already closed */ } conns.delete(tid); } };

  async function sendFiles(c, tid) {
    const dc = c.dc;
    dc.bufferedAmountLowThreshold = 1024 * 1024;
    const total = c.files.reduce((s, f) => s + f.size, 0);
    let sent = 0;
    for (const f of c.files) {
      dc.send(JSON.stringify({ t: 'meta', name: f.name, size: f.size, type: f.type }));
      for (let off = 0; off < f.size; off += CHUNK) {
        if (dc.readyState !== 'open') throw new Error('Connection closed');
        if (dc.bufferedAmount > HIGH) await new Promise((r) => { dc.onbufferedamountlow = () => { dc.onbufferedamountlow = null; r(); }; });
        const buf = await f.slice(off, off + CHUNK).arrayBuffer();
        dc.send(buf);
        sent += buf.byteLength;
        emit(tid, { progress: total ? sent / total : 1 });
      }
      dc.send(JSON.stringify({ t: 'end' }));
    }
    dc.send(JSON.stringify({ t: 'all' }));
    emit(tid, { status: 'done', progress: 1 });
  }

  function receive(c, tid, ch) {
    ch.binaryType = 'arraybuffer';
    let meta = null; let parts = []; let got = 0;
    ch.onmessage = (e) => {
      if (typeof e.data === 'string') {
        const m = JSON.parse(e.data);
        if (m.t === 'meta') { meta = m; parts = []; got = 0; } else if (m.t === 'end' && meta) {
          onFile(tid, new File(parts, meta.name, { type: meta.type || 'application/octet-stream' }));
          meta = null; parts = [];
        } else if (m.t === 'all') { emit(tid, { status: 'done', progress: 1 }); }
      } else if (meta) {
        parts.push(e.data); got += e.data.byteLength;
        emit(tid, { progress: meta.size ? Math.min(got / meta.size, 1) : 1, current: meta.name });
      }
    };
    ch.onclose = () => { if (meta) emit(tid, { status: 'failed', note: 'The sender went away before the file finished.' }); };
  }

  async function handle(s) {
    let p = {}; try { p = JSON.parse(s.payload || '{}'); } catch { return; }
    const tid = p.tid;
    if (s.kind === 'accept') {                        // I am the sender
      const c = conns.get(tid); if (!c) return;
      emit(tid, { status: 'connecting' });
      c.dc = c.pc.createDataChannel('file');
      c.dc.onopen = () => { emit(tid, { status: 'sending' }); sendFiles(c, tid).catch((e) => emit(tid, { status: 'failed', note: e.message })); };
      const offer = await c.pc.createOffer(); await c.pc.setLocalDescription(offer);
      send(c.peer, 'offer', { tid, sdp: c.pc.localDescription });
    } else if (s.kind === 'offer') {                  // I am the receiver
      const c = conns.get(tid) || open(tid, s.from);
      c.pc.ondatachannel = (e) => { emit(tid, { status: 'receiving' }); receive(c, tid, e.channel); };
      await c.pc.setRemoteDescription(p.sdp); c.ready = true;
      await Promise.all(c.queue.splice(0).map((x) => c.pc.addIceCandidate(x).catch(() => {})));
      const ans = await c.pc.createAnswer(); await c.pc.setLocalDescription(ans);
      send(s.from, 'answer', { tid, sdp: c.pc.localDescription });
    } else if (s.kind === 'answer') {
      const c = conns.get(tid); if (c) { await c.pc.setRemoteDescription(p.sdp); c.ready = true; await Promise.all(c.queue.splice(0).map((x) => c.pc.addIceCandidate(x).catch(() => {}))); }
    } else if (s.kind === 'ice') {
      const c = conns.get(tid); if (!c) return;
      if (c.ready) c.pc.addIceCandidate(p.c).catch(() => {}); else c.queue.push(p.c);
    } else if (s.kind === 'decline') { emit(tid, { status: 'declined' }); close(tid); } else if (s.kind === 'cancel') { emit(tid, { status: 'cancelled' }); close(tid); }
  }

  return {
    handle,
    /** Ask a nearby device if it wants these files. */
    async offerFiles(peerId, files) {
      const tid = newTid(); const c = open(tid, peerId); c.files = files;
      await send(peerId, 'request', { tid, files: files.map((f) => ({ name: f.name, size: f.size })) });
      return tid;
    },
    accept(tid, peerId) { open(tid, peerId); send(peerId, 'accept', { tid }); emit(tid, { status: 'connecting' }); },
    decline(tid, peerId) { send(peerId, 'decline', { tid }); },
    cancel(tid) { const c = conns.get(tid); if (c) send(c.peer, 'cancel', { tid }); close(tid); },
    closeAll() { [...conns.keys()].forEach(close); },
  };
}
