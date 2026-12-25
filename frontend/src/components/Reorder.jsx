import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Field, Modal } from './ui';
import { api } from '../lib/api';
import { useToast } from '../lib/store';

/** "Print again": same file and options, new price, goes straight to payment. */
export default function ReorderButton({ order, size = '', variant = 'ghost' }) {
  const [open, setOpen] = useState(false);
  const [copies, setCopies] = useState(order.copies);
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();
  const toast = useToast();
  if (!order.has_file) return null;
  const min = order.order_type === 'passport' ? 6 : 1;
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/orders/${order.id}/reorder/`, { copies: Math.max(min, Number(copies) || min) });
      toast.success(r.detail);
      nav(`/orders/${r.order.id}/pay`);
    } catch (e) { toast.error(e.message); setBusy(false); }
  };
  return (
    <>
      <Button size={size} variant={variant} onClick={() => { setCopies(order.copies); setOpen(true); }}>Print again</Button>
      {open && (
        <Modal title={`Print again: ${order.file_name}`} onClose={() => setOpen(false)} footer={<>
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={go}>Continue to payment</Button>
        </>}>
          <p className="muted">Same file and settings as order {order.id}. The price is worked out again at today's rates.</p>
          <Field label={order.order_type === 'passport' ? 'Number of photos' : 'Copies'} hint={min > 1 ? `Minimum ${min}.` : undefined}>
            <input type="number" min={min} max={1000} value={copies} onChange={(e) => setCopies(e.target.value)} />
          </Field>
        </Modal>
      )}
    </>
  );
}
