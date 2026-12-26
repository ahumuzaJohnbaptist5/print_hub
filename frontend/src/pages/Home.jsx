import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, LinkButton, Segmented } from '../components/ui';
import { useTitle } from '../lib/hooks';
import { useQuote } from '../lib/quote';
import { ugx } from '../lib/format';
import { useAuth, useConfig } from '../lib/store';

function Estimator() {
  const [pages, setPages] = useState(12);
  const [color, setColor] = useState(false);
  const [duplex, setDuplex] = useState(true);
  const [binding, setBinding] = useState('none');
  const { quote, error: quoteError } = useQuote({ page_count: pages, is_color: color, is_double_sided: duplex, binding, copies: 1 });
  return (
    <section className="estimator" aria-label="Price estimator">
      <span className="reg tl"><i /></span><span className="reg tr"><i /></span><span className="reg bl"><i /></span><span className="reg br"><i /></span>
      <h2 style={{ marginBottom: '.25rem' }}>What will it cost?</h2>
      <p className="muted small">Move the slider. The price is calculated by our server, the same way it is when you order.</p>
      <div className="field">
        <label htmlFor="pg">Pages: <strong>{pages}</strong></label>
        <input id="pg" type="range" min="1" max="200" value={pages} onChange={(e) => setPages(+e.target.value)} />
      </div>
      <div className="row" style={{ marginBottom: '1rem' }}>
        <Segmented label="Ink" value={color ? 'c' : 'bw'} onChange={(v) => setColor(v === 'c')} options={[{ value: 'bw', label: 'Black and white' }, { value: 'c', label: 'Colour' }]} />
        <Segmented label="Binding" value={binding} onChange={setBinding} options={[{ value: 'none', label: 'No binding' }, { value: 'spiral', label: 'Spiral' }]} />
      </div>
      <Check checked={duplex} onChange={setDuplex}>Print on both sides</Check>
      <div style={{ marginTop: '1.25rem' }}>
        <div className="estimate-total" aria-live="polite">{quote ? ugx(quote.total).replace('UGX ', '') : quoteError ? '--' : '...'}<small>UGX</small></div>
        {quoteError && !quote && <p className="muted small" style={{ marginTop: '.4rem' }}>Could not load the price. <button type="button" className="btn ghost sm" onClick={() => window.location.reload()}>Try again</button></p>}
        <div className="inkbar" aria-hidden="true"><i /><i /><i /><i /></div>
        {quote && <p className="muted small" style={{ marginTop: '.6rem' }}>{quote.effective_pages} sheet side{quote.effective_pages === 1 ? '' : 's'} at {ugx(quote.price_per_unit)}{quote.binding_cost ? ` plus ${ugx(quote.binding_cost)} binding` : ''}.</p>}
      </div>
    </section>
  );
}

export default function Home() {
  useTitle('');
  const { user } = useAuth();
  const { config } = useConfig();
  const p = config?.pricing;
  return (
    <>
      <div className="wrap hero">
        <div className="stack">
          <h1>Print from your phone. Collect on campus.</h1>
          <p className="lead">Upload your document, pay with MTN or Airtel Money, and pick it up at the station nearest your lecture hall. No queues, no USB sticks.</p>
          <div className="row">
            <LinkButton to={user ? '/upload' : '/auth/register'} variant="primary" size="lg">{user ? 'Start a print job' : 'Create a free account'}</LinkButton>
            <LinkButton to="/share" variant="ghost" size="lg">Send a file nearby</LinkButton>
            <LinkButton to="/track" variant="ghost" size="lg">Track an order</LinkButton>
          </div>
          {config?.stats?.total_orders > 0 && <p className="muted small">{config.stats.total_orders.toLocaleString()} orders printed across {config.stats.total_stations} stations.</p>}
        </div>
        <Estimator />
      </div>

      <section className="wrap" style={{ paddingBlock: '1rem' }}>
        <Link to="/share" className="share-banner">
          <span className="share-ico" aria-hidden="true">&#8644;</span>
          <span><strong>Nearby share</strong><span className="muted"> Send photos and files to a phone next to you. Free, private, no account needed.</span></span>
          <span className="btn primary sm">Open</span>
        </Link>
      </section>

      <section className="wrap page" style={{ paddingBlock: '2rem' }}>
        <h2>From upload to pickup in four steps</h2>
        <ol className="steps">
          <li><h3>Upload</h3><p className="muted">PDF, Word, PowerPoint, text or images up to 10 MB. We count the pages for you.</p></li>
          <li><h3>Pay with mobile money</h3><p className="muted">Send the amount to our MTN or Airtel merchant number, then paste the transaction message.</p></li>
          <li><h3>We print</h3><p className="muted">An agent at your station confirms payment and prints. You get a notification at each stage.</p></li>
          <li><h3>Collect</h3><p className="muted">Show your order number at the station. Or choose delivery to your hostel.</p></li>
        </ol>
      </section>

      <section className="wrap page" style={{ paddingBlock: '2rem' }}>
        <div className="grid cols-2" style={{ gap: '2.5rem' }}>
          <div>
            <h2>Simple prices</h2>
            <div className="price-list">
              {p && <>
                <div><span>Black and white page</span><b>{ugx(p.base_bw)}</b></div>
                <div><span>Colour page</span><b>{ugx(p.base_bw + p.color_surcharge)}</b></div>
                <div><span>Both sides of one sheet</span><b>Pay for half the pages</b></div>
                <div><span>Spiral binding</span><b>{ugx(p.spiral_binding)}</b></div>
                <div><span>Passport photo, per copy (min. {p.min_passport_copies})</span><b>{ugx(p.passport_photo)}</b></div>
                <div><span>Scanned document, per page</span><b>{ugx(p.scanned_doc)}</b></div>
              </>}
            </div>
          </div>
          <div>
            <h2>Pickup stations</h2>
            <div className="price-list">
              {(config?.stations || []).map((s) => <div key={s.id}><span><strong>{s.name}</strong><br /><span className="muted small">{s.location_description}</span></span></div>)}
            </div>
            <p className="muted small" style={{ marginTop: '1rem' }}>Need a report, CV or proposal written and formatted? <Link to="/documents/new">Ask our document team</Link>.</p>
          </div>
        </div>
      </section>
    </>
  );
}
