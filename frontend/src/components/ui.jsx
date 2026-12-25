import { cloneElement, isValidElement, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { dateTime, ugx } from '../lib/format';

export function Logo({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="12" fill="currentColor" />
      <rect x="14" y="14" width="36" height="9" fill="none" stroke="var(--paper)" strokeWidth="3" />
      <rect x="10" y="23" width="44" height="22" rx="3" fill="var(--paper)" />
      <rect x="18" y="37" width="28" height="14" fill="var(--sheet)" stroke="currentColor" strokeWidth="3" />
      <circle cx="46" cy="30" r="2.5" fill="#d6006f" />
      <rect x="21" y="41" width="9" height="2.6" fill="#0a79c0" />
      <rect x="21" y="45.5" width="16" height="2.6" fill="currentColor" />
    </svg>
  );
}

export function Spinner() { return <span className="spinner" role="status" aria-label="Loading" />; }
export function Loading({ label }) { return <div className="center"><div className="stack" style={{ textAlign: 'center' }}><Spinner />{label && <div className="muted">{label}</div>}</div></div>; }

export function Button({ loading, children, className = '', variant = '', size = '', as: As = 'button', ...rest }) {
  const cls = ['btn', variant, size, loading ? 'is-loading' : '', className].filter(Boolean).join(' ');
  return <As className={cls} disabled={loading || rest.disabled} {...rest}>{loading && <Spinner />}{children}</As>;
}
export const LinkButton = ({ to, children, variant = '', size = '', className = '', ...rest }) => (
  <Link to={to} className={['btn', variant, size, className].filter(Boolean).join(' ')} {...rest}>{children}</Link>
);

export function Field({ label, hint, error, children, htmlFor }) {
  const auto = useId();
  const id = htmlFor || auto;
  const control = isValidElement(children) && typeof children.type === 'string'
    ? cloneElement(children, { id: children.props.id || id, 'aria-invalid': error ? true : undefined })
    : children;
  return (
    <div className="field">
      {label && <label htmlFor={id}>{label}</label>}
      {control}
      {hint && !error && <span className="hint">{hint}</span>}
      {error && <span className="error" role="alert">{error}</span>}
    </div>
  );
}

export function Segmented({ value, onChange, options, fill, label }) {
  return (
    <div className={`seg ${fill ? 'fill' : ''}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={o.value} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Chips({ value, onChange, options }) {
  return (
    <div className="chips">
      {options.map((o) => <button type="button" key={o.value} className="chip" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

export function Check({ checked, onChange, children }) {
  return <label className="check"><input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>;
}

export function Badge({ status, children, kind }) {
  return <span className={`badge ${kind || status}`}>{children || status}</span>;
}

export function Empty({ title, children, action }) {
  return <div className="empty"><h3>{title}</h3>{children && <p style={{ marginInline: 'auto' }}>{children}</p>}{action}</div>;
}

export function ErrorBox({ error, retry }) {
  if (!error) return null;
  return (
    <div className="alert error" role="alert">
      {error.message || 'Something went wrong.'}
      {retry && <> <button className="btn sm ghost" onClick={retry} style={{ marginLeft: '.5rem' }}>Try again</button></>}
    </div>
  );
}

export function Stat({ value, label, tone = '' }) {
  return <div className={`stat ${tone}`}><div className="v">{value}</div><div className="l">{label}</div></div>;
}

export function Pager({ data, page, onPage, size = 20 }) {
  if (!data || (!data.next && !data.previous)) return null;
  const pages = Math.max(1, Math.ceil(data.count / size));
  return (
    <div className="pager no-print">
      <Button size="sm" variant="ghost" disabled={!data.previous} onClick={() => onPage(page - 1)}>Previous</Button>
      <span className="muted small">Page {page} of {pages}</span>
      <Button size="sm" variant="ghost" disabled={!data.next} onClick={() => onPage(page + 1)}>Next</Button>
    </div>
  );
}

export function Modal({ title, onClose, children, footer }) {
  const ref = useRef(null);
  useEffect(() => {
    const prev = document.activeElement;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    ref.current && ref.current.focus();
    return () => { document.removeEventListener('keydown', onKey); prev && prev.focus && prev.focus(); };
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <h2>{title}</h2>
        {children}
        {footer && <div className="row end">{footer}</div>}
      </div>
    </div>
  );
}

/** Ask for a reason / confirmation before a destructive action. */
export function PromptModal({ title, message, label, required, confirmText = 'Confirm', danger, onConfirm, onClose, multiline = true, type = 'text' }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (label && required && !String(value).trim()) return;
    setBusy(true);
    try { await onConfirm(value); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={label && required && !String(value).trim()} onClick={submit}>{confirmText}</Button>
    </>}>
      {message && <p className="muted">{message}</p>}
      {label && (
        <Field label={label}>
          {multiline ? <textarea value={value} onChange={(e) => setValue(e.target.value)} autoFocus /> : <input type={type} value={value} onChange={(e) => setValue(e.target.value)} autoFocus />}
        </Field>
      )}
    </Modal>
  );
}

/** The press colour-control strip: one ink bar per production stage. */
export function Strip({ timeline, cancelled }) {
  if (!timeline) return null;
  return (
    <div className={`strip ${cancelled ? 'cancelled' : ''}`} role="list" aria-label="Order progress">
      {timeline.steps.map((s) => (
        <div key={s.key} role="listitem" className={`step ${s.state === 'completed' ? 'done' : s.state}`} aria-current={s.state === 'current' ? 'step' : undefined}>
          <div className="bar" />
          <div className="name">{s.label}</div>
          <div className="when">{s.timestamp ? dateTime(s.timestamp) : ''}</div>
        </div>
      ))}
    </div>
  );
}

export function OrderTicket({ order, to, children }) {
  const kind = order.order_type === 'passport' ? 'Passport photos' : order.order_type === 'scanned' ? 'Scanned document' : `${order.page_count} page${order.page_count === 1 ? '' : 's'}`;
  const bits = [kind, order.is_color ? 'colour' : 'black & white', order.copies > 1 ? `${order.copies} copies` : null, order.station?.name].filter(Boolean);
  return (
    <article className="ticket">
      <div className="ticket-main">
        <div className="row between" style={{ marginBottom: '.35rem' }}>
          <Badge status={order.status}>{order.status_display}</Badge>
          {order.is_overdue && <Badge kind="overdue">Overdue</Badge>}
        </div>
        <h3>{order.file_name}</h3>
        <div className="muted small">{bits.join(', ')}</div>
        <div className="faint small">{dateTime(order.created_at)}</div>
        {children && <div className="actions" style={{ marginTop: '.6rem' }}>{children}</div>}
      </div>
      <div className="ticket-stub">
        <span className="faint small">Order</span>
        <span className="no">{order.id}</span>
        <span className="price">{ugx(order.total_price)}</span>
      </div>
      {to && <Link to={to} className="cover" aria-label={`Open order ${order.id}`} />}
    </article>
  );
}

export function Skeleton({ h = '5rem', n = 1 }) {
  return <div className="stack">{Array.from({ length: n }).map((_, i) => <div key={i} className="skeleton" style={{ height: h }} />)}</div>;
}

export function Tabs({ tabs, value, onChange }) {
  return <div className="seg" role="tablist">{tabs.map((t) => <button key={t.value} role="tab" aria-selected={value === t.value} aria-pressed={value === t.value} onClick={() => onChange(t.value)}>{t.label}</button>)}</div>;
}

export const PageHead = ({ title, children, sub }) => (
  <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{children && <div className="row">{children}</div>}</div>
);
