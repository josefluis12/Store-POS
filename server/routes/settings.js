import { Router } from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { createDatabaseBackup, getDb, listDatabaseBackups, mapSettings, readDatabaseBackup, restoreDatabaseBackup } from '../db.js';
import { requirePerm, verifyUserPassword } from '../auth.js';

export default function settingsRouter(uploadsPath) {
  const router = Router();

  router.get('/backups', requirePerm('perm_settings'), (_req, res) => {
    res.json(listDatabaseBackups());
  });

  router.post('/backups', requirePerm('perm_settings'), (_req, res) => {
    const name = createDatabaseBackup();
    res.status(201).json({ ok: true, name, backups: listDatabaseBackups() });
  });

  router.get('/backups/:name/download', requirePerm('perm_settings'), (req, res) => {
    try {
      const name = String(req.params.name || '');
      res.type('application/octet-stream').attachment(name).send(readDatabaseBackup(name));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Backup file not found' });
    }
  });

  router.post('/backups/restore', requirePerm('perm_settings'), (req, res) => {
    try {
      restoreDatabaseBackup(String(req.body?.name || ''));
      res.json({ ok: true, message: 'Backup restored. Reload the POS to use restored data.' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not restore backup' });
    }
  });

  router.post('/hard-reset', requirePerm('perm_settings'), (req, res) => {
    if (Number(req.user?.id) !== 1) return res.status(403).json({ error: 'Only the primary administrator can reset POS data' });
    if (String(req.body?.confirmation_phrase || '') !== 'RESET ALL POS DATA') {
      return res.status(400).json({ error: 'Type RESET ALL POS DATA exactly to confirm' });
    }
    if (!verifyUserPassword(req.user.id, String(req.body?.admin_password || ''))) {
      return res.status(403).json({ error: 'Administrator password is incorrect' });
    }

    const db = getDb();
    try {
      const backupName = createDatabaseBackup();
      if (!backupName) throw new Error('Could not create the safety backup. No data was reset.');

      const resetData = db.transaction(() => {
        [
          'transaction_returns', 'register_cash_movements', 'transactions',
          'purchase_order_lines', 'purchase_receipts', 'purchase_orders',
          'inventory_transfer_lines', 'inventory_transfers', 'inventory_movements',
          'inventory_balances', 'register_sessions', 'products', 'categories', 'brands',
          'customers', 'suppliers', 'media_library', 'audit_logs',
        ].forEach((table) => db.prepare(`DELETE FROM ${table}`).run());
        db.prepare('DELETE FROM users WHERE id <> 1').run();
        db.prepare('DELETE FROM locations WHERE id <> 1').run();
        db.prepare("UPDATE locations SET name = 'Main Store', active = 1, created_at = ? WHERE id = 1").run(new Date().toISOString());
        db.prepare("INSERT OR IGNORE INTO locations (id, name, active, created_at) VALUES (1, 'Main Store', 1, ?)").run(new Date().toISOString());
        db.prepare("INSERT INTO customers (id, name, phone, email, address) VALUES (1, 'Walk-in Customer', '', '', '')").run();
        db.prepare("UPDATE users SET status = '' WHERE id = 1").run();
        db.prepare(`UPDATE settings SET app = 'Standalone Point of Sale', store = 'My Store', address_one = '', address_two = '',
          contact = '', tax = '', symbol = '₱', percentage = 0, charge_tax = 0, footer = '', img = '',
          receipt_width = 58, till = 1, server_ip = '', pexels_api_key = '' WHERE id = 1`).run();

        const resetSequences = [
          'users', 'categories', 'products', 'brands', 'customers', 'transactions',
          'transaction_returns', 'register_sessions', 'register_cash_movements', 'audit_logs',
          'suppliers', 'purchase_orders', 'purchase_order_lines', 'purchase_receipts',
          'locations', 'inventory_transfers', 'inventory_transfer_lines', 'inventory_movements', 'media_library',
        ];
        resetSequences.forEach((table) => db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(table));

        db.prepare(`INSERT INTO audit_logs (date, user_id, user_name, method, action, status)
          VALUES (?, ?, ?, 'RESET', 'Hard reset POS data; database backup retained', 1)`)
          .run(new Date().toISOString(), Number(req.user.id), req.user.fullname || req.user.username || 'Administrator');
      });

      resetData();
      res.json({ ok: true, backup_name: backupName, message: 'POS data and store settings were reset. The primary administrator was kept.' });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not reset POS data' });
    }
  });

  router.get('/audit', requirePerm('perm_settings'), (req, res) => {
    const limit = Math.max(1, Math.min(2000, parseInt(String(req.query.limit || 500), 10) || 500));
    const rows = getDb().prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?').all(limit);
    res.json(rows);
  });

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsPath),
    filename: (_req, _file, cb) => cb(null, `logo-${Date.now()}.jpg`),
  });
  const upload = multer({ storage });

  router.get('/get', (_req, res) => {
    const row = getDb().prepare('SELECT * FROM settings WHERE id = 1').get();
    res.json(mapSettings(row));
  });

  router.post(
    '/post',
    requirePerm('perm_settings'),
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

      const existing = getDb().prepare('SELECT * FROM settings WHERE id = 1').get();
      const payload = {
        app: body.app || existing?.app || 'Standalone Point of Sale',
        store: body.store ?? existing?.store ?? '',
        address_one: body.address_one ?? existing?.address_one ?? '',
        address_two: body.address_two ?? existing?.address_two ?? '',
        contact: body.contact ?? existing?.contact ?? '',
        tax: body.tax ?? existing?.tax ?? '',
        symbol: body.symbol ?? existing?.symbol ?? '₱',
        percentage: parseFloat(body.percentage ?? existing?.percentage ?? 0) || 0,
        charge_tax: body.charge_tax === 'on' || body.charge_tax === true || body.charge_tax === 1 || body.charge_tax === '1' ? 1 : 0,
        footer: body.footer ?? existing?.footer ?? '',
        img: image || existing?.img || '',
        receipt_width: Number.parseInt(body.receipt_width ?? existing?.receipt_width ?? 58, 10) === 80 ? 80 : 58,
        till: parseInt(body.till ?? existing?.till ?? 1, 10) || 1,
        server_ip: body.ip ?? existing?.server_ip ?? '',
        pexels_api_key:
          body.pexels_api_key !== undefined
            ? String(body.pexels_api_key)
            : existing?.pexels_api_key || '',
      };

      getDb()
        .prepare(
          `UPDATE settings SET
            app = ?, store = ?, address_one = ?, address_two = ?, contact = ?,
            tax = ?, symbol = ?, percentage = ?, charge_tax = ?, footer = ?,
            img = ?, receipt_width = ?, till = ?, server_ip = ?, pexels_api_key = ?
           WHERE id = 1`
        )
        .run(
          payload.app,
          payload.store,
          payload.address_one,
          payload.address_two,
          payload.contact,
          payload.tax,
          payload.symbol,
          payload.percentage,
          payload.charge_tax,
          payload.footer,
          payload.img,
          payload.receipt_width,
          payload.till,
          payload.server_ip,
          payload.pexels_api_key
        );

      const row = getDb().prepare('SELECT * FROM settings WHERE id = 1').get();
      res.json(mapSettings(row));
    }
  );

  return router;
}
