import { Router } from 'express';
import { getDb, mapTransaction } from '../db.js';
import { requirePerm, requireActionPerm } from '../auth.js';

const router = Router();

function changeInventory(items, db, { direction, reason, referenceType, referenceId, user, locationId = 1 }) {
  for (const item of items || []) {
    const id = parseInt(item.id ?? item._id, 10);
    const qty = parseInt(item.quantity, 10) || 0;
    if (!id || !qty) continue;
    const product = db.prepare('SELECT id, name, quantity, cost_price, cost_initialized, stock, archived FROM products WHERE id = ?').get(id);
    if (!product) continue;
    if (direction < 0 && product.archived) throw new Error(`${product.name} is archived and cannot be sold`);
    if (product.stock === 0) continue;
    db.prepare('INSERT OR IGNORE INTO inventory_balances (product_id, location_id, quantity) VALUES (?, ?, 0)').run(id, locationId);
    const before = Number(db.prepare('SELECT quantity FROM inventory_balances WHERE product_id = ? AND location_id = ?').get(id, locationId)?.quantity) || 0;
    if (direction < 0 && qty > before) throw new Error(`${product.name} has only ${before} item(s) in stock`);
    const updated = before + direction * qty;
    const actualChange = updated - before;
    if (actualChange) {
      const averageCost = Number(product.cost_price) || 0;
      const totalBefore = Number(product.quantity) || 0;
      const totalAfter = Math.max(0, totalBefore + actualChange);
      const unitCost = direction > 0 && item.cost_price != null
        ? Number(item.cost_price) || 0
        : averageCost;
      const valueChange = actualChange > 0
        ? actualChange * unitCost
        : actualChange * averageCost;
      const nextAverage = totalAfter > 0 && actualChange > 0
        ? (totalBefore * averageCost + actualChange * unitCost) / totalAfter
        : totalAfter === 0 ? 0 : averageCost;
      const incomingCostRecorded = item.cost_recorded ?? (item.cost_price != null);
      const nextCostInitialized = totalAfter > 0 && (
        Boolean(product.cost_initialized) || (actualChange > 0 && incomingCostRecorded)
      ) ? 1 : 0;
      db.prepare('UPDATE inventory_balances SET quantity = ? WHERE product_id = ? AND location_id = ?').run(updated, id, locationId);
      db.prepare('UPDATE products SET quantity = quantity + ?, cost_price = ?, cost_initialized = ? WHERE id = ?').run(
        actualChange,
        Math.round(nextAverage * 1000000) / 1000000,
        nextCostInitialized,
        id
      );
      db.prepare(
        `INSERT INTO inventory_movements
          (product_id, product_name, change_qty, quantity_after, reason, reference_type, reference_id, user_id, user_name, date, unit_cost, value_change, location_id, location_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        product.name || item.name || `Product ${id}`,
        actualChange,
        updated,
        reason,
        referenceType,
        referenceId,
        Number(user?.id) || 0,
        user?.username || '',
        new Date().toISOString(),
        unitCost,
        Math.round(valueChange * 100) / 100,
        locationId,
        db.prepare('SELECT name FROM locations WHERE id = ?').get(locationId)?.name || 'Main Store'
      );
    }
  }
}

function buildSaleItems(requestedItems, db) {
  if (!Array.isArray(requestedItems) || !requestedItems.length) throw new Error('Add at least one item');
  return requestedItems.map((item) => {
    const id = Number(item.id ?? item._id);
    const quantity = Number(item.quantity);
    if (!Number.isInteger(id) || id < 1 || !Number.isInteger(quantity) || quantity < 1) {
      throw new Error('Sale quantities must be whole numbers greater than zero');
    }
    const product = db.prepare('SELECT id, name, price, brand, cost_price, cost_initialized, quantity, stock, archived FROM products WHERE id = ?').get(id);
    if (!product || product.archived) throw new Error('A selected product is unavailable');
    return {
      id: product.id,
      name: product.name,
      brand: product.brand || '',
      price: Number(product.price) || 0,
      quantity,
      stock: Number(product.stock) || 0,
      cost_price: Number(product.cost_price) || 0,
      cost_recorded: Boolean(product.cost_initialized),
      sc_pwd_eligible: item.sc_pwd_eligible === true,
    };
  });
}

function allocateAmount(amount, weights) {
  const cents = Math.round((Number(amount) || 0) * 100);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  if (!cents || !totalWeight) return weights.map(() => 0);
  const shares = weights.map((weight) => (cents * weight) / totalWeight);
  const allocated = shares.map(Math.floor);
  let remainder = cents - allocated.reduce((sum, share) => sum + share, 0);
  const order = shares.map((share, index) => ({ index, fraction: share - allocated[index] }))
    .sort((a, b) => b.fraction - a.fraction);
  for (let index = 0; index < remainder; index += 1) allocated[order[index % order.length].index] += 1;
  return allocated.map((share) => share / 100);
}

function saleTotals(items, discountInput, db, benefit = {}) {
  const subtotal = Math.round(items.reduce((sum, item) => sum + item.price * item.quantity, 0) * 100) / 100;
  const benefitType = String(benefit.type || '');
  if (!['', 'senior', 'pwd'].includes(benefitType)) throw new Error('Choose Senior Citizen, PWD, or no statutory benefit');
  const eligibleSubtotal = Math.round(items.reduce((sum, item) => sum + (item.sc_pwd_eligible ? item.price * item.quantity : 0), 0) * 100) / 100;
  if (!benefitType && items.some((item) => item.sc_pwd_eligible)) throw new Error('Choose a Senior Citizen or PWD benefit for eligible items');
  if (benefitType && Number(discountInput) > 0) throw new Error('A statutory Senior/PWD discount cannot be combined with another discount');
  if (benefitType && !String(benefit.name || '').trim()) throw new Error('Enter the Senior Citizen or PWD name');
  if (benefitType && eligibleSubtotal <= 0) throw new Error('Mark at least one qualifying item for the Senior/PWD benefit');
  const discount = benefitType ? Math.round(eligibleSubtotal * 20) / 100 : Number(discountInput);
  if (!Number.isFinite(discount) || discount < 0 || discount > subtotal) throw new Error('Discount must be between zero and the subtotal');
  const settings = db.prepare('SELECT percentage, charge_tax FROM settings WHERE id = 1').get();
  const taxRate = Number(settings?.charge_tax) ? Number(settings?.percentage) || 0 : 0;
  const vatableSales = Math.round((benefitType ? subtotal - eligibleSubtotal : subtotal - discount) * 100) / 100;
  const tax = taxRate ? Math.round(vatableSales * taxRate) / 100 : 0;
  const vatExemption = benefitType && taxRate ? Math.round(eligibleSubtotal * taxRate) / 100 : 0;
  const lineDiscounts = benefitType
    ? allocateAmount(discount, items.map((item) => item.sc_pwd_eligible ? item.price * item.quantity : 0))
    : allocateAmount(discount, items.map((item) => item.price * item.quantity));
  const lineTaxes = allocateAmount(tax, items.map((item) => benefitType && item.sc_pwd_eligible ? 0 : item.price * item.quantity));
  const detailedItems = items.map((item, index) => {
    const gross = item.price * item.quantity;
    const lineDiscount = lineDiscounts[index];
    const lineTax = lineTaxes[index];
    return { ...item, discount_amount: lineDiscount, vat_amount: lineTax, line_total: Math.round((gross - lineDiscount + lineTax) * 100) / 100 };
  });
  const total = Math.round((subtotal - discount + tax) * 100) / 100;
  return {
    items: detailedItems,
    subtotal,
    discount: Math.round(discount * 100) / 100,
    benefit_type: benefitType,
    beneficiary_name: benefitType ? String(benefit.name || '').trim() : '',
    beneficiary_id: benefitType ? String(benefit.id || '').trim() : '',
    sc_pwd_discount: benefitType ? Math.round(discount * 100) / 100 : 0,
    vat_exempt_sales: benefitType ? eligibleSubtotal : 0,
    vat_exemption: vatExemption,
    vatable_sales: vatableSales,
    tax,
    total,
  };
}

function assertStockAvailable(items, db, locationId = 1, excludeHoldId = 0) {
  const requested = new Map();
  for (const item of items) requested.set(item.id, (requested.get(item.id) || 0) + item.quantity);
  const heldRows = db.prepare("SELECT id, location_id, items_json FROM transactions WHERE status = 0 AND location_id = ?").all(locationId);
  const reserved = new Map();
  for (const row of heldRows) {
    if (Number(row.id) === Number(excludeHoldId)) continue;
    let held = [];
    try { held = JSON.parse(row.items_json || '[]'); } catch { held = []; }
    for (const item of held) {
      const id = Number(item.id ?? item._id);
      if (id > 0) reserved.set(id, (reserved.get(id) || 0) + (Number(item.quantity) || 0));
    }
  }
  for (const [id, quantity] of requested) {
    const product = db.prepare('SELECT name, stock, archived FROM products WHERE id = ?').get(id);
    if (!product || product.archived) throw new Error('A selected product is unavailable');
    const local = db.prepare('SELECT quantity FROM inventory_balances WHERE product_id = ? AND location_id = ?').get(id, locationId);
    const available = Number(local?.quantity) || 0;
    if (product.stock && quantity > available - (reserved.get(id) || 0)) {
      throw new Error(`${product.name} does not have enough unreserved stock`);
    }
  }
}

function openRegisterFor(till, db) {
  return db.prepare("SELECT * FROM register_sessions WHERE till = ? AND status = 'open' ORDER BY id DESC LIMIT 1").get(till);
}

function snapshotItemCosts(items, db) {
  return (items || []).map((item) => {
    const id = parseInt(item.id ?? item._id, 10);
    const product = id ? db.prepare('SELECT cost_price, cost_initialized FROM products WHERE id = ?').get(id) : null;
    return {
      ...item,
      cost_price: Math.round((Number(product?.cost_price) || 0) * 1000000) / 1000000,
      cost_recorded: Boolean(product?.cost_initialized),
    };
  });
}

router.get('/all', requirePerm('perm_transactions'), (_req, res) => {
  const rows = getDb().prepare('SELECT * FROM transactions ORDER BY date DESC').all();
  res.json(rows.map(mapTransaction));
});

router.get('/transactions/export.csv', requirePerm('perm_transactions'), (_req, res) => {
  const rows = getDb().prepare(`SELECT t.*, l.name AS location_name,
    COALESCE((SELECT SUM(refund_amount) FROM transaction_returns r WHERE r.transaction_id = t.id), 0) AS refunds
    FROM transactions t LEFT JOIN locations l ON l.id = t.location_id ORDER BY t.date DESC`).all();
  const escape = (value) => `"${String(/^[=+@-]/.test(String(value ?? '').trimStart()) ? `'${value}` : value ?? '').replace(/"/g, '""')}"`;
  const csv = [
    ['Sale ID', 'Date', 'Status', 'Cashier', 'Till', 'Location', 'Customer', 'Subtotal', 'Discount', 'Benefit type', 'Beneficiary name', 'SC/PWD ID', 'VAT-exempt sales', 'VAT exemption', 'VATable sales', 'Tax', 'Total', 'Paid', 'Change', 'Tender', 'Refunds', 'Void reason', 'Items'],
    ...rows.map((row) => [row.id, row.date, row.status === 1 ? 'paid' : row.status === 2 ? 'voided' : 'held', row.user_name, row.till, row.location_name, row.customer_name, row.subtotal, row.discount, row.benefit_type, row.beneficiary_name, row.beneficiary_id, row.vat_exempt_sales, row.vat_exemption, row.vatable_sales, row.tax, row.total, row.paid, row.change, row.payment_type === 3 ? 'card' : 'cash', row.refunds, row.void_reason, row.items_json]),
  ].map((line) => line.map(escape).join(',')).join('\r\n');
  res.type('text/csv').attachment('sales-history.csv').send(csv);
});

router.get('/on-hold', (_req, res) => {
  const locationId = Number(_req.query.location_id) || 0;
  const rows = locationId
    ? getDb().prepare(`SELECT * FROM transactions WHERE ref_number != '' AND status = 0 AND location_id = ? ORDER BY date DESC`).all(locationId)
    : getDb().prepare(`SELECT * FROM transactions WHERE ref_number != '' AND status = 0 ORDER BY date DESC`).all();
  res.json(rows.map(mapTransaction));
});

router.get('/customer-orders', (_req, res) => {
  const rows = getDb()
    .prepare(
      `SELECT * FROM transactions
       WHERE customer != '0' AND status = 0 AND (ref_number IS NULL OR ref_number = '')
       ORDER BY date DESC`
    )
    .all();
  res.json(rows.map(mapTransaction));
});

router.get('/by-date', requirePerm('perm_transactions'), (req, res) => {
  const startDate = new Date(String(req.query.start || ''));
  const endDate = new Date(String(req.query.end || ''));
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return res.status(400).json({ error: 'Invalid start or end date' });
  }

  const start = startDate.toISOString();
  const end = endDate.toISOString();
  const statusRaw = parseInt(String(req.query.status), 10);
  const status = Number.isFinite(statusRaw) ? statusRaw : 1;
  const userId = parseInt(String(req.query.user), 10) || 0;
  const till = parseInt(String(req.query.till), 10) || 0;

  let sql = `SELECT t.*,
      COALESCE((SELECT SUM(r.refund_amount) FROM transaction_returns r WHERE r.transaction_id = t.id), 0) AS returned_total
    FROM transactions t WHERE t.date >= ? AND t.date <= ? AND t.status = ?`;
  const params = [start, end, status];

  if (userId) {
    sql += ' AND t.user_id = ?';
    params.push(userId);
  }
  if (till) {
    sql += ' AND t.till = ?';
    params.push(till);
  }
  sql += ' ORDER BY t.date DESC';

  const rows = getDb().prepare(sql).all(...params);
  res.json(rows.map(mapTransaction));
});

router.get('/profit-report', requirePerm('perm_reports'), (req, res) => {
  const start = new Date(String(req.query.start || ''));
  const end = new Date(String(req.query.end || ''));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return res.status(400).json({ error: 'Invalid start or end date' });
  }
  const timezoneOffset = Number.parseInt(String(req.query.tz_offset ?? '0'), 10);
  const offsetMinutes = Number.isFinite(timezoneOffset) ? timezoneOffset : 0;
  const dateKey = (value) => new Date(new Date(value).getTime() - offsetMinutes * 60000).toISOString().slice(0, 10);
  const db = getDb();
  let salesSql = 'SELECT * FROM transactions WHERE date >= ? AND date <= ? AND status = 1';
  const salesParams = [start.toISOString(), end.toISOString()];
  for (const [field, column] of [['location_id', 'location_id'], ['cashier_id', 'user_id'], ['till', 'till']]) {
    const value = Number.parseInt(String(req.query[field] || '0'), 10) || 0;
    if (value > 0) { salesSql += ` AND ${column} = ?`; salesParams.push(value); }
  }
  salesSql += ' ORDER BY date';
  const sales = db.prepare(salesSql).all(...salesParams);
  let revenue = 0;
  let cost = 0;
  let missingCostItems = 0;
  const productTotals = new Map();
  const currentBrandById = new Map(db.prepare('SELECT id, brand FROM products').all().map((row) => [Number(row.id), row.brand || '']));
  const dailyTotals = new Map();
  const dailyFor = (key) => {
    if (!dailyTotals.has(key)) dailyTotals.set(key, { date: key, revenue: 0, cost: 0, sales_count: 0, returns_count: 0 });
    return dailyTotals.get(key);
  };
  const totalsFor = (item) => {
    const id = Number(item.id ?? item._id) || 0;
    const key = id || `name:${String(item.name || 'Unknown product')}`;
    if (!productTotals.has(key)) {
      productTotals.set(key, {
        product_id: id,
        name: item.name || `Product ${id}`,
        brand: item.brand ?? currentBrandById.get(id) ?? '',
        units_sold: 0,
        units_returned: 0,
        revenue: 0,
        cost: 0,
        missing_cost_items: 0,
      });
    }
    const row = productTotals.get(key);
    if (!row.name && item.name) row.name = item.name;
    if (!item.brand && !row.brand && currentBrandById.has(id)) row.brand = currentBrandById.get(id);
    return row;
  };
  let returnsSql = `SELECT r.*, t.items_json AS sale_items_json, t.discount AS sale_discount
    FROM transaction_returns r JOIN transactions t ON t.id = r.transaction_id
    WHERE r.date >= ? AND r.date <= ? AND t.status = 1`;
  const returnParams = [start.toISOString(), end.toISOString()];
  for (const [field, column] of [['location_id', 't.location_id'], ['cashier_id', 't.user_id'], ['till', 't.till']]) {
    const value = Number.parseInt(String(req.query[field] || '0'), 10) || 0;
    if (value > 0) { returnsSql += ` AND ${column} = ?`; returnParams.push(value); }
  }
  const returns = db.prepare(returnsSql).all(...returnParams);
  for (const sale of sales) {
    const daily = dailyFor(dateKey(sale.date));
    daily.sales_count += 1;
    let items = [];
    try { items = JSON.parse(sale.items_json || '[]'); } catch { items = []; }
    const gross = items.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 0), 0);
    const netFactor = gross > 0 ? Math.max(0, gross - (Number(sale.discount) || 0)) / gross : 0;
    revenue += gross * netFactor;
    for (const item of items) {
      const qty = Number(item.quantity) || 0;
      const currentProduct = item.cost_price == null || item.cost_recorded == null
        ? db.prepare('SELECT cost_price, cost_initialized FROM products WHERE id = ?').get(Number(item.id))
        : null;
      const itemCost = Number(item.cost_price ?? currentProduct?.cost_price) || 0;
      const lineGross = (Number(item.price) || 0) * qty;
      const lineRevenue = item.discount_amount != null
        ? Math.max(0, lineGross - (Number(item.discount_amount) || 0))
        : lineGross * netFactor;
      const lineCost = itemCost * qty;
      const row = totalsFor(item);
      row.units_sold += qty;
      row.revenue += lineRevenue;
      row.cost += lineCost;
      cost += lineCost;
      daily.revenue += lineRevenue;
      daily.cost += lineCost;
      if (!(item.cost_recorded ?? currentProduct?.cost_initialized)) {
        missingCostItems += qty;
        row.missing_cost_items += qty;
      }
    }
  }
  for (const returnRow of returns) {
    const daily = dailyFor(dateKey(returnRow.date));
    daily.returns_count += 1;
    let returnItems = [];
    let saleItems = [];
    try { returnItems = JSON.parse(returnRow.items_json || '[]'); } catch { returnItems = []; }
    try { saleItems = JSON.parse(returnRow.sale_items_json || '[]'); } catch { saleItems = []; }
    const gross = saleItems.reduce((sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 0), 0);
    const netFactor = gross > 0 ? Math.max(0, gross - (Number(returnRow.sale_discount) || 0)) / gross : 0;
    for (const item of returnItems) {
      const qty = Number(item.quantity) || 0;
      const original = saleItems.find((line) => Number(line.id) === Number(item.id));
      const itemPrice = Number(item.price ?? original?.price) || 0;
      const lineGross = itemPrice * qty;
      const lineRevenue = item.discount_amount != null
        ? Math.max(0, lineGross - (Number(item.discount_amount) || 0))
        : lineGross * netFactor;
      const productRow = totalsFor({ ...item, name: item.name || original?.name });
      productRow.units_returned += qty;
      productRow.revenue -= lineRevenue;
      revenue -= lineRevenue;
      daily.revenue -= lineRevenue;
      if (returnRow.restocked) {
        const currentProduct = item.cost_price == null && original?.cost_price == null
          ? db.prepare('SELECT cost_price FROM products WHERE id = ?').get(Number(item.id))
          : null;
        const lineCost = (Number(item.cost_price ?? original?.cost_price ?? currentProduct?.cost_price) || 0) * qty;
        productRow.cost -= lineCost;
        cost -= lineCost;
        daily.cost -= lineCost;
      }
    }
  }
  revenue = Math.round(revenue * 100) / 100;
  cost = Math.round(cost * 100) / 100;
  const products = Array.from(productTotals.values()).map((row) => {
    const productRevenue = Math.round(row.revenue * 100) / 100;
    const productCost = Math.round(row.cost * 100) / 100;
    const profit = Math.round((productRevenue - productCost) * 100) / 100;
    return {
      ...row,
      revenue: productRevenue,
      cost: productCost,
      profit,
      margin_percent: productRevenue !== 0 ? Math.round((profit / productRevenue) * 10000) / 100 : null,
    };
  });
  const firstDay = dateKey(start.toISOString());
  const lastDay = dateKey(end.toISOString());
  const daily = [];
  const cursor = new Date(`${firstDay}T00:00:00.000Z`);
  const finalDay = new Date(`${lastDay}T00:00:00.000Z`);
  while (cursor <= finalDay) {
    const key = cursor.toISOString().slice(0, 10);
    const totals = dailyFor(key);
    const dailyRevenue = Math.round(totals.revenue * 100) / 100;
    const dailyCost = Math.round(totals.cost * 100) / 100;
    daily.push({
      ...totals,
      revenue: dailyRevenue,
      cost: dailyCost,
      profit: Math.round((dailyRevenue - dailyCost) * 100) / 100,
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  res.json({ revenue, cost, profit: Math.round((revenue - cost) * 100) / 100, missing_cost_items: missingCostItems, sales_count: sales.length, products, daily });
});

router.get('/transactions/:transactionId/returns', requirePerm('perm_transactions'), (req, res) => {
  const id = parseInt(req.params.transactionId, 10);
  const rows = getDb()
    .prepare('SELECT * FROM transaction_returns WHERE transaction_id = ? ORDER BY date, id')
    .all(id)
    .map((row) => ({
      id: row.id,
      transaction_id: row.transaction_id,
      user_id: row.user_id,
      user: row.user_name,
      reason: row.reason,
      refund_amount: row.refund_amount,
      refund_method: row.refund_method || '',
      restocked: !!row.restocked,
      items: JSON.parse(row.items_json || '[]'),
      date: row.date,
    }));
  res.json(rows);
});

router.post('/transactions/:transactionId/receipt-status', (req, res) => {
  const id = parseInt(req.params.transactionId, 10);
  const receiptText = String(req.body?.receipt_text || '');
  const status = String(req.body?.status || 'unknown');
  const jobId = String(req.body?.job_id || '').slice(0, 128);
  const printer = String(req.body?.printer || '').slice(0, 255);
  const allowed = new Set(['queued', 'completed', 'failed', 'unknown']);
  if (!allowed.has(status)) return res.status(400).json({ error: 'Invalid receipt print status' });
  if (!receiptText.trim()) return res.status(400).json({ error: 'Receipt content is required' });
  if (receiptText.length > 12000) return res.status(400).json({ error: 'Receipt content is too long' });
  const db = getDb();
  const sale = db.prepare('SELECT id, status FROM transactions WHERE id = ?').get(id);
  if (!sale) return res.status(404).json({ error: 'Sale not found' });
  if (sale.status === 0) return res.status(409).json({ error: 'A held sale does not have a printable receipt yet' });
  const statusAt = new Date().toISOString();
  db.prepare(`UPDATE transactions SET
    receipt_text = ?, receipt_print_status = ?, receipt_print_status_at = ?,
    receipt_print_job_id = ?, receipt_print_printer = ?,
    receipt_printed_at = CASE WHEN ? = 'completed' THEN ? ELSE receipt_printed_at END
    WHERE id = ?`)
    .run(receiptText, status, statusAt, jobId, printer, status, statusAt, id);
  res.json({ ok: true, receipt_print_status: status, receipt_print_status_at: statusAt });
});

router.post('/transactions/:transactionId/receipt-printed', (req, res) => {
  const id = parseInt(req.params.transactionId, 10);
  const receiptText = String(req.body?.receipt_text || '');
  if (!receiptText.trim()) return res.status(400).json({ error: 'Receipt content is required' });
  if (receiptText.length > 12000) return res.status(400).json({ error: 'Receipt content is too long' });
  const db = getDb();
  const sale = db.prepare('SELECT id, status FROM transactions WHERE id = ?').get(id);
  if (!sale) return res.status(404).json({ error: 'Sale not found' });
  if (sale.status === 0) return res.status(409).json({ error: 'A held sale does not have a printable receipt yet' });
  const printedAt = new Date().toISOString();
  db.prepare('UPDATE transactions SET receipt_text = ?, receipt_printed_at = ? WHERE id = ?')
    .run(receiptText, printedAt, id);
  res.json({ ok: true, receipt_printed_at: printedAt });
});

router.post('/transactions/:transactionId/returns', requirePerm('perm_transactions'), requireActionPerm('perm_refunds', 'refund'), (req, res) => {
  const id = parseInt(req.params.transactionId, 10);
  const reason = String(req.body?.reason || '').trim();
  const refundMethod = String(req.body?.refund_method || '');
  const requestedItems = Array.isArray(req.body?.items) ? req.body.items : [];
  const restock = req.body?.restock !== false;
  if (!reason) return res.status(400).json({ error: 'Return reason is required' });
  if (!['cash', 'card'].includes(refundMethod)) return res.status(400).json({ error: 'Choose cash or card for the refund' });
  if (!requestedItems.length) return res.status(400).json({ error: 'Select at least one item to return' });

  const db = getDb();
  try {
    const createReturn = db.transaction(() => {
      const sale = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
      if (!sale || sale.status !== 1) throw new Error('Only paid, non-void sales can be returned');
      const refundSession = openRegisterFor(Number(sale.till) || 1, db);
      if (refundMethod === 'cash' && !refundSession) throw new Error(`Open a register session for till ${sale.till} before paying a cash refund`);
      const originalItems = JSON.parse(sale.items_json || '[]');
      const returnedRows = db
        .prepare('SELECT items_json FROM transaction_returns WHERE transaction_id = ?')
        .all(id);
      const alreadyReturned = new Map();
      for (const row of returnedRows) {
        for (const item of JSON.parse(row.items_json || '[]')) {
          const itemId = Number(item.id);
          alreadyReturned.set(itemId, (alreadyReturned.get(itemId) || 0) + Number(item.quantity || 0));
        }
      }
      const requested = new Map();
      for (const item of requestedItems) {
        const itemId = Number(item.id);
        const qty = Number(item.quantity);
        if (!Number.isInteger(itemId) || !Number.isInteger(qty) || qty < 1) {
          throw new Error('Return quantities must be whole numbers greater than zero');
        }
        requested.set(itemId, (requested.get(itemId) || 0) + qty);
      }

      const lines = [];
      for (const [itemId, qty] of requested) {
        const original = originalItems.find((item) => Number(item.id) === itemId);
        if (!original) throw new Error('A selected item was not part of this sale');
        const remaining = Number(original.quantity) - (alreadyReturned.get(itemId) || 0);
        if (qty > remaining) throw new Error(`${original.name} has only ${remaining} item(s) left to return`);
        lines.push({
          id: itemId,
          name: original.name,
          brand: original.brand || '',
          price: Number(original.price) || 0,
          cost_price: Number(original.cost_price) || 0,
          cost_recorded: Boolean(original.cost_recorded ?? (original.cost_price != null)),
          sc_pwd_eligible: Boolean(original.sc_pwd_eligible),
          discount_amount: original.quantity ? Math.round((Number(original.discount_amount || 0) / Number(original.quantity)) * qty * 100) / 100 : 0,
          vat_amount: original.quantity ? Math.round((Number(original.vat_amount || 0) / Number(original.quantity)) * qty * 100) / 100 : 0,
          return_amount: original.line_total != null && Number(original.quantity) > 0
            ? Math.round((Number(original.line_total) / Number(original.quantity)) * qty * 100) / 100
            : null,
          quantity: qty,
        });
      }

      const saleSubtotal = Number(sale.subtotal) || 0;
      const factor = saleSubtotal > 0 ? (Number(sale.total) || 0) / saleSubtotal : 0;
      const previousRefunds = db.prepare(
        'SELECT COALESCE(SUM(refund_amount), 0) AS amount FROM transaction_returns WHERE transaction_id = ?'
      ).get(id)?.amount || 0;
      const remainingRefund = Math.max(0, (Number(sale.total) || 0) - Number(previousRefunds));
      const refundAmount = Math.min(
        remainingRefund,
        Math.round(lines.reduce((sum, item) => sum + (item.return_amount ?? item.price * item.quantity * factor), 0) * 100) / 100
      );
      const date = new Date().toISOString();
      const insert = db.prepare(
        `INSERT INTO transaction_returns
          (transaction_id, user_id, user_name, reason, refund_amount, refund_method, register_session_id, restocked, items_json, date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, Number(req.user?.id) || 0, req.user?.fullname || req.user?.username || '', reason, refundAmount, refundMethod, Number(refundSession?.id) || 0, restock ? 1 : 0, JSON.stringify(lines), date);

      if (restock) {
        changeInventory(lines, db, {
          direction: 1,
          reason: `Return for sale #${id}: ${reason}`,
          referenceType: 'return',
          referenceId: insert.lastInsertRowid,
          user: req.user,
          locationId: Number(sale.location_id) || 1,
        });
      }
      return { id: insert.lastInsertRowid, refund_amount: refundAmount, refund_method: refundMethod, items: lines, date };
    });
    res.status(201).json(createReturn());
  } catch (err) {
    res.status(400).json({ error: err.message || 'Could not process return' });
  }
});

router.post('/transactions/:transactionId/void', requirePerm('perm_transactions'), requireActionPerm('perm_voids', 'void'), (req, res) => {
  const id = parseInt(req.params.transactionId, 10);
  const reason = String(req.body?.reason || '').trim();
  const refundMethod = String(req.body?.refund_method || '');
  if (!reason) return res.status(400).json({ error: 'Void reason is required' });
  if (!['cash', 'card'].includes(refundMethod)) return res.status(400).json({ error: 'Choose cash or card for the refund' });
  const db = getDb();
  try {
    const voidSale = db.transaction(() => {
      const sale = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
      if (!sale || sale.status !== 1) throw new Error('Only paid, non-void sales can be voided');
      const refundSession = openRegisterFor(Number(sale.till) || 1, db);
      if (refundMethod === 'cash' && !refundSession) throw new Error(`Open a register session for till ${sale.till} before paying a cash void refund`);
      const returnedRows = db
        .prepare('SELECT items_json FROM transaction_returns WHERE transaction_id = ?')
        .all(id);
      const returned = new Map();
      for (const row of returnedRows) {
        for (const item of JSON.parse(row.items_json || '[]')) {
          const itemId = Number(item.id);
          returned.set(itemId, (returned.get(itemId) || 0) + Number(item.quantity || 0));
        }
      }
      const returnedAmount = db.prepare(
        'SELECT COALESCE(SUM(refund_amount), 0) AS amount FROM transaction_returns WHERE transaction_id = ?'
      ).get(id)?.amount || 0;
      const voidRefundAmount = Math.max(0, Math.round(((Number(sale.total) || 0) - Number(returnedAmount)) * 100) / 100);
      const restockItems = JSON.parse(sale.items_json || '[]')
        .map((item) => ({ ...item, quantity: Number(item.quantity) - (returned.get(Number(item.id)) || 0) }))
        .filter((item) => item.quantity > 0);
      changeInventory(restockItems, db, {
        direction: 1,
        reason: `Voided sale #${id}: ${reason}`,
        referenceType: 'void',
        referenceId: id,
        user: req.user,
        locationId: Number(sale.location_id) || 1,
      });
      const voidedAt = new Date().toISOString();
      const voidedBy = req.user?.fullname || req.user?.username || '';
      db.prepare('UPDATE transactions SET status = 2, voided_at = ?, void_reason = ?, voided_by = ?, void_refund_amount = ?, void_refund_method = ?, void_refund_session_id = ? WHERE id = ?')
        .run(voidedAt, reason, voidedBy, voidRefundAmount, refundMethod, Number(refundSession?.id) || 0, id);
      return { ok: true, refund_amount: voidRefundAmount, refund_method: refundMethod, voided_at: voidedAt, voided_by: voidedBy };
    });
    res.json(voidSale());
  } catch (err) {
    res.status(400).json({ error: err.message || 'Could not void sale' });
  }
});

router.post('/new', (req, res, next) => {
  if (Number(req.body?.discount) > 0 && !Number(req.user.perm_discounts) && req.user.id !== 1) {
    return requireActionPerm('perm_discounts', 'discount')(req, res, next);
  }
  next();
}, (req, res) => {
  const body = req.body || {};
  const status = body.status == null ? 1 : Number(body.status);
  if (![0, 1].includes(status)) return res.status(400).json({ error: 'Choose a valid sale status' });
  const db = getDb();
  try {
    const createSale = db.transaction(() => {
      const items = buildSaleItems(body.items, db);
      const till = Math.max(1, parseInt(String(body.till || 1), 10) || 1);
      const session = openRegisterFor(till, db);
      if (!session) throw new Error(`Open a register session for till ${till} before holding or completing a sale`);
      const locationId = Number(session.location_id) || 1;
      assertStockAvailable(items, db, locationId);
      const totals = saleTotals(items, body.discount ?? 0, db, {
        type: body.benefit_type,
        name: body.beneficiary_name,
        id: body.beneficiary_id,
      });
      const paymentType = Number(body.payment_type || 1);
      if (![1, 3].includes(paymentType)) throw new Error('Choose cash or card');
      const paid = status === 1 ? Number(body.paid) : 0;
      if (status === 1 && (!Number.isFinite(paid) || paid < totals.total)) throw new Error('Payment does not cover the sale total');
      if (status === 1 && paymentType === 3 && paid !== totals.total) throw new Error('Card payment must exactly match the sale total');
      const change = status === 1 && paymentType === 1 ? Math.round((paid - totals.total) * 100) / 100 : 0;
      const benefitLabel = totals.benefit_type === 'senior' ? 'Senior Citizen Discount (20%)' : totals.benefit_type === 'pwd' ? 'PWD Discount (20%)' : String(body.discount_reason || '');
      const result = db.prepare(`INSERT INTO transactions (
        ref_number, customer, customer_name, status, user_id, user_name, till, discount, discount_reason,
        benefit_type, beneficiary_name, beneficiary_id, sc_pwd_discount, vat_exempt_sales, vat_exemption, vatable_sales,
        subtotal, tax, total, paid, change, payment_type, items_json, date, receipt_text, register_session_id, location_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(body.ref_number || '', String(body.customer ?? '0'), body.customer_name || '', status,
          Number(req.user.id), req.user.fullname || req.user.username, till, totals.discount, totals.discount > 0 ? benefitLabel : '',
          totals.benefit_type, totals.beneficiary_name, totals.beneficiary_id, totals.sc_pwd_discount, totals.vat_exempt_sales, totals.vat_exemption, totals.vatable_sales,
          totals.subtotal, totals.tax, totals.total, paid, change, paymentType, JSON.stringify(totals.items), new Date().toISOString(),
          String(body.receipt_text || ''), Number(session.id), locationId);
      if (status === 1) {
        changeInventory(totals.items, db, {
          direction: -1, reason: `Sale #${result.lastInsertRowid}`, referenceType: 'sale',
          referenceId: result.lastInsertRowid, user: req.user, locationId,
        });
      }
      return { id: result.lastInsertRowid, total: totals.total, paid, change };
    });
    const created = createSale();
    if (req.exceptionApproval) req.exceptionApproval.targetId = created.id;
    res.status(201).json({ ok: true, ...created });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not create sale' });
  }
});

router.put('/new', (req, res, next) => {
  if (Number(req.body?.discount) > 0 && !Number(req.user.perm_discounts) && req.user.id !== 1) {
    return requireActionPerm('perm_discounts', 'discount')(req, res, next);
  }
  next();
}, (req, res) => {
  const body = req.body || {};
  const id = parseInt(body._id ?? body.id, 10);
  const status = Number(body.status);
  if (!Number.isInteger(id) || id < 1 || ![0, 1].includes(status)) return res.status(400).json({ error: 'Invalid held sale update' });

  const db = getDb();
  const update = db.transaction(() => {
    const existing = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
    if (!existing || existing.status !== 0) throw new Error('Only an open held sale can be updated');
    const items = buildSaleItems(body.items, db);
    const till = Math.max(1, parseInt(String(body.till || existing.till || 1), 10) || 1);
    const session = openRegisterFor(till, db);
    if (!session) throw new Error(`Open a register session for till ${till} before holding or completing a sale`);
    const locationId = Number(session.location_id) || 1;
    if (Number(existing.location_id) !== locationId) throw new Error('This held sale belongs to another location');
    assertStockAvailable(items, db, locationId, id);
    const totals = saleTotals(items, body.discount ?? 0, db, {
      type: body.benefit_type,
      name: body.beneficiary_name,
      id: body.beneficiary_id,
    });
    const paymentType = Number(body.payment_type || existing.payment_type || 1);
    if (![1, 3].includes(paymentType)) throw new Error('Choose cash or card');
    const paid = status === 1 ? Number(body.paid) : 0;
    if (status === 1 && (!Number.isFinite(paid) || paid < totals.total)) throw new Error('Payment does not cover the sale total');
    if (status === 1 && paymentType === 3 && paid !== totals.total) throw new Error('Card payment must exactly match the sale total');
    const change = status === 1 && paymentType === 1 ? Math.round((paid - totals.total) * 100) / 100 : 0;
    const benefitLabel = totals.benefit_type === 'senior' ? 'Senior Citizen Discount (20%)' : totals.benefit_type === 'pwd' ? 'PWD Discount (20%)' : String(body.discount_reason || existing.discount_reason || '');
    db.prepare(`UPDATE transactions SET customer = ?, customer_name = ?, status = ?, user_id = ?, user_name = ?, till = ?,
      discount = ?, discount_reason = ?, benefit_type = ?, beneficiary_name = ?, beneficiary_id = ?, sc_pwd_discount = ?, vat_exempt_sales = ?, vat_exemption = ?, vatable_sales = ?,
      subtotal = ?, tax = ?, total = ?, paid = ?, change = ?, payment_type = ?, items_json = ?,
      receipt_text = ?, register_session_id = ?, location_id = ? WHERE id = ?`)
      .run(String(body.customer ?? existing.customer), body.customer_name || existing.customer_name,
        status, Number(req.user.id), req.user.fullname || req.user.username, till, totals.discount, totals.discount > 0 ? benefitLabel : '',
        totals.benefit_type, totals.beneficiary_name, totals.beneficiary_id, totals.sc_pwd_discount, totals.vat_exempt_sales, totals.vat_exemption, totals.vatable_sales,
        totals.subtotal, totals.tax, totals.total, paid, change, paymentType, JSON.stringify(totals.items), String(body.receipt_text || existing.receipt_text || ''),
        Number(session.id), locationId, id);
    if (status === 1) changeInventory(totals.items, db, {
      direction: -1, reason: `Sale #${id}`, referenceType: 'sale', referenceId: id, user: req.user, locationId,
    });
  });

  update();
  res.sendStatus(200);
});

router.post('/delete', (req, res) => {
  const orderId = parseInt(req.body?.orderId ?? req.body?._id, 10);
  const result = getDb().prepare('DELETE FROM transactions WHERE id = ? AND status = 0').run(orderId);
  if (!result.changes) return res.status(409).json({ error: 'Only an unpaid held sale can be deleted' });
  res.sendStatus(200);
});

router.get('/transaction/:transactionId', (req, res) => {
  const row = getDb()
    .prepare('SELECT * FROM transactions WHERE id = ?')
    .get(parseInt(req.params.transactionId, 10));
  res.json(mapTransaction(row));
});

export default router;
