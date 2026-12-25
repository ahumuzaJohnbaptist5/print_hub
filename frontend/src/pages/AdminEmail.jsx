import { useState } from 'react';
import { Badge, Button, ErrorBox, Field, PageHead, Skeleton, Stat } from '../components/ui';
import { api } from '../lib/api';
import { dateTime } from '../lib/format';
import { useFetch, useTitle } from '../lib/hooks';
import { useToast } from '../lib/store';

const GROUPS = [['all', 'Everyone'], ['clients', 'Students and clients'], ['agents', 'Agents']];
const BATCH = 40;   // addresses per Gmail message (keeps the link short enough to open)
const enc = encodeURIComponent;
const plain = (s) => s.replace(/\{name\}/g, 'there');

function ManualGmail({ form, count }) {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState({});
  const ready = form.subject.trim().length >= 3 && form.body.trim().length >= 5;
  const load = async () => {
    setBusy(true);
    try { const r = await api.get('/email/recipients/', { audience: form.audience }); setList(r.emails); setDone({}); }
    catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  const batches = [];
  (list || []).forEach((e, i) => { if (i % BATCH === 0) batches.push([]); batches[batches.length - 1].push(e); });
  const text = `${plain(form.body)}\n\n--\nPrintHub. Reply STOP if you do not want these emails.`;
  const gmailWeb = (b) => `https://mail.google.com/mail/?view=cm&fs=1&bcc=${enc(b.join(','))}&su=${enc(form.subject)}&body=${enc(text)}`;
  const mailto = (b) => `mailto:?bcc=${enc(b.join(','))}&subject=${enc(form.subject)}&body=${enc(text)}`;
  const copy = async (b) => { try { await navigator.clipboard.writeText(b.join(', ')); toast.success('Addresses copied.'); } catch { toast.error('Could not copy. Long-press the link instead.'); } };
  return (
    <section className="panel stack">
      <h2>Or send from your own Gmail</h2>
      <p className="muted small" style={{ margin: 0 }}>No setup needed. This opens ready-made emails in your own mail app, {BATCH} people at a time, with everyone hidden in Bcc. Gmail lets a personal account send to about 500 people a day, so spread big lists over days. Names ({'{name}'}) become "there" because one message goes to many people.</p>
      {!list ? (
        <div><Button variant="ghost" loading={busy} disabled={!ready || !count} onClick={load}>Get {count} addresses in batches</Button></div>
      ) : (
        <div className="stack">
          <div className="muted small">{list.length} addresses in {batches.length} {batches.length === 1 ? 'batch' : 'batches'}. Send each one, then tick it off.</div>
          {batches.map((b, i) => (
            <div key={i} className="row" style={{ justifyContent: 'space-between', opacity: done[i] ? 0.5 : 1 }}>
              <strong>Batch {i + 1} <span className="muted small">({b.length})</span></strong>
              <div className="row">
                <a className="btn sm primary" href={mailto(b)} onClick={() => setDone({ ...done, [i]: true })}>Open in Gmail app</a>
                <a className="btn sm ghost" href={gmailWeb(b)} target="_blank" rel="noopener noreferrer" onClick={() => setDone({ ...done, [i]: true })}>Gmail on web</a>
                <Button size="sm" variant="ghost" onClick={() => copy(b)}>Copy</Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const STATE = { sending: 'Sending', paused: 'Paused', error: 'Stopped', done: 'Sent' };

export default function AdminEmail() {
  useTitle('Email everyone');
  const toast = useToast();
  const { data, loading, error, reload, refresh } = useFetch('/email/status/', undefined, { poll: 5000 });
  const [form, setForm] = useState({ subject: '', body: '', audience: 'all' });
  const [busy, setBusy] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const count = data?.counts?.[form.audience] ?? 0;
  const valid = form.subject.trim().length >= 3 && form.body.trim().length >= 5;
  const manual = data?.provider === 'outbox';

  const send = async (test) => {
    if (!test && !window.confirm(`Send this email to ${count} ${count === 1 ? 'person' : 'people'}? This cannot be undone.`)) return;
    setBusy(test ? 'test' : 'send');
    try {
      const r = await api.post('/email/send/', { ...form, test });
      if (test) toast.success(r.queued ? `Test email is waiting in your Outbox (${r.to}).` : `Test email sent to ${r.to}.`);
      else { toast.success(manual ? 'Queued. Open the Outbox to send it.' : 'Sending started. You can leave this page.'); setForm({ ...form, subject: '', body: '' }); }
      refresh();
    } catch (err) { toast.error(err.message); } finally { setBusy(''); }
  };
  const resume = async (id) => {
    setBusy(`r${id}`);
    try { await api.post(`/email/${id}/resume/`); toast.success('Sending again.'); refresh(); }
    catch (err) { toast.error(err.message); } finally { setBusy(''); }
  };

  return (
    <div className="wrap page stack-lg">
      <PageHead title="Email everyone" sub="Send an announcement to your students or agents. People can switch these emails off from their profile or from the link in each email." />
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={3} /> : data && (
        <>
          {!data.configured && (
            <div className="panel stack">
              <strong>Email is not set up yet</strong>
              <p className="muted small" style={{ margin: 0 }}>In Render, open Environment and add <code>BREVO_API_KEY</code> (from brevo.com) and <code>BULK_EMAIL_FROM</code> as <code>PrintHub &lt;your verified sender email&gt;</code>. Then redeploy.</p>
            </div>
          )}
          {manual ? (
            <div className="grid cols-4">
              <Stat value={data.counts.all} label="People who can get emails" />
              <Stat value={data.counts.clients} label="Students and clients" />
              <Stat value={data.counts.agents} label="Agents" />
            </div>
          ) : (
            <div className="grid cols-4">
              <Stat value={data.counts.all} label="People who can get emails" />
              <Stat value={data.used_today} label="Sent today" />
              <Stat value={data.remaining_today} label={`Left today (limit ${data.daily_limit})`} tone={data.remaining_today ? '' : 'warn'} />
              <Stat value={data.counts.clients} label="Students and clients" />
            </div>
          )}
          {manual && (
            <div className="panel stack">
              <strong>Manual mode</strong>
              <p className="muted small" style={{ margin: 0 }}>Nothing is sent automatically. Pressing Send puts the announcement in your <a href="/admin/outbox">Outbox</a>, 40 people at a time with everyone hidden in Bcc. You then send each batch from your own Gmail. Gmail allows about 500 people a day.</p>
            </div>
          )}

          <section className="panel stack">
            <h2>New email</h2>
            <Field label="Send to">
              <select value={form.audience} onChange={set('audience')}>
                {GROUPS.map(([v, l]) => <option key={v} value={v}>{l} ({data.counts[v]})</option>)}
              </select>
            </Field>
            <Field label="Subject"><input maxLength={150} value={form.subject} onChange={set('subject')} placeholder="PrintHub is back on campus" /></Field>
            <Field label="Message" hint="Leave a blank line between paragraphs. Write {name} to put each person's first name.">
              <textarea rows={8} maxLength={5000} value={form.body} onChange={set('body')} placeholder={'Hello {name},\n\nWe are printing again at all five stations.'} />
            </Field>
            <div className="row">
              <Button variant="ghost" loading={busy === 'test'} disabled={!valid || !data.configured} onClick={() => send(true)}>{manual ? 'Queue a test for me' : 'Send a test to me'}</Button>
              <Button variant="primary" loading={busy === 'send'} disabled={!valid || !data.configured || !count} onClick={() => send(false)}>{manual ? 'Queue for' : 'Send to'} {count} {count === 1 ? 'person' : 'people'}</Button>
            </div>
            {!manual && count > data.remaining_today && data.configured && (
              <p className="muted small" style={{ margin: 0 }}>Only {data.remaining_today} can go out today. It will pause and you can press Resume tomorrow for the rest.</p>
            )}
          </section>

          {!manual && <ManualGmail form={form} count={count} />}

          <section className="stack">
            <h2>Recent emails</h2>
            {!data.campaigns.length && <p className="muted">Nothing sent yet.</p>}
            {data.campaigns.map((c) => (
              <div key={c.id} className="panel stack">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>{c.subject}</strong>
                  <Badge kind={c.status === 'done' ? 'ok' : c.status === 'sending' ? 'info' : 'warn'}>{STATE[c.status] || c.status}</Badge>
                </div>
                <div className="muted small">{c.sent} of {c.total} sent. {c.sender} on {dateTime(c.created_at)}.</div>
                <progress value={c.sent} max={c.total || 1} style={{ width: '100%' }} />
                {c.note && <div className="small" style={{ color: 'var(--red, #c0392b)' }}>{c.note}</div>}
                {(c.status === 'paused' || c.status === 'error') && <div><Button size="sm" loading={busy === `r${c.id}`} onClick={() => resume(c.id)}>Resume</Button></div>}
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
