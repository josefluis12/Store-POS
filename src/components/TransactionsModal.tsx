import { useEffect, useState } from 'react';
import { api, Settings, Transaction, TransactionReturn, User } from '../api/client';
import Modal from './Modal';
import { getPosBridge } from '../bridge';
import { buildReceiptText } from '../utils/receipt';
import { Receipt, ReceiptOptions } from './Receipt';
import { useAuth } from '../context/AuthContext';

type Props = {
  open?: boolean;
  embedded?: boolean;
  onClose: () => void;
  users?: User[];
  symbol: string;
  settings: Settings | null;
};

/** Format a Date for <input type="datetime-local"> in local time. */
function toLocalInputValue(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Parse datetime-local value as local time → ISO UTC for the API. */
function localInputToIso(value: string, endOfMinute = false) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  if (endOfMinute) d.setSeconds(59, 999);
  return d.toISOString();
}

function receiptStatusFor(transaction: Transaction) {
  return transaction.receipt_print_status || (transaction.receipt_text || transaction.receipt_printed_at ? 'unknown' : '');
}

function defaultRange() {
  const start = new Date();
  start.setDate(1);
  start.setHours(0, 0, 0, 0);
  const end = new Date();
  end.setHours(23, 59, 0, 0);
  return { start: toLocalInputValue(start), end: toLocalInputValue(end) };
}

export default function TransactionsModal({
  open = true,
  embedded = false,
  onClose,
  symbol,
  settings,
}: Props) {
  const { hasPerm } = useAuth();
  const initial = defaultRange();
  const [rows, setRows] = useState<Transaction[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [userId, setUserId] = useState(0);
  const [till, setTill] = useState(0);
  const [status, setStatus] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Transaction | null>(null);
  const [returns, setReturns] = useState<TransactionReturn[]>([]);
  const [returnQty, setReturnQty] = useState<Record<number, string>>({});
  const [returnReason, setReturnReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<'cash' | 'card'>('cash');
  const [voidReason, setVoidReason] = useState('');
  const [approvalUsername, setApprovalUsername] = useState('');
  const [approvalPassword, setApprovalPassword] = useState('');
  const [restock, setRestock] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [printingReceipt, setPrintingReceipt] = useState(false);
  const [checkingReceiptStatus, setCheckingReceiptStatus] = useState(false);
  const paperWidth: 58 | 80 = settings?.receipt_width === 80 ? 80 : 58;

  const load = async () => {
    setError(null);
    setLoading(true);
    try {
      const [list, allUsers] = await Promise.all([
        api.getByDate({
          start: localInputToIso(start),
          end: localInputToIso(end, true),
          user: userId,
          till,
          status,
        }),
        api.getUsers().catch(() => [] as User[]),
      ]);
      setRows(list);
      setUsers(allUsers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open || embedded) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load on open; Filter button refreshes
  }, [open, embedded]);

  const openDetails = async (transaction: Transaction) => {
    setSelected(transaction);
    setReturns([]);
    setReturnQty({});
    setReturnReason('');
    setRefundMethod(transaction.payment_type === 3 ? 'card' : 'cash');
    setVoidReason('');
    setApprovalUsername('');
    setApprovalPassword('');
    setError(null);
    try {
      setReturns(await api.getReturns(transaction.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load return history');
    }
  };

  const getReturnedQty = (productId: number) => returns.reduce(
    (sum, r) => sum + r.items.reduce((lineSum, item) => lineSum + (item.id === productId ? Number(item.quantity) : 0), 0),
    0
  );

  const previewOptions: ReceiptOptions | null = selected ? {
        items: selected.items,
        symbol,
        settings,
        customer: selected.customer_name,
        subtotal: Number(selected.subtotal) || 0,
        tax: Number(selected.tax) || 0,
        benefitType: selected.benefit_type || '',
        beneficiaryName: selected.beneficiary_name || '',
        beneficiaryId: selected.beneficiary_id || '',
        scPwdDiscount: Number(selected.sc_pwd_discount) || 0,
        vatExemptSales: Number(selected.vat_exempt_sales) || 0,
        vatExemption: Number(selected.vat_exemption) || 0,
        vatableSales: Number(selected.vatable_sales) || 0,
        discount: Number(selected.discount) || 0,
        total: Number(selected.total) || 0,
        paid: Number(selected.paid) || 0,
        change: Number(selected.change) || 0,
        paymentType: Number(selected.payment_type) || 1,
        till: Number(selected.till) || 1,
        cashier: selected.user || '',
        date: selected.date,
        transactionId: selected.id,
        widthMm: paperWidth,
      } : null;
  const previewText = selected ? buildReceiptText({
    items: selected.items, symbol, store: settings?.store, addressOne: settings?.address_one,
    addressTwo: settings?.address_two, contact: settings?.contact, footer: settings?.footer,
    customer: selected.customer_name, subtotal: Number(selected.subtotal) || 0,
    tax: Number(selected.tax) || 0, discount: Number(selected.discount) || 0,
    benefitType: selected.benefit_type || '', beneficiaryName: selected.beneficiary_name || '',
    beneficiaryId: selected.beneficiary_id || '', scPwdDiscount: Number(selected.sc_pwd_discount) || 0,
    vatExemptSales: Number(selected.vat_exempt_sales) || 0, vatExemption: Number(selected.vat_exemption) || 0,
    vatableSales: Number(selected.vatable_sales) || 0,
    total: Number(selected.total) || 0, paid: Number(selected.paid) || 0,
    change: Number(selected.change) || 0, paymentType: Number(selected.payment_type) || 1,
    till: Number(selected.till) || 1, cashier: selected.user || '', date: selected.date,
  }) : '';

  const printSelectedReceipt = async () => {
    if (!selected || selected.status === 0) return;
    setPrintingReceipt(true);
    setError(null);
    try {
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const result = await getPosBridge().printReceipt(`SALE-${selected.id}`);
      if (!result.success) {
        const saved = await api.recordReceiptPrintStatus(selected.id, previewText, 'failed', result.jobId || '', result.printer || '').catch(() => null);
        if (saved) {
          const updated = { ...selected, receipt_text: previewText, receipt_print_status: 'failed' as const, receipt_print_status_at: saved.receipt_print_status_at };
          setSelected(updated);
          setRows((current) => current.map((row) => row.id === updated.id ? updated : row));
        }
        setError(result.error || 'Receipt could not be sent to the printer');
        return;
      }
      const receiptStatus = result.status || 'unknown';
      const saved = await api.recordReceiptPrintStatus(selected.id, previewText, receiptStatus, result.jobId || '', result.printer || '');
      const updated = {
        ...selected,
        receipt_text: previewText,
        receipt_print_status: receiptStatus,
        receipt_print_status_at: saved.receipt_print_status_at,
        receipt_print_job_id: result.jobId || '',
        receipt_print_printer: result.printer || '',
      };
      setSelected(updated);
      setRows((current) => current.map((row) => row.id === updated.id ? updated : row));
      if (receiptStatus === 'unknown') setError('The print system accepted the job, but its queue status could not be confirmed.');
      if (receiptStatus === 'failed') setError('The printer queue reports that the receipt job failed. Check the printer and try again.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not print receipt');
    } finally {
      setPrintingReceipt(false);
    }
  };

  const checkReceiptStatus = async () => {
    if (!selected?.receipt_print_job_id || !selected.receipt_print_printer) return;
    setCheckingReceiptStatus(true);
    setError(null);
    try {
      const result = await getPosBridge().checkReceiptStatus(selected.receipt_print_job_id, selected.receipt_print_printer);
      const receiptStatus = result.status;
      const saved = await api.recordReceiptPrintStatus(selected.id, previewText, receiptStatus, selected.receipt_print_job_id, selected.receipt_print_printer);
      const updated = { ...selected, receipt_print_status: receiptStatus, receipt_print_status_at: saved.receipt_print_status_at };
      setSelected(updated);
      setRows((current) => current.map((row) => row.id === updated.id ? updated : row));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the printer queue');
    } finally {
      setCheckingReceiptStatus(false);
    }
  };

  const submitReturn = async () => {
    if (!selected) return;
    const items = Object.entries(returnQty)
      .map(([id, quantity]) => ({ id: Number(id), quantity: Number(quantity) }))
      .filter((item) => item.quantity > 0);
    if (!items.length || !returnReason.trim()) return;
    setActionBusy(true);
    setError(null);
    try {
      const approval = !hasPerm('perm_refunds') ? { username: approvalUsername, password: approvalPassword } : undefined;
      const result = await api.returnItems(selected.id, { items, reason: returnReason.trim(), restock, refund_method: refundMethod, approval });
      setReturnReason('');
      setReturnQty({});
      setApprovalUsername('');
      setApprovalPassword('');
      setReturns(await api.getReturns(selected.id));
      await load();
      alert(`Return recorded. Refund amount: ${symbol}${Number(result.refund_amount).toFixed(2)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process return');
    } finally {
      setActionBusy(false);
    }
  };

  const submitVoid = async () => {
    if (!selected || !voidReason.trim()) return;
    if (!confirm(`Void sale #${selected.id}? Remaining sold items will be returned to stock.`)) return;
    setActionBusy(true);
    setError(null);
    try {
      const approval = !hasPerm('perm_voids') ? { username: approvalUsername, password: approvalPassword } : undefined;
      const result = await api.voidTransaction(selected.id, voidReason.trim(), refundMethod, approval);
      setSelected({ ...selected, status: 2, void_reason: voidReason.trim(), voided_by: result.voided_by, voided_at: result.voided_at, void_refund_amount: result.refund_amount });
      setVoidReason('');
      setApprovalUsername('');
      setApprovalPassword('');
      await load();
      setReturns(await api.getReturns(selected.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not void sale');
    } finally {
      setActionBusy(false);
    }
  };

  const body = (
    <>
      {error && <div className="error">{error}</div>}
      <div className="filters">
        <div className="field">
          <label>From</label>
          <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="field">
          <label>To</label>
          <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
        <div className="field">
          <label>Cashier</label>
          <select value={userId} onChange={(e) => setUserId(Number(e.target.value))}>
            <option value={0}>All</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullname}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Till</label>
          <input
            type="number"
            min={0}
            value={till}
            onChange={(e) => setTill(Number(e.target.value))}
          />
        </div>
        <div className="field">
          <label>Status</label>
          <select value={status} onChange={(e) => setStatus(Number(e.target.value))}>
            <option value={1}>Paid</option>
            <option value={0}>Unpaid / Hold</option>
            <option value={2}>Voided</option>
          </select>
        </div>
        <button className="btn btn-primary" type="button" onClick={load} disabled={loading}>
          {loading ? 'Loading…' : 'Filter'}
        </button>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>ID</th>
            <th>Date</th>
            <th>Cashier</th>
            <th>Till</th>
            <th>Customer</th>
            <th>Total</th>
            <th>Returned</th>
            <th>Net</th>
            <th>Paid</th>
            <th>Receipt</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.id}</td>
              <td>{new Date(r.date).toLocaleString()}</td>
              <td>{r.user}</td>
              <td>{r.till}</td>
              <td>{r.customer_name}</td>
              <td>
                {symbol}
                {Number(r.total).toFixed(2)}
              </td>
              <td>{symbol}{Number(r.returned_total || 0).toFixed(2)}</td>
              <td>{symbol}{(Number(r.total) - Number(r.returned_total || 0)).toFixed(2)}</td>
              <td>
                {symbol}
                {Number(r.paid).toFixed(2)}
              </td>
              <td>
                {r.status === 0 ? '—' : (
                  <span
                    className={`receipt-status-pill ${receiptStatusFor(r) || 'not-recorded'}`}
                    title={receiptStatusFor(r) === 'completed' ? 'The operating system queue reports this job completed.' : undefined}
                  >
                    {receiptStatusFor(r) === 'completed' ? 'Printed' : receiptStatusFor(r) === 'queued' ? 'Queued' : receiptStatusFor(r) === 'failed' ? 'Failed' : receiptStatusFor(r) === 'unknown' ? 'Unknown' : r.receipt_text ? 'Not checked' : 'Not recorded'}
                  </span>
                )}
              </td>
              <td>{r.status === 1 ? 'Paid' : r.status === 2 ? 'Voided' : 'Open'}</td>
              <td><button type="button" className="btn" onClick={() => openDetails(r)}>Details</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && !loading && <div className="empty">No transactions in this range</div>}
      {selected && (
        <Modal title={`Sale #${selected.id}`} open onClose={() => setSelected(null)} wide>
          <p className="muted">{new Date(selected.date).toLocaleString()} · {selected.customer_name} · cashier {selected.user} · till {selected.till}</p>
          {selected.benefit_type && <div className="notice">{selected.benefit_type === 'senior' ? 'Senior Citizen' : 'PWD'} benefit · {selected.beneficiary_name || 'Name not recorded'} · ID: {selected.beneficiary_id || 'Not provided'} · 20% discount: {symbol}{Number(selected.sc_pwd_discount || 0).toFixed(2)}</div>}
          {error && <div className="error">{error}</div>}
          {selected.status === 2 && <div className="notice">Voided by {selected.voided_by || 'staff'} on {selected.voided_at ? new Date(selected.voided_at).toLocaleString() : 'recorded date'}. Refund recorded: {symbol}{Number(selected.void_refund_amount || 0).toFixed(2)}. Reason: {selected.void_reason}</div>}
          {selected.status !== 0 ? (
            <section className="receipt-preview-panel">
              <div className="receipt-preview-header">
                <div>
                  <strong>Receipt preview</strong>
                  <span className="receipt-width-control">{paperWidth} mm · set in Settings</span>
                  <div className={`receipt-status ${receiptStatusFor(selected)}`}>
                    {receiptStatusFor(selected) === 'completed'
                      ? `Printer queue reports completed ${new Date(selected.receipt_print_status_at || selected.receipt_printed_at || '').toLocaleString()}`
                      : receiptStatusFor(selected) === 'queued'
                        ? `Queued for printing ${new Date(selected.receipt_print_status_at || '').toLocaleString()}`
                        : receiptStatusFor(selected) === 'failed'
                          ? 'Printer queue reports a failure'
                          : receiptStatusFor(selected) === 'unknown'
                            ? 'Print job was sent, but queue status is unavailable'
                            : selected.receipt_text ? 'Not checked' : 'Print status not recorded'}
                  </div>
                  {receiptStatusFor(selected) === 'completed' && <div className="receipt-status-note">This is the printer queue’s completion status. Physical output depends on the printer and driver reporting it accurately.</div>}
                  {receiptStatusFor(selected) === 'queued' && <div className="receipt-status-note">This job is still in the system print queue.</div>}
                </div>
                <div className="receipt-actions">
                  {selected.receipt_print_job_id && selected.receipt_print_printer && ['queued', 'unknown'].includes(receiptStatusFor(selected)) && (
                    <button type="button" className="btn" disabled={checkingReceiptStatus} onClick={checkReceiptStatus}>
                      {checkingReceiptStatus ? 'Checking…' : 'Check queue'}
                    </button>
                  )}
                  <button type="button" className="btn btn-primary" disabled={printingReceipt} onClick={printSelectedReceipt}>
                    {printingReceipt ? 'Sending…' : receiptStatusFor(selected) ? 'Print again' : 'Print receipt'}
                  </button>
                </div>
              </div>
              <div className="receipt-preview-paper"><Receipt options={previewOptions!} /></div>
              <div id="receipt-print" className="receipt-print-target"><Receipt options={previewOptions!} /></div>
            </section>
          ) : <div className="notice">A receipt preview will be available after this held sale is paid.</div>}
          <table className="table">
            <thead><tr><th>Item</th><th>Price</th><th>Sold</th><th>Returned</th><th>Return now</th></tr></thead>
            <tbody>{selected.items.map((item) => {
              const remaining = Math.max(0, Number(item.quantity) - getReturnedQty(item.id));
              return <tr key={item.id}>
                <td>{item.name}</td>
                <td>{symbol}{Number(item.price).toFixed(2)}</td>
                <td>{item.quantity}</td>
                <td>{getReturnedQty(item.id)}</td>
                <td><input aria-label={`Return quantity for ${item.name}`} type="number" min={0} max={remaining} step={1} disabled={selected.status !== 1 || remaining === 0} value={returnQty[item.id] || ''} onChange={(e) => setReturnQty({ ...returnQty, [item.id]: e.target.value })} style={{ width: 90 }} /></td>
              </tr>;
            })}</tbody>
          </table>
          <div className="muted" style={{ margin: '0.75rem 0' }}>Original total: {symbol}{Number(selected.total).toFixed(2)}{returns.length > 0 ? ` · Returned: ${symbol}${returns.reduce((sum, r) => sum + Number(r.refund_amount), 0).toFixed(2)}` : ''}</div>
          {returns.length > 0 && <div className="panel" style={{ padding: '0.75rem', margin: '0.75rem 0' }}><strong>Return history</strong>{returns.map((r) => <div key={r.id} className="muted" style={{ marginTop: '0.35rem' }}>{new Date(r.date).toLocaleString()} · {r.user} · {r.reason} · {symbol}{Number(r.refund_amount).toFixed(2)} refunded by {r.refund_method || 'original tender'} · {r.restocked ? 'restocked' : 'not restocked'}</div>)}</div>}
          {selected.status === 1 && <>
            <p className="muted">Refund values include a proportional share of the sale discount and tax. Cash refunds are deducted from the currently open till shift. Card refunds are recorded here; process the actual reversal through your payment terminal.</p>
            <div className="field"><label>Return reason</label><input value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="e.g. damaged item" /></div>
            <div className="field"><label>Refund method</label><select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value as 'cash' | 'card')}><option value="cash">Cash</option><option value="card">Card / original card</option></select></div>
            <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.75rem' }}><input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} /> Restock returned items that track inventory</label>
            {(!hasPerm('perm_refunds') || !hasPerm('perm_voids')) && (
              <div className="notice" style={{ marginBottom: '0.75rem' }}>
                {(!hasPerm('perm_refunds') && !hasPerm('perm_voids'))
                  ? 'Manager approval is required to process refunds or void sales.'
                  : !hasPerm('perm_refunds')
                    ? 'Manager approval is required to process refunds.'
                    : 'Manager approval is required to void sales.'}
                <div className="field" style={{ marginTop: '0.5rem' }}>
                  <label>Manager username</label>
                  <input autoComplete="username" value={approvalUsername} onChange={(e) => setApprovalUsername(e.target.value)} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Manager password</label>
                  <input type="password" autoComplete="current-password" value={approvalPassword} onChange={(e) => setApprovalPassword(e.target.value)} />
                </div>
              </div>
            )}
            <button type="button" className="btn btn-primary" disabled={actionBusy || !returnReason.trim() || !Object.values(returnQty).some((qty) => Number(qty) > 0)} onClick={submitReturn}>{actionBusy ? 'Saving…' : 'Record return'}</button>
            <div className="field" style={{ marginTop: '1rem' }}><label>Void reason</label><input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="Required to void the remaining sale" /></div>
            <button type="button" className="btn btn-danger" disabled={actionBusy || !voidReason.trim()} onClick={submitVoid}>Void sale and restore remaining stock</button>
          </>}
        </Modal>
      )}
    </>
  );

  if (embedded) {
    return (
      <div className="panel" style={{ padding: '1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
          <strong>Transactions</strong>
          <button className="btn" type="button" onClick={onClose}>
            Back to till
          </button>
        </div>
        {body}
      </div>
    );
  }

  return (
    <Modal title="Transactions" open={open} onClose={onClose} wide>
      {body}
    </Modal>
  );
}
