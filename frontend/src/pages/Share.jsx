import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Empty, ErrorBox, Field, PageHead } from '../components/ui';
import { api } from '../lib/api';
import { MAX_TOTAL, createEngine, fmtSize, rtcSupported } from '../lib/drop';
import { useTitle } from '../lib/hooks';
import { useAuth, useToast } from '../lib/store';

const LABEL = { requesting: 'Waiting for them to accept', connecting: 'Connecting', sending: 'Sending', receiving: 'Receiving', done: 'Done', failed: 'Failed', declined: 'They declined', cancelled: 'Cancelled' };

export default function Share() {
  useTitle('Nearby share');
  const { user } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(() => { try { return localStorage.getItem('ph_dropname') || ''; } catch { return ''; } });
  const [room, setRoom] = useState('');
  const [roomInput, setRoomInput] = useState('');
  const [peers, setPeers] = useState([]);
  const [incoming, setIncoming] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [error, setError] = useState('');
  const session = useRef(null);
  const engine = useRef(null);
  const peersRef = useRef([]);
  const pickFor = useRef(null);
  const fileInput = useRef(null);
  const nameRef = useRef(name);
  const roomRef = useRef('');
  nameRef.current = name; roomRef.current = room;

  const patch = useCallback((tid, p) => setTransfers((cur) => cur.map((t) => (t.tid === tid ? { ...t, ...p } : t))), []);
  const peerName = (id) => peersRef.current.find((p) => p.id === id)?.name || 'Another device';

  const join = useCallback(async () => {
    const r = await api.post('/drop/join/', { id: session.current?.id, secret: session.current?.secret, name: nameRef.current || undefined, room: roomRef.current || undefined });
    const fresh = !session.current || session.current.id !== r.id;
    session.current = r;
    if (fresh) {
      engine.current?.closeAll();
      engine.current = createEngine({
        session: r,
        emit: patch,
        onFile: (tid, file) => setTransfers((cur) => cur.map((t) => (t.tid === tid ? { ...t, files: [...(t.files || []), { name: file.name, size: file.size, url: URL.createObjectURL(file), file }] } : t))),
      });
    }
    if (!nameRef.current) setName(r.name);
    return r;
  }, [patch]);

  useEffect(() => {
    if (!rtcSupported()) { setError('This browser cannot share files directly. Try the latest Chrome or Safari.'); return undefined; }
    let alive = true; let timer;
    const loop = async () => {
      if (!alive) return;
      try {
        if (!session.current) await join();
        const d = await api.get('/drop/poll/', { id: session.current.id, secret: session.current.secret });
        setError(''); setPeers(d.peers); peersRef.current = d.peers;
        for (const s of d.signals) {
          if (s.kind === 'request') {
            let p = {}; try { p = JSON.parse(s.payload); } catch { /* ignore */ }
            const total = (p.files || []).reduce((n, f) => n + (f.size || 0), 0);
            if (total > MAX_TOTAL) engine.current.decline(p.tid, s.from);
            else setIncoming((cur) => [...cur, { tid: p.tid, from: s.from, fromName: peerName(s.from), files: p.files || [], total }]);
          } else engine.current.handle(s);
        }
      } catch (e) {
        if (e.status === 410) session.current = null; else setError(e.message);
      }
      timer = setTimeout(loop, 1500);
    };
    loop();
    return () => { alive = false; clearTimeout(timer); engine.current?.closeAll(); if (session.current) api.post('/drop/leave/', { id: session.current.id, secret: session.current.secret }).catch(() => {}); session.current = null; };
  }, [join]);   // eslint-disable-line react-hooks/exhaustive-deps

  const saveName = async () => {
    try { localStorage.setItem('ph_dropname', name); } catch { /* ignore */ }
    try { await join(); toast.success('Name saved.'); } catch (e) { toast.error(e.message); }
  };
  const joinRoom = async (code) => {
    roomRef.current = code; setRoom(code);
    try { await join(); setPeers([]); toast.success(code ? `Joined room ${code}. Ask your friend to enter the same code.` : 'Back to your Wi-Fi network.'); } catch (e) { toast.error(e.message); }
  };
  const makeCode = () => { const c = String(Math.floor(1000 + Math.random() * 9000)); setRoomInput(c); joinRoom(c); };

  const choose = (peer) => { pickFor.current = peer; fileInput.current.value = ''; fileInput.current.click(); };
  const onPicked = async (e) => {
    const files = [...e.target.files]; const peer = pickFor.current;
    if (!files.length || !peer) return;
    if (files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL) { toast.error('Please send less than 500 MB at a time.'); return; }
    try {
      const tid = await engine.current.offerFiles(peer.id, files);
      setTransfers((cur) => [{ tid, dir: 'out', peerName: peer.name, names: files.map((f) => f.name), total: files.reduce((n, f) => n + f.size, 0), status: 'requesting', progress: 0 }, ...cur]);
    } catch (err) { toast.error(err.message); }
  };
  const accept = (r) => {
    setIncoming((cur) => cur.filter((x) => x.tid !== r.tid));
    setTransfers((cur) => [{ tid: r.tid, dir: 'in', peerName: r.fromName, names: r.files.map((f) => f.name), total: r.total, status: 'connecting', progress: 0, files: [] }, ...cur]);
    engine.current.accept(r.tid, r.from);
  };
  const decline = (r) => { setIncoming((cur) => cur.filter((x) => x.tid !== r.tid)); engine.current.decline(r.tid, r.from); };

  return (
    <div className="wrap-narrow page stack-lg">
      <PageHead title="Nearby share" sub="Send files straight to a phone or laptop next to you. No account needed. Nothing is uploaded to PrintHub." />
      <ErrorBox error={error} />
      <input ref={fileInput} type="file" multiple hidden onChange={onPicked} />

      <section className="panel stack">
        <Field label="Your device name" hint={room ? `Room ${room}` : 'Devices on the same Wi-Fi find each other automatically.'}>
          <div className="row"><input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={saveName} placeholder={user ? user.username : 'Guest'} /></div>
        </Field>
      </section>

      {incoming.map((r) => (
        <section key={r.tid} className="panel stack" role="alert">
          <strong>{r.fromName} wants to send you {r.files.length === 1 ? r.files[0].name : `${r.files.length} files`}</strong>
          <span className="muted small">{fmtSize(r.total)}. Only accept files from people you know.</span>
          <div className="row"><Button variant="primary" onClick={() => accept(r)}>Accept</Button><Button variant="ghost" onClick={() => decline(r)}>Decline</Button></div>
        </section>
      ))}

      <section className="stack">
        <h2>Devices near you</h2>
        {peers.length === 0 ? <Empty title="No one nearby yet">Open Nearby share on the other device, signed in, on the same Wi-Fi. Or use a room code below.</Empty> : (
          <div className="drop-grid">{peers.map((p) => (
            <button key={p.id} className="drop-peer" onClick={() => choose(p)}><span className="avatar" aria-hidden="true">{p.name.slice(0, 1).toUpperCase()}</span><strong>{p.name}</strong><span className="muted small">Tap to send files</span></button>
          ))}</div>)}
      </section>

      <section className="panel stack">
        <h2>Not on the same Wi-Fi?</h2>
        <p className="muted" style={{ margin: 0 }}>Both devices enter the same code to meet. Direct connections may fail on some mobile networks.</p>
        <div className="row">
          <input style={{ maxWidth: '9rem' }} inputMode="numeric" maxLength={8} placeholder="Code" value={roomInput} onChange={(e) => setRoomInput(e.target.value)} aria-label="Room code" />
          <Button variant="ghost" onClick={() => joinRoom(roomInput.trim())} disabled={!roomInput.trim()}>Join room</Button>
          <Button variant="ghost" onClick={makeCode}>New code</Button>
          {room && <Button variant="ghost" onClick={() => { setRoomInput(''); joinRoom(''); }}>Leave room</Button>}
        </div>
      </section>

      {transfers.length > 0 && (
        <section className="stack">
          <h2>Transfers</h2>
          {transfers.map((t) => (
            <div key={t.tid} className="panel stack">
              <div className="row between"><strong>{t.dir === 'out' ? 'To' : 'From'} {t.peerName}</strong><span className="muted small">{LABEL[t.status] || t.status}</span></div>
              <div className="muted small" style={{ overflowWrap: 'anywhere' }}>{t.names.join(', ')} ({fmtSize(t.total)})</div>
              {['sending', 'receiving', 'connecting'].includes(t.status) && <progress max="1" value={t.progress || 0} style={{ width: '100%' }} />}
              {t.note && <div className="small" style={{ color: 'var(--danger)' }}>{t.note}</div>}
              {t.files?.map((f, i) => <a key={i} className="btn ghost sm" href={f.url} download={f.name}>Save {f.name}</a>)}
              {['requesting', 'connecting', 'sending'].includes(t.status) && t.dir === 'out' && <div><Button size="sm" variant="ghost" onClick={() => { engine.current.cancel(t.tid); patch(t.tid, { status: 'cancelled' }); }}>Cancel</Button></div>}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
