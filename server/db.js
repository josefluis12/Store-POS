import initSqlJs from 'sql.js';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import bcrypt from 'bcryptjs';

const require = createRequire(import.meta.url);
const USD_TO_PHP_RATE = 63.696;
const USD_TO_PHP_MIGRATION_ID = 'usd-to-php-2026-11-20';

let SQL = null;
let db = null;
let rawDb = null;
let dbPath = null;
let persistTimer = null;
let backupTimer = null;
let transactionDepth = 0;
const MAX_BACKUPS = 30;

export function normalizeBrandName(value) {
  return String(value ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function atomicWrite(filePath, data) {
  const tempPath = `${filePath}.tmp-${process.pid}`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const fd = fs.openSync(tempPath, 'w');
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tempPath, filePath);
}

function persist() {
  if (!rawDb || !dbPath) return;
  atomicWrite(dbPath, Buffer.from(rawDb.export()));
}

function backupDirectory() {
  return `${dbPath}.backups`;
}

export function createDatabaseBackup() {
  if (!rawDb || !dbPath) return null;
  persist();
  const directory = backupDirectory();
  fs.mkdirSync(directory, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `pos-${stamp}.sqlite.bak`;
  atomicWrite(path.join(directory, filename), Buffer.from(rawDb.export()));
  const backups = fs.readdirSync(directory)
    .filter((name) => /^pos-.*\.sqlite\.bak$/.test(name))
    .sort()
    .reverse();
  for (const old of backups.slice(MAX_BACKUPS)) fs.rmSync(path.join(directory, old), { force: true });
  return filename;
}

export function listDatabaseBackups() {
  const directory = backupDirectory();
  if (!dbPath || !fs.existsSync(directory)) return [];
  return fs.readdirSync(directory)
    .filter((name) => /^pos-.*\.sqlite\.bak$/.test(name))
    .sort()
    .reverse()
    .map((name) => {
      const stat = fs.statSync(path.join(directory, name));
      return { name, size: stat.size, date: stat.mtime.toISOString() };
    });
}

export function readDatabaseBackup(filename) {
  if (!dbPath || path.basename(String(filename)) !== filename || !/^pos-.*\.sqlite\.bak$/.test(filename)) {
    throw new Error('Choose a valid backup file');
  }
  const backupPath = path.join(backupDirectory(), filename);
  if (!fs.existsSync(backupPath)) throw new Error('Backup file not found');
  return fs.readFileSync(backupPath);
}

export function restoreDatabaseBackup(filename) {
  if (!dbPath || path.basename(String(filename)) !== filename || !/^pos-.*\.sqlite\.bak$/.test(filename)) {
    throw new Error('Choose a valid backup file');
  }
  const backupPath = path.join(backupDirectory(), filename);
  if (!fs.existsSync(backupPath)) throw new Error('Backup file not found');
  createDatabaseBackup();
  const bytes = fs.readFileSync(backupPath);
  const restoredDb = new SQL.Database(bytes);
  const previousDb = rawDb;
  rawDb = restoredDb;
  db = wrapDb(restoredDb);
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
  if (previousDb && previousDb !== restoredDb) previousDb.close();
  migrateSchema();
  seedDefaults();
  migrateOpeningCostHistory();
  migrateAmountsToPesos(bytes);
  persist();
  return true;
}

function scheduleBackup() {
  if (backupTimer) clearTimeout(backupTimer);
  backupTimer = setTimeout(() => {
    try { createDatabaseBackup(); } catch (err) { console.error('Automatic POS backup failed', err); }
    scheduleBackup();
  }, 24 * 60 * 60 * 1000);
  backupTimer.unref?.();
}

function schedulePersist() {
  if (transactionDepth === 0) persist();
}

function wrapDb(raw) {
  return {
    exec(sql) {
      raw.exec(sql);
      schedulePersist();
    },
    prepare(sql) {
      return {
        run(...params) {
          raw.run(sql, params);
          schedulePersist();
          const changes = raw.getRowsModified();
          let lastInsertRowid = 0;
          try {
            const stmt = raw.prepare('SELECT last_insert_rowid() AS id');
            if (stmt.step()) {
              lastInsertRowid = stmt.getAsObject().id;
            }
            stmt.free();
          } catch {
            /* ignore */
          }
          return { changes, lastInsertRowid };
        },
        get(...params) {
          const stmt = raw.prepare(sql);
          stmt.bind(params);
          let row = null;
          if (stmt.step()) {
            row = stmt.getAsObject();
          }
          stmt.free();
          return row || undefined;
        },
        all(...params) {
          const stmt = raw.prepare(sql);
          stmt.bind(params);
          const rows = [];
          while (stmt.step()) {
            rows.push(stmt.getAsObject());
          }
          stmt.free();
          return rows;
        },
      };
    },
    transaction(fn) {
      return (...args) => {
        raw.run('BEGIN');
        transactionDepth += 1;
        try {
          const result = fn(...args);
          raw.run('COMMIT');
          transactionDepth -= 1;
          persist();
          return result;
        } catch (err) {
          raw.run('ROLLBACK');
          transactionDepth -= 1;
          throw err;
        }
      };
    },
    pragma() {
      /* no-op for sql.js compatibility */
    },
  };
}

export function getDb() {
  if (!db) throw new Error('Database not initialized');
  return db;
}

export async function initDatabase(filePath) {
  dbPath = filePath;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });

  if (!SQL) {
    const wasmPath = path.join(
      path.dirname(require.resolve('sql.js')),
      'sql-wasm.wasm'
    );
    SQL = await initSqlJs({
      locateFile: () => wasmPath,
    });
  }

  let originalFileBuffer = null;
  if (fs.existsSync(filePath)) {
    originalFileBuffer = fs.readFileSync(filePath);
    rawDb = new SQL.Database(originalFileBuffer);
  } else {
    rawDb = new SQL.Database();
  }
  db = wrapDb(rawDb);

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL,
      fullname TEXT NOT NULL DEFAULT '',
      perm_products INTEGER NOT NULL DEFAULT 0,
      perm_categories INTEGER NOT NULL DEFAULT 0,
      perm_transactions INTEGER NOT NULL DEFAULT 0,
      perm_reports INTEGER NOT NULL DEFAULT 0,
      perm_users INTEGER NOT NULL DEFAULT 0,
      perm_settings INTEGER NOT NULL DEFAULT 0,
      perm_discounts INTEGER NOT NULL DEFAULT 0,
      perm_refunds INTEGER NOT NULL DEFAULT 0,
      perm_voids INTEGER NOT NULL DEFAULT 0,
      perm_approve_exceptions INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      price REAL NOT NULL DEFAULT 0,
      cost_price REAL NOT NULL DEFAULT 0,
      cost_initialized INTEGER NOT NULL DEFAULT 0,
      brand TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 0,
      reorder_level INTEGER NOT NULL DEFAULT 0,
      stock INTEGER NOT NULL DEFAULT 1,
      archived INTEGER NOT NULL DEFAULT 0,
      sku TEXT NOT NULL DEFAULT '',
      barcode TEXT NOT NULL DEFAULT '',
      img TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS brands (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      app TEXT NOT NULL DEFAULT 'Standalone Point of Sale',
      store TEXT NOT NULL DEFAULT '',
      address_one TEXT NOT NULL DEFAULT '',
      address_two TEXT NOT NULL DEFAULT '',
      contact TEXT NOT NULL DEFAULT '',
      tax TEXT NOT NULL DEFAULT '',
      symbol TEXT NOT NULL DEFAULT '₱',
      percentage REAL NOT NULL DEFAULT 0,
      charge_tax INTEGER NOT NULL DEFAULT 0,
      footer TEXT NOT NULL DEFAULT '',
      img TEXT NOT NULL DEFAULT '',
      receipt_width INTEGER NOT NULL DEFAULT 58,
      till INTEGER NOT NULL DEFAULT 1,
      server_ip TEXT NOT NULL DEFAULT '',
      pexels_api_key TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS media_library (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL UNIQUE,
      source TEXT NOT NULL DEFAULT 'upload',
      pexels_id INTEGER,
      photographer TEXT NOT NULL DEFAULT '',
      alt TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref_number TEXT NOT NULL DEFAULT '',
      customer TEXT NOT NULL DEFAULT '0',
      customer_name TEXT NOT NULL DEFAULT '',
      status INTEGER NOT NULL DEFAULT 1,
      user_id INTEGER NOT NULL DEFAULT 0,
      user_name TEXT NOT NULL DEFAULT '',
      till INTEGER NOT NULL DEFAULT 1,
      discount REAL NOT NULL DEFAULT 0,
      discount_reason TEXT NOT NULL DEFAULT '',
      benefit_type TEXT NOT NULL DEFAULT '',
      beneficiary_name TEXT NOT NULL DEFAULT '',
      beneficiary_id TEXT NOT NULL DEFAULT '',
      sc_pwd_discount REAL NOT NULL DEFAULT 0,
      vat_exempt_sales REAL NOT NULL DEFAULT 0,
      vat_exemption REAL NOT NULL DEFAULT 0,
      vatable_sales REAL NOT NULL DEFAULT 0,
      subtotal REAL NOT NULL DEFAULT 0,
      tax REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      paid REAL NOT NULL DEFAULT 0,
      change REAL NOT NULL DEFAULT 0,
      payment_type INTEGER NOT NULL DEFAULT 1,
      items_json TEXT NOT NULL DEFAULT '[]',
      date TEXT NOT NULL,
      voided_at TEXT NOT NULL DEFAULT '',
      void_reason TEXT NOT NULL DEFAULT '',
      voided_by TEXT NOT NULL DEFAULT '',
      void_refund_amount REAL NOT NULL DEFAULT 0,
      void_refund_method TEXT NOT NULL DEFAULT '',
      void_refund_session_id INTEGER NOT NULL DEFAULT 0,
      receipt_text TEXT NOT NULL DEFAULT '',
      receipt_printed_at TEXT NOT NULL DEFAULT '',
      receipt_print_status TEXT NOT NULL DEFAULT '',
      receipt_print_status_at TEXT NOT NULL DEFAULT '',
      receipt_print_job_id TEXT NOT NULL DEFAULT '',
      receipt_print_printer TEXT NOT NULL DEFAULT '',
      register_session_id INTEGER NOT NULL DEFAULT 0,
      location_id INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS transaction_returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL DEFAULT 0,
      user_name TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL,
      refund_amount REAL NOT NULL DEFAULT 0,
      refund_method TEXT NOT NULL DEFAULT '',
      register_session_id INTEGER NOT NULL DEFAULT 0,
      restocked INTEGER NOT NULL DEFAULT 1,
      items_json TEXT NOT NULL DEFAULT '[]',
      date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS register_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      till INTEGER NOT NULL,
      opened_by_id INTEGER NOT NULL,
      opened_by TEXT NOT NULL,
      opened_at TEXT NOT NULL,
      opening_float REAL NOT NULL DEFAULT 0,
      closed_by_id INTEGER NOT NULL DEFAULT 0,
      closed_by TEXT NOT NULL DEFAULT '',
      closed_at TEXT NOT NULL DEFAULT '',
      closing_counted REAL NOT NULL DEFAULT 0,
      expected_cash REAL NOT NULL DEFAULT 0,
      variance REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open',
      location_id INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS register_cash_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      amount REAL NOT NULL,
      reason TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      user_name TEXT NOT NULL,
      date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      user_id INTEGER NOT NULL DEFAULT 0,
      user_name TEXT NOT NULL DEFAULT '',
      method TEXT NOT NULL,
      action TEXT NOT NULL,
      status INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      contact TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reference TEXT NOT NULL DEFAULT '',
      supplier_id INTEGER NOT NULL,
      supplier_name TEXT NOT NULL,
      location_id INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'open',
      created_by_id INTEGER NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      received_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS purchase_order_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_order_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      ordered_quantity INTEGER NOT NULL,
      received_quantity INTEGER NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_order_id INTEGER NOT NULL,
      received_by_id INTEGER NOT NULL,
      received_by TEXT NOT NULL,
      received_at TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inventory_balances (
      product_id INTEGER NOT NULL,
      location_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (product_id, location_id)
    );

    CREATE TABLE IF NOT EXISTS inventory_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reference TEXT NOT NULL DEFAULT '',
      source_location_id INTEGER NOT NULL,
      destination_location_id INTEGER NOT NULL,
      reason TEXT NOT NULL,
      created_by_id INTEGER NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inventory_transfer_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_cost REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inventory_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      change_qty INTEGER NOT NULL,
      quantity_after INTEGER NOT NULL,
      reason TEXT NOT NULL,
      reference_type TEXT NOT NULL DEFAULT '',
      reference_id INTEGER NOT NULL DEFAULT 0,
      user_id INTEGER NOT NULL DEFAULT 0,
      user_name TEXT NOT NULL DEFAULT '',
      date TEXT NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      value_change REAL NOT NULL DEFAULT 0,
      location_id INTEGER NOT NULL DEFAULT 1,
      location_name TEXT NOT NULL DEFAULT 'Main Store'
    );

    CREATE TABLE IF NOT EXISTS app_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date);
    CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status);
    CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
    CREATE INDEX IF NOT EXISTS idx_transactions_till ON transactions(till);
    CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
  `);

  migrateSchema();
  seedDefaults();
  migrateOpeningCostHistory();
  migrateAmountsToPesos(originalFileBuffer);
  persist();
  try { createDatabaseBackup(); } catch (err) { console.error('Initial POS backup failed', err); }
  scheduleBackup();
  return db;
}

function toPesos(amount) {
  const value = Number(amount);
  if (!Number.isFinite(value)) return amount;
  return Math.round((value * USD_TO_PHP_RATE + Number.EPSILON) * 100) / 100;
}

function migrateAmountsToPesos(originalFileBuffer) {
  const applied = db
    .prepare('SELECT id FROM app_migrations WHERE id = ?')
    .get(USD_TO_PHP_MIGRATION_ID);
  if (applied) return;

  const products = db.prepare('SELECT id, price, cost_price FROM products').all();
  const transactions = db
    .prepare(
      `SELECT id, discount, subtotal, tax, total, paid, change, items_json
       FROM transactions`
    )
    .all();
  const movements = db.prepare('SELECT id, unit_cost, value_change FROM inventory_movements').all();
  const returns = db.prepare('SELECT id, refund_amount, items_json FROM transaction_returns').all();

  // Keep the original database file available in case the one-time conversion needs to be undone.
  if (originalFileBuffer && (products.length || transactions.length || movements.length || returns.length)) {
    const backupPath = `${dbPath}.pre-peso-${USD_TO_PHP_MIGRATION_ID}.bak`;
    if (!fs.existsSync(backupPath)) {
      fs.writeFileSync(backupPath, originalFileBuffer);
    }
  }

  db.transaction(() => {
    const updateProduct = db.prepare('UPDATE products SET price = ?, cost_price = ? WHERE id = ?');
    for (const product of products) {
      updateProduct.run(toPesos(product.price), toPesos(product.cost_price), product.id);
    }

    const updateTransaction = db.prepare(
      `UPDATE transactions SET
        discount = ?, subtotal = ?, tax = ?, total = ?, paid = ?, change = ?, items_json = ?
       WHERE id = ?`
    );
    for (const transaction of transactions) {
      let itemsJson = transaction.items_json || '[]';
      try {
        const items = JSON.parse(itemsJson);
        if (Array.isArray(items)) {
          itemsJson = JSON.stringify(
            items.map((item) =>
              item && typeof item === 'object'
                ? {
                    ...item,
                    ...(item.price !== undefined ? { price: toPesos(item.price) } : {}),
                    ...(item.cost_price !== undefined ? { cost_price: toPesos(item.cost_price) } : {}),
                  }
                : item
            )
          );
        }
      } catch {
        // Preserve malformed historical item data while converting the transaction totals.
      }

      updateTransaction.run(
        toPesos(transaction.discount),
        toPesos(transaction.subtotal),
        toPesos(transaction.tax),
        toPesos(transaction.total),
        toPesos(transaction.paid),
        toPesos(transaction.change),
        itemsJson,
        transaction.id
      );
    }

    const updateMovement = db.prepare('UPDATE inventory_movements SET unit_cost = ?, value_change = ? WHERE id = ?');
    for (const movement of movements) {
      updateMovement.run(toPesos(movement.unit_cost), toPesos(movement.value_change), movement.id);
    }

    const updateReturn = db.prepare('UPDATE transaction_returns SET refund_amount = ?, items_json = ? WHERE id = ?');
    for (const row of returns) {
      let itemsJson = row.items_json || '[]';
      try {
        const items = JSON.parse(itemsJson);
        if (Array.isArray(items)) {
          itemsJson = JSON.stringify(items.map((item) => item && typeof item === 'object' && item.cost_price !== undefined
            ? { ...item, cost_price: toPesos(item.cost_price) }
            : item));
        }
      } catch {
        // Preserve malformed return details while converting their recorded refund amount.
      }
      updateReturn.run(toPesos(row.refund_amount), itemsJson, row.id);
    }

    db.prepare('INSERT INTO app_migrations (id, applied_at) VALUES (?, ?)').run(
      USD_TO_PHP_MIGRATION_ID,
      new Date().toISOString()
    );
  })();
}

function migrateSchema() {
  const userCols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!userCols.has('perm_reports')) {
    db.exec('ALTER TABLE users ADD COLUMN perm_reports INTEGER NOT NULL DEFAULT 0');
  }
  for (const permission of ['perm_discounts', 'perm_refunds', 'perm_voids', 'perm_approve_exceptions']) {
    if (!userCols.has(permission)) {
      db.exec(`ALTER TABLE users ADD COLUMN ${permission} INTEGER NOT NULL DEFAULT 0`);
      // Preserve the abilities existing transaction users had before permissions were split out.
      db.exec(`UPDATE users SET ${permission} = perm_transactions`);
    }
  }
  db.prepare('UPDATE users SET perm_reports = 1 WHERE id = 1').run();
  db.prepare('UPDATE users SET perm_discounts = 1, perm_refunds = 1, perm_voids = 1, perm_approve_exceptions = 1 WHERE id = 1').run();

  const productCols = new Set(db.prepare('PRAGMA table_info(products)').all().map((c) => c.name));
  if (!productCols.has('brand')) db.exec("ALTER TABLE products ADD COLUMN brand TEXT NOT NULL DEFAULT ''");
  db.exec(`CREATE TABLE IF NOT EXISTS brands (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    normalized_name TEXT NOT NULL UNIQUE
  )`);
  const insertBrand = db.prepare('INSERT OR IGNORE INTO brands (name, normalized_name) VALUES (?, ?)');
  const findBrand = db.prepare('SELECT name FROM brands WHERE normalized_name = ?');
  const updateBrand = db.prepare('UPDATE products SET brand = ? WHERE brand = ?');
  for (const row of db.prepare("SELECT DISTINCT brand FROM products WHERE TRIM(brand) <> ''").all()) {
    const name = String(row.brand || '').trim();
    const normalized = normalizeBrandName(name);
    if (!normalized) continue;
    insertBrand.run(name, normalized);
    const canonical = findBrand.get(normalized)?.name || name;
    updateBrand.run(canonical, row.brand);
  }
  if (!productCols.has('reorder_level')) db.exec('ALTER TABLE products ADD COLUMN reorder_level INTEGER NOT NULL DEFAULT 0');
  if (!productCols.has('archived')) {
    db.exec('ALTER TABLE products ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
  }
  if (!productCols.has('cost_price')) {
    db.exec('ALTER TABLE products ADD COLUMN cost_price REAL NOT NULL DEFAULT 0');
  }
  if (!productCols.has('cost_initialized')) {
    db.exec('ALTER TABLE products ADD COLUMN cost_initialized INTEGER NOT NULL DEFAULT 0');
  }
  if (!productCols.has('sku')) db.exec("ALTER TABLE products ADD COLUMN sku TEXT NOT NULL DEFAULT ''");
  if (!productCols.has('barcode')) db.exec("ALTER TABLE products ADD COLUMN barcode TEXT NOT NULL DEFAULT ''");
  db.exec('UPDATE products SET cost_initialized = 1 WHERE cost_price > 0 AND cost_initialized = 0');
  const movementCols = new Set(db.prepare('PRAGMA table_info(inventory_movements)').all().map((c) => c.name));
  if (!movementCols.has('unit_cost')) {
    db.exec('ALTER TABLE inventory_movements ADD COLUMN unit_cost REAL NOT NULL DEFAULT 0');
  }
  if (!movementCols.has('value_change')) {
    db.exec('ALTER TABLE inventory_movements ADD COLUMN value_change REAL NOT NULL DEFAULT 0');
  }
  if (!movementCols.has('location_id')) db.exec('ALTER TABLE inventory_movements ADD COLUMN location_id INTEGER NOT NULL DEFAULT 1');
  if (!movementCols.has('location_name')) db.exec("ALTER TABLE inventory_movements ADD COLUMN location_name TEXT NOT NULL DEFAULT 'Main Store'");
  const cols = db.prepare('PRAGMA table_info(settings)').all();
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('pexels_api_key')) {
    db.exec(`ALTER TABLE settings ADD COLUMN pexels_api_key TEXT NOT NULL DEFAULT ''`);
  }
  if (!names.has('receipt_width')) db.exec('ALTER TABLE settings ADD COLUMN receipt_width INTEGER NOT NULL DEFAULT 58');

  const transactionCols = new Set(
    db.prepare('PRAGMA table_info(transactions)').all().map((c) => c.name)
  );
  if (!transactionCols.has('discount_reason')) db.exec("ALTER TABLE transactions ADD COLUMN discount_reason TEXT NOT NULL DEFAULT ''");
  if (!transactionCols.has('benefit_type')) db.exec("ALTER TABLE transactions ADD COLUMN benefit_type TEXT NOT NULL DEFAULT ''");
  if (!transactionCols.has('beneficiary_name')) db.exec("ALTER TABLE transactions ADD COLUMN beneficiary_name TEXT NOT NULL DEFAULT ''");
  if (!transactionCols.has('beneficiary_id')) db.exec("ALTER TABLE transactions ADD COLUMN beneficiary_id TEXT NOT NULL DEFAULT ''");
  if (!transactionCols.has('sc_pwd_discount')) db.exec('ALTER TABLE transactions ADD COLUMN sc_pwd_discount REAL NOT NULL DEFAULT 0');
  if (!transactionCols.has('vat_exempt_sales')) db.exec('ALTER TABLE transactions ADD COLUMN vat_exempt_sales REAL NOT NULL DEFAULT 0');
  if (!transactionCols.has('vat_exemption')) db.exec('ALTER TABLE transactions ADD COLUMN vat_exemption REAL NOT NULL DEFAULT 0');
  if (!transactionCols.has('vatable_sales')) db.exec('ALTER TABLE transactions ADD COLUMN vatable_sales REAL NOT NULL DEFAULT 0');
  if (!transactionCols.has('voided_at')) {
    db.exec("ALTER TABLE transactions ADD COLUMN voided_at TEXT NOT NULL DEFAULT ''");
  }
  if (!transactionCols.has('void_reason')) {
    db.exec("ALTER TABLE transactions ADD COLUMN void_reason TEXT NOT NULL DEFAULT ''");
  }
  if (!transactionCols.has('voided_by')) {
    db.exec("ALTER TABLE transactions ADD COLUMN voided_by TEXT NOT NULL DEFAULT ''");
  }
  if (!transactionCols.has('void_refund_amount')) {
    db.exec('ALTER TABLE transactions ADD COLUMN void_refund_amount REAL NOT NULL DEFAULT 0');
  }
  if (!transactionCols.has('void_refund_method')) db.exec("ALTER TABLE transactions ADD COLUMN void_refund_method TEXT NOT NULL DEFAULT ''");
  if (!transactionCols.has('void_refund_session_id')) db.exec('ALTER TABLE transactions ADD COLUMN void_refund_session_id INTEGER NOT NULL DEFAULT 0');
  if (!transactionCols.has('receipt_text')) {
    db.exec("ALTER TABLE transactions ADD COLUMN receipt_text TEXT NOT NULL DEFAULT ''");
  }
  if (!transactionCols.has('receipt_printed_at')) {
    db.exec("ALTER TABLE transactions ADD COLUMN receipt_printed_at TEXT NOT NULL DEFAULT ''");
  }
  if (!transactionCols.has('receipt_print_status')) {
    db.exec("ALTER TABLE transactions ADD COLUMN receipt_print_status TEXT NOT NULL DEFAULT ''");
  }
  if (!transactionCols.has('receipt_print_status_at')) {
    db.exec("ALTER TABLE transactions ADD COLUMN receipt_print_status_at TEXT NOT NULL DEFAULT ''");
  }
  if (!transactionCols.has('receipt_print_job_id')) {
    db.exec("ALTER TABLE transactions ADD COLUMN receipt_print_job_id TEXT NOT NULL DEFAULT ''");
  }
  if (!transactionCols.has('receipt_print_printer')) {
    db.exec("ALTER TABLE transactions ADD COLUMN receipt_print_printer TEXT NOT NULL DEFAULT ''");
  }
  if (!transactionCols.has('register_session_id')) db.exec('ALTER TABLE transactions ADD COLUMN register_session_id INTEGER NOT NULL DEFAULT 0');
  if (!transactionCols.has('location_id')) db.exec('ALTER TABLE transactions ADD COLUMN location_id INTEGER NOT NULL DEFAULT 1');
  const returnCols = new Set(db.prepare('PRAGMA table_info(transaction_returns)').all().map((c) => c.name));
  if (!returnCols.has('refund_method')) db.exec("ALTER TABLE transaction_returns ADD COLUMN refund_method TEXT NOT NULL DEFAULT ''");
  if (!returnCols.has('register_session_id')) db.exec('ALTER TABLE transaction_returns ADD COLUMN register_session_id INTEGER NOT NULL DEFAULT 0');

  db.exec(`
    CREATE TABLE IF NOT EXISTS register_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, till INTEGER NOT NULL, opened_by_id INTEGER NOT NULL,
      opened_by TEXT NOT NULL, opened_at TEXT NOT NULL, opening_float REAL NOT NULL DEFAULT 0,
      closed_by_id INTEGER NOT NULL DEFAULT 0, closed_by TEXT NOT NULL DEFAULT '', closed_at TEXT NOT NULL DEFAULT '',
      closing_counted REAL NOT NULL DEFAULT 0, expected_cash REAL NOT NULL DEFAULT 0,
      variance REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', location_id INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS register_cash_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER NOT NULL, type TEXT NOT NULL,
      amount REAL NOT NULL, reason TEXT NOT NULL, user_id INTEGER NOT NULL,
      user_name TEXT NOT NULL, date TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL,
      user_id INTEGER NOT NULL DEFAULT 0, user_name TEXT NOT NULL DEFAULT '',
      method TEXT NOT NULL, action TEXT NOT NULL, status INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, contact TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT NOT NULL DEFAULT '', supplier_id INTEGER NOT NULL,
      supplier_name TEXT NOT NULL, location_id INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'open', created_by_id INTEGER NOT NULL,
      created_by TEXT NOT NULL, created_at TEXT NOT NULL, received_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS purchase_order_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT, purchase_order_id INTEGER NOT NULL, product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL, ordered_quantity INTEGER NOT NULL, received_quantity INTEGER NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS purchase_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, purchase_order_id INTEGER NOT NULL, received_by_id INTEGER NOT NULL,
      received_by TEXT NOT NULL, received_at TEXT NOT NULL, note TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS inventory_balances (
      product_id INTEGER NOT NULL, location_id INTEGER NOT NULL, quantity INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(product_id, location_id)
    );
    CREATE TABLE IF NOT EXISTS inventory_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT NOT NULL DEFAULT '', source_location_id INTEGER NOT NULL,
      destination_location_id INTEGER NOT NULL, reason TEXT NOT NULL, created_by_id INTEGER NOT NULL,
      created_by TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS inventory_transfer_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT, transfer_id INTEGER NOT NULL, product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL, quantity INTEGER NOT NULL, unit_cost REAL NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_products_sku_unique ON products(sku) WHERE sku <> '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_products_barcode_unique ON products(barcode) WHERE barcode <> '';
    CREATE INDEX IF NOT EXISTS idx_register_sessions_till_status ON register_sessions(till, status);
    CREATE INDEX IF NOT EXISTS idx_register_cash_movements_session ON register_cash_movements(session_id, date);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_date ON audit_logs(date);
    CREATE INDEX IF NOT EXISTS idx_purchase_orders_date ON purchase_orders(created_at);
    CREATE INDEX IF NOT EXISTS idx_purchase_order_lines_order ON purchase_order_lines(purchase_order_id);
  `);
  const locationCols = new Set(db.prepare('PRAGMA table_info(register_sessions)').all().map((c) => c.name));
  if (!locationCols.has('location_id')) db.exec('ALTER TABLE register_sessions ADD COLUMN location_id INTEGER NOT NULL DEFAULT 1');
  const poCols = new Set(db.prepare('PRAGMA table_info(purchase_orders)').all().map((c) => c.name));
  if (!poCols.has('location_id')) db.exec('ALTER TABLE purchase_orders ADD COLUMN location_id INTEGER NOT NULL DEFAULT 1');
  db.exec('CREATE INDEX IF NOT EXISTS idx_inventory_movements_location ON inventory_movements(location_id, date)');
}

function migrateOpeningCostHistory() {
  const migrationId = 'moving-average-opening-cost-2026-12-04';
  if (db.prepare('SELECT id FROM app_migrations WHERE id = ?').get(migrationId)) return;

  const products = db.prepare('SELECT * FROM products WHERE stock = 1 AND quantity > 0').all();
  db.transaction(() => {
    const insert = db.prepare(
      `INSERT INTO inventory_movements
        (product_id, product_name, change_qty, quantity_after, reason, reference_type, reference_id, user_id, user_name, date, unit_cost, value_change)
       VALUES (?, ?, 0, ?, ?, 'opening', ?, 0, 'system', ?, ?, ?)`
    );
    for (const product of products) {
      const unitCost = Number(product.cost_price) || 0;
      if (unitCost <= 0) continue;
      insert.run(
        product.id,
        product.name,
        product.quantity,
        'Opening inventory valuation carried forward',
        product.id,
        new Date().toISOString(),
        unitCost,
        Number(product.quantity) * unitCost
      );
    }
    db.prepare('INSERT INTO app_migrations (id, applied_at) VALUES (?, ?)').run(migrationId, new Date().toISOString());
  })();
}

function seedDefaults() {
  db.prepare("INSERT OR IGNORE INTO locations (id, name, active, created_at) VALUES (1, 'Main Store', 1, ?)").run(new Date().toISOString());
  const balanceMigration = 'location-inventory-balances-2026-12-05';
  if (!db.prepare('SELECT id FROM app_migrations WHERE id = ?').get(balanceMigration)) {
    db.transaction(() => {
      const insert = db.prepare('INSERT OR IGNORE INTO inventory_balances (product_id, location_id, quantity) VALUES (?, 1, ?)');
      for (const product of db.prepare('SELECT id, quantity FROM products').all()) insert.run(product.id, Number(product.quantity) || 0);
      db.prepare('INSERT INTO app_migrations (id, applied_at) VALUES (?, ?)').run(balanceMigration, new Date().toISOString());
    })();
  }
  const admin = db.prepare('SELECT id FROM users WHERE id = 1').get();
  if (!admin) {
    const hash = bcrypt.hashSync('admin', 10);
    db.prepare(
      `INSERT INTO users (id, username, password, fullname, perm_products, perm_categories, perm_transactions, perm_reports, perm_users, perm_settings, perm_discounts, perm_refunds, perm_voids, perm_approve_exceptions)
       VALUES (1, 'admin', ?, 'Administrator', 1, 1, 1, 1, 1, 1, 1, 1, 1, 1)`
    ).run(hash);
  }

  const settings = db.prepare('SELECT id, symbol FROM settings WHERE id = 1').get();
  if (!settings) {
    db.prepare(
      `INSERT INTO settings (id, app, store, symbol, percentage, charge_tax, till)
       VALUES (1, 'Standalone Point of Sale', 'My Store', '₱', 0, 0, 1)`
    ).run();
  } else if (settings.symbol === '$') {
    // Convert the old first-run default while preserving any custom currency symbol.
    db.prepare("UPDATE settings SET symbol = '₱' WHERE id = 1").run();
  }

  const walkIn = db.prepare("SELECT id FROM customers WHERE name = 'Walk-in Customer'").get();
  if (!walkIn) {
    db.prepare(
      `INSERT INTO customers (name, phone, email, address) VALUES ('Walk-in Customer', '', '', '')`
    ).run();
  }
}

export function mapUser(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    username: row.username,
    fullname: row.fullname,
    perm_products: row.perm_products,
    perm_categories: row.perm_categories,
    perm_transactions: row.perm_transactions,
    perm_reports: row.perm_reports,
    perm_users: row.perm_users,
    perm_settings: row.perm_settings,
    perm_discounts: row.perm_discounts,
    perm_refunds: row.perm_refunds,
    perm_voids: row.perm_voids,
    perm_approve_exceptions: row.perm_approve_exceptions,
    status: row.status,
  };
}

export function mapProduct(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    price: row.price,
    cost_price: Number(row.cost_price) || 0,
    cost_initialized: !!row.cost_initialized,
    brand: row.brand || '',
    archived: !!row.archived,
    sku: row.sku || '',
    barcode: row.barcode || '',
    category: row.category,
    quantity: row.quantity,
    reorder_level: Number(row.reorder_level) || 0,
    stock: row.stock,
    img: row.img,
  };
}

export function mapCategory(row) {
  if (!row) return null;
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
  };
}

export function mapCustomer(row) {
  if (!row) return null;
  return {
    _id: String(row.id),
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    address: row.address,
  };
}

export function mapTransaction(row) {
  if (!row) return null;
  let items = [];
  try {
    items = JSON.parse(row.items_json || '[]');
  } catch {
    items = [];
  }
  return {
    _id: row.id,
    id: row.id,
    ref_number: row.ref_number,
    customer: row.customer,
    customer_name: row.customer_name,
    status: row.status,
    user_id: row.user_id,
    user: row.user_name,
    till: row.till,
    register_session_id: Number(row.register_session_id) || 0,
    discount: row.discount,
    discount_reason: row.discount_reason || '',
    benefit_type: row.benefit_type || '',
    beneficiary_name: row.beneficiary_name || '',
    beneficiary_id: row.beneficiary_id || '',
    sc_pwd_discount: Number(row.sc_pwd_discount) || 0,
    vat_exempt_sales: Number(row.vat_exempt_sales) || 0,
    vat_exemption: Number(row.vat_exemption) || 0,
    vatable_sales: Number(row.vatable_sales) || 0,
    subtotal: row.subtotal,
    tax: row.tax,
    total: row.total,
    returned_total: Number(row.returned_total) || 0,
    paid: row.paid,
    change: row.change,
    payment_type: row.payment_type,
    items,
    date: row.date,
    voided_at: row.voided_at || '',
    void_reason: row.void_reason || '',
    voided_by: row.voided_by || '',
    void_refund_amount: row.void_refund_amount || 0,
    void_refund_method: row.void_refund_method || '',
    location_id: Number(row.location_id) || 1,
    receipt_text: row.receipt_text || '',
    receipt_printed_at: row.receipt_printed_at || '',
    receipt_print_status: row.receipt_print_status || '',
    receipt_print_status_at: row.receipt_print_status_at || '',
    receipt_print_job_id: row.receipt_print_job_id || '',
    receipt_print_printer: row.receipt_print_printer || '',
  };
}

export function mapSettings(row) {
  if (!row) return null;
  return {
    _id: 1,
    settings: {
      app: row.app,
      store: row.store,
      address_one: row.address_one,
      address_two: row.address_two,
      contact: row.contact,
      tax: row.tax,
      symbol: row.symbol,
      percentage: row.percentage,
      charge_tax: !!row.charge_tax,
      footer: row.footer,
      img: row.img,
      receipt_width: Number(row.receipt_width) === 80 ? 80 : 58,
      till: row.till,
      ip: row.server_ip,
      pexels_api_key: row.pexels_api_key || '',
    },
  };
}
