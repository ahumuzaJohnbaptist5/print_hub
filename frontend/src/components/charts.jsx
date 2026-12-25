import { useId, useRef, useState } from 'react';

/** Small hand-made charts: no library, readable on a phone, values always available as text. */

export const compact = (n) => {
  const v = Number(n) || 0; const a = Math.abs(v);
  if (a >= 1e9) return `${+(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${+(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${+(v / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`;
  return String(Math.round(v));
};

function niceMax(v) {
  if (v <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(v));
  const n = v / exp;
  const step = [1, 2, 2.5, 5, 10].find((s) => n <= s);
  return step * exp;
}

export function LineChart({ points, format = (v) => String(v), height = 220, label = 'Chart' }) {
  const id = useId();
  const box = useRef(null);
  const [hover, setHover] = useState(null);
  const W = 640, H = height, L = 46, R = 12, T = 12, B = 28;
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const x = (i) => L + (i * (W - L - R)) / Math.max(1, points.length - 1);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ');
  const area = `${line} L${x(points.length - 1)} ${H - B} L${x(0)} ${H - B} Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const every = Math.max(1, Math.ceil(points.length / 6));

  const move = (e) => {
    const r = box.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - L) / (W - L - R)) * (points.length - 1));
    setHover(Math.min(points.length - 1, Math.max(0, i)));
  };
  const hp = hover != null ? points[hover] : null;
  const total = points.reduce((s, p) => s + p.value, 0);

  return (
    <figure className="chart" ref={box} style={{ margin: 0, position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${id}t`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)} style={{ width: '100%', height: 'auto', touchAction: 'pan-y' }}>
        <title id={`${id}t`}>{`${label}. Total ${format(total)}.`}</title>
        <defs><linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--cyan)" stopOpacity=".28" /><stop offset="1" stopColor="var(--cyan)" stopOpacity="0" /></linearGradient></defs>
        {ticks.map((t) => (
          <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--rule)" strokeDasharray={t ? '3 4' : ''} />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--ink-3)">{compact(t)}</text></g>
        ))}
        {points.map((p, i) => (i % every === 0 ? <text key={p.label} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--ink-3)">{p.label}</text> : null))}
        <path d={area} fill={`url(#${id}g)`} />
        <path d={line} fill="none" stroke="var(--cyan)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {hp && <g><line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--ink-3)" strokeDasharray="2 3" /><circle cx={x(hover)} cy={y(hp.value)} r="5" fill="var(--sheet)" stroke="var(--cyan)" strokeWidth="3" /></g>}
      </svg>
      {hp && <div className="chart-tip" style={{ left: `${(x(hover) / W) * 100}%` }}><strong>{format(hp.value)}</strong><span>{hp.label}</span></div>}
    </figure>
  );
}

export function BarList({ rows, format = (v) => String(v), empty = 'Nothing to show yet.' }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="barlist">
      {rows.map((r) => (
        <li key={r.label}>
          <span className="bl-label" title={r.label}>{r.label}</span>
          <span className="bl-track"><span className="bl-fill" style={{ width: `${Math.max(2, (r.value / max) * 100)}%`, background: r.color || 'var(--cyan)' }} /></span>
          <span className="bl-value">{format(r.value)}</span>
        </li>
      ))}
    </ul>
  );
}

export function StackBar({ parts, format = (v) => String(v), emptyText = 'No data yet.' }) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  if (!total) return <p className="muted">{emptyText}</p>;
  return (
    <div>
      <div className="stackbar" role="img" aria-label={parts.map((p) => `${p.label} ${format(p.value)}`).join(', ')}>
        {parts.filter((p) => p.value > 0).map((p) => <span key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} title={`${p.label}: ${format(p.value)}`} />)}
      </div>
      <ul className="legend">
        {parts.map((p) => <li key={p.label}><i style={{ background: p.color }} />{p.label} <strong>{format(p.value)}</strong> <span className="faint">{Math.round((Math.max(0, p.value) / total) * 100)}%</span></li>)}
      </ul>
    </div>
  );
}
