import { Router } from 'express';
import { getDb } from '../db.js';
import { requirePerm, verifyUserPassword } from '../auth.js';

const router = Router();

function summaryFor(session, db = getDb()) {
  const cashSales = Number(db.prepare(`SELECT COALESCE(SUM(total), 0) AS amount FROM transactions
    WHERE register_session_id = ? AND status IN (1, 2) AND payment_type = 1`).get(session.id)?.amount) || 0;
  const cashReturns = Number(db.prepare(`SELECT COALESCE(SUM(r.refund_amount), 0) AS amount
    FROM transaction_returns r JOIN transactions t ON t.id = r.transaction_id
    WHERE (r.register_session_id = ? OR (r.register_session_id = 0 AND t.register_session_id = ?))
      AND (r.refund_method = 'cash' OR (r.refund_method = '' AND t.payment_type = 1))`).get(session.id, session.id)?.amount) || 0;
  const cashVoids = Number(db.prepare(`SELECT COALESCE(SUM(void_refund_amount), 0) AS amount FROM transactions
    WHERE (void_refund_session_id = ? OR (void_refund_session_id = 0 AND register_session_id = ?)) AND status = 2
      AND (void_refund_method = 'cash' OR (void_refund_method = '' AND payment_type = 1))`).get(session.id, session.id)?.amount) || 0;
  const cashMovements = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN type = 'in' THEN amount ELSE 0 END), 0) AS cash_in,
      COALESCE(SUM(CASE WHEN type = 'out' THEN amount ELSE 0 END), 0) AS cash_out
    FROM register_cash_movements WHERE session_id = ?`).get(session.id) || { cash_in: 0, cash_out: 0 };
  const expected = Number(session.opening_float) + cashSales - cashReturns - cashVoids
    + Number(cashMovements.cash_in || 0) - Number(cashMovements.cash_out || 0);
  return {
    opening_float: Number(session.opening_float) || 0,
    cash_sales: cashSales,
    cash_refunds: cashReturns + cashVoids,
    cash_in: Number(cashMovements.cash_in) || 0,
    cash_out: Number(cashMovements.cash_out) || 0,
    expected_cash: Math.round(expected * 100) / 100,
  };
}

router.get('/current', (req, res) => {
  const till = Math.max(1, parseInt(String(req.query.till || 1), 10) || 1);
  const db = getDb();
  const session = db.prepare("SELECT * FROM register_sessions WHERE till = ? AND status = 'open' ORDER BY id DESC LIMIT 1").get(till);
  const cashMovements = session
    ? db.prepare('SELECT * FROM register_cash_movements WHERE session_id = ? ORDER BY date DESC, id DESC').all(session.id)
    : [];
  res.json(session ? { session, summary: summaryFor(session, db), cash_movements: cashMovements } : { session: null, summary: null, cash_movements: [] });
});

router.get('/sessions', requirePerm('perm_transactions'), (req, res) => {
  const limit = Math.max(1, Math.min(500, parseInt(String(req.query.limit || 100), 10) || 100));
  const sessions = getDb().prepare('SELECT * FROM register_sessions ORDER BY id DESC LIMIT ?').all(limit);
  res.json(sessions.map((session) => ({ ...session, summary: summaryFor(session) })));
});

router.get('/sessions/:id', requirePerm('perm_transactions'), (req, res) => {
  const id = parseInt(req.params.id, 10);
  const db = getDb();
  const session = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(id);
  if (!session) return res.status(404).json({ error: 'Register session not found' });
  const cashMovements = db.prepare('SELECT * FROM register_cash_movements WHERE session_id = ? ORDER BY date, id').all(id);
  res.json({ session, summary: summaryFor(session, db), cash_movements: cashMovements });
});

router.post('/open', requirePerm('perm_transactions'), (req, res) => {
  const till = Math.max(1, parseInt(String(req.body?.till || 1), 10) || 1);
  const openingFloat = Number(req.body?.opening_float);
  const locationId = Number(req.body?.location_id) || 1;
  if (!Number.isFinite(openingFloat) || openingFloat < 0) return res.status(400).json({ error: 'Opening float must be zero or greater' });
  const db = getDb();
  if (!db.prepare('SELECT id FROM locations WHERE id = ? AND active = 1').get(locationId)) return res.status(400).json({ error: 'Choose an active location' });
  const existing = db.prepare("SELECT id FROM register_sessions WHERE till = ? AND status = 'open'").get(till);
  if (existing) return res.status(409).json({ error: `Till ${till} already has an open register session` });
  const date = new Date().toISOString();
  const result = db.prepare(`INSERT INTO register_sessions (till, opened_by_id, opened_by, opened_at, opening_float, location_id)
    VALUES (?, ?, ?, ?, ?, ?)`).run(till, Number(req.user.id), req.user.username, date, Math.round(openingFloat * 100) / 100, locationId);
  const session = db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json({ session, summary: summaryFor(session, db) });
});

router.post('/cash-movements', requirePerm('perm_transactions'), (req, res) => {
  const sessionId = parseInt(req.body?.session_id, 10);
  const type = String(req.body?.type || '');
  const amount = Number(req.body?.amount);
  const reason = String(req.body?.reason || '').trim();
  if (!Number.isInteger(sessionId) || sessionId < 1) return res.status(400).json({ error: 'Register session is required' });
  if (!['in', 'out'].includes(type)) return res.status(400).json({ error: 'Choose cash in or cash out' });
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'Amount must be greater than zero' });
  if (!reason) return res.status(400).json({ error: 'Reason is required' });
  const db = getDb();
  const session = db.prepare("SELECT * FROM register_sessions WHERE id = ? AND status = 'open'").get(sessionId);
  if (!session) return res.status(409).json({ error: 'This register session is closed' });
  const date = new Date().toISOString();
  const result = db.prepare(`INSERT INTO register_cash_movements (session_id, type, amount, reason, user_id, user_name, date)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(sessionId, type, Math.round(amount * 100) / 100, reason, Number(req.user.id), req.user.username, date);
  const movement = db.prepare('SELECT * FROM register_cash_movements WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json({ movement, summary: summaryFor(session, db) });
});

router.post('/close', requirePerm('perm_transactions'), (req, res) => {
  const sessionId = parseInt(req.body?.session_id, 10);
  const counted = Number(req.body?.counted_cash);
  const cashierPassword = String(req.body?.cashier_password || '');
  if (!Number.isInteger(sessionId) || sessionId < 1) return res.status(400).json({ error: 'Register session is required' });
  if (!Number.isFinite(counted) || counted < 0) return res.status(400).json({ error: 'Counted cash must be zero or greater' });
  if (!cashierPassword) return res.status(400).json({ error: 'Cashier password is required to close this register' });
  const db = getDb();
  const openSession = db.prepare("SELECT * FROM register_sessions WHERE id = ? AND status = 'open'").get(sessionId);
  if (!openSession) return res.status(409).json({ error: 'This register session is already closed' });
  if (Number(openSession.opened_by_id) !== Number(req.user.id)) {
    return res.status(403).json({ error: `Only ${openSession.opened_by} can close this register session` });
  }
  if (!verifyUserPassword(openSession.opened_by_id, cashierPassword)) {
    return res.status(403).json({ error: 'Cashier password is incorrect' });
  }
  try {
    const closeSession = db.transaction(() => {
      const session = db.prepare("SELECT * FROM register_sessions WHERE id = ? AND status = 'open'").get(sessionId);
      if (!session) throw new Error('This register session is already closed');
      const summary = summaryFor(session, db);
      const variance = Math.round((counted - summary.expected_cash) * 100) / 100;
      const date = new Date().toISOString();
      db.prepare(`UPDATE register_sessions SET status = 'closed', closed_by_id = ?, closed_by = ?, closed_at = ?,
        closing_counted = ?, expected_cash = ?, variance = ? WHERE id = ?`)
        .run(Number(req.user.id), req.user.username, date, Math.round(counted * 100) / 100, summary.expected_cash, variance, sessionId);
      return { session: db.prepare('SELECT * FROM register_sessions WHERE id = ?').get(sessionId), summary: { ...summary, counted_cash: counted, variance } };
    });
    res.json(closeSession());
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Could not close register' });
  }
});

export default router;
