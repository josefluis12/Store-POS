import { useEffect, useMemo, useState } from 'react';
import { api, DailyProfitPoint, ProfitReport, ReportBundle, ReportFilters } from '../api/client';

type ReportTab = 'profit' | 'sales' | 'sessions' | 'discounts' | 'returns' | 'inventory' | 'purchasing' | 'customers';
type ReportRow = Record<string, string | number | boolean | null | undefined>;
type Column = { key: string; label: string; money?: boolean; render?: (row: ReportRow) => string };

const tabs: { id: ReportTab; label: string }[] = [
  { id: 'profit', label: 'Profitability' }, { id: 'sales', label: 'Sales' }, { id: 'sessions', label: 'Sessions' },
  { id: 'discounts', label: 'Discounts & approvals' }, { id: 'returns', label: 'Returns & voids' },
  { id: 'inventory', label: 'Inventory' }, { id: 'purchasing', label: 'Purchasing' }, { id: 'customers', label: 'Customers' },
];

export default function ReportsView({ symbol }: { symbol: string }) {
  const [tab, setTab] = useState<ReportTab>('profit');
  const [profit, setProfit] = useState<ProfitReport | null>(null);
  const [bundle, setBundle] = useState<ReportBundle | null>(null);
  const [breakdown, setBreakdown] = useState<'daily' | 'cashiers' | 'tills' | 'locations' | 'payments' | 'categories' | 'brands'>('daily');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'profit' | 'revenue' | 'units' | 'margin'>('profit');
  const [start, setStart] = useState(() => localDateValue(new Date()));
  const [end, setEnd] = useState(() => localDateValue(new Date()));
  const [locationId, setLocationId] = useState('0');
  const [cashierId, setCashierId] = useState('0');
  const [till, setTill] = useState('0');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filters: ReportFilters = { location_id: Number(locationId), cashier_id: Number(cashierId), till: Number(till) };

  useEffect(() => {
    let active = true;
    const startDate = new Date(`${start}T00:00:00`);
    const endDate = new Date(`${end}T23:59:59.999`);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
      setError('Choose a valid report date range'); setLoading(false); return () => { active = false; };
    }
    setError(null); setLoading(true);
    const startIso = startDate.toISOString(); const endIso = endDate.toISOString();
    Promise.all([
      api.getProfitReport(startIso, endIso, new Date().getTimezoneOffset(), filters),
      api.getReportBundle(startIso, endIso, new Date().getTimezoneOffset(), filters),
    ]).then(([nextProfit, nextBundle]) => {
      if (active) { setProfit(nextProfit); setBundle(nextBundle); }
    }).catch((err) => { if (active) setError(err instanceof Error ? err.message : 'Could not load reports'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [start, end, locationId, cashierId, till]);

  const products = useMemo(() => {
    const query = search.trim().toLowerCase();
    const rows = (profit?.products || []).filter((row) => !query || row.name.toLowerCase().includes(query) || row.brand.toLowerCase().includes(query) || String(row.product_id).includes(query));
    return rows.sort((a, b) => {
      if (sort === 'revenue') return b.revenue - a.revenue;
      if (sort === 'units') return b.units_sold - a.units_sold;
      if (sort === 'margin') return (b.margin_percent ?? -Infinity) - (a.margin_percent ?? -Infinity);
      return b.profit - a.profit;
    });
  }, [profit?.products, search, sort]);

  const salesRows = (bundle?.sales[breakdown] || []) as unknown as ReportRow[];
  const exportRows = getExportRows(tab, bundle, products, salesRows);

  return (
    <div>
      <div className="panel" style={{ padding: '1rem', marginBottom: '1rem' }}>
        <div className="chips" style={{ paddingLeft: 0, border: 0, marginBottom: '0.75rem', flexWrap: 'wrap' }}>
          {tabs.map((item) => <button type="button" key={item.id} className={`chip ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)}>{item.label}</button>)}
        </div>
        <div style={{ display: 'flex', alignItems: 'end', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div style={{ marginRight: 'auto' }}><h2 style={{ margin: 0 }}>{tabs.find((item) => item.id === tab)?.label}</h2><span className="muted">Filters apply where that dimension is relevant to the report.</span></div>
          <div className="field" style={{ marginBottom: 0 }}><label htmlFor="report-start">From</label><input id="report-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></div>
          <div className="field" style={{ marginBottom: 0 }}><label htmlFor="report-end">To</label><input id="report-end" type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></div>
          <div className="field" style={{ marginBottom: 0 }}><label htmlFor="report-location">Location</label><select id="report-location" value={locationId} onChange={(e) => setLocationId(e.target.value)}><option value="0">All locations</option>{bundle?.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></div>
          <div className="field" style={{ marginBottom: 0 }}><label htmlFor="report-cashier">Cashier</label><select id="report-cashier" value={cashierId} onChange={(e) => setCashierId(e.target.value)}><option value="0">All cashiers</option>{bundle?.cashiers.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></div>
          <div className="field" style={{ marginBottom: 0 }}><label htmlFor="report-till">Till</label><select id="report-till" value={till} onChange={(e) => setTill(e.target.value)}><option value="0">All tills</option>{bundle?.tills.map((row) => <option key={row} value={row}>Till {row}</option>)}</select></div>
          <button type="button" className="btn" onClick={() => downloadCsv(`${tab}-report.csv`, exportRows)} disabled={!exportRows.length}>Export CSV</button>
        </div>
      </div>

      {error && <div className="error" style={{ marginBottom: '1rem' }}>{error}</div>}
      {loading && <div className="muted" style={{ marginBottom: '0.75rem' }}>Updating report…</div>}
      {!bundle && !loading && <div className="empty">No report data loaded.</div>}

      {tab === 'profit' && <ProfitabilityView profit={profit} products={products} symbol={symbol} search={search} setSearch={setSearch} sort={sort} setSort={setSort} />}
      {tab === 'sales' && bundle && <SalesView bundle={bundle} breakdown={breakdown} setBreakdown={setBreakdown} symbol={symbol} />}
      {tab === 'sessions' && bundle && <SessionsView rows={bundle.sessions} symbol={symbol} />}
      {tab === 'discounts' && bundle && <DiscountsView bundle={bundle} symbol={symbol} />}
      {tab === 'returns' && bundle && <ReturnsView bundle={bundle} symbol={symbol} />}
      {tab === 'inventory' && bundle && <InventoryView bundle={bundle} symbol={symbol} />}
      {tab === 'purchasing' && bundle && <PurchasingView bundle={bundle} symbol={symbol} />}
      {tab === 'customers' && bundle && <CustomersView rows={bundle.customers} symbol={symbol} />}
    </div>
  );
}

function ProfitabilityView({ profit, products, symbol, search, setSearch, sort, setSort }: {
  profit: ProfitReport | null; products: ProfitReport['products']; symbol: string; search: string;
  setSearch: (value: string) => void; sort: 'profit' | 'revenue' | 'units' | 'margin'; setSort: (value: 'profit' | 'revenue' | 'units' | 'margin') => void;
}) {
  return <>
    <div className="page-grid report-kpis">
      <Metric label="Net sales" value={money(symbol, profit?.revenue || 0)} />
      <Metric label="Cost of goods sold" value={money(symbol, profit?.cost || 0)} />
      <Metric label="Gross profit" value={money(symbol, profit?.profit || 0)} />
    </div>
    <div className="page-grid report-charts" style={{ marginTop: '1rem' }}>
      <DailyChart title="Daily net sales" subtitle="After discounts and refunds · tax excluded" data={profit?.daily || []} valueKey="revenue" symbol={symbol} color="#2670a8" />
      <DailyChart title="Daily gross profit" subtitle="Net sales less cost of goods sold" data={profit?.daily || []} valueKey="profit" symbol={symbol} color="#0b6e4f" />
    </div>
    <div className="panel" style={{ padding: '1rem', marginTop: '1rem' }}>
      <strong>{profit?.sales_count || 0}</strong> paid sales included.
      {(profit?.missing_cost_items || 0) > 0 && <div className="error" style={{ marginTop: '0.75rem' }}>{profit?.missing_cost_items} sold item(s) have no recorded cost snapshot. Profit for those items may be incomplete.</div>}
    </div>
    <div className="panel" style={{ padding: 0, marginTop: '1rem', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'end', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap', padding: '1rem', borderBottom: '1px solid var(--line)' }}>
        <div><h3 style={{ margin: '0 0 0.25rem' }}>Profit by product</h3><span className="muted">Ranked by gross profit · returned quantities and refunds included</span></div>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div className="field" style={{ margin: 0 }}><label htmlFor="profit-product-search">Search product</label><input id="profit-product-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or product ID" /></div>
          <div className="field" style={{ margin: 0 }}><label htmlFor="profit-product-sort">Sort by</label><select id="profit-product-sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="profit">Gross profit</option><option value="revenue">Net sales</option><option value="units">Units sold</option><option value="margin">Margin</option></select></div>
        </div>
      </div>
      <ReportTable symbol={symbol} rows={products as unknown as ReportRow[]} columns={[
        { key: 'name', label: 'Product' }, { key: 'brand', label: 'Brand' }, { key: 'units_sold', label: 'Units sold' }, { key: 'units_returned', label: 'Returned' },
        { key: 'revenue', label: 'Net sales', money: true }, { key: 'cost', label: 'COGS', money: true }, { key: 'profit', label: 'Gross profit', money: true }, { key: 'margin_percent', label: 'Margin', render: (row) => row.margin_percent == null ? '—' : `${Number(row.margin_percent).toFixed(1)}%` },
      ]} empty="No product sales or returns in this date range" />
    </div>
  </>;
}

function SalesView({ bundle, breakdown, setBreakdown, symbol }: { bundle: ReportBundle; breakdown: 'daily' | 'cashiers' | 'tills' | 'locations' | 'payments' | 'categories' | 'brands'; setBreakdown: (v: 'daily' | 'cashiers' | 'tills' | 'locations' | 'payments' | 'categories' | 'brands') => void; symbol: string }) {
  const rows = bundle.sales[breakdown] as unknown as ReportRow[];
  const productDimension = breakdown === 'categories' || breakdown === 'brands';
  const dimensionLabel = { daily: 'day', cashiers: 'cashier', tills: 'till', locations: 'location', payments: 'payment method', categories: 'category', brands: 'brand' }[breakdown];
  return <>
    <div className="page-grid report-kpis">
      <Metric label="Net sales" value={money(symbol, bundle.totals.net_total)} />
      <Metric label="Discounts" value={money(symbol, bundle.totals.discounts)} />
      <Metric label="Tax charged" value={money(symbol, bundle.totals.tax)} />
      <Metric label="Refunds" value={money(symbol, bundle.totals.refunds)} />
      <Metric label="Average sale" value={money(symbol, bundle.totals.average_sale)} />
    </div>
    <div className="panel" style={{ padding: '1rem', marginTop: '1rem' }}>
      <div className="field" style={{ maxWidth: 280, marginBottom: 0 }}><label htmlFor="sales-breakdown">Break down by</label><select id="sales-breakdown" value={breakdown} onChange={(e) => setBreakdown(e.target.value as typeof breakdown)}><option value="daily">Day</option><option value="cashiers">Cashier</option><option value="tills">Till</option><option value="locations">Location</option><option value="payments">Payment method</option><option value="categories">Category</option><option value="brands">Brand</option></select></div>
    </div>
    <div className="panel" style={{ padding: 0, marginTop: '1rem', overflow: 'hidden' }}>
      <div style={{ padding: '1rem', borderBottom: '1px solid var(--line)' }}><strong>Sales by {dimensionLabel}</strong></div>
      <ReportTable symbol={symbol} rows={rows} columns={productDimension ? [
        { key: breakdown === 'brands' ? 'brand' : 'category', label: dimensionLabel[0].toUpperCase() + dimensionLabel.slice(1) }, { key: 'units_sold', label: 'Units sold' }, { key: 'net_sales', label: 'Net sales', money: true }, { key: 'cost', label: 'COGS', money: true }, { key: 'gross_profit', label: 'Gross profit', money: true },
      ] : [
        { key: breakdown === 'daily' ? 'date' : breakdown === 'cashiers' ? 'cashier' : breakdown === 'tills' ? 'till' : breakdown === 'locations' ? 'location' : 'payment_method', label: dimensionLabel[0].toUpperCase() + dimensionLabel.slice(1), render: breakdown === 'tills' ? (row) => `Till ${row.till}` : undefined },
        { key: 'sales_count', label: 'Sales' }, { key: 'gross_sales', label: 'Subtotal', money: true }, { key: 'discounts', label: 'Discounts', money: true }, { key: 'tax', label: 'Tax', money: true }, { key: 'refunds', label: 'Refunds', money: true }, { key: 'net_total', label: 'Net total', money: true }, { key: 'average_sale', label: 'Average sale', money: true },
      ]} empty={`No sales by ${dimensionLabel} in this date range`} />
    </div>
  </>;
}

function SessionsView({ rows, symbol }: { rows: ReportBundle['sessions']; symbol: string }) {
  return <div className="panel" style={{ padding: 0, overflow: 'hidden' }}><div style={{ padding: '1rem', borderBottom: '1px solid var(--line)' }}><strong>Register sessions and cash variance</strong><div className="muted">Expected cash is calculated from float, cash sales, cash refunds, voids, and cash movements.</div></div><ReportTable symbol={symbol} rows={rows as unknown as ReportRow[]} columns={[
    { key: 'opened_at', label: 'Opened', render: (row) => dateTime(row.opened_at) }, { key: 'closed_at', label: 'Closed', render: (row) => row.closed_at ? dateTime(row.closed_at) : 'Open' },
    { key: 'till', label: 'Till' }, { key: 'opened_by', label: 'Cashier' }, { key: 'location_name', label: 'Location' }, { key: 'transaction_count', label: 'Sales' },
    { key: 'cash_sales', label: 'Cash sales', money: true }, { key: 'card_sales', label: 'Card sales', money: true }, { key: 'cash_refunds', label: 'Cash refunds', money: true },
    { key: 'card_refunds', label: 'Card refunds', money: true }, { key: 'cash_in', label: 'Cash in', money: true }, { key: 'cash_out', label: 'Cash out', money: true }, { key: 'expected_cash', label: 'Expected cash', money: true },
    { key: 'closing_counted', label: 'Counted', money: true }, { key: 'variance', label: 'Variance', money: true },
  ]} empty="No register sessions overlap this date range" /></div>;
}

function DiscountsView({ bundle, symbol }: { bundle: ReportBundle; symbol: string }) {
  return <>
    <div className="page-grid report-kpis"><Metric label="Discount value" value={money(symbol, bundle.totals.discounts)} /><Metric label="Discounted sales" value={String(bundle.discounts.length)} /><Metric label="Manager approvals" value={String(bundle.approvals.length)} /></div>
    <div className="panel" style={{ padding: 0, marginTop: '1rem', overflow: 'hidden' }}><div style={{ padding: '1rem' }}><strong>Discounted sales</strong></div><ReportTable symbol={symbol} rows={bundle.discounts as unknown as ReportRow[]} columns={[
      { key: 'date', label: 'Date', render: (row) => dateTime(row.date) }, { key: 'sale_id', label: 'Sale' }, { key: 'cashier', label: 'Cashier' }, { key: 'location', label: 'Location' }, { key: 'till', label: 'Till' }, { key: 'subtotal', label: 'Subtotal', money: true }, { key: 'benefit_type', label: 'SC/PWD type', render: (row) => row.benefit_type === 'senior' ? 'Senior Citizen' : row.benefit_type === 'pwd' ? 'PWD' : '—' }, { key: 'beneficiary_name', label: 'Beneficiary' }, { key: 'beneficiary_id', label: 'SC/PWD ID' }, { key: 'vat_exempt_sales', label: 'VAT-exempt sales', money: true }, { key: 'vatable_sales', label: 'VATable sales', money: true }, { key: 'vat_exemption', label: 'VAT not charged (info)', money: true }, { key: 'discount', label: 'Discount', money: true }, { key: 'discount_reason', label: 'Reason' }, { key: 'total', label: 'Total', money: true },
    ]} empty="No discounted sales in this date range" /></div>
    <div className="panel" style={{ padding: 0, marginTop: '1rem', overflow: 'hidden' }}><div style={{ padding: '1rem' }}><strong>Manager approvals</strong></div><ReportTable symbol={symbol} rows={bundle.approvals as unknown as ReportRow[]} columns={[{ key: 'date', label: 'Date', render: (row) => dateTime(row.date) }, { key: 'approver', label: 'Approved by' }, { key: 'action', label: 'Action' }]} empty="No manager exception approvals in this date range" /></div>
  </>;
}

function ReturnsView({ bundle, symbol }: { bundle: ReportBundle; symbol: string }) {
  return <>
    <div className="page-grid report-kpis"><Metric label="Refunds" value={money(symbol, bundle.returns.reduce((sum, row) => sum + row.refund_amount, 0) + bundle.voids.reduce((sum, row) => sum + Number(row.refund_amount || 0), 0))} /><Metric label="Items returned" value={String(bundle.returns.reduce((sum, row) => sum + row.quantity, 0))} /><Metric label="Voided sales" value={String(bundle.voids.length)} /></div>
    <div className="panel" style={{ padding: 0, marginTop: '1rem', overflow: 'hidden' }}><div style={{ padding: '1rem' }}><strong>Returns</strong></div><ReportTable symbol={symbol} rows={bundle.returns as unknown as ReportRow[]} columns={[
      { key: 'date', label: 'Date', render: (row) => dateTime(row.date) }, { key: 'sale_id', label: 'Sale' }, { key: 'staff', label: 'Staff' }, { key: 'reason', label: 'Reason' }, { key: 'quantity', label: 'Units' }, { key: 'refund_amount', label: 'Refund', money: true }, { key: 'refund_method', label: 'Tender' }, { key: 'restocked', label: 'Restocked', render: (row) => row.restocked ? 'Yes' : 'No' }, { key: 'location', label: 'Location' },
    ]} empty="No returns in this date range" /></div>
    <div className="panel" style={{ padding: 0, marginTop: '1rem', overflow: 'hidden' }}><div style={{ padding: '1rem' }}><strong>Voids</strong></div><ReportTable symbol={symbol} rows={bundle.voids as unknown as ReportRow[]} columns={[{ key: 'date', label: 'Date', render: (row) => dateTime(row.date) }, { key: 'sale_id', label: 'Sale' }, { key: 'staff', label: 'Staff' }, { key: 'reason', label: 'Reason' }, { key: 'refund_amount', label: 'Refund', money: true }, { key: 'refund_method', label: 'Tender' }, { key: 'location', label: 'Location' }]} empty="No voided sales in this date range" /></div>
  </>;
}

function InventoryView({ bundle, symbol }: { bundle: ReportBundle; symbol: string }) {
  const low = bundle.inventory.filter((row) => row.reorder_level > 0 && row.quantity <= row.reorder_level);
  return <>
    <div className="page-grid report-kpis"><Metric label="Tracked products" value={String(bundle.inventory.length)} /><Metric label="At or below reorder level" value={String(low.length)} /><Metric label="Stock value" value={money(symbol, bundle.inventory.reduce((sum, row) => sum + Number(row.stock_value || 0), 0))} /></div>
    <div className="panel" style={{ padding: 0, marginTop: '1rem', overflow: 'hidden' }}><div style={{ padding: '1rem' }}><strong>Current stock by location</strong></div><ReportTable symbol={symbol} rows={bundle.inventory as unknown as ReportRow[]} columns={[
      { key: 'product_id', label: 'ID' }, { key: 'name', label: 'Product' }, { key: 'brand', label: 'Brand' }, { key: 'category', label: 'Category' }, { key: 'location', label: 'Location' }, { key: 'quantity', label: 'On hand' }, { key: 'reorder_level', label: 'Reorder at' }, { key: 'cost_price', label: 'Unit cost', money: true }, { key: 'stock_value', label: 'Stock value', money: true }, { key: 'reorder_level', label: 'Status', render: (row) => Number(row.reorder_level) > 0 && Number(row.quantity) <= Number(row.reorder_level) ? 'REORDER' : 'OK' },
    ]} empty="No tracked inventory" /></div>
    <div className="panel" style={{ padding: 0, marginTop: '1rem', overflow: 'hidden' }}><div style={{ padding: '1rem' }}><strong>Stock movements in date range</strong></div><ReportTable symbol={symbol} rows={bundle.movements as unknown as ReportRow[]} columns={[
      { key: 'date', label: 'Date', render: (row) => dateTime(row.date) }, { key: 'location_name', label: 'Location' }, { key: 'product_name', label: 'Product' }, { key: 'brand', label: 'Brand' }, { key: 'reference_type', label: 'Type' }, { key: 'change_qty', label: 'Change' }, { key: 'quantity_after', label: 'On hand' }, { key: 'value_change', label: 'Value change', money: true }, { key: 'reason', label: 'Reason' }, { key: 'user_name', label: 'Staff' },
    ]} empty="No stock movements in this date range" /></div>
  </>;
}

function PurchasingView({ bundle, symbol }: { bundle: ReportBundle; symbol: string }) {
  return <>
    <div className="page-grid report-kpis"><Metric label="Purchase orders" value={String(bundle.purchasing.orders.length)} /><Metric label="Units still due" value={String(bundle.purchasing.orders.reduce((sum, row) => sum + row.pending_units, 0))} /><Metric label="Received stock spend" value={money(symbol, bundle.purchasing.orders.reduce((sum, row) => sum + row.received_spend, 0))} /></div>
    <div className="panel" style={{ padding: 0, marginTop: '1rem', overflow: 'hidden' }}><div style={{ padding: '1rem' }}><strong>By supplier</strong></div><ReportTable symbol={symbol} rows={bundle.purchasing.suppliers as unknown as ReportRow[]} columns={[{ key: 'supplier', label: 'Supplier' }, { key: 'orders', label: 'Orders' }, { key: 'ordered_units', label: 'Ordered' }, { key: 'received_units', label: 'Received' }, { key: 'pending_units', label: 'Pending' }, { key: 'received_spend', label: 'Received spend', money: true }]} empty="No purchase orders in this date range" /></div>
    <div className="panel" style={{ padding: 0, marginTop: '1rem', overflow: 'hidden' }}><div style={{ padding: '1rem' }}><strong>Purchase orders</strong></div><ReportTable symbol={symbol} rows={bundle.purchasing.orders as unknown as ReportRow[]} columns={[{ key: 'created_at', label: 'Created', render: (row) => dateTime(row.created_at) }, { key: 'reference', label: 'Reference' }, { key: 'supplier', label: 'Supplier' }, { key: 'location', label: 'Location' }, { key: 'status', label: 'Status' }, { key: 'ordered_units', label: 'Ordered' }, { key: 'received_units', label: 'Received' }, { key: 'pending_units', label: 'Pending' }, { key: 'received_spend', label: 'Spend received', money: true }]} empty="No purchase orders in this date range" /></div>
  </>;
}

function CustomersView({ rows, symbol }: { rows: ReportBundle['customers']; symbol: string }) {
  return <div className="panel" style={{ padding: 0, overflow: 'hidden' }}><div style={{ padding: '1rem' }}><strong>Customer sales and repeat visits</strong></div><ReportTable symbol={symbol} rows={rows as unknown as ReportRow[]} columns={[{ key: 'customer', label: 'Customer' }, { key: 'sales_count', label: 'Sales' }, { key: 'total', label: 'Sales total', money: true }, { key: 'refunds', label: 'Refunds', money: true }, { key: 'net_total', label: 'Net spend', money: true }, { key: 'discounts', label: 'Discounts', money: true }, { key: 'first_sale', label: 'First sale', render: (row) => dateTime(row.first_sale) }, { key: 'last_sale', label: 'Last sale', render: (row) => dateTime(row.last_sale) }]} empty="No named customer sales in this date range" /></div>;
}

function Metric({ label, value }: { label: string; value: string }) { return <div className="panel report-kpi"><div className="muted">{label}</div><strong>{value}</strong></div>; }

function ReportTable({ rows, columns, symbol, empty }: { rows: ReportRow[]; columns: Column[]; symbol: string; empty: string }) {
  return <div style={{ overflowX: 'auto' }}><table className="table"><thead><tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr></thead><tbody>
    {rows.map((row, index) => <tr key={String(row.id ?? row.sale_id ?? `${index}-${row.name ?? row.date ?? ''}`)}>{columns.map((column) => {
      const value = row[column.key];
      const display = column.render ? column.render(row) : column.money ? money(symbol, Number(value) || 0) : value == null || value === '' ? '—' : String(value);
      return <td key={column.key}>{display}</td>;
    })}</tr>)}
    {!rows.length && <tr><td colSpan={columns.length} className="empty">{empty}</td></tr>}
  </tbody></table></div>;
}

function getExportRows(tab: ReportTab, bundle: ReportBundle | null, products: ProfitReport['products'], salesRows: ReportRow[]): ReportRow[] {
  if (!bundle) return [];
  if (tab === 'profit') return products as unknown as ReportRow[];
  if (tab === 'sales') return salesRows as ReportRow[];
  if (tab === 'sessions') return bundle.sessions as unknown as ReportRow[];
  if (tab === 'discounts') return [...bundle.discounts, ...bundle.approvals.map((row) => ({ ...row, report_type: 'manager approval' }))] as unknown as ReportRow[];
  if (tab === 'returns') return [...bundle.returns.map((row) => ({ ...row, event_type: 'return' })), ...bundle.voids.map((row) => ({ ...row, event_type: 'void' }))] as unknown as ReportRow[];
  if (tab === 'inventory') return bundle.inventory as unknown as ReportRow[];
  if (tab === 'purchasing') return bundle.purchasing.orders as unknown as ReportRow[];
  return bundle.customers as unknown as ReportRow[];
}

function downloadCsv(filename: string, rows: ReportRow[]) {
  if (!rows.length) return;
  const columns = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
  const escape = (value: unknown) => {
    const raw = String(value ?? '');
    const safe = /^[=+@-]/.test(raw.trimStart()) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const body = [columns, ...rows.map((row) => columns.map((key) => row[key]))].map((line) => line.map(escape).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
}

function DailyChart({ title, subtitle, data, valueKey, symbol, color }: { title: string; subtitle: string; data: DailyProfitPoint[]; valueKey: 'revenue' | 'profit'; symbol: string; color: string }) {
  const width = 720, height = 260, left = 58, right = 14, top = 16, bottom = 44;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const min = data.reduce((value, point) => Math.min(value, point[valueKey]), 0);
  const max = data.reduce((value, point) => Math.max(value, point[valueKey]), 0);
  const span = max - min || 1;
  const y = (value: number) => top + ((max - value) / span) * plotHeight;
  const zeroY = y(0), slotWidth = data.length ? plotWidth / data.length : plotWidth;
  const barWidth = Math.max(1, Math.min(28, slotWidth * 0.65)), labelEvery = Math.max(1, Math.ceil(data.length / 6));
  return <div className="panel" style={{ padding: '1rem', minWidth: 0 }}><h3 style={{ margin: '0 0 0.2rem' }}>{title}</h3><div className="muted" style={{ fontSize: '0.82rem', marginBottom: '0.75rem' }}>{subtitle}</div>
    {!data.length ? <div className="empty">No days in this date range</div> : <div style={{ width: '100%', overflowX: 'auto' }}><svg role="img" aria-label={`${title} chart`} viewBox={`0 0 ${width} ${height}`} style={{ display: 'block', width: data.length > 120 ? Math.max(width, data.length * 5) : '100%', minWidth: data.length > 120 ? width : 340, height: 'auto' }}>
      {[0, 1, 2, 3].map((index) => { const value = max - span * index / 3, lineY = y(value); return <g key={index}><line x1={left} x2={width - right} y1={lineY} y2={lineY} stroke="var(--line)" /><text x={left - 8} y={lineY + 4} textAnchor="end" fill="var(--muted)" fontSize="11">{symbol}{Math.round(value).toLocaleString()}</text></g>; })}
      <line x1={left} x2={width - right} y1={zeroY} y2={zeroY} stroke="var(--muted)" />
      {data.map((point, index) => { const value = point[valueKey], valueY = y(value), barHeight = Math.max(1, Math.abs(zeroY - valueY)), x = left + index * slotWidth + (slotWidth - barWidth) / 2, showLabel = index % labelEvery === 0 || index === data.length - 1; return <g key={point.date}><rect x={x} y={Math.min(valueY, zeroY)} width={barWidth} height={barHeight} rx="2" fill={color} opacity="0.86"><title>{`${point.date}: ${symbol}${value.toFixed(2)} · ${point.sales_count} sales · ${point.returns_count} returns`}</title></rect>{showLabel && <text x={left + index * slotWidth + slotWidth / 2} y={height - 16} textAnchor="middle" fill="var(--muted)" fontSize="11">{point.date.slice(5, 7)}/{point.date.slice(8, 10)}</text>}</g>; })}
    </svg></div>}
  </div>;
}

function localDateValue(date: Date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }
function money(symbol: string, value: number) { return `${symbol}${Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
function dateTime(value: unknown) { return value ? new Date(String(value)).toLocaleString() : '—'; }
