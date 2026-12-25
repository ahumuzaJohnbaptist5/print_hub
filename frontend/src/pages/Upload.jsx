import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Camera, { enhanceScan } from '../components/Camera';
import { Button, Check, Chips, Field, PageHead, PromptModal, Segmented } from '../components/ui';
import { api } from '../lib/api';
import { fileSize, ugx } from '../lib/format';
import { useFetch, useTitle } from '../lib/hooks';
import { deletePreset, loadLast, loadPresets, savePreset, saveLast } from '../lib/presets';
import { useQuote } from '../lib/quote';
import { useAuth, useConfig, useToast } from '../lib/store';
import { useT } from '../lib/i18n';
import { canQueue, enqueue } from '../lib/offlineQueue';

const MAX = 10 * 1024 * 1024;

export default function Upload() {
  useTitle('New print job');
  const { config } = useConfig();
  const toast = useToast();
  const { user } = useAuth();
  const { t } = useT();
  const wait = useFetch('/orders/wait-estimate/');
  const nav = useNavigate();
  const input = useRef(null);

  const [mode, setMode] = useState('document');           // document | passport | scanned
  const [files, setFiles] = useState([]);                  // [{file, pages, status, error}]
  const [capture, setCapture] = useState(null);            // data URL for passport / scan
  const [pages, setPages] = useState(1);
  const [pagesTouched, setPagesTouched] = useState(false);
  const [copies, setCopies] = useState(1);
  const [color, setColor] = useState(false);
  const [duplex, setDuplex] = useState(false);
  const [binding, setBinding] = useState('none');
  const [paperSize, setPaperSize] = useState('A4');
  const [station, setStation] = useState('');
  const [delivery, setDelivery] = useState('pickup');
  const [zone, setZone] = useState('');
  const [notes, setNotes] = useState('');
  const [code, setCode] = useState('');
  const [useBonus, setUseBonus] = useState(false);
  const [bonus, setBonus] = useState(0);
  const [loyalty, setLoyalty] = useState(0);
  const [useLoyalty, setUseLoyalty] = useState(false);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [presets, setPresets] = useState(loadPresets);
  const [naming, setNaming] = useState(false);

  useEffect(() => { api.get('/dashboard/').then((d) => { setBonus(d.referral_balance || 0); setLoyalty(d.loyalty?.available || 0); }).catch(() => {}); }, []);
  useEffect(() => {
    if (!config) return;
    const last = loadLast();
    if (config.stations.length === 1) setStation(String(config.stations[0].id));
    else if (last.station && config.stations.some((s) => String(s.id) === String(last.station))) setStation(String(last.station));
    if (last.delivery === 'delivery' && config.delivery_zones.some((z) => String(z.id) === String(last.zone))) { setDelivery('delivery'); setZone(String(last.zone)); }
  }, [config]);

  // switching mode resets what makes no sense for the new mode
  useEffect(() => {
    setCapture(null);
    if (mode === 'passport') { setPaperSize('4x6'); setCopies((c) => Math.max(6, c)); setFiles([]); }
    else if (mode === 'scanned') { setPaperSize('A4'); setFiles([]); }
    else { setPaperSize('A4'); }
  }, [mode]);

  const detected = useMemo(() => files.reduce((s, f) => s + (f.pages || 1), 0), [files]);
  useEffect(() => { if (mode === 'document' && !pagesTouched) setPages(Math.max(1, detected)); }, [detected, mode, pagesTouched]);

  const hasInput = mode === 'document' ? files.length > 0 : !!capture || files.length > 0;
  const fileCount = mode === 'document' ? Math.max(1, files.length) : 1;
  const opts = {
    order_type: mode, page_count: mode === 'document' ? pages : mode === 'passport' ? copies : pages, copies,
    is_color: color, is_double_sided: duplex, binding, paper_size: paperSize,
    delivery_type: delivery, delivery_zone: delivery === 'delivery' ? zone || null : null,
    file_count: fileCount, discount_code: code.trim(), use_referral_bonus: useBonus,
  };
  const { quote, error: quoteError } = useQuote(opts);

  const addFiles = async (list) => {
    const incoming = Array.from(list);
    const next = [];
    for (const f of incoming) {
      const ext = '.' + f.name.split('.').pop().toLowerCase();
      if (!config.allowed_extensions.includes(ext)) { toast.error(`${f.name}: file type not supported.`); continue; }
      if (f.size > MAX) { toast.error(`${f.name} is larger than 10 MB.`); continue; }
      next.push({ file: f, pages: 1, status: 'checking' });
    }
    if (!next.length) return;
    setFiles((cur) => [...cur, ...next].slice(0, 20));
    for (const item of next) {
      try {
        const form = new FormData(); form.append('file', item.file);
        const r = await api.upload('/orders/analyze-file/', form);
        setFiles((cur) => cur.map((x) => (x === item ? Object.assign(item, { pages: r.pages, status: 'ok', warnings: r.warnings || [] }) : x)).slice());
      } catch (e) {
        const off = e.status === 0;   // offline: keep the file, count pages by hand
        setFiles((cur) => cur.map((x) => (x === item ? Object.assign(item, off ? { status: 'ok', pages: 1, warnings: ['You are offline, so pages were not counted. Check the total pages below.'] } : { status: 'error', error: e.message }) : x)).slice());
      }
    }
  };

  const [codeMsg, setCodeMsg] = useState(null);
  useEffect(() => { setCodeMsg(null); }, [code]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!hasInput) { setError(mode === 'document' ? 'Choose at least one file.' : 'Capture or choose a photo first.'); return; }
    if (delivery === 'delivery' && !zone) { setError('Choose a delivery zone.'); return; }
    if (files.some((f) => f.status === 'error')) { setError('Remove the files that could not be read.'); return; }
    const fd = new FormData();
    if (mode === 'document' || (mode !== 'document' && files.length)) files.forEach((f) => fd.append('files', f.file));
    if (mode === 'passport' && capture) fd.append('passport_data', capture);
    if (mode === 'scanned' && capture) fd.append('scanner_data', capture);
    Object.entries({
      order_type: mode, page_count: opts.page_count, copies, is_color: color, is_double_sided: duplex, binding,
      paper_size: paperSize, station, delivery_type: delivery, delivery_zone: zone, notes, discount_code: code.trim(),
      use_referral_bonus: useBonus, use_loyalty_reward: useLoyalty,
    }).forEach(([k, v]) => { if (v !== '' && v != null) fd.append(k, v); });
    setBusy(true);
    try {
      const r = await api.upload('/orders/', fd);
      saveLast({ station, delivery, zone });
      toast.success(r.count === 1 ? `Order ${r.orders[0].id} created. Pay to start printing.` : `${r.count} orders created. Pay for each to start printing.`);
      nav(r.count === 1 ? `/orders/${r.orders[0].id}` : '/orders');
    } catch (err) {
      if (err.status === 0 && canQueue()) {
        try {
          await enqueue(user.id, files[0]?.file.name || 'Print job', fd);
          window.dispatchEvent(new Event('ph:queue-changed'));
          toast.info('No connection. Your print job is saved on this phone and will be sent when you are back online.');
          saveLast({ station, delivery, zone });
          nav('/dashboard');
          return;
        } catch { /* storage full or blocked: fall through to the normal error */ }
      }
      setError(err.message); window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally { setBusy(false); }
  };

  const applyPreset = (p) => {
    setCopies(mode === 'passport' ? Math.max(config.pricing.min_passport_copies, p.copies) : p.copies);
    setColor(!!p.color); setDuplex(!!p.duplex); setBinding(p.binding || 'none');
    if (p.station && config.stations.some((s) => String(s.id) === String(p.station))) setStation(String(p.station));
    if (p.delivery === 'delivery' && config.delivery_zones.some((z) => String(z.id) === String(p.zone))) { setDelivery('delivery'); setZone(String(p.zone)); } else setDelivery('pickup');
    toast.success(`Applied "${p.name}".`);
  };
  const keepPreset = (name) => {
    setPresets(savePreset({ name: name.trim().slice(0, 30), copies, color, duplex, binding, station, delivery, zone }));
    setNaming(false); toast.success('Settings saved. Find them above the options next time.');
  };

  if (!config) return null;
  const sizeOptions = mode === 'passport' ? config.choices.paper_sizes.filter((s) => s.value !== 'A4') : config.choices.paper_sizes.filter((s) => s.value === 'A4');

  return (
    <div className="wrap page">
      <PageHead title={t('up.title')} sub={t('up.sub')} />
      {wait.data && <p className="wait-hint small" style={{ margin: '0 0 1rem' }}>{wait.data.queue === 0 ? 'The printers are free right now.' : `${wait.data.queue} order${wait.data.queue === 1 ? '' : 's'} ahead. Expect about ${wait.data.wait_minutes} min before yours starts.`}{wait.data.quiet_hour ? ` Quietest time of day: around ${wait.data.quiet_hour}.` : ''}</p>}
      {naming && <PromptModal title="Save these settings" message="Copies, colour, sides, binding, station and delivery. Saved on this device only." label="Name" required multiline={false} confirmText="Save" onClose={() => setNaming(false)} onConfirm={keepPreset} />}
      <form className="split" onSubmit={submit}>
        <div className="stack-lg">
          {error && <div className="alert error" role="alert">{error}</div>}

          <section className="panel stack">
            <Segmented label="Job type" value={mode} onChange={setMode} options={[{ value: 'document', label: 'Documents' }, { value: 'passport', label: 'Passport photos' }, { value: 'scanned', label: 'Scan a page' }]} />

            {mode === 'document' && (
              <>
                <div className={`drop ${over ? 'over' : ''}`} role="button" tabIndex={0}
                  onClick={() => input.current.click()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') input.current.click(); }}
                  onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                  onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}>
                  <strong>Drop files here or tap to choose</strong>
                  <div className="muted small">PDF, Word, PowerPoint, text, JPG or PNG. Up to 10 MB each. Several files become separate orders.</div>
                  <input ref={input} type="file" multiple className="sr-only" accept={config.allowed_extensions.join(',')} onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
                </div>
                {files.map((f, i) => (
                  <div className="file-row" key={i}>
                    <div className="grow"><b>{f.file.name}</b><span className="muted small">{fileSize(f.file.size)}{f.status === 'ok' ? `, ${f.pages} page${f.pages === 1 ? '' : 's'} found` : f.status === 'checking' ? ', counting pages...' : ''}</span>{f.status === 'error' && <span className="small" style={{ color: 'var(--danger)', display: 'block' }}>{f.error}</span>}{f.warnings?.map((w, k) => <span key={k} className="small" style={{ color: '#7a6400', display: 'block' }}>Heads up: {w}</span>)}</div>
                    <Button size="sm" variant="ghost" type="button" onClick={() => setFiles((c) => c.filter((_, j) => j !== i))}>Remove</Button>
                  </div>
                ))}
                <Field label="Total pages" hint="We count PDFs, Word and PowerPoint files for you. Change this if the count is wrong.">
                  <input type="number" min="1" value={pages} onChange={(e) => { setPagesTouched(true); setPages(Math.max(1, +e.target.value || 1)); }} />
                </Field>
              </>
            )}

            {mode === 'passport' && (
              <>
                <p className="muted small">Face the camera against a plain light wall, eyes open, neutral expression. Keep your head inside the oval.</p>
                {capture ? (
                  <div className="stack"><div className="camera"><img src={capture} alt="Your passport photo" /></div><Button variant="ghost" type="button" onClick={() => setCapture(null)}>Retake</Button></div>
                ) : <Camera guide mirror facing="user" aspect={3 / 4} label="Take passport photo" onCapture={setCapture} />}
              </>
            )}

            {mode === 'scanned' && (
              <>
                <p className="muted small">Place the page flat on a dark surface in good light and fill the frame. We convert it to a clean high-contrast scan.</p>
                {capture ? (
                  <div className="stack"><div className="camera" style={{ aspectRatio: '3 / 4' }}><img src={capture} alt="Scanned page" /></div><Button variant="ghost" type="button" onClick={() => setCapture(null)}>Rescan</Button></div>
                ) : <Camera facing="environment" aspect={3 / 4} label="Scan page" process={(c) => enhanceScan(c).toDataURL('image/jpeg', 0.9)} onCapture={setCapture} />}
                <Field label="Pages in this scan"><input type="number" min="1" value={pages} onChange={(e) => setPages(Math.max(1, +e.target.value || 1))} /></Field>
              </>
            )}
          </section>

          <section className="panel stack">
            <div className="row between"><h2 style={{ margin: 0 }}>Print options</h2>{mode === 'document' && <Button size="sm" variant="ghost" type="button" onClick={() => setNaming(true)}>Save these settings</Button>}</div>
            {mode === 'document' && presets.length > 0 && (
              <div className="preset-row" role="group" aria-label="Your saved settings">
                {presets.map((p) => (
                  <span key={p.name} className="preset">
                    <button type="button" onClick={() => applyPreset(p)}>{p.name}<small>{p.copies}x, {p.color ? 'colour' : 'B&W'}{p.duplex ? ', 2-sided' : ''}</small></button>
                    <button type="button" className="x" aria-label={`Delete ${p.name}`} onClick={() => setPresets(deletePreset(p.name))}>&times;</button>
                  </span>
                ))}
              </div>
            )}
            <div className="grid cols-2">
              <Field label={mode === 'passport' ? 'Number of photos' : 'Copies of each'} hint={mode === 'passport' ? `Minimum ${config.pricing.min_passport_copies}.` : undefined}>
                <input type="number" min={mode === 'passport' ? config.pricing.min_passport_copies : 1} max="1000" value={copies} onChange={(e) => setCopies(Math.max(1, +e.target.value || 1))} />
              </Field>
              <Field label="Paper size"><select value={paperSize} onChange={(e) => setPaperSize(e.target.value)} disabled={mode !== 'passport'}>{sizeOptions.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></Field>
            </div>
            {mode !== 'passport' && (
              <>
                <div className="stack">
                  <span className="label">Ink</span>
                  <Segmented value={color ? 'c' : 'bw'} onChange={(v) => setColor(v === 'c')} options={[{ value: 'bw', label: `Black and white (${ugx(config.pricing.base_bw)})` }, { value: 'c', label: `Colour (${ugx(config.pricing.base_bw + config.pricing.color_surcharge)})` }]} />
                </div>
                {mode === 'document' && (
                  <>
                    <Check checked={duplex} onChange={setDuplex}>Print on both sides (pay for half the sheets)</Check>
                    <div className="stack"><span className="label">Binding</span><Chips value={binding} onChange={setBinding} options={config.choices.bindings.filter((b) => b.value !== 'staple' || true).map((b) => ({ value: b.value, label: b.value === 'spiral' ? `${b.label} (${ugx(config.pricing.spiral_binding)})` : b.label }))} /></div>
                  </>
                )}
              </>
            )}
            <Field label={t('up.notes')}><textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder="For example: pages 3 to 9 only, staple top left" /></Field>
          </section>

          <section className="panel stack">
            <h2>Pickup or delivery</h2>
            <Segmented value={delivery} onChange={setDelivery} options={config.choices.delivery_types} />
            <Field label="Print station" hint="The agent at this station prints and hands over your order.">
              <select value={station} onChange={(e) => setStation(e.target.value)} required>
                <option value="">Choose a station</option>
                {config.stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            {delivery === 'delivery' && (
              <Field label="Delivery zone">
                <select value={zone} onChange={(e) => setZone(e.target.value)} required>
                  <option value="">Choose a zone</option>
                  {config.delivery_zones.map((z) => <option key={z.id} value={z.id}>{z.name} (+{ugx(z.delivery_fee)})</option>)}
                </select>
              </Field>
            )}
          </section>
        </div>

        <aside className="panel sticky stack" aria-label="Order summary">
          <h2 style={{ margin: 0 }}>Your price</h2>
          {quote ? (
            <div>
              <div className="receipt-line"><span>{quote.effective_pages} {quote.unit_label}{quote.effective_pages === 1 ? '' : 's'} at {ugx(quote.price_per_unit)}</span><span>{ugx(quote.printing_cost)}</span></div>
              {quote.binding_cost > 0 && <div className="receipt-line"><span>Spiral binding</span><span>{ugx(quote.binding_cost)}</span></div>}
              {quote.delivery_fee > 0 && <div className="receipt-line"><span>Delivery</span><span>{ugx(quote.delivery_fee)}</span></div>}
              {quote.code_discount > 0 && <div className="receipt-line" style={{ color: 'var(--green)' }}><span>Code {quote.code}</span><span>-{ugx(quote.code_discount)}</span></div>}
              {quote.referral_discount > 0 && <div className="receipt-line" style={{ color: 'var(--green)' }}><span>Referral bonus</span><span>-{ugx(quote.referral_discount)}</span></div>}
              <div className="receipt-line total"><span>Total</span><span>{ugx(quote.total)}</span></div>
              {quote.file_count > 1 && <p className="muted small">Split across {quote.file_count} orders. Delivery is charged once.</p>}
              {quote.code && quote.code_error && <p className="small" style={{ color: 'var(--danger)' }}>{quote.code_error}</p>}
            </div>
          ) : <div className="skeleton" style={{ height: '8rem' }} />}
          {quoteError && <div className="alert error">{quoteError.message}</div>}
          <Field label={t('up.discount')}><input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Optional" autoComplete="off" /></Field>
          {loyalty > 0 && <Check checked={useLoyalty} onChange={setUseLoyalty}>Use my free print reward (up to UGX 3,000 off)</Check>}
          {bonus > 0 && <Check checked={useBonus} onChange={setUseBonus}>Use my referral bonus ({ugx(bonus)} available)</Check>}
          <Button variant="primary" size="lg" className="block" loading={busy} type="submit" disabled={!hasInput}>Place order</Button>
          <p className="muted small">You pay after placing the order, by MTN or Airtel Money.</p>
        </aside>
      </form>
    </div>
  );
}
