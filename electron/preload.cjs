const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pos', {
  getPaths: () => ipcRenderer.invoke('get-paths'),
  getLocalConfig: () => ipcRenderer.invoke('get-local-config'),
  setLocalConfig: (config) => ipcRenderer.invoke('set-local-config', config),
  getLanIp: () => ipcRenderer.invoke('get-lan-ip'),
  getApiInfo: () => ipcRenderer.invoke('get-api-info'),
  printReceipt: (receiptRef) => ipcRenderer.invoke('print-receipt', receiptRef),
  checkReceiptStatus: (jobId, printer) => ipcRenderer.invoke('check-receipt-status', { jobId, printer }),
  quit: () => ipcRenderer.send('app-quit'),
  reload: () => ipcRenderer.send('app-reload'),
});
