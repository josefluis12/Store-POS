import { Router } from 'express';
import { getDb } from '../db.js';
import { requirePerm } from '../auth.js';

const router = Router();

function dateRange(req) {
  const start = new Date(String(req.query.start || ''));
  const end = new Date(String(req.query.end || ''));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return null;
  return { start: start.toISOString(), end: end.toISOString() };
}

function reportDay(value, offset) {
  return new Date(new Date(value).getTime() - offset * 60000).toISOString().slice(0, 10);
}

function sumBy(rows, keyFor, make = () => ({})) {
  const groups = new Map();
  for (const row of rows) {
    const key = String(keyFor(row));
    if (!groups.has(key)) groups.set(key, make(row));
    const group = groups.get(key);
    group.sales_count = (group.sales_count || 0) + 1;
    group.gross_sales = (group.gross_sales || 0) + Number(row.subtotal || 0);
    group.discounts = (group.discounts || 0) + Number(row.discount || 0);
    group.tax = (group.tax || 0) + Number(row.tax || 0);
    group.total = (group.total || 0) + Number(row.total || 0);
    group.refunds = (group.refunds || 0) + Number(row.returned_total || 0);
    group.net_total = (group.net_total || 0) + Number(row.total || 0) - Number(row.returned_total || 0);
  }
  return Array.from(groups.values()).map((row) => ({
    ...row,
    gross_sales: round(row.gross_sales), discounts: round(row.discounts), tax: round(row.tax),
    total: round(row.total), refunds: round(row.refunds), net_total: round(row.net_total),
    average_sale: row.sales_count ? round(row.net_total / row.sales_count) : 0,
  }));
}

function round(value) { return Math.round((Number(value) || 0) * 100) / 100; }

router.get('/bundle', requirePerm('perm_reports'), (req, res) => {
  const range = dateRange(req);
  if (!range) return res.status(400).json({ error: 'Choose a valid report date range' });
  const offsetRaw = Number.parseInt(String(req.query.tz_offset ?? '0'), 10);
  const offset = Number.isFinite(offsetRaw) ? offsetRaw : 0;
  const locationId = Number.parseInt(String(req.query.location_id || '0'), 10) || 0;
  const cashierId = Number.parseInt(String(req.query.cashier_id || '0'), 10) || 0;
  const tillNumber = Number.parseInt(String(req.query.till || '0'), 10) || 0;
  const db = getDb();

  let salesSql = `SELECT t.*, COALESCE(l.name, 'Unknown location') AS location_name,
      COALESCE((SELECT SUM(r.refund_amount) FROM transaction_returns r WHERE r.transaction_id = t.id AND r.date >= ? AND r.date <= ?), 0) AS returned_total
    FROM transactions t LEFT JOIN locations l ON l.id = t.location_id
    WHERE t.status = 1 AND t.date >= ? AND t.date <= ?`;
  const salesParams = [range.start, range.end, range.start, range.end];
  if (locationId) { salesSql += ' AND t.location_id = ?'; salesParams.push(locationId); }
  if (cashierId) { salesSql += ' AND t.user_id = ?'; salesParams.push(cashierId); }
  if (tillNumber) { salesSql += ' AND t.till = ?'; salesParams.push(tillNumber); }
  const sales = db.prepare(`${salesSql} ORDER BY t.date`).all(...salesParams);
  const locations = db.prepare('SELECT id, name FROM locations ORDER BY name').all();
  const cashiers = db.prepare('SELECT id, fullname AS name FROM users ORDER BY fullname').all();
  const tills = db.prepare('SELECT DISTINCT till FROM register_sessions UNION SELECT DISTINCT till FROM transactions ORDER BY till').all();
  const products = db.prepare('SELECT id, name, brand, category, cost_price, cost_initialized, stock, reorder_level FROM products').all();
  const productById = new Map(products.map((row) => [Number(row.id), row]));
  const totals = sales.reduce((out, row) => {
    out.sales_count += 1;
    out.gross_sales += Number(row.subtotal) || 0;
    out.discounts += Number(row.discount) || 0;
    out.tax += Number(row.tax) || 0;
    out.total += Number(row.total) || 0;
    out.refunds += Number(row.returned_total) || 0;
    return out;
  }, { sales_count: 0, gross_sales: 0, discounts: 0, tax: 0, total: 0, refunds: 0 });
  Object.keys(totals).forEach((key) => { if (key !== 'sales_count') totals[key] = round(totals[key]); });
  totals.net_total = round(totals.total - totals.refunds);
  totals.average_sale = totals.sales_count ? round(totals.net_total / totals.sales_count) : 0;
  const byDay = sumBy(sales, (row) => reportDay(row.date, offset), (row) => ({ date: reportDay(row.date, offset) }));
  const byCashier = sumBy(sales, (row) => row.user_id, (row) => ({ user_id: Number(row.user_id), cashier: row.user_name || 'Unknown' }));
  const byTill = sumBy(sales, (row) => row.till, (row) => ({ till: Number(row.till) }));
  const byLocation = sumBy(sales, (row) => row.location_id, (row) => ({ location_id: Number(row.location_id), location: row.location_name }));
  const byPayment = sumBy(sales, (row) => row.payment_type, (row) => ({ payment_type: Number(row.payment_type), payment_method: Number(row.payment_type) === 3 ? 'Card' : 'Cash' }));

  const categoryTotals = new Map();
  const brandTotals = new Map();
  for (const sale of sales) {
    let items = [];
    try { items = JSON.parse(sale.items_json || '[]'); } catch { items = []; }
    const subtotal = items.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 0), 0);
    const factor = subtotal > 0 ? Math.max(0, subtotal - (Number(sale.discount) || 0)) / subtotal : 0;
    for (const item of items) {
      const product = productById.get(Number(item.id));
      const category = product?.category || 'Uncategorized';
      if (!categoryTotals.has(category)) categoryTotals.set(category, { category, units_sold: 0, sales: 0, cost: 0 });
      const row = categoryTotals.get(category);
      const quantity = Number(item.quantity) || 0;
      row.units_sold += quantity;
      const lineGross = (Number(item.price) || 0) * quantity;
      const lineSales = item.discount_amount != null ? lineGross - (Number(item.discount_amount) || 0) : lineGross * factor;
      row.sales += lineSales;
      row.cost += (Number(item.cost_price ?? product?.cost_price) || 0) * quantity;

      const brand = String(item.brand ?? product?.brand ?? '').trim() || 'Unbranded';
      if (!brandTotals.has(brand)) brandTotals.set(brand, { brand, units_sold: 0, sales: 0, cost: 0 });
      const brandRow = brandTotals.get(brand);
      brandRow.units_sold += quantity;
      brandRow.sales += lineSales;
      brandRow.cost += (Number(item.cost_price ?? product?.cost_price) || 0) * quantity;
    }
  }
  const byCategory = Array.from(categoryTotals.values()).map((row) => ({
    category: row.category, units_sold: row.units_sold, net_sales: round(row.sales), cost: round(row.cost),
    gross_profit: round(row.sales - row.cost),
  })).sort((a, b) => b.net_sales - a.net_sales);
  const byBrand = Array.from(brandTotals.values()).map((row) => ({
    brand: row.brand, units_sold: row.units_sold, net_sales: round(row.sales), cost: round(row.cost),
    gross_profit: round(row.sales - row.cost),
  })).sort((a, b) => b.net_sales - a.net_sales);

  let sessionsSql = `SELECT s.*, l.name AS location_name FROM register_sessions s
    LEFT JOIN locations l ON l.id = s.location_id
    WHERE s.opened_at <= ? AND (s.closed_at = '' OR s.closed_at >= ?)`;
  const sessionParams = [range.end, range.start];
  if (locationId) { sessionsSql += ' AND s.location_id = ?'; sessionParams.push(locationId); }
  if (cashierId) { sessionsSql += ' AND s.opened_by_id = ?'; sessionParams.push(cashierId); }
  if (tillNumber) { sessionsSql += ' AND s.till = ?'; sessionParams.push(tillNumber); }
  const sessions = db.prepare(`${sessionsSql} ORDER BY s.opened_at DESC`).all(...sessionParams).map((session) => {
    const tender = db.prepare(`SELECT payment_type, COALESCE(SUM(total), 0) AS amount, COUNT(*) AS count
      FROM transactions WHERE register_session_id = ? AND status IN (1, 2) GROUP BY payment_type`).all(session.id);
    const returns = db.prepare(`SELECT CASE WHEN r.refund_method IN ('cash', 'card') THEN r.refund_method
        WHEN t.payment_type = 3 THEN 'card' ELSE 'cash' END AS method, COALESCE(SUM(r.refund_amount), 0) AS amount
      FROM transaction_returns r JOIN transactions t ON t.id = r.transaction_id
      WHERE (r.register_session_id = ? OR (r.register_session_id = 0 AND t.register_session_id = ?)) GROUP BY method`).all(session.id, session.id);
    const cashMoves = db.prepare(`SELECT COALESCE(SUM(CASE WHEN type='in' THEN amount ELSE 0 END),0) AS cash_in,
      COALESCE(SUM(CASE WHEN type='out' THEN amount ELSE 0 END),0) AS cash_out FROM register_cash_movements WHERE session_id = ?`).get(session.id);
    const tenderFor = (type) => tender.find((row) => Number(row.payment_type) === type) || { amount: 0, count: 0 };
    const refundFor = (method) => Number(returns.find((row) => row.method === method)?.amount) || 0;
    const cashSales = Number(tenderFor(1).amount) || 0;
    const cardSales = Number(tenderFor(3).amount) || 0;
    const cashRefunds = refundFor('cash');
    const cardRefunds = refundFor('card');
    const voidRefunds = db.prepare(`SELECT COALESCE(SUM(CASE WHEN method='cash' THEN void_refund_amount ELSE 0 END),0) AS cash,
      COALESCE(SUM(CASE WHEN method='card' THEN void_refund_amount ELSE 0 END),0) AS card FROM (
        SELECT void_refund_amount, CASE WHEN void_refund_method IN ('cash','card') THEN void_refund_method
          WHEN payment_type=3 THEN 'card' ELSE 'cash' END AS method FROM transactions
        WHERE (void_refund_session_id = ? OR (void_refund_session_id = 0 AND register_session_id = ?)) AND status = 2
      )`).get(session.id, session.id);
    const expected = round(Number(session.opening_float) + cashSales - cashRefunds - Number(voidRefunds.cash || 0)
      + Number(cashMoves.cash_in || 0) - Number(cashMoves.cash_out || 0));
    return { ...session, cash_sales: round(cashSales), card_sales: round(cardSales), cash_refunds: round(cashRefunds + Number(voidRefunds.cash || 0)),
      card_refunds: round(cardRefunds + Number(voidRefunds.card || 0)), cash_in: round(cashMoves.cash_in), cash_out: round(cashMoves.cash_out),
      transaction_count: tender.reduce((sum, row) => sum + Number(row.count), 0), expected_cash: expected,
      variance: session.status === 'closed' ? round(Number(session.closing_counted) - expected) : null };
  });

  let discountsSql = `SELECT t.id AS sale_id, t.date, t.user_name AS cashier, t.till, l.name AS location,
      t.subtotal, t.discount, t.discount_reason, t.benefit_type, t.beneficiary_name, t.beneficiary_id, t.sc_pwd_discount,
      t.vat_exempt_sales, t.vat_exemption, t.vatable_sales, t.total, t.customer_name
    FROM transactions t LEFT JOIN locations l ON l.id = t.location_id
    WHERE t.status = 1 AND t.discount > 0 AND t.date >= ? AND t.date <= ?`;
  const discountParams = [range.start, range.end];
  if (locationId) { discountsSql += ' AND t.location_id = ?'; discountParams.push(locationId); }
  if (cashierId) { discountsSql += ' AND t.user_id = ?'; discountParams.push(cashierId); }
  if (tillNumber) { discountsSql += ' AND t.till = ?'; discountParams.push(tillNumber); }
  const discounts = db.prepare(`${discountsSql} ORDER BY t.date DESC`).all(...discountParams);
  const approvals = db.prepare(`SELECT id, date, user_name AS approver, action FROM audit_logs
    WHERE method = 'APPROVAL' AND date >= ? AND date <= ? ORDER BY date DESC`).all(range.start, range.end);

  let returnsSql = `SELECT r.*, t.till, t.location_id, l.name AS location, t.customer_name
    FROM transaction_returns r JOIN transactions t ON t.id = r.transaction_id LEFT JOIN locations l ON l.id = t.location_id
    WHERE r.date >= ? AND r.date <= ?`;
  const returnParams = [range.start, range.end];
  if (locationId) { returnsSql += ' AND t.location_id = ?'; returnParams.push(locationId); }
  if (cashierId) { returnsSql += ' AND t.user_id = ?'; returnParams.push(cashierId); }
  if (tillNumber) { returnsSql += ' AND t.till = ?'; returnParams.push(tillNumber); }
  const returns = db.prepare(`${returnsSql} ORDER BY r.date DESC`).all(...returnParams).map((row) => {
    let items = [];
    try { items = JSON.parse(row.items_json || '[]'); } catch { items = []; }
    return { id: row.id, sale_id: row.transaction_id, date: row.date, staff: row.user_name, reason: row.reason,
      refund_amount: Number(row.refund_amount) || 0, refund_method: row.refund_method, restocked: !!row.restocked,
      quantity: items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0), till: row.till, location: row.location, customer: row.customer_name };
  });
  let voidsSql = `SELECT t.id AS sale_id, t.voided_at AS date, t.voided_by AS staff, t.void_reason AS reason,
      t.void_refund_amount AS refund_amount, t.void_refund_method AS refund_method, t.till, l.name AS location, t.customer_name
    FROM transactions t LEFT JOIN locations l ON l.id = t.location_id
    WHERE t.status = 2 AND t.voided_at >= ? AND t.voided_at <= ?`;
  const voidParams = [range.start, range.end];
  if (locationId) { voidsSql += ' AND t.location_id = ?'; voidParams.push(locationId); }
  if (cashierId) { voidsSql += ' AND t.user_id = ?'; voidParams.push(cashierId); }
  if (tillNumber) { voidsSql += ' AND t.till = ?'; voidParams.push(tillNumber); }
  const voids = db.prepare(`${voidsSql} ORDER BY t.voided_at DESC`).all(...voidParams);

  let inventorySql = `SELECT p.id AS product_id, p.name, p.brand, p.category, p.cost_price, p.reorder_level, l.id AS location_id, l.name AS location,
      COALESCE(b.quantity, 0) AS quantity, COALESCE(b.quantity, 0) * p.cost_price AS stock_value
    FROM products p CROSS JOIN locations l LEFT JOIN inventory_balances b ON b.product_id = p.id AND b.location_id = l.id
    WHERE p.stock = 1 AND p.archived = 0 AND l.active = 1`;
  const inventoryParams = [];
  if (locationId) { inventorySql += ' AND l.id = ?'; inventoryParams.push(locationId); }
  const inventory = db.prepare(`${inventorySql} ORDER BY l.name, p.name`).all(...inventoryParams);
  let movementSql = `SELECT m.*, COALESCE(p.brand, '') AS brand FROM inventory_movements m
    LEFT JOIN products p ON p.id = m.product_id WHERE m.date >= ? AND m.date <= ?`;
  const movementParams = [range.start, range.end];
  if (locationId) { movementSql += ' AND location_id = ?'; movementParams.push(locationId); }
  if (cashierId) { movementSql += ' AND user_id = ?'; movementParams.push(cashierId); }
  const movements = db.prepare(`${movementSql} ORDER BY m.date DESC`).all(...movementParams);

  let ordersSql = `SELECT po.*, l.name AS location_name FROM purchase_orders po LEFT JOIN locations l ON l.id = po.location_id
    WHERE po.created_at >= ? AND po.created_at <= ?`;
  const orderParams = [range.start, range.end];
  if (locationId) { ordersSql += ' AND po.location_id = ?'; orderParams.push(locationId); }
  if (cashierId) { ordersSql += ' AND po.created_by_id = ?'; orderParams.push(cashierId); }
  const orders = db.prepare(`${ordersSql} ORDER BY po.created_at DESC`).all(...orderParams);
  const orderRows = orders.map((order) => {
    const lines = db.prepare('SELECT * FROM purchase_order_lines WHERE purchase_order_id = ?').all(order.id);
    const ordered = lines.reduce((sum, line) => sum + Number(line.ordered_quantity), 0);
    const received = lines.reduce((sum, line) => sum + Number(line.received_quantity), 0);
    const receivedSpend = lines.reduce((sum, line) => sum + Number(line.received_quantity) * Number(line.unit_cost), 0);
    return { id: order.id, reference: order.reference, supplier: order.supplier_name, location: order.location_name,
      status: order.status, created_at: order.created_at, ordered_units: ordered, received_units: received,
      pending_units: Math.max(0, ordered - received), received_spend: round(receivedSpend) };
  });
  // Purchase-order aggregation uses quantities and spend rather than sale totals.
  const supplierTotals = new Map();
  for (const row of orderRows) {
    if (!supplierTotals.has(row.supplier)) supplierTotals.set(row.supplier, { supplier: row.supplier, orders: 0, ordered_units: 0, received_units: 0, pending_units: 0, received_spend: 0 });
    const group = supplierTotals.get(row.supplier);
    group.orders += 1; group.ordered_units += row.ordered_units; group.received_units += row.received_units;
    group.pending_units += row.pending_units; group.received_spend += row.received_spend;
  }

  let customerSql = `SELECT t.customer, t.customer_name AS customer_name, COUNT(*) AS sales_count,
      SUM(t.total) AS total, SUM(t.discount) AS discounts, SUM(t.tax) AS tax,
      COALESCE(SUM((SELECT SUM(r.refund_amount) FROM transaction_returns r WHERE r.transaction_id=t.id AND r.date >= ? AND r.date <= ?)),0) AS refunds,
      MIN(t.date) AS first_sale, MAX(t.date) AS last_sale
    FROM transactions t WHERE t.status = 1 AND t.date >= ? AND t.date <= ? AND t.customer != '0'`;
  const customerParams = [range.start, range.end, range.start, range.end];
  if (locationId) { customerSql += ' AND t.location_id = ?'; customerParams.push(locationId); }
  if (cashierId) { customerSql += ' AND t.user_id = ?'; customerParams.push(cashierId); }
  if (tillNumber) { customerSql += ' AND t.till = ?'; customerParams.push(tillNumber); }
  const customerRows = db.prepare(`${customerSql} GROUP BY t.customer, t.customer_name ORDER BY total DESC`).all(...customerParams).map((row) => ({
      customer_id: Number(row.customer) || 0, customer: row.customer_name, sales_count: Number(row.sales_count),
      total: round(row.total), refunds: round(row.refunds), net_total: round(Number(row.total) - Number(row.refunds)),
      discounts: round(row.discounts), tax: round(row.tax), first_sale: row.first_sale, last_sale: row.last_sale,
    }));

  res.json({
    totals,
    sales: { daily: byDay, cashiers: byCashier.sort((a, b) => b.net_total - a.net_total), tills: byTill.sort((a, b) => b.net_total - a.net_total),
      locations: byLocation.sort((a, b) => b.net_total - a.net_total), payments: byPayment.sort((a, b) => b.net_total - a.net_total), categories: byCategory, brands: byBrand },
    sessions, discounts, approvals, returns, voids, inventory, movements, purchasing: { orders: orderRows, suppliers: Array.from(supplierTotals.values()).map((row) => ({ ...row, received_spend: round(row.received_spend) })) },
    customers: customerRows, locations, cashiers, tills: tills.map((row) => Number(row.till)),
  });
});

export default router;
