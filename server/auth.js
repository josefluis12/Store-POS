import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { getDb, mapUser } from './db.js';

let jwtSecret = 'store-pos-dev-secret';

export function setJwtSecret(secret) {
  jwtSecret = secret || jwtSecret;
}

export function signToken(user) {
  return jwt.sign(
    {
      id: user.id || user._id,
      username: user.username,
      perm_products: user.perm_products,
      perm_categories: user.perm_categories,
      perm_transactions: user.perm_transactions,
      perm_reports: user.perm_reports,
      perm_users: user.perm_users,
      perm_settings: user.perm_settings,
      perm_discounts: user.perm_discounts,
      perm_refunds: user.perm_refunds,
      perm_voids: user.perm_voids,
      perm_approve_exceptions: user.perm_approve_exceptions,
    },
    jwtSecret,
    { expiresIn: '12h' }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, jwtSecret);
}

export function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  try {
    const claims = verifyToken(token);
    const currentUser = getDb().prepare('SELECT * FROM users WHERE id = ?').get(claims.id);
    if (!currentUser) return res.status(401).json({ error: 'User account no longer exists' });
    req.user = { ...claims, ...mapUser(currentUser) };
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requirePerm(perm) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (req.user.id === 1 || req.user[perm]) {
      return next();
    }
    return res.status(403).json({ error: 'Permission denied' });
  };
}

export function requireAnyPerm(...perms) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (req.user.id === 1 || perms.some((perm) => req.user[perm])) {
      return next();
    }
    return res.status(403).json({ error: 'Permission denied' });
  };
}

/** Allow a sensitive action directly, or with a one-action manager approval. */
export function requireActionPerm(permission, action) {
  return (req, res, next) => {
    const user = req.user;
    if (!user) return res.status(401).json({ error: 'Authentication required' });
    if (user.id === 1 || Number(user[permission])) return next();

    const approval = req.body?.approval || {};
    const username = String(approval.username || '').trim();
    const password = String(approval.password || '');
    const approver = username ? getDb().prepare('SELECT * FROM users WHERE username = ?').get(username) : null;
    if (!approver || Number(approver.id) === Number(user.id) || !Number(approver.perm_approve_exceptions)
      || !verifyUserPassword(approver.id, password)) {
      return res.status(403).json({ error: `This action requires ${permission.replace('perm_', '').replace('_', ' ')} permission or approval from a manager` });
    }
    req.exceptionApproval = {
      action,
      approverId: approver.id,
      approverName: approver.fullname || approver.username,
      targetId: Number(req.params?.transactionId || req.body?._id || req.body?.id) || 0,
      amount: action === 'discount' ? Number(req.body?.discount) || 0 : 0,
    };
    next();
  };
}

export function loginUser(username, password) {
  const row = getDb()
    .prepare('SELECT * FROM users WHERE username = ?')
    .get(username);
  if (!row) return null;
  if (!bcrypt.compareSync(password, row.password)) return null;

  getDb()
    .prepare('UPDATE users SET status = ? WHERE id = ?')
    .run(`Logged In_${new Date().toISOString()}`, row.id);

  return mapUser(row);
}

export function verifyUserPassword(userId, password) {
  if (!password) return false;
  const row = getDb().prepare('SELECT password FROM users WHERE id = ?').get(Number(userId));
  return !!row && bcrypt.compareSync(String(password), row.password);
}

export function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}
