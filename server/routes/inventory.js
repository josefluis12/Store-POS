import { Router } from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { getDb, mapProduct, normalizeBrandName } from '../db.js';
import { requirePerm } from '../auth.js';

function productHistoryIds(db) {
  const ids = new Set();
  const rows = db.prepare('SELECT items_json FROM transactions').all();
  for (const row of rows) {
    try {
      const items = JSON.parse(row.items_json || '[]');
      for (const item of items) {
        const id = Number(item.id ?? item._id);
        if (Number.isInteger(id) && id > 0) ids.add(id);
      }
    } catch {
      // Ignore malformed legacy rows; their product references cannot be determined.
    }
  }
  return ids;
}

function productMovementIds(db) {
  return new Set(
    db.prepare('SELECT DISTINCT product_id FROM inventory_movements').all()
      .map((row) => Number(row.product_id))
  );
}

function productDocumentIds(db) {
  const ids = new Set();
  for (const table of ['purchase_order_lines', 'inventory_transfer_lines']) {
    for (const row of db.prepare(`SELECT DISTINCT product_id FROM ${table}`).all()) ids.add(Number(row.product_id));
  }
  return ids;
}

function editDistance(a, b) {
  const left = Array.from(a);
  const right = Array.from(b);
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const old = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (left[i - 1] === right[j - 1] ? 0 : 1));
      previous = old;
    }
  }
  return row[right.length];
}

function findSimilarBrands(db, normalized) {
  return db.prepare('SELECT id, name, normalized_name FROM brands ORDER BY name').all()
    .map((brand) => {
      const shortLength = Math.min(normalized.length, brand.normalized_name.length);
      const longest = Math.max(normalized.length, brand.normalized_name.length);
      const score = longest ? 1 - editDistance(normalized, brand.normalized_name) / longest : 0;
      const contains = shortLength >= 4 && (normalized.includes(brand.normalized_name) || brand.normalized_name.includes(normalized));
      return { id: brand.id, name: brand.name, score, similar: score >= 0.76 || contains };
    })
    .filter((brand) => brand.similar)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ id, name, score }) => ({ id, name, score: Math.round(score * 100) }));
}

export default function inventoryRouter(uploadsPath) {
  const router = Router();

  router.get('/brands', requirePerm('perm_products'), (_req, res) => {
    res.json(getDb().prepare('SELECT id, name FROM brands ORDER BY name').all());
  });

  router.post('/brands', requirePerm('perm_products'), (req, res) => {
    const name = String(req.body?.name || '').trim().replace(/\s+/g, ' ');
    const normalized = normalizeBrandName(name);
    if (!name || !normalized) return res.status(400).json({ error: 'Enter a brand name with letters or numbers' });
    const db = getDb();
    const existing = db.prepare('SELECT id, name FROM brands WHERE normalized_name = ?').get(normalized);
    if (existing) return res.json({ brand: existing, warning: false, created: false });
    const similar = findSimilarBrands(db, normalized);
    if (similar.length && req.body?.allowSimilar !== true) {
      return res.json({ brand: null, warning: true, created: false, similar });
    }
    try {
      const result = db.prepare('INSERT INTO brands (name, normalized_name) VALUES (?, ?)').run(name, normalized);
      return res.status(201).json({ brand: db.prepare('SELECT id, name FROM brands WHERE id = ?').get(result.lastInsertRowid), warning: false, created: true });
    } catch {
      const duplicate = db.prepare('SELECT id, name FROM brands WHERE normalized_name = ?').get(normalized);
      if (duplicate) return res.json({ brand: duplicate, warning: false, created: false });
      return res.status(500).json({ error: 'Could not add brand' });
    }
  });

  const recordMovement = (db, product, changeQty, quantityAfter, reason, referenceType, referenceId, user, unitCost, valueChange, locationId = 1) => {
    if (!changeQty && !valueChange && referenceType !== 'opening') return;
    const location = db.prepare('SELECT name FROM locations WHERE id = ?').get(locationId);
    db.prepare(
      `INSERT INTO inventory_movements
        (product_id, product_name, change_qty, quantity_after, reason, reference_type, reference_id, user_id, user_name, date, unit_cost, value_change, location_id, location_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      product.id,
      product.name,
      changeQty,
      quantityAfter,
      reason,
      referenceType,
      referenceId,
      Number(user?.id) || 0,
      user?.username || '',
      new Date().toISOString(),
      unitCost,
      Math.round(valueChange * 100) / 100,
      locationId,
      location?.name || 'Main Store'
    );
  };

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsPath),
    filename: (_req, _file, cb) => cb(null, `${Date.now()}.jpg`),
  });
  const upload = multer({ storage });

  router.get('/products', (req, res) => {
    const db = getDb();
    const historyIds = productHistoryIds(db);
    const movementIds = productMovementIds(db);
    const documentIds = productDocumentIds(db);
    const rows = db.prepare('SELECT * FROM products ORDER BY name').all();
    const reserved = new Map();
    const locationFilter = Number(req.query.location_id) || 0;
    for (const hold of db.prepare(`SELECT location_id, items_json FROM transactions WHERE status = 0${locationFilter ? ' AND location_id = ?' : ''}`).all(...(locationFilter ? [locationFilter] : []))) {
      try {
        for (const item of JSON.parse(hold.items_json || '[]')) {
          const id = Number(item.id ?? item._id);
          if (id > 0) reserved.set(id, (reserved.get(id) || 0) + (Number(item.quantity) || 0));
        }
      } catch { /* ignore malformed legacy holds */ }
    }
    const requestedLocation = Number(req.query.location_id) || 0;
    const location = requestedLocation ? db.prepare('SELECT id FROM locations WHERE id = ? AND active = 1').get(requestedLocation) : null;
    res.json(rows.map((row) => {
      const has_history = historyIds.has(row.id) || movementIds.has(row.id) || documentIds.has(row.id);
      const product = mapProduct(row);
      const totalQuantity = Number(product.quantity) || 0;
      const localQuantity = location ? Number(db.prepare('SELECT quantity FROM inventory_balances WHERE product_id = ? AND location_id = ?').get(row.id, requestedLocation)?.quantity) || 0 : totalQuantity;
      return {
        ...product,
        quantity: localQuantity,
        total_quantity: totalQuantity,
        location_id: location ? requestedLocation : 0,
        has_sales: historyIds.has(row.id),
        has_history,
        can_delete: !has_history && Number(product.quantity) === 0,
        reserved: reserved.get(row.id) || 0,
      };
    }));
  });

  router.get('/locations', (_req, res) => {
    res.json(getDb().prepare('SELECT * FROM locations WHERE active = 1 ORDER BY id').all());
  });

  router.post('/locations', requirePerm('perm_products'), (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Location name is required' });
    try {
      const result = getDb().prepare('INSERT INTO locations (name, created_at) VALUES (?, ?)').run(name, new Date().toISOString());
      res.status(201).json(getDb().prepare('SELECT * FROM locations WHERE id = ?').get(result.lastInsertRowid));
    } catch { res.status(409).json({ error: 'A location with that name already exists' }); }
  });

  router.get('/inventory-movements', requirePerm('perm_products'), (_req, res) => {
    const rows = getDb()
      .prepare('SELECT * FROM inventory_movements ORDER BY date DESC, id DESC LIMIT 500')
      .all();
    res.json(rows);
  });

  router.get('/inventory-movements/export.csv', requirePerm('perm_products'), (_req, res) => {
    const rows = getDb().prepare('SELECT * FROM inventory_movements ORDER BY date DESC, id DESC').all();
    const escape = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const safe = (v) => /^[=+@-]/.test(String(v ?? '').trimStart()) ? `'${v}` : v;
    const csv = [
      ['Date', 'Location', 'Product ID', 'Product', 'Action', 'Quantity change', 'Quantity after', 'Unit cost', 'Value change', 'Reason', 'Staff'],
      ...rows.map((row) => [row.date, row.location_name, row.product_id, row.product_name, row.reference_type, row.change_qty, row.quantity_after, row.unit_cost, row.value_change, row.reason, row.user_name]),
    ].map((line) => line.map((v) => escape(safe(v))).join(',')).join('\r\n');
    res.type('text/csv').attachment('inventory-history.csv').send(csv);
  });

  router.post('/inventory-movements', requirePerm('perm_products'), (req, res) => {
    const productId = parseInt(req.body?.product_id, 10);
    const type = String(req.body?.type || '');
    const amount = Number(req.body?.quantity);
    const unitCostRaw = req.body?.unit_cost;
    const reason = String(req.body?.reason || '').trim();
    if (!Number.isInteger(productId) || productId < 1) return res.status(400).json({ error: 'Choose a product' });
    if (req.body?.quantity == null || String(req.body.quantity).trim() === '' || !Number.isInteger(amount) || amount < 0 || (type === 'receive' && amount < 1)) {
      return res.status(400).json({ error: 'Quantity must be a whole number' });
    }
    if (!['receive', 'adjust', 'remove', 'opening'].includes(type)) return res.status(400).json({ error: 'Choose a valid stock action' });
    if (type === 'remove' && amount < 1) return res.status(400).json({ error: 'Removal quantity must be at least 1' });
    if (!reason) return res.status(400).json({ error: 'Reason is required' });
    if (type === 'receive' || type === 'opening') {
      if (unitCostRaw == null || String(unitCostRaw).trim() === '') return res.status(400).json({ error: 'Unit cost is required for every receipt' });
      const unitCost = Number(unitCostRaw);
      if (!Number.isFinite(unitCost) || unitCost < 0) return res.status(400).json({ error: 'Unit cost must be zero or greater' });
    }

    const db = getDb();
    const changeStock = db.transaction(() => {
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
      if (!product) throw new Error('Product not found');
      if (!product.stock) throw new Error('Inventory tracking is disabled for this product');
      const locationId = Number(req.body?.location_id) || 1;
      if (!db.prepare('SELECT id FROM locations WHERE id = ? AND active = 1').get(locationId)) throw new Error('Choose an active location');
      db.prepare('INSERT OR IGNORE INTO inventory_balances (product_id, location_id, quantity) VALUES (?, ?, 0)').run(productId, locationId);
      const before = Number(db.prepare('SELECT quantity FROM inventory_balances WHERE product_id = ? AND location_id = ?').get(productId, locationId)?.quantity) || 0;
      const globalBefore = Number(product.quantity) || 0;
      const oldAverage = Number(product.cost_price) || 0;
      const costInitialized = Boolean(product.cost_initialized);
      if (type === 'remove' && amount > before) throw new Error(`Only ${before} available to remove`);
      const after = type === 'receive' ? before + amount : type === 'remove' ? before - amount : amount;
      const enteredUnitCost = Number(unitCostRaw);
      if (type === 'receive' && globalBefore > 0 && !costInitialized) {
        throw new Error('Set an opening unit cost for existing stock before receiving more');
      }
      if (type === 'adjust' && globalBefore + (after - before) > 0 && !costInitialized) {
        throw new Error('Set an opening unit cost for this stock before adjusting its count');
      }
      if ((type === 'remove' || (type === 'adjust' && after < before)) && globalBefore > 0 && !costInitialized) {
        throw new Error('Set an opening unit cost for existing stock before removing it');
      }
      const changeQty = after - before;
      let averageCost = oldAverage;
      let unitCost = oldAverage;
      let valueChange = changeQty * oldAverage;
      if (type === 'receive') {
        unitCost = enteredUnitCost;
        averageCost = globalBefore + amount > 0 ? (globalBefore * oldAverage + amount * unitCost) / (globalBefore + amount) : 0;
        valueChange = amount * unitCost;
      } else if (type === 'opening') {
        unitCost = enteredUnitCost;
        const globalAfter = globalBefore + changeQty;
        averageCost = globalAfter > 0
          ? (!costInitialized ? unitCost : (globalBefore * oldAverage + Math.max(0, changeQty) * unitCost) / globalAfter)
          : 0;
        valueChange = globalAfter * averageCost - globalBefore * oldAverage;
      } else if (globalBefore + changeQty === 0) {
        averageCost = 0;
      }
      averageCost = Math.round(averageCost * 1000000) / 1000000;
      const nextCostInitialized = globalBefore + changeQty > 0 && (type === 'opening' || type === 'receive' || costInitialized) ? 1 : 0;
      db.prepare('UPDATE inventory_balances SET quantity = ? WHERE product_id = ? AND location_id = ?').run(after, productId, locationId);
      db.prepare('UPDATE products SET quantity = quantity + ?, cost_price = ?, cost_initialized = ? WHERE id = ?').run(changeQty, averageCost, nextCostInitialized, productId);
      const referenceType = type === 'receive' ? 'direct-receipt' : type;
      recordMovement(db, product, changeQty, after, reason, referenceType, 0, req.user, unitCost, valueChange, locationId);
      return { quantity: after, cost_price: averageCost };
    });
    try {
      res.json(changeStock());
    } catch (err) {
      res.status(400).json({ error: err.message || 'Could not update stock' });
    }
  });

  router.get('/suppliers', requirePerm('perm_products'), (_req, res) => {
    res.json(getDb().prepare('SELECT * FROM suppliers WHERE active = 1 ORDER BY name').all());
  });

  router.post('/suppliers', requirePerm('perm_products'), (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Supplier name is required' });
    const result = getDb().prepare('INSERT INTO suppliers (name, contact, phone, email, notes) VALUES (?, ?, ?, ?, ?)')
      .run(name, String(req.body?.contact || '').trim(), String(req.body?.phone || '').trim(), String(req.body?.email || '').trim(), String(req.body?.notes || '').trim());
    res.status(201).json(getDb().prepare('SELECT * FROM suppliers WHERE id = ?').get(result.lastInsertRowid));
  });

  const orderDetails = (db, order) => ({
    ...order,
    lines: db.prepare('SELECT * FROM purchase_order_lines WHERE purchase_order_id = ? ORDER BY id').all(order.id),
    receipts: db.prepare('SELECT * FROM purchase_receipts WHERE purchase_order_id = ? ORDER BY id DESC').all(order.id),
  });

  router.get('/purchase-orders', requirePerm('perm_products'), (_req, res) => {
    const db = getDb();
    const orders = db.prepare('SELECT * FROM purchase_orders ORDER BY id DESC LIMIT 500').all();
    res.json(orders.map((order) => orderDetails(db, order)));
  });

  router.post('/purchase-orders', requirePerm('perm_products'), (req, res) => {
    const supplierId = parseInt(req.body?.supplier_id, 10);
    const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    if (!Number.isInteger(supplierId) || supplierId < 1) return res.status(400).json({ error: 'Choose a supplier' });
    if (!lines.length) return res.status(400).json({ error: 'Add at least one product to the order' });
    const db = getDb();
    try {
      const createOrder = db.transaction(() => {
        const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ? AND active = 1').get(supplierId);
        if (!supplier) throw new Error('Supplier not found');
        const normalized = lines.map((line) => {
          const productId = Number(line.product_id);
          const quantity = Number(line.quantity);
          const unitCost = Number(line.unit_cost);
          if (!Number.isInteger(productId) || productId < 1 || !Number.isInteger(quantity) || quantity < 1 || !Number.isFinite(unitCost) || unitCost < 0) {
            throw new Error('Each order line needs a product, whole-number quantity, and valid unit cost');
          }
          const product = db.prepare('SELECT id, name, stock FROM products WHERE id = ?').get(productId);
          if (!product || !product.stock) throw new Error('Purchase orders can only include tracked products');
          return { ...product, quantity, unit_cost: Math.round(unitCost * 100) / 100 };
        });
        const locationId = Number(req.body?.location_id) || 1;
        if (!db.prepare('SELECT id FROM locations WHERE id = ? AND active = 1').get(locationId)) throw new Error('Choose an active location');
        const createdAt = new Date().toISOString();
        const result = db.prepare(`INSERT INTO purchase_orders (supplier_id, supplier_name, location_id, status, created_by_id, created_by, created_at)
          VALUES (?, ?, ?, 'open', ?, ?, ?)`).run(supplierId, supplier.name, locationId, Number(req.user.id), req.user.fullname || req.user.username, createdAt);
        const id = Number(result.lastInsertRowid);
        const reference = String(req.body?.reference || `PO-${String(id).padStart(6, '0')}`).trim();
        db.prepare('UPDATE purchase_orders SET reference = ? WHERE id = ?').run(reference, id);
        const insertLine = db.prepare(`INSERT INTO purchase_order_lines (purchase_order_id, product_id, product_name, ordered_quantity, unit_cost)
          VALUES (?, ?, ?, ?, ?)`);
        for (const line of normalized) insertLine.run(id, line.id, line.name, line.quantity, line.unit_cost);
        return orderDetails(db, db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id));
      });
      res.status(201).json(createOrder());
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not create purchase order' });
    }
  });

  router.post('/purchase-orders/:orderId/receive', requirePerm('perm_products'), (req, res) => {
    const orderId = parseInt(req.params.orderId, 10);
    const requested = Array.isArray(req.body?.lines) ? req.body.lines : null;
    const note = String(req.body?.note || '').trim();
    const db = getDb();
    try {
      const receiveOrder = db.transaction(() => {
        const order = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(orderId);
        if (!order || order.status === 'received') throw new Error('This purchase order is already fully received or unavailable');
        const lines = db.prepare('SELECT * FROM purchase_order_lines WHERE purchase_order_id = ?').all(orderId);
        const requestedById = new Map();
        if (requested) {
          for (const line of requested) {
            const lineId = Number(line.line_id);
            const quantity = Number(line.quantity);
            if (!Number.isInteger(lineId) || !Number.isInteger(quantity) || quantity < 1) throw new Error('Receive quantities must be whole numbers greater than zero');
            requestedById.set(lineId, (requestedById.get(lineId) || 0) + quantity);
          }
        }
        const receivedAt = new Date().toISOString();
        const receipt = db.prepare('INSERT INTO purchase_receipts (purchase_order_id, received_by_id, received_by, received_at, note) VALUES (?, ?, ?, ?, ?)')
          .run(orderId, Number(req.user.id), req.user.fullname || req.user.username, receivedAt, note);
        const receiptId = Number(receipt.lastInsertRowid);
        let receivedLines = 0;
        for (const line of lines) {
          const remaining = Number(line.ordered_quantity) - Number(line.received_quantity);
          const quantity = requested ? Number(requestedById.get(line.id) || 0) : remaining;
          if (!quantity) continue;
          if (quantity > remaining) throw new Error(`${line.product_name} has only ${remaining} unit(s) remaining on the order`);
          const product = db.prepare('SELECT * FROM products WHERE id = ?').get(line.product_id);
          if (!product || !product.stock) throw new Error(`${line.product_name} no longer tracks stock`);
          const locationId = Number(order.location_id) || 1;
          db.prepare('INSERT OR IGNORE INTO inventory_balances (product_id, location_id, quantity) VALUES (?, ?, 0)').run(product.id, locationId);
          const before = Number(db.prepare('SELECT quantity FROM inventory_balances WHERE product_id = ? AND location_id = ?').get(product.id, locationId)?.quantity) || 0;
          const globalBefore = Number(product.quantity) || 0;
          const oldAverage = Number(product.cost_price) || 0;
          if (globalBefore > 0 && !product.cost_initialized) throw new Error(`Set the opening cost for ${product.name} before receiving this order`);
          const after = before + quantity;
          const unitCost = Number(line.unit_cost) || 0;
          const averageCost = Math.round(((globalBefore * oldAverage + quantity * unitCost) / (globalBefore + quantity)) * 1000000) / 1000000;
          db.prepare('UPDATE inventory_balances SET quantity = ? WHERE product_id = ? AND location_id = ?').run(after, product.id, locationId);
          db.prepare('UPDATE products SET quantity = quantity + ?, cost_price = ?, cost_initialized = 1 WHERE id = ?').run(quantity, averageCost, product.id);
          recordMovement(db, product, quantity, after, `${order.reference}${note ? ` · ${note}` : ''}`, 'purchase-receipt', receiptId, req.user, unitCost, quantity * unitCost, locationId);
          db.prepare('UPDATE purchase_order_lines SET received_quantity = received_quantity + ? WHERE id = ?').run(quantity, line.id);
          receivedLines += 1;
        }
        if (!receivedLines) throw new Error('Enter at least one quantity to receive');
        const remaining = db.prepare('SELECT COUNT(*) AS count FROM purchase_order_lines WHERE purchase_order_id = ? AND received_quantity < ordered_quantity').get(orderId)?.count || 0;
        db.prepare('UPDATE purchase_orders SET status = ?, received_at = ? WHERE id = ?').run(remaining ? 'partial' : 'received', remaining ? '' : receivedAt, orderId);
        return orderDetails(db, db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(orderId));
      });
      res.json(receiveOrder());
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not receive purchase order' });
    }
  });

  router.get('/transfers', requirePerm('perm_products'), (_req, res) => {
    const db = getDb();
    const transfers = db.prepare(`SELECT t.*, s.name AS source_name, d.name AS destination_name
      FROM inventory_transfers t JOIN locations s ON s.id = t.source_location_id
      JOIN locations d ON d.id = t.destination_location_id ORDER BY t.id DESC LIMIT 500`).all();
    res.json(transfers.map((transfer) => ({ ...transfer, lines: db.prepare('SELECT * FROM inventory_transfer_lines WHERE transfer_id = ?').all(transfer.id) })));
  });

  router.post('/transfers', requirePerm('perm_products'), (req, res) => {
    const sourceId = Number(req.body?.source_location_id);
    const destinationId = Number(req.body?.destination_location_id);
    const reason = String(req.body?.reason || '').trim();
    const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    if (!Number.isInteger(sourceId) || !Number.isInteger(destinationId) || sourceId === destinationId) return res.status(400).json({ error: 'Choose two different locations' });
    if (!reason || !lines.length) return res.status(400).json({ error: 'Transfer reason and at least one product are required' });
    const db = getDb();
    try {
      const transfer = db.transaction(() => {
        const source = db.prepare('SELECT * FROM locations WHERE id = ? AND active = 1').get(sourceId);
        const destination = db.prepare('SELECT * FROM locations WHERE id = ? AND active = 1').get(destinationId);
        if (!source || !destination) throw new Error('Both locations must be active');
        const requestedByProduct = new Map();
        for (const line of lines) {
          const productId = Number(line.product_id), quantity = Number(line.quantity);
          if (!Number.isInteger(productId) || !Number.isInteger(quantity) || quantity < 1) throw new Error('Transfer quantities must be whole numbers greater than zero');
          const product = db.prepare('SELECT * FROM products WHERE id = ? AND stock = 1').get(productId);
          if (!product) throw new Error('Transfers can only include tracked products');
          db.prepare('INSERT OR IGNORE INTO inventory_balances (product_id, location_id, quantity) VALUES (?, ?, 0)').run(productId, sourceId);
          db.prepare('INSERT OR IGNORE INTO inventory_balances (product_id, location_id, quantity) VALUES (?, ?, 0)').run(productId, destinationId);
          const existing = requestedByProduct.get(productId);
          requestedByProduct.set(productId, { product, quantity: quantity + (existing?.quantity || 0) });
        }
        const normalized = Array.from(requestedByProduct.values());
        for (const { product, quantity } of normalized) {
          const available = Number(db.prepare('SELECT quantity FROM inventory_balances WHERE product_id = ? AND location_id = ?').get(product.id, sourceId)?.quantity) || 0;
          if (quantity > available) throw new Error(`${product.name} has only ${available} item(s) at ${source.name}`);
        }
        const createdAt = new Date().toISOString();
        const result = db.prepare(`INSERT INTO inventory_transfers (reference, source_location_id, destination_location_id, reason, created_by_id, created_by, created_at)
          VALUES ('', ?, ?, ?, ?, ?, ?)`).run(sourceId, destinationId, reason, Number(req.user.id), req.user.fullname || req.user.username, createdAt);
        const id = Number(result.lastInsertRowid);
        const reference = String(req.body?.reference || `TR-${String(id).padStart(6, '0')}`).trim();
        db.prepare('UPDATE inventory_transfers SET reference = ? WHERE id = ?').run(reference, id);
        const lineInsert = db.prepare('INSERT INTO inventory_transfer_lines (transfer_id, product_id, product_name, quantity, unit_cost) VALUES (?, ?, ?, ?, ?)');
        for (const { product, quantity } of normalized) {
          const unitCost = Number(product.cost_price) || 0;
          lineInsert.run(id, product.id, product.name, quantity, unitCost);
          const sourceBefore = Number(db.prepare('SELECT quantity FROM inventory_balances WHERE product_id = ? AND location_id = ?').get(product.id, sourceId).quantity);
          const destinationBefore = Number(db.prepare('SELECT quantity FROM inventory_balances WHERE product_id = ? AND location_id = ?').get(product.id, destinationId).quantity);
          db.prepare('UPDATE inventory_balances SET quantity = quantity - ? WHERE product_id = ? AND location_id = ?').run(quantity, product.id, sourceId);
          db.prepare('UPDATE inventory_balances SET quantity = quantity + ? WHERE product_id = ? AND location_id = ?').run(quantity, product.id, destinationId);
          recordMovement(db, product, -quantity, sourceBefore - quantity, `${reference}: ${reason}`, 'transfer-out', id, req.user, unitCost, -quantity * unitCost, sourceId);
          recordMovement(db, product, quantity, destinationBefore + quantity, `${reference}: ${reason}`, 'transfer-in', id, req.user, unitCost, quantity * unitCost, destinationId);
        }
        return { id, reference, source_location_id: sourceId, source_name: source.name, destination_location_id: destinationId, destination_name: destination.name, reason, created_by: req.user.fullname || req.user.username, created_at: createdAt, lines: db.prepare('SELECT * FROM inventory_transfer_lines WHERE transfer_id = ?').all(id) };
      });
      res.status(201).json(transfer());
    } catch (err) { res.status(400).json({ error: err instanceof Error ? err.message : 'Could not transfer stock' }); }
  });

  router.get('/product/:productId', (req, res) => {
    const row = getDb()
      .prepare('SELECT * FROM products WHERE id = ?')
      .get(parseInt(req.params.productId, 10));
    res.json(mapProduct(row));
  });

  router.post('/product/sku', (req, res) => {
    const sku = req.body?.skuCode;
    const row = getDb()
      .prepare('SELECT * FROM products WHERE barcode = ? OR sku = ? OR id = ? OR name = ?')
      .get(String(sku || ''), String(sku || ''), parseInt(sku, 10) || -1, String(sku || ''));
    res.json(mapProduct(row));
  });

  router.post(
    '/product',
    requirePerm('perm_products'),
    upload.single('imagename'),
    (req, res) => {
      const body = req.body || {};
      let image = body.img || '';

      if (req.file) {
        image = req.file.filename;
      }

      if (String(body.remove) === '1' && body.img) {
        const oldPath = path.join(uploadsPath, body.img);
        try {
          if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        } catch (err) {
          console.error(err);
        }
        if (!req.file) image = '';
      }

      const stock = body.stock === 'on' || body.stock === 0 || body.stock === '0' ? 0 : 1;
      if (!String(body.name || '').trim()) return res.status(400).json({ error: 'Product name is required' });
      const reorderLevel = Number(body.reorder_level || 0);
      if (!Number.isInteger(reorderLevel) || reorderLevel < 0) return res.status(400).json({ error: 'Reorder level must be a whole number zero or greater' });
      const sku = String(body.sku || '').trim();
      const barcode = String(body.barcode || '').trim();
      const brandInput = String(body.brand || '').trim();
      const brandRecord = brandInput
        ? getDb().prepare('SELECT name FROM brands WHERE normalized_name = ?').get(normalizeBrandName(brandInput))
        : null;
      if (brandInput && !brandRecord) return res.status(400).json({ error: 'Choose a brand from the list or add it first' });
      const brand = brandRecord?.name || '';
      const existingCode = getDb().prepare('SELECT id FROM products WHERE (sku = ? AND sku <> \'\') OR (barcode = ? AND barcode <> \'\')').get(sku, barcode);
      if (existingCode && Number(existingCode.id) !== Number(body.id || 0)) return res.status(409).json({ error: 'SKU or barcode is already assigned to another product' });

      if (!body.id) {
        const db = getDb();
        const result = db.transaction(() => {
          const inserted = db.prepare(
            `INSERT INTO products (name, price, brand, category, quantity, reorder_level, stock, sku, barcode, img)
             VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
          ).run(
            String(body.name).trim(),
            parseFloat(body.price) || 0,
            brand,
            body.category || '',
            reorderLevel,
            stock,
            sku,
            barcode,
            image
          );
          if (!sku) {
            const baseSku = `SKU-${String(inserted.lastInsertRowid).padStart(6, '0')}`;
            let generatedSku = baseSku;
            let suffix = 2;
            while (db.prepare('SELECT id FROM products WHERE sku = ?').get(generatedSku)) {
              generatedSku = `${baseSku}-${suffix++}`;
            }
            db.prepare('UPDATE products SET sku = ? WHERE id = ?').run(generatedSku, inserted.lastInsertRowid);
          }
          return inserted;
        })();
        const row = db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid);
        return res.json(mapProduct(row));
      }

      const id = parseInt(body.id, 10);
      const db = getDb();
      db.transaction(() => {
        db.prepare(
          `UPDATE products SET name = ?, price = ?, brand = ?, category = ?, reorder_level = ?, stock = ?, sku = ?, barcode = ?, img = ?
           WHERE id = ?`
        ).run(String(body.name).trim(), parseFloat(body.price) || 0, brand, body.category || '', reorderLevel, stock, sku, barcode, image, id);
      })();
      res.sendStatus(200);
    }
  );

  router.delete('/product/:productId', requirePerm('perm_products'), (req, res) => {
    const id = parseInt(req.params.productId, 10);
    const db = getDb();
    const product = db.prepare('SELECT id, quantity FROM products WHERE id = ?').get(id);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    if (Number(product.quantity) > 0) {
      return res.status(409).json({ error: 'This product still has stock. Record a stock pull-out or archive it.' });
    }
    if (productHistoryIds(db).has(id) || productMovementIds(db).has(id) || productDocumentIds(db).has(id)) {
      return res.status(409).json({ error: 'This product has inventory or transaction history. Archive it to preserve its records.' });
    }
    const row = db.prepare('SELECT img FROM products WHERE id = ?').get(id);
    db.prepare('DELETE FROM inventory_balances WHERE product_id = ?').run(id);
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
    if (row?.img) {
      const imgPath = path.join(uploadsPath, row.img);
      try {
        if (fs.existsSync(imgPath)) fs.unlinkSync(imgPath);
      } catch (err) {
        console.error(err);
      }
    }
    res.sendStatus(200);
  });

  router.post('/product/:productId/archive', requirePerm('perm_products'), (req, res) => {
    const id = parseInt(req.params.productId, 10);
    const archived = req.body?.archived ? 1 : 0;
    const result = getDb().prepare('UPDATE products SET archived = ? WHERE id = ?').run(archived, id);
    if (!result.changes) return res.status(404).json({ error: 'Product not found' });
    res.json({ ok: true, archived: !!archived });
  });

  router.post('/products/bulk-delete', requirePerm('perm_products'), (req, res) => {
    const ids = (req.body?.ids || [])
      .map((id) => parseInt(id, 10))
      .filter((id) => Number.isFinite(id) && id > 0);
    if (!ids.length) {
      return res.status(400).json({ error: 'No product ids provided' });
    }

    const db = getDb();
    let deleted = 0;
    let archived = 0;
    db.transaction(() => {
      const getProduct = db.prepare('SELECT img, quantity FROM products WHERE id = ?');
      const del = db.prepare('DELETE FROM products WHERE id = ?');
      const clearBalances = db.prepare('DELETE FROM inventory_balances WHERE product_id = ?');
      const archive = db.prepare('UPDATE products SET archived = 1 WHERE id = ?');
      const historyIds = productHistoryIds(db);
      const movementIds = productMovementIds(db);
      const documentIds = productDocumentIds(db);
      for (const id of ids) {
        const product = getProduct.get(id);
        if (!product) continue;
        if (historyIds.has(id) || movementIds.has(id) || documentIds.has(id) || Number(product.quantity) > 0) {
          const result = archive.run(id);
          if (result.changes) archived += 1;
          continue;
        }
        const row = product;
        const result = del.run(id);
        if (result.changes) deleted += 1;
        clearBalances.run(id);
        if (row?.img) {
          const imgPath = path.join(uploadsPath, row.img);
          try {
            if (fs.existsSync(imgPath)) fs.unlinkSync(imgPath);
          } catch (err) {
            console.error(err);
          }
        }
      }
    })();

    res.json({ ok: true, deleted, archived });
  });

  return router;
}
