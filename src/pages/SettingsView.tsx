import { useEffect, useState } from 'react';
import { api, AuditLog, DatabaseBackup, Settings } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { getPosBridge } from '../bridge';
import PhotoPicker from '../components/PhotoPicker';
import Modal from '../components/Modal';
import { Receipt, ReceiptOptions } from '../components/Receipt';

type Props = {
  settings: Settings | null;
  onSaved: () => Promise<void>;
};

const MODES = [
  'Standalone Point of Sale',
  'Network Point of Sale Server',
  'Network Point of Sale Terminal',
] as const;

export default function SettingsView({ settings, onSaved }: Props) {
  const { apiInfo, refreshApiInfo, hasPerm, user } = useAuth();
  const [form, setForm] = useState({
    app: MODES[0] as string,
    store: '',
    address_one: '',
    address_two: '',
    contact: '',
    tax: '',
    symbol: '₱',
    percentage: '0',
    charge_tax: false,
    footer: '',
    img: '',
    receipt_width: '58',
    till: '1',
    ip: '',
  });
  const [lanIp, setLanIp] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showReceipt, setShowReceipt] = useState(false);
  const [showHardReset, setShowHardReset] = useState(false);
  const [resetPhrase, setResetPhrase] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetAcknowledged, setResetAcknowledged] = useState(false);
  const [backups, setBackups] = useState<DatabaseBackup[]>([]);
  const [audit, setAudit] = useState<AuditLog[]>([]);
  const [dataBusy, setDataBusy] = useState(false);

  const refreshAdminData = async () => {
    const [nextBackups, nextAudit] = await Promise.all([api.getBackups(), api.getAuditLog()]);
    setBackups(nextBackups);
    setAudit(nextAudit);
  };

  useEffect(() => {
    refreshAdminData().catch((err) => setError(err instanceof Error ? err.message : 'Could not load backup and audit data'));
  }, []);

  const createBackup = async () => {
    setDataBusy(true);
    setError(null);
    try {
      const result = await api.createBackup();
      setBackups(result.backups);
      setMessage(`Backup created: ${result.name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create backup');
    } finally {
      setDataBusy(false);
    }
  };

  const hardResetPos = async () => {
    if (resetPhrase !== 'RESET ALL POS DATA' || !resetPassword || !resetAcknowledged) return;
    if (!confirm('Final confirmation: create a safety backup, then permanently clear POS data?')) return;
    setDataBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.hardResetPos({ confirmation_phrase: resetPhrase, admin_password: resetPassword });
      setShowHardReset(false);
      setResetPhrase('');
      setResetPassword('');
      setResetAcknowledged(false);
      setMessage(`${result.message} Safety backup: ${result.backup_name}. Restore it from Data protection if needed.`);
      const refreshResults = await Promise.allSettled([onSaved(), refreshAdminData()]);
      if (refreshResults.some((refresh) => refresh.status === 'rejected')) {
        setError('The reset completed, but some screens could not refresh. Reload the POS to see the reset data.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset POS data');
    } finally {
      setDataBusy(false);
    }
  };

  const restoreBackup = async (backup: DatabaseBackup) => {
    if (!confirm(`Restore ${backup.name}? Current data will be saved as a backup first, then this POS will reload.`)) return;
    setDataBusy(true);
    setError(null);
    try {
      const result = await api.restoreBackup(backup.name);
      setMessage(result.message);
      window.setTimeout(() => getPosBridge().reload(), 500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not restore backup');
      setDataBusy(false);
    }
  };

  const downloadCsv = async (kind: 'sales' | 'inventory') => {
    setDataBusy(true);
    setError(null);
    try {
      const csv = kind === 'sales' ? await api.exportSalesHistory() : await api.exportInventoryHistory();
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = kind === 'sales' ? 'sales-history.csv' : 'inventory-history.csv';
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not export ${kind} history`);
    } finally {
      setDataBusy(false);
    }
  };

  const downloadBackup = async (backup: DatabaseBackup) => {
    setDataBusy(true);
    setError(null);
    try {
      const blob = await api.downloadBackup(backup.name);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = backup.name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not download backup');
    } finally {
      setDataBusy(false);
    }
  };

  useEffect(() => {
    (async () => {
      const info = await refreshApiInfo();
      setLanIp(info.lanIp);
      const s = settings;
      setForm({
        app: s?.app || MODES[0],
        store: s?.store || '',
        address_one: s?.address_one || '',
        address_two: s?.address_two || '',
        contact: s?.contact || '',
        tax: s?.tax || '',
        symbol: s?.symbol || '₱',
        percentage: String(s?.percentage ?? 0),
        charge_tax: !!s?.charge_tax,
        footer: s?.footer || '',
        img: s?.img || '',
        receipt_width: String(s?.receipt_width === 80 ? 80 : 58),
        till: String(s?.till || info.till || 1),
        ip: s?.ip || info.serverIp || '',
      });
    })();
  }, [settings]);

  const save = async () => {
    setError(null);
    setMessage(null);
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([key, value]) => {
        fd.append(key, key === 'charge_tax' ? (form.charge_tax ? '1' : '0') : String(value));
      });

      await getPosBridge().setLocalConfig({
        mode: form.app,
        serverIp: form.ip,
        till: parseInt(form.till, 10) || 1,
      });

      if (form.app !== 'Network Point of Sale Terminal') {
        await api.saveSettings(fd);
      } else {
        try {
          await api.saveSettings(fd);
        } catch {
          /* local prefs still saved */
        }
      }

      setMessage('Settings saved. Restart the app if you changed the connection mode.');
      await refreshApiInfo();
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    }
  };

  const isTerminal = form.app === 'Network Point of Sale Terminal';
  const isServer = form.app === 'Network Point of Sale Server';
  const previewSubtotal = 250;
  const previewTaxRate = form.charge_tax ? Number(form.percentage) || 0 : 0;
  const previewTax = previewSubtotal * previewTaxRate / 100;
  const receiptWidth: 58 | 80 = form.receipt_width === '80' ? 80 : 58;
  const receiptOptions: ReceiptOptions = {
    items: [{ name: 'Sample item', price: 125, quantity: 2 }],
    symbol: form.symbol || '₱',
    settings: {
      ...form,
      percentage: Number(form.percentage) || 0,
      receipt_width: receiptWidth,
      till: Number(form.till) || 1,
    },
    subtotal: previewSubtotal,
    tax: previewTax,
    taxRate: previewTaxRate,
    discount: 0,
    total: previewSubtotal + previewTax,
    paid: previewSubtotal + previewTax,
    change: 0,
    paymentType: 1,
    till: Number(form.till) || 1,
    cashier: 'Preview',
    date: new Date().toISOString(),
    transactionId: 1001,
    widthMm: receiptWidth,
  };

  return (
    <div className="panel settings-panel">
      {error && <div className="error">{error}</div>}
      {message && <div className="notice">{message}</div>}

      <div className="settings-grid">
        <section className="settings-card">
          <div className="settings-card-heading">
            <div><h2>Store details</h2><p>Name and contact details shown on receipts.</p></div>
          </div>
          <div className="field">
            <label>Store name</label>
            <input value={form.store} onChange={(e) => setForm({ ...form, store: e.target.value })} />
          </div>
          <div className="field">
            <label>Address</label>
            <input value={form.address_one} onChange={(e) => setForm({ ...form, address_one: e.target.value })} />
          </div>
          <div className="field">
            <label>Address line 2</label>
            <input value={form.address_two} onChange={(e) => setForm({ ...form, address_two: e.target.value })} />
          </div>
          <div className="field">
            <label>Contact</label>
            <input value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} />
          </div>
          <div className="field">
            <label>Receipt footer</label>
            <input value={form.footer} onChange={(e) => setForm({ ...form, footer: e.target.value })} />
          </div>
          <PhotoPicker label="Store logo" value={form.img} onChange={(img) => setForm({ ...form, img })} />
        </section>

        <section className="settings-card">
          <div className="settings-card-heading">
            <div><h2>Register &amp; tax</h2><p>Connection, till, currency, and tax preferences.</p></div>
          </div>
          <div className="field">
            <label>Mode</label>
            <select value={form.app} onChange={(e) => setForm({ ...form, app: e.target.value })}>
              {MODES.map((mode) => <option key={mode} value={mode}>{mode.replace(' Point of Sale', '')}</option>)}
            </select>
          </div>
          {isTerminal && (
            <div className="field">
              <label>Server IP</label>
              <input value={form.ip} onChange={(e) => setForm({ ...form, ip: e.target.value })} placeholder="192.168.1.10" />
            </div>
          )}
          {isServer && <p className="muted settings-hint">Terminals should connect to <strong>{lanIp}</strong> on port 8001.</p>}
          <div className="field">
            <label>Till number</label>
            <input type="number" min={1} value={form.till} onChange={(e) => setForm({ ...form, till: e.target.value })} />
          </div>
          <div className="field">
            <label>Currency symbol (Philippine peso)</label>
            <input value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })} />
          </div>
          <label className="settings-checkbox">
            <input type="checkbox" checked={form.charge_tax} onChange={(e) => setForm({ ...form, charge_tax: e.target.checked })} />
            Charge tax on sales
          </label>
          {form.charge_tax && (
            <div className="settings-tax-grid">
              <div className="field">
                <label>Tax label</label>
                <input value={form.tax} onChange={(e) => setForm({ ...form, tax: e.target.value })} placeholder="VAT" />
              </div>
              <div className="field">
                <label>Tax %</label>
                <input type="number" min={0} step="0.01" value={form.percentage} onChange={(e) => setForm({ ...form, percentage: e.target.value })} />
              </div>
            </div>
          )}
          {apiInfo && <p className="settings-api muted">Connected to <strong>{apiInfo.baseUrl}</strong></p>}
        </section>

        <section className="settings-card settings-receipt-card">
          <div className="settings-card-heading">
            <div><h2>Receipt preview</h2><p>Preview your current store details and tax settings on thermal paper.</p></div>
            <button type="button" className="btn" onClick={() => setShowReceipt(true)}>View receipt</button>
          </div>
          <div className="field settings-receipt-width">
            <label>Receipt paper width</label>
            <select value={form.receipt_width} onChange={(event) => setForm({ ...form, receipt_width: event.target.value })}>
              <option value="58">58 mm thermal</option>
              <option value="80">80 mm thermal</option>
            </select>
          </div>
          <div className="settings-receipt-summary">
            <span>Thermal receipt</span><span>{receiptWidth} mm paper</span><span>Black and white print layout</span>
          </div>
        </section>
      </div>

      <div className="panel" style={{ padding: '1rem', marginTop: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div><h2 style={{ margin: '0 0 0.2rem' }}>Data protection</h2><p className="muted" style={{ margin: 0 }}>Daily backups are kept on this POS server. Manual backups are available before major changes.</p></div>
          <div className="spacer" />
          {hasPerm('perm_transactions') && <button type="button" className="btn" disabled={dataBusy} onClick={() => downloadCsv('sales')}>Export sales history</button>}
          {hasPerm('perm_products') && <button type="button" className="btn" disabled={dataBusy} onClick={() => downloadCsv('inventory')}>Export inventory history</button>}
          <button type="button" className="btn btn-primary" disabled={dataBusy} onClick={createBackup}>{dataBusy ? 'Working…' : 'Create backup now'}</button>
        </div>
        <div style={{ overflowX: 'auto', marginTop: '1rem' }}>
          <table className="table">
            <thead><tr><th>Backup</th><th>Created</th><th>Size</th><th /></tr></thead>
            <tbody>{backups.map((backup) => <tr key={backup.name}>
              <td>{backup.name}</td><td>{new Date(backup.date).toLocaleString()}</td><td>{(backup.size / 1024 / 1024).toFixed(2)} MB</td>
              <td style={{ whiteSpace: 'nowrap' }}><button type="button" className="btn" disabled={dataBusy} onClick={() => downloadBackup(backup)}>Download</button>{' '}<button type="button" className="btn btn-danger" disabled={dataBusy} onClick={() => restoreBackup(backup)}>Restore</button></td>
            </tr>)}</tbody>
          </table>
          {!backups.length && <div className="empty">No backups found yet</div>}
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>Restoring replaces current data with the selected snapshot; the current database is backed up first. Keep a separate copy of backups for protection against device failure.</p>
      </div>

      {user?.id === 1 && <section className="panel settings-danger-zone">
        <div>
          <span className="settings-danger-eyebrow">ADMINISTRATOR ONLY</span>
          <h2>Hard reset POS data</h2>
          <p>Clear the shop’s records and return store and receipt settings to their defaults. A database backup is created first.</p>
        </div>
        <button type="button" className="btn btn-danger" disabled={dataBusy} onClick={() => { setResetPhrase(''); setResetPassword(''); setResetAcknowledged(false); setShowHardReset(true); }}>Review hard reset</button>
      </section>}

      <div className="panel" style={{ padding: '1rem', marginTop: '1rem', overflowX: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div><h2 style={{ margin: '0 0 0.2rem' }}>Activity log</h2><p className="muted" style={{ margin: 0 }}>Recent successful changes made by signed-in staff.</p></div>
          <div className="spacer" />
          <button type="button" className="btn" disabled={dataBusy} onClick={() => refreshAdminData().catch((err) => setError(err.message))}>Refresh</button>
        </div>
        <table className="table" style={{ marginTop: '0.75rem' }}>
          <thead><tr><th>Date</th><th>Staff</th><th>Action</th><th>Result</th></tr></thead>
          <tbody>{audit.map((entry) => <tr key={entry.id}><td>{new Date(entry.date).toLocaleString()}</td><td>{entry.user_name || `User ${entry.user_id}`}</td><td>{entry.method} {entry.action}</td><td>{entry.status}</td></tr>)}</tbody>
        </table>
        {!audit.length && <div className="empty">No activity recorded yet</div>}
      </div>

      <div className="settings-actions">
        <span className="muted">Receipt preview uses example sale details and your current form values.</span>
        <button type="button" className="btn btn-primary" onClick={save}>Save settings</button>
      </div>

      <Modal title="Receipt preview" open={showReceipt} onClose={() => setShowReceipt(false)} wide>
        <div className="settings-preview-toolbar">
          <p className="muted">Preview only. Example amounts are not a real transaction. Paper width: {receiptWidth} mm.</p>
        </div>
        <div className="receipt-preview-paper"><Receipt options={receiptOptions} /></div>
      </Modal>

      <Modal
        title="Hard reset POS data"
        open={showHardReset}
        onClose={() => { setShowHardReset(false); setResetPhrase(''); setResetPassword(''); setResetAcknowledged(false); }}
        wide
        className="hard-reset-modal"
        footer={<>
          <button type="button" className="btn" disabled={dataBusy} onClick={() => { setShowHardReset(false); setResetPhrase(''); setResetPassword(''); setResetAcknowledged(false); }}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={dataBusy || resetPhrase !== 'RESET ALL POS DATA' || !resetPassword || !resetAcknowledged} onClick={hardResetPos}>{dataBusy ? 'Creating backup and resetting…' : 'Reset all POS data'}</button>
        </>}
      >
        <div className="hard-reset-warning">
          <strong>This permanently clears POS records.</strong>
          <p>A safety backup is created first. If needed, restore it from Data protection.</p>
        </div>
        <div className="hard-reset-scope">
          <strong>Will be cleared</strong>
          <ul>
            <li>Products, brands, categories, customers, and staff accounts except the primary administrator.</li>
            <li>Sales, returns, register sessions, cash movements, inventory, suppliers, purchases, transfers, and history.</li>
            <li>Media library entries and activity history (the reset itself is recorded).</li>
            <li>Store profile, tax, receipt, and connection settings (returned to first-run defaults).</li>
          </ul>
          <strong>Will be kept so you can continue using the POS</strong>
          <ul>
            <li>Primary administrator account, application files, and the Main Store location.</li>
            <li>Uploaded image files remain on disk, but their media library entries and store logo setting are cleared.</li>
          </ul>
        </div>
        <div className="field">
          <label>Type <strong>RESET ALL POS DATA</strong> to continue</label>
          <input autoComplete="off" value={resetPhrase} onChange={(event) => setResetPhrase(event.target.value)} />
        </div>
        <div className="field">
          <label>Primary administrator password</label>
          <input type="password" autoComplete="current-password" value={resetPassword} onChange={(event) => setResetPassword(event.target.value)} />
        </div>
        <label className="hard-reset-acknowledge">
          <input type="checkbox" checked={resetAcknowledged} onChange={(event) => setResetAcknowledged(event.target.checked)} />
          I understand that this removes POS records and requires restoring the safety backup to recover them.
        </label>
      </Modal>
    </div>
  );
}
