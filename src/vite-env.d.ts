/// <reference types="vite/client" />

export type LocalConfig = {
  mode: string;
  serverIp: string;
  till: number;
  apiPort: number;
};

export type ApiInfo = {
  baseUrl: string;
  healthUrl: string;
  mode: string;
  serverIp: string;
  till: number;
  lanIp: string;
  localServerRunning: boolean;
};

export type PosBridge = {
  getPaths: () => Promise<{ uploads: string; userData: string }>;
  getLocalConfig: () => Promise<LocalConfig>;
  setLocalConfig: (config: Partial<LocalConfig>) => Promise<LocalConfig>;
  getLanIp: () => Promise<string>;
  getApiInfo: () => Promise<ApiInfo>;
  printReceipt: (receiptRef?: string) => Promise<{
    success: boolean;
    status?: 'queued' | 'completed' | 'failed' | 'unknown';
    jobId?: string;
    printer?: string;
    error?: string;
  }>;
  checkReceiptStatus: (jobId: string, printer: string) => Promise<{
    status: 'queued' | 'completed' | 'failed' | 'unknown';
    jobId?: string;
  }>;
  quit: () => void;
  reload: () => void;
};

declare global {
  interface Window {
    pos: PosBridge;
  }
}

export {};
