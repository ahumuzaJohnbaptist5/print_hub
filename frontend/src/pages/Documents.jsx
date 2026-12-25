import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Badge, Button, Chips, Empty, ErrorBox, Field, LinkButton, PageHead, Pager, PromptModal, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { dateOnly, dateTime, fileSize } from '../lib/format';
import { useFetch, useForm, useTitle } from '../lib/hooks';
import { useAuth, useConfig, useToast } from '../lib/store';

/* ------------------------------------------------------------ client: list */
export function DocList() {
  useTitle('Document requests');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch('/documents/', { page });
  return (
    <div className="wrap page stack-lg">
      <PageHead title="Document requests" sub="Reports, CVs, proposals and more, written and formatted by our team."><LinkButton to="/documents/new" variant="primary">New request</LinkButton></PageHead>
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={3} /> : data?.results.length === 0 ? <Empty title="No requests yet" action={<LinkButton to="/documents/new" variant="primary">Start a request</LinkButton>}>Tell us what you need and when, and we will take it from there.</Empty> : (
        <div className="tickets">{data?.results.map((d) => (
          <article key={d.id} className="panel row between"><div><Link to={`/documents/${d.id}`}><strong>{d.title}</strong></Link><div className="muted small">{d.document_type_display}, due {dateOnly(d.deadline)}</div></div><Badge status={d.status}>{d.status_display}</Badge></article>
        ))}</div>
      )}
      <Pager data={data} page={page} onPage={setPage} />
    </div>
  );
}

/* ------------------------------------------------------------ client: create */
export function DocNew() {
  useTitle('New document request');
  const { config } = useConfig();
  const nav = useNavigate();
  const toast = useToast();
  const f = useForm({ document_type: '', title: '', description: '', instructions: '', word_count_target: 1000, deadline: '' });
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(''); f.setErrors({});
    const fd = new FormData();
    Object.entries(f.values).forEach(([k, v]) => fd.append(k, v));
    files.forEach((x) => fd.append('source_files', x));
    try { const d = await api.upload('/documents/', fd); toast.success('Request sent. Our team will start soon.'); nav(`/documents/${d.id}`); }
    catch (err) { f.setErrors(err.errors || {}); setError(err.message); } finally { setBusy(false); }
  };
  if (!config) return null;
  const minDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  return (
    <div className="wrap-narrow page">
      <PageHead title="New document request" sub="The more detail you give, the closer the first draft will be." />
      <form className="panel" onSubmit={submit}>
        {error && <div className="alert error" role="alert" style={{ marginBottom: '1rem' }}>{error}</div>}
        <Field label="What do you need?" error={f.errors.document_type}><select {...f.bind('document_type')} required><option value="">Choose a type</option>{config.choices.document_types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
        <Field label="Title" error={f.errors.title}><input {...f.bind('title')} maxLength={300} required /></Field>
        <Field label="Description" error={f.errors.description} hint="Topic, audience and purpose."><textarea {...f.bind('description')} required /></Field>
        <Field label="Requirements" hint="Formatting style, referencing style, required sources."><textarea {...f.bind('instructions')} /></Field>
        <div className="grid cols-2">
          <Field label="Target length (words)"><input type="number" min="100" step="100" {...f.bind('word_count_target')} /></Field>
          <Field label="Deadline" error={f.errors.deadline}><input type="date" min={minDate} {...f.bind('deadline')} required /></Field>
        </div>
        <Field label="Source files (optional)" hint="Notes, past papers, rubric. Up to 10 MB each."><input type="file" multiple onChange={(e) => setFiles(Array.from(e.target.files))} /></Field>
        <Button variant="primary" loading={busy} type="submit">Send request</Button>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------ detail (client + team) */
export function DocDetail() {
  const { id } = useParams();
  useTitle(`Request ${id}`);
  const toast = useToast();
  const { user } = useAuth();
  const { data: d, loading, error, reload, setData } = useFetch(`/documents/${id}/`);
  const [modal, setModal] = useState(null);
  const [research, setResearch] = useState(null);
  const [overleaf, setOverleaf] = useState('');
  const [busy, setBusy] = useState('');

  if (loading && !d) return <div className="wrap page"><Skeleton n={3} /></div>;
  if (error && !d) return <div className="wrap page"><ErrorBox error={error} retry={reload} /></div>;
  const act = async (action, extra = {}) => {
    setBusy(action);
    try { const r = await api.post(`/documents/${id}/action/`, { action, ...extra }); setData(r.document); toast.success(r.detail); setModal(null); }
    catch (e) { toast.error(e.message); } finally { setBusy(''); }
  };
  const team = d.is_team;
  const notes = research ?? d.research_notes ?? '';

  return (
    <div className="wrap page stack-lg">
      <PageHead title={d.title} sub={`${d.document_type_display}, due ${dateOnly(d.deadline)}${d.client ? `, from ${d.client.username}` : ''}`}><Badge status={d.status}>{d.status_display}</Badge></PageHead>

      {d.is_owner && d.status === 'client_review' && (
        <div className="alert row between"><span>Your draft is ready. Approve it or ask for changes ({d.max_revisions - d.revision_count} revision left).</span>
          <div className="row">
            {d.overleaf_project_url && <a className="btn ghost sm" href={d.overleaf_project_url} target="_blank" rel="noreferrer noopener">Open draft</a>}
            <Button size="sm" variant="primary" loading={busy === 'approve'} onClick={() => act('approve')}>Approve</Button>
            {d.can_request_revision && <Button size="sm" variant="ghost" onClick={() => setModal('revision')}>Request changes</Button>}
          </div>
        </div>
      )}

      <div className="grid cols-2">
        <section className="panel"><h2>Brief</h2><p style={{ whiteSpace: 'pre-wrap' }}>{d.description}</p>{d.instructions && <><div className="label">Requirements</div><p style={{ whiteSpace: 'pre-wrap' }}>{d.instructions}</p></>}<dl className="kv"><dt>Length</dt><dd>{d.word_count_target} words</dd><dt>Assigned to</dt><dd>{d.assigned_team_member || 'Not yet'}</dd><dt>Updated</dt><dd>{dateTime(d.updated_at)}</dd></dl></section>
        <section className="panel"><h2>Files and history</h2>
          {d.source_files.length ? d.source_files.map((f) => <div key={f.id} className="file-row" style={{ marginBottom: '.4rem' }}><div className="grow"><b>{f.name}</b><span className="muted small">{fileSize(f.size)}</span></div>{f.url && <a className="btn sm ghost" href={f.url} target="_blank" rel="noreferrer noopener">Open</a>}</div>) : <p className="muted">No source files.</p>}
          {d.final_pdf && <a className="btn primary" href={d.final_pdf} target="_blank" rel="noreferrer noopener">Download final PDF</a>}
          {d.revisions.map((r) => <div key={r.id} className="panel flat" style={{ marginTop: '.75rem' }}><div className="faint small">{dateTime(r.created_at)}</div><p style={{ margin: 0 }}>{r.client_notes}</p>{r.team_response && <p className="muted" style={{ margin: '.4rem 0 0' }}>Team: {r.team_response}</p>}</div>)}
        </section>
      </div>

      {team && (
        <section className="panel stack">
          <h2>Team workspace</h2>
          <div className="row">
            {d.status === 'pending' && <><Button variant="primary" loading={busy === 'assign_to_me'} onClick={() => act('assign_to_me')}>Take this request</Button><Button variant="danger" onClick={() => setModal('reject')}>Decline</Button></>}
            {['research', 'generating'].includes(d.status) && <Button variant="primary" loading={busy === 'save_research'} onClick={() => act('save_research', { research_notes: notes, notebooklm_link: d.notebooklm_link })}>Save research</Button>}
            {d.status === 'generating' && <Button loading={busy === 'generate_draft'} onClick={() => act('generate_draft')}>Generate AI draft</Button>}
            {d.status === 'formatting' && <Button loading={busy === 'format_latex'} onClick={() => act('format_latex')}>Format as LaTeX</Button>}
            {d.status === 'approved' && <Button loading={busy === 'mark_printing'} onClick={() => act('mark_printing')}>Send to print</Button>}
            {d.status === 'printing' && <Button variant="primary" loading={busy === 'mark_completed'} onClick={() => act('mark_completed')}>Mark completed</Button>}
          </div>
          <Field label="Research notes"><textarea value={notes} onChange={(e) => setResearch(e.target.value)} /></Field>
          {d.ai_draft_text && <details><summary>AI draft</summary><pre style={{ whiteSpace: 'pre-wrap', font: 'inherit' }}>{d.ai_draft_text}</pre></details>}
          {d.latex_code && <details><summary>LaTeX source</summary><pre className="mono" style={{ whiteSpace: 'pre-wrap', overflowX: 'auto' }}>{d.latex_code}</pre></details>}
          {['human_review', 'revision'].includes(d.status) && (
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <div style={{ flex: 1, minWidth: 240 }}><Field label="Overleaf project link"><input value={overleaf} onChange={(e) => setOverleaf(e.target.value)} placeholder="https://www.overleaf.com/..." /></Field></div>
              <div style={{ marginBottom: '1rem' }}><Button variant="primary" loading={busy === 'send_to_client'} onClick={() => act('send_to_client', { overleaf_url: overleaf })}>Send to client</Button></div>
            </div>
          )}
        </section>
      )}
      {modal === 'revision' && <PromptModal title="Request changes" label="What should change?" required confirmText="Send request" onClose={() => setModal(null)} onConfirm={(notes2) => act('request_revision', { notes: notes2 })} />}
      {modal === 'reject' && <PromptModal title="Decline this request?" message="The client will be notified." confirmText="Decline" danger onClose={() => setModal(null)} onConfirm={() => act('reject')} />}
      {!user && null}
    </div>
  );
}

/* ------------------------------------------------------------ team: all requests */
export function DocAdmin() {
  useTitle('Document requests (team)');
  const { config } = useConfig();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch('/staff/documents/', { status, page });
  return (
    <div className="wrap page stack-lg">
      <PageHead title="Document requests" sub="Everything the document team is working on." />
      <Chips value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: '', label: 'All' }, ...(config?.choices.document_statuses || []).map((s) => ({ value: s.value, label: `${s.label}${data?.counts?.[s.value] ? ` (${data.counts[s.value]})` : ''}` }))]} />
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={4} /> : data?.results.length === 0 ? <Empty title="No requests in this stage" /> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Title</th><th>Client</th><th>Type</th><th>Due</th><th>Assigned</th><th>Status</th></tr></thead>
          <tbody>{data?.results.map((d) => <tr key={d.id}><td><Link to={`/documents/${d.id}`}><strong>{d.title}</strong></Link></td><td>{d.client?.username}</td><td>{d.document_type_display}</td><td>{dateOnly(d.deadline)}</td><td>{d.assigned_team_member || '-'}</td><td><Badge status={d.status}>{d.status_display}</Badge></td></tr>)}</tbody>
        </table></div>
      )}
      <Pager data={data} page={page} onPage={setPage} />
    </div>
  );
}
