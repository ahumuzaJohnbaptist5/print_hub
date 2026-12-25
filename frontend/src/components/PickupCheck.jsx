import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Field, Modal } from './ui';
import { api } from '../lib/api';
import { ugx } from '../lib/format';
import { useToast } from '../lib/store';

/** Agent tool: check a client's pickup code (typed or scanned from their QR) and hand the order over. */
export default function PickupCheck({ onClose, onDone }) {
  const toast = useToast();
  const [mode, setMode] = useState('type');
  const [orderId, setOrderId] = useState('');
  const [code, setCode] = useState('');
  const [payload, setPayload] = useState(null); // { qr } or { order_id, code }
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const canScan = typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

  const check = async (body, collect = false) => {
    setBusy(true); setError('');
    try {
      const r = await api.post('/staff/orders/verify-pickup/', { ...body, collect });
      setResult(r); setPayload(body);
      if (r.collected) { toast.success(r.detail); onDone && onDone(); }
    } catch (e) { setResult(null); setError(e.message); } finally { setBusy(false); }
  };
  const reset = () => { setResult(null); setPayload(null); setError(''); setCode(''); setOrderId(''); setMode('type'); };

  return (
    <Modal title="Check pickup code" onClose={onClose}>
      {!result && (<>
        <div className="seg" role="group" aria-label="How to enter the code" style={{ marginBottom: '1rem' }}>
          <button type="button" aria-pressed={mode === 'type'} onClick={() => setMode('type')}>Type code</button>
          {canScan && <button type="button" aria-pressed={mode === 'scan'} onClick={() => setMode('scan')}>Scan QR</button>}
        </div>
        {mode === 'type' ? (
          <form onSubmit={(e) => { e.preventDefault(); check({ order_id: Number(orderId), code: code.trim() }); }}>
            <Field label="Order number"><input inputMode="numeric" value={orderId} onChange={(e) => setOrderId(e.target.value.replace(/\D/g, ''))} required autoFocus /></Field>
            <Field label="Pickup code" hint="Six letters and numbers, shown on the client's order page."><input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={6} minLength={6} required autoCapitalize="characters" autoComplete="off" style={{ letterSpacing: '.3em', fontWeight: 700 }} /></Field>
            <Button variant="primary" type="submit" loading={busy}>Check</Button>
          </form>
        ) : <Scanner onCode={(qr) => check({ qr })} />}
        {error && <div className="alert error" role="alert" style={{ marginTop: '1rem' }}>{error}</div>}
      </>)}
      {result && (
        <div className="stack">
          <div className={`alert ${result.can_collect || result.collected ? 'ok' : 'info'}`}>{result.detail}</div>
          <div className="panel flat">
            <div className="row between"><strong>Order #{result.order.id}</strong><Badge status={result.order.status}>{result.order.status_display}</Badge></div>
            <div>{result.order.file_name}</div>
            <div className="muted small">{result.order.order_type_display}, {result.order.copies}x, {result.order.delivery_type_display}, {ugx(result.order.total_price)}</div>
            {result.order.client && <div className="muted small">For {result.order.client.full_name} {result.order.client.phone_number}</div>}
          </div>
          <div className="row end">
            <Button variant="ghost" onClick={reset}>Check another</Button>
            {result.can_collect && <Button variant="primary" loading={busy} onClick={() => check(payload, true)}>Hand over</Button>}
            {!result.can_collect && <Button variant="primary" onClick={onClose}>Done</Button>}
          </div>
        </div>
      )}
    </Modal>
  );
}

function Scanner({ onCode }) {
  const video = useRef(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let stream; let stop = false; let timer;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stop) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.current.srcObject = stream; await video.current.play();
        const det = new window.BarcodeDetector({ formats: ['qr_code'] });
        const tick = async () => {
          if (stop) return;
          try { const found = await det.detect(video.current); const hit = found.find((f) => /^PH1:\d+:[A-Z0-9]{6}$/.test(f.rawValue)); if (hit) { stop = true; onCode(hit.rawValue); return; } } catch { /* keep trying */ }
          timer = setTimeout(tick, 300);
        };
        tick();
      } catch { setErr('Could not open the camera. Type the code instead.'); }
    })();
    return () => { stop = true; clearTimeout(timer); if (stream) stream.getTracks().forEach((t) => t.stop()); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return err ? <div className="alert error">{err}</div> : <div className="camera"><video ref={video} playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} /></div>;
}
