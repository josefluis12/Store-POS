import { app, BrowserWindow, ipcMain, screen } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const execFileAsync = promisify(execFile);

const isDev = !app.isPackaged;
const PORT = 8001;

let mainWindow = null;
let stopServer = null;
let receiptPrintQueue = Promise.resolve();

function getUserDataPaths() {
  const root = path.join(app.getPath('userData'), 'POS');
  return {
    root,
    dbDir: path.join(root, 'server', 'databases'),
    dbFile: path.join(root, 'server', 'databases', 'pos.sqlite'),
    uploads: path.join(root, 'uploads'),
    localConfig: path.join(root, 'local-config.json'),
  };
}

function ensureDirs(paths) {
  fs.mkdirSync(paths.dbDir, { recursive: true });
  fs.mkdirSync(paths.uploads, { recursive: true });
}

function readLocalConfig(paths) {
  const defaults = {
    mode: 'Standalone Point of Sale',
    serverIp: '',
    till: 1,
    apiPort: PORT,
  };
  try {
    if (fs.existsSync(paths.localConfig)) {
      return { ...defaults, ...JSON.parse(fs.readFileSync(paths.localConfig, 'utf8')) };
    }
  } catch {
    /* ignore */
  }
  return defaults;
}

function writeLocalConfig(paths, config) {
  ensureDirs(paths);
  fs.writeFileSync(paths.localConfig, JSON.stringify(config, null, 2));
}

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return '127.0.0.1';
}

function shouldStartServer(mode) {
  return (
    mode === 'Standalone Point of Sale' ||
    mode === 'Network Point of Sale Server'
  );
}

function parseCupsJobIds(output, printerName) {
  const prefix = `${printerName}-`;
  return new Set(String(output || '').split(/\r?\n/).flatMap((line) => {
    const id = line.trim().split(/\s+/, 1)[0];
    if (!id?.startsWith(prefix)) return [];
    const jobId = id.slice(prefix.length);
    return /^\d+$/.test(jobId) ? [jobId] : [];
  }));
}

async function getCupsQueue(printerName) {
  try {
    const [active, completed] = await Promise.all([
      execFileAsync('lpstat', ['-W', 'not-completed', '-o', printerName], { timeout: 2500 }),
      execFileAsync('lpstat', ['-W', 'completed', '-o', printerName], { timeout: 2500 }),
    ]);
    return {
      active: parseCupsJobIds(active.stdout, printerName),
      completed: parseCupsJobIds(completed.stdout, printerName),
    };
  } catch {
    return null;
  }
}

async function getWindowsPrintJobs() {
  const script = 'Get-CimInstance -ClassName Win32_PrintJob | Select-Object Name,Document,JobStatus,Status | ConvertTo-Json -Compress';
  try {
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 3000, windowsHide: true });
    const parsed = JSON.parse((stdout || '[]').replace(/^\uFEFF/, ''));
    return Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  } catch {
    return null;
  }
}

function parseWindowsJobId(name) {
  return String(name || '').match(/,\s*(\d+)\s*$/)?.[1] || '';
}

function windowsJobStatus(job) {
  const status = `${job?.JobStatus || ''} ${job?.Status || ''}`.toLowerCase();
  if (/error|offline|paper.?out|blocked|intervention|jam|not available/.test(status)) return 'failed';
  return 'queued';
}

async function waitForReceiptQueue({ platform, printerName, before, jobTitle, timeoutMs = 4500 }) {
  const deadline = Date.now() + timeoutMs;
  let windowsJobSeen = null;
  let cupsJobSeen = null;
  while (Date.now() < deadline) {
    if (platform === 'darwin' || platform === 'linux') {
      const current = await getCupsQueue(printerName);
      if (!current || !before) return { status: 'unknown', jobId: '' };
      {
        const completed = [...current.completed].filter((id) => !before.completed.has(id)).sort((a, b) => Number(b) - Number(a));
        if (completed.length) return { status: 'completed', jobId: completed[0] };
        const active = [...current.active].filter((id) => !before.active.has(id)).sort((a, b) => Number(b) - Number(a));
        if (active.length) cupsJobSeen = { status: 'queued', jobId: active[0] };
      }
    } else if (platform === 'win32') {
      const jobs = await getWindowsPrintJobs();
      if (!jobs) return { status: 'unknown', jobId: '' };
      {
        const matching = jobs.find((job) => String(job.Document || '').includes(jobTitle));
        if (matching) {
          const jobId = parseWindowsJobId(matching.Name);
          const status = windowsJobStatus(matching);
          if (status === 'failed') return { status, jobId };
          windowsJobSeen = { status, jobId };
        } else if (windowsJobSeen) {
          return { status: 'completed', jobId: windowsJobSeen.jobId };
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return windowsJobSeen || cupsJobSeen || { status: 'unknown', jobId: '' };
}

async function getReceiptQueueStatus({ platform, printerName, jobId }) {
  if (!printerName || !jobId) return { status: 'unknown', jobId: jobId || '' };
  if (platform === 'darwin' || platform === 'linux') {
    const queue = await getCupsQueue(printerName);
    if (!queue) return { status: 'unknown', jobId };
    if (queue.completed.has(String(jobId))) return { status: 'completed', jobId };
    if (queue.active.has(String(jobId))) return { status: 'queued', jobId };
    return { status: 'unknown', jobId };
  }
  if (platform === 'win32') {
    const jobs = await getWindowsPrintJobs();
    const job = jobs?.find((item) => parseWindowsJobId(item.Name) === String(jobId));
    if (!jobs) return { status: 'unknown', jobId };
    return job ? { status: windowsJobStatus(job), jobId } : { status: 'unknown', jobId };
  }
  return { status: 'unknown', jobId };
}

async function startApiServer(paths, mode) {
  if (!shouldStartServer(mode)) {
    return null;
  }

  const { createServer } = await import('../server/index.js');
  const host = mode === 'Network Point of Sale Server' ? '0.0.0.0' : '127.0.0.1';
  const expressApp = await createServer({
    dbPath: paths.dbFile,
    uploadsPath: paths.uploads,
    jwtSecret: app.getPath('userData') + '-store-pos-jwt',
  });

  const httpServer = await new Promise((resolve, reject) => {
    const server = expressApp.listen(PORT, host, () => {
      console.log(`POS API listening on ${host}:${PORT}`);
      resolve(server);
    });
    server.on('error', reject);
  });

  return () =>
    new Promise((resolve) => {
      httpServer.close(() => resolve());
    });
}

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const iconPath = fs.existsSync(path.join(__dirname, '..', 'build', 'icon.ico'))
    ? path.join(__dirname, '..', 'build', 'icon.ico')
    : path.join(__dirname, '..', 'public', 'favicon.ico');
  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.maximize();
  mainWindow.show();

  if (isDev) {
    mainWindow.loadURL('http://127.0.0.1:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('get-paths', () => {
  const paths = getUserDataPaths();
  return {
    uploads: paths.uploads,
    userData: paths.root,
  };
});

ipcMain.handle('get-local-config', () => {
  const paths = getUserDataPaths();
  return readLocalConfig(paths);
});

ipcMain.handle('set-local-config', (_event, config) => {
  const paths = getUserDataPaths();
  const current = readLocalConfig(paths);
  const next = { ...current, ...config };
  writeLocalConfig(paths, next);
  return next;
});

ipcMain.handle('get-lan-ip', () => getLanIp());

ipcMain.handle('get-api-info', () => {
  const paths = getUserDataPaths();
  const config = readLocalConfig(paths);
  const isTerminal = config.mode === 'Network Point of Sale Terminal';
  const host = isTerminal ? config.serverIp || '127.0.0.1' : '127.0.0.1';
  return {
    baseUrl: `http://${host}:${config.apiPort || PORT}/api`,
    healthUrl: `http://${host}:${config.apiPort || PORT}/`,
    mode: config.mode,
    serverIp: config.serverIp,
    till: config.till,
    lanIp: getLanIp(),
    localServerRunning: shouldStartServer(config.mode),
  };
});

ipcMain.handle('print-receipt', (event, receiptRef = '') => {
  const job = receiptPrintQueue.then(() => printReceiptFromQueue(event, receiptRef));
  receiptPrintQueue = job.then(() => undefined, () => undefined);
  return job;
});

async function printReceiptFromQueue(event, receiptRef) {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    return { success: false, status: 'failed', error: 'Receipt printing is unavailable.' };
  }
  const safeRef = String(receiptRef).replace(/[^a-zA-Z0-9-]/g, '').slice(0, 48) || 'receipt';
  const jobTitle = `Jumpspark POS receipt ${safeRef}`;
  const platform = process.platform;
  let printerName = '';
  let before = null;
  let originalTitle = 'Jumpspark POS';
  try {
    const printers = await mainWindow.webContents.getPrintersAsync();
    printerName = printers.find((printer) => printer.isDefault)?.name || '';
    if (printerName && (platform === 'darwin' || platform === 'linux')) {
      before = await getCupsQueue(printerName);
    }
    originalTitle = mainWindow.webContents.getTitle() || originalTitle;
    await mainWindow.webContents.executeJavaScript(`document.title = ${JSON.stringify(jobTitle)}`);
  } catch {
    /* The native print callback remains the fallback if queue inspection is unavailable. */
  }
  return new Promise((resolve) => {
    mainWindow.webContents.print(
      { silent: true, printBackground: true, margins: { marginType: 'none' }, ...(printerName ? { deviceName: printerName } : {}) },
      async (success, failureReason) => {
        try {
          await mainWindow?.webContents.executeJavaScript(`document.title = ${JSON.stringify(originalTitle)}`);
        } catch {
          /* Ignore title restoration errors during shutdown. */
        }
        if (!success) {
          resolve({ success: false, status: 'failed', printer: printerName, error: failureReason || 'The printer rejected the receipt.' });
          return;
        }
        const queue = printerName
          ? await waitForReceiptQueue({ platform, printerName, before, jobTitle })
          : { status: 'unknown', jobId: '' };
        resolve({ success: true, ...queue, printer: printerName });
      }
    );
  });
}

ipcMain.handle('check-receipt-status', async (event, details = {}) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return { status: 'unknown' };
  return getReceiptQueueStatus({
    platform: process.platform,
    printerName: String(details.printer || ''),
    jobId: String(details.jobId || ''),
  });
});

ipcMain.on('app-quit', () => {
  app.quit();
});

ipcMain.on('app-reload', () => {
  if (mainWindow) mainWindow.reload();
});

app.whenReady().then(async () => {
  const paths = getUserDataPaths();
  ensureDirs(paths);
  const config = readLocalConfig(paths);
  writeLocalConfig(paths, config);

  try {
    stopServer = await startApiServer(paths, config.mode);
  } catch (err) {
    console.error('Failed to start API server', err);
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', async () => {
  if (stopServer) {
    await stopServer();
    stopServer = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', async () => {
  if (stopServer) {
    await stopServer();
    stopServer = null;
  }
});
