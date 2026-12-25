import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Chips, Empty, ErrorBox, LinkButton, OrderTicket, PageHead, Pager, PromptModal, Skeleton } from '../components/ui';
import ReorderButton from '../components/Reorder';
import { api } from '../lib/api';
import { useDebounced, useFetch, useTitle } from '../lib/hooks';
import { ugx } from '../lib/format';
import { useConfig, useToast } from '../lib/store';

export default function Orders() {
  useTitle('My orders');
  const { config } = useConfig();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [cancel, setCancel] = useState(null);
  const q = useDebounced(search);
  const { data, loading, error, reload } = useFetch('/orders/', { status, search: q, page }, { poll: 30000 });

  const doCancel = async (reason) => {
    try { await api.post(`/orders/${cancel.id}/cancel/`, { reason }); toast.success(`Order ${cancel.id} cancelled.`); setCancel(null); reload(); }
    catch (e) { toast.error(e.message); }
  };
  const filters = [{ value: '', label: 'All' }, ...(config?.choices.statuses || [])];

  return (
    <div className="wrap page stack-lg">
      <PageHead title="My orders"><LinkButton to="/upload" variant="primary">New print job</LinkButton></PageHead>
      <div className="stack">
        <Chips value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={filters} />
        <input type="search" placeholder="Search by file name or order number" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search orders" style={{ maxWidth: 420 }} />
      </div>
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton h="6rem" n={3} /> : data?.results.length === 0 ? (
        <Empty title="No orders match" action={<LinkButton to="/upload" variant="primary">Place an order</LinkButton>}>Try another filter, or place a new order.</Empty>
      ) : (
        <div className="tickets">
          {data?.results.map((o) => (
            <OrderTicket key={o.id} order={o} to={`/orders/${o.id}`}>
              <div className="row">
                {o.status === 'pending' && <Link className="btn primary sm" to={`/orders/${o.id}/pay`}>Pay {ugx(o.total_price)}</Link>}
                {['collected', 'cancelled'].includes(o.status) && <ReorderButton order={o} size="sm" />}
                {o.can_be_cancelled && <button className="btn ghost sm" onClick={() => setCancel(o)}>Cancel</button>}
              </div>
            </OrderTicket>
          ))}
        </div>
      )}
      <Pager data={data} page={page} onPage={setPage} />
      {cancel && <PromptModal title={`Cancel order ${cancel.id}?`} message="You can only cancel before printing starts. This cannot be undone." label="Reason (optional)" confirmText="Cancel order" danger onClose={() => setCancel(null)} onConfirm={doCancel} />}
    </div>
  );
}
