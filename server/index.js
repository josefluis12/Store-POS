import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { getDb, initDatabase } from './db.js';
import { setJwtSecret, authenticate } from './auth.js';
import usersRouter from './routes/users.js';
import inventoryRouter from './routes/inventory.js';
import categoriesRouter from './routes/categories.js';
import customersRouter from './routes/customers.js';
import settingsRouter from './routes/settings.js';
import transactionsRouter from './routes/transactions.js';
import mediaRouter from './routes/media.js';
import registerRouter from './routes/register.js';
import reportsRouter from './routes/reports.js';

export async function createServer({ dbPath, uploadsPath, jwtSecret }) {
  fs.mkdirSync(uploadsPath, { recursive: true });
  fs.mkdirSync(path.join(uploadsPath, 'library'), { recursive: true });
  await initDatabase(dbPath);
  setJwtSecret(jwtSecret);

  const app = express();

  app.use(
    cors({
      origin: true,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/uploads', express.static(uploadsPath));

  app.get('/', (_req, res) => {
    res.json({ status: 'ok', message: 'POS Server Online.' });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use((req, res, next) => {
    res.once('finish', () => {
      if (!req.user || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) || res.statusCode >= 400) return;
      try {
        getDb().prepare(`INSERT INTO audit_logs (date, user_id, user_name, method, action, status)
          VALUES (?, ?, ?, ?, ?, ?)`)
          .run(new Date().toISOString(), Number(req.user.id) || 0, req.user.username || '', req.method, req.originalUrl.split('?')[0], res.statusCode);
        if (req.exceptionApproval) {
          getDb().prepare(`INSERT INTO audit_logs (date, user_id, user_name, method, action, status)
            VALUES (?, ?, ?, ?, ?, ?)`)
            .run(new Date().toISOString(), Number(req.exceptionApproval.approverId), req.exceptionApproval.approverName,
              'APPROVAL', `${req.exceptionApproval.action} approved for ${req.user.username}${req.exceptionApproval.amount ? ` · ${req.exceptionApproval.amount.toFixed(2)}` : ''}${req.exceptionApproval.targetId ? ` · sale #${req.exceptionApproval.targetId}` : ''}`, res.statusCode);
        }
      } catch (err) {
        console.error('Could not write POS audit log', err);
      }
    });
    next();
  });

  app.use('/api/users', usersRouter);
  app.use('/api/inventory', authenticate, inventoryRouter(uploadsPath));
  app.use('/api/categories', authenticate, categoriesRouter);
  app.use('/api/customers', authenticate, customersRouter);
  app.use('/api/settings', authenticate, settingsRouter(uploadsPath));
  app.use('/api/register', authenticate, registerRouter);
  app.use('/api/reports', authenticate, reportsRouter);
  app.use('/api/media', authenticate, mediaRouter(uploadsPath));
  app.use('/api', authenticate, transactionsRouter);

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: err.message || 'Server error' });
  });

  return app;
}
