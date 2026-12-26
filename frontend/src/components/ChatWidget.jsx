import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { assistant } from '../lib/api';
import { Button } from './ui';

// Front end for the existing assistant API (/api/assistant/chat/): answers order, pricing and support questions.
export default function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [log, setLog] = useState([{ from: 'bot', text: 'Hi! Ask about your orders, payments, prices (try "how much is 40 pages colour double sided"), rewards or queue, or type "print" to start one.', suggestions: ['My orders', 'Pickup code', 'Pricing', 'Free print', 'Help'] }]);
  const end = useRef(null);
  const { pathname } = useLocation();
  const nav = useNavigate();

  useEffect(() => { end.current && end.current.scrollIntoView({ block: 'end' }); }, [log, open]);

  const send = async (msg) => {
    const m = (msg ?? text).trim();
    if (!m || busy) return;
    setText('');
    setLog((l) => [...l, { from: 'me', text: m }]);
    setBusy(true);
    try {
      const r = await assistant.chat(m, pathname);
      setLog((l) => [...l, { from: 'bot', text: r.text || '...', suggestions: r.suggestions, links: r.data?.links || [] }]);
    } catch (e) {
      setLog((l) => [...l, { from: 'bot', text: e.message }]);
    } finally { setBusy(false); }
  };
  const last = log[log.length - 1];

  return (
    <>
      {open && (
        <section className="chat" aria-label="Assistant">
          <header>PrintHub assistant <button className="btn sm ghost" style={{ color: 'inherit' }} onClick={() => setOpen(false)} aria-label="Close assistant">Close</button></header>
          <div className="log" aria-live="polite">
            {log.map((m, i) => (
              <div key={i} className={`msg ${m.from}`}>{m.text}
                {m.links?.length > 0 && <div className="chips" style={{ marginTop: '.5rem' }}>{m.links.map((l) => (l.href
                  ? <a key={l.label} className="chip" href={l.href} target="_blank" rel="noreferrer noopener">{l.label}</a>
                  : <button key={l.label} className="chip" onClick={() => { setOpen(false); nav(l.to); }}>{l.label}</button>))}</div>}
              </div>
            ))}
            {last.from === 'bot' && last.suggestions?.length > 0 && (
              <div className="chips">{last.suggestions.map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}</div>
            )}
            {busy && <div className="msg bot">Typing...</div>}
            <div ref={end} />
          </div>
          <form onSubmit={(e) => { e.preventDefault(); send(); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message" aria-label="Message" />
            <Button variant="primary" type="submit" disabled={busy}>Send</Button>
          </form>
        </section>
      )}
      <button className="chat-fab no-print" onClick={() => setOpen(!open)} aria-label="Open assistant" aria-expanded={open}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
      </button>
    </>
  );
}
