import { useEffect, useRef, useState } from 'react';
import { api, Location, RegisterCashMovement, RegisterSession, RegisterSummary, Settings } from '../api/client';
import { useAuth } from '../context/AuthContext';

type CurrentRegister = {
  session: RegisterSession;
  summary: RegisterSummary;
  cash_movements: RegisterCashMovement[];
};

export default function CurrentSessionView({ settings }: { settings: Settings | null }) {
  const { apiInfo, user } = useAuth();
  const tillNumber = apiInfo?.till || settings?.till || 1;
  const symbol = settings?.symbol || '₱';
  const [register, setRegister] = useState<CurrentRegister | null>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [selectedLocationId, setSelectedLocationId] = useState(1);
  const [openingFloat, setOpeningFloat] = useState('0');
  const [countedCash, setCountedCash] = useState('');
  const [cashierPassword, setCashierPassword] = useState('');
  const [cashMovement, setCashMovement] = useState({ type: 'out' as 'in' | 'out', amount: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const countedValue = countedCash.trim() === '' ? null : Number(countedCash);
  const variance = countedValue !== null && Number.isFinite(countedValue)
    ? Math.round((countedValue - (register?.summary.expected_cash || 0)) * 100) / 100
    : null;
  const isSessionOpener = !!register && !!user && register.session.opened_by_id === user.id;

  const refreshRegister = async () => {
    const currentRequest = ++requestId.current;
    const result = await api.getRegisterCurrent(tillNumber);
    if (currentRequest === requestId.current) {
      setRegister(result.session && result.summary
        ? { session: result.session, summary: result.summary, cash_movements: result.cash_movements || [] }
        : null);
      if (result.session) setSelectedLocationId(result.session.location_id || 1);
      setLoading(false);
    }
    return result;
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.getLocations().then((rows) => {
      if (active) {
        setLocations(rows);
        if (rows.length) setSelectedLocationId(rows[0].id);
      }
    }).catch(() => undefined);
    refreshRegister().catch((err) => {
      if (active) {
        setError(err instanceof Error ? err.message : 'Could not load current session');
        setLoading(false);
      }
    });
    return () => {
      active = false;
      ++requestId.current;
    };
  }, [tillNumber]);

  const openRegister = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.openRegister({ till: tillNumber, opening_float: Number(openingFloat), location_id: selectedLocationId });
      ++requestId.current;
      setRegister({ ...result, cash_movements: [] });
      setCountedCash('');
      window.dispatchEvent(new Event('register-session-updated'));
    } catch (err) {
      const current = await refreshRegister().catch(() => null);
      if (!current?.session) setError(err instanceof Error ? err.message : 'Could not open register');
    } finally {
      setBusy(false);
    }
  };

  const saveCashMovement = async () => {
    if (!register) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.addRegisterCashMovement({
        session_id: register.session.id,
        type: cashMovement.type,
        amount: Number(cashMovement.amount),
        reason: cashMovement.reason.trim(),
      });
      ++requestId.current;
      setRegister((current) => current?.session.id === register.session.id
        ? { ...current, summary: result.summary, cash_movements: [result.movement, ...current.cash_movements] }
        : current);
      setCashMovement((current) => ({ ...current, amount: '', reason: '' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record cash movement');
    } finally {
      setBusy(false);
    }
  };

  const closeRegister = async () => {
    if (!register || countedCash.trim() === '') return;
    const counted = Number(countedCash);
    if (!Number.isFinite(counted) || counted < 0) {
      setError('Enter the cash counted in the drawer');
      return;
    }
    if (!confirm(`Close till ${tillNumber} with ${symbol}${counted.toFixed(2)} counted cash?`)) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.closeRegister({ session_id: register.session.id, counted_cash: counted, cashier_password: cashierPassword });
      ++requestId.current;
      setRegister(null);
      setCountedCash('');
      setCashierPassword('');
      window.dispatchEvent(new Event('register-session-updated'));
      alert(`Register closed. Expected ${symbol}${result.summary.expected_cash.toFixed(2)} · Variance ${symbol}${result.summary.variance!.toFixed(2)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not close register');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="current-session-page">
      {error && <div className="error">{error} <button type="button" className="btn btn-ghost" onClick={() => setError(null)}>dismiss</button></div>}
      {loading ? (
        <section className="panel session-empty-state">Loading current session…</section>
      ) : !register ? (
        <section className="panel session-empty-state">
          <span className="session-eyebrow">REGISTER</span>
          <h2>No open session</h2>
          <p className="muted">Open a shift before taking payments. Enter the cash float in the drawer at the start of the shift.</p>
          <div className="session-open-form">
            <div className="field">
              <label>Location</label>
              <select value={selectedLocationId} onChange={(e) => setSelectedLocationId(Number(e.target.value))}>
                {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Opening float</label>
              <input type="number" min={0} step="0.01" value={openingFloat} onChange={(e) => setOpeningFloat(e.target.value)} />
            </div>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={openRegister}>{busy ? 'Opening…' : 'Open session'}</button>
          </div>
        </section>
      ) : (
        <>
          <section className="panel session-overview">
            <div className="session-overview-head">
              <div className="session-title-block">
                <div className="session-title-line"><span className="session-live-dot" /><span className="session-eyebrow">OPEN SHIFT</span></div>
                <h2>Till {tillNumber}</h2>
                <p className="muted">{locations.find((location) => location.id === register.session.location_id)?.name || `Location ${register.session.location_id}`} · Opened by {register.session.opened_by} · {new Date(register.session.opened_at).toLocaleString()}</p>
              </div>
              <div className="session-expected-card">
                <span>Expected in drawer</span>
                <strong>{symbol}{register.summary.expected_cash.toFixed(2)}</strong>
                <small>Cash available before counting</small>
              </div>
            </div>
            <div className="session-metrics">
              <SessionMetric label="Opening float" amount={register.summary.opening_float} symbol={symbol} />
              <SessionMetric label="Cash sales" amount={register.summary.cash_sales} symbol={symbol} />
              <SessionMetric label="Cash refunds" amount={register.summary.cash_refunds} symbol={symbol} />
              <SessionMetric label="Cash in" amount={register.summary.cash_in} symbol={symbol} />
              <SessionMetric label="Cash out" amount={register.summary.cash_out} symbol={symbol} />
            </div>
          </section>

          <section className="panel session-section">
            <div className="session-section-heading">
              <div><h3>Cash movement</h3><p className="muted">Record drawer cash added or removed outside sales and refunds.</p></div>
            </div>
            <div className="cash-movement-form">
              <div className="field">
                <label>Type</label>
                <select value={cashMovement.type} onChange={(e) => setCashMovement({ ...cashMovement, type: e.target.value as 'in' | 'out' })}>
                  <option value="in">Cash in</option><option value="out">Cash out</option>
                </select>
              </div>
              <div className="field"><label>Amount</label><div className="session-money-input"><span>{symbol}</span><input type="number" min={0.01} step="0.01" value={cashMovement.amount} onChange={(e) => setCashMovement({ ...cashMovement, amount: e.target.value })} /></div></div>
              <div className="field cash-movement-reason"><label>Reason</label><input value={cashMovement.reason} onChange={(e) => setCashMovement({ ...cashMovement, reason: e.target.value })} placeholder="e.g. Petty cash or float top-up" /></div>
              <button type="button" className="btn btn-primary" disabled={busy || !cashMovement.amount || !cashMovement.reason.trim()} onClick={saveCashMovement}>{busy ? 'Saving…' : 'Record movement'}</button>
            </div>
          </section>

          <section className="panel session-section">
            <div className="session-section-heading">
              <div><h3>Movement history</h3><p className="muted">Cash added to or removed from this shift.</p></div>
              <span className="session-count-pill">{register.cash_movements.length} {register.cash_movements.length === 1 ? 'entry' : 'entries'}</span>
            </div>
            {register.cash_movements.length === 0 ? (
              <div className="session-history-empty">No cash movements recorded for this shift yet.</div>
            ) : (
              <div className="session-history-table-wrap">
                <table className="table session-history-table">
                  <thead><tr><th>Time</th><th>Type</th><th>Reason</th><th>Recorded by</th><th>Amount</th></tr></thead>
                  <tbody>{register.cash_movements.map((movement) => (
                    <tr key={movement.id}>
                      <td>{new Date(movement.date).toLocaleString()}</td>
                      <td><span className={`movement-type ${movement.type}`}>{movement.type === 'in' ? 'Cash in' : 'Cash out'}</span></td>
                      <td>{movement.reason}</td>
                      <td>{movement.user_name}</td>
                      <td className="session-amount-cell">{symbol}{Number(movement.amount).toFixed(2)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel session-section session-close-panel">
            <div className="session-section-heading">
              <div><h3>Close session</h3><p className="muted">Count the drawer and reconcile it against the expected cash before closing.</p></div>
            </div>
            {!isSessionOpener && <div className="notice">Only {register.session.opened_by} can close this shift. Ask that cashier to sign in and enter their password.</div>}
            <div className="session-close-grid">
              <div className="session-reconcile-card"><span>Expected cash</span><strong>{symbol}{register.summary.expected_cash.toFixed(2)}</strong></div>
              <div className="field"><label>Cash counted</label><div className="session-money-input"><span>{symbol}</span><input type="number" min={0} step="0.01" value={countedCash} onChange={(e) => setCountedCash(e.target.value)} placeholder="0.00" /></div></div>
              <div className={`session-variance-card ${variance === null ? '' : variance === 0 ? 'matches' : variance > 0 ? 'over' : 'short'}`} aria-live="polite">
                <span>Difference</span>
                <strong>{variance === null ? 'Enter cash count' : variance === 0 ? 'Matches expected' : `${variance > 0 ? 'Over' : 'Short'} ${symbol}${Math.abs(variance).toFixed(2)}`}</strong>
              </div>
              {isSessionOpener && <div className="field"><label>Cashier password</label><input type="password" autoComplete="current-password" value={cashierPassword} onChange={(e) => setCashierPassword(e.target.value)} placeholder="Confirm your identity" /></div>}
              <button type="button" className="btn btn-danger" disabled={busy || !isSessionOpener || countedCash === '' || !cashierPassword} onClick={closeRegister}>{busy ? 'Closing…' : 'Close shift'}</button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function SessionMetric({ label, amount, symbol }: { label: string; amount: number; symbol: string }) {
  return (
    <div className="session-metric">
      <span>{label}</span>
      <strong>{symbol}{amount.toFixed(2)}</strong>
    </div>
  );
}
