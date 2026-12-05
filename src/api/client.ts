const TOKEN_KEY = 'pos_token';
const USER_KEY = 'pos_user';

export type User = {
  _id: number;
  id: number;
  username: string;
  fullname: string;
  perm_products: number;
  perm_categories: number;
  perm_transactions: number;
  perm_reports: number;
  perm_users: number;
  perm_settings: number;
  perm_discounts: number;
  perm_refunds: number;
  perm_voids: number;
  perm_approve_exceptions: number;
  status?: string;
};

export type Product = {
  _id: number;
  id: number;
  name: string;
  price: number;
  /** Current moving-average unit cost. Updated by stock receipts. */
  cost_price: number;
  cost_initialized: boolean;
  archived: boolean;
  has_sales?: boolean;
  has_history?: boolean;
  can_delete?: boolean;
  sku: string;
  barcode: string;
  brand: string;
  reserved?: number;
  total_quantity?: number;
  location_id?: number;
  category: string;
  quantity: number;
  reorder_level: number;
  stock: number;
  img: string;
};

export type Category = {
  _id: number;
  id: number;
  name: string;
};

export type Brand = { id: number; name: string };
export type CreateBrandResult = { brand: Brand | null; warning: boolean; created: boolean; similar?: { id: number; name: string; score: number }[] };

export type Customer = {
  _id: string;
  id: number;
  name: string;
  phone: string;
  email: string;
  address: string;
};

export type Settings = {
  app: string;
  store: string;
  address_one: string;
  address_two: string;
  contact: string;
  tax: string;
  symbol: string;
  percentage: number;
  charge_tax: boolean;
  footer: string;
  img: string;
  receipt_width: number;
  till: number;
  ip: string;
  pexels_api_key?: string;
};

export type MediaItem = {
  id: number;
  filename: string;
  path: string;
  source: string;
  pexels_id?: number | null;
  photographer: string;
  alt: string;
  created_at: string;
};

export type PexelsPhoto = {
  id: number;
  photographer: string;
  alt: string;
  preview: string;
  download: string;
  url: string;
};

export type CartItem = {
  id: number;
  name: string;
  price: number;
  quantity: number;
  stock: number;
  cost_price?: number;
  cost_recorded?: boolean;
  sc_pwd_eligible?: boolean;
  discount_amount?: number;
  vat_amount?: number;
  line_total?: number;
};

export type Transaction = {
  _id: number;
  id: number;
  ref_number: string;
  customer: string;
  customer_name: string;
  status: number;
  user_id: number;
  user: string;
  till: number;
  location_id?: number;
  discount: number;
  discount_reason?: string;
  benefit_type?: 'senior' | 'pwd' | '';
  beneficiary_name?: string;
  beneficiary_id?: string;
  sc_pwd_discount?: number;
  vat_exempt_sales?: number;
  vat_exemption?: number;
  vatable_sales?: number;
  subtotal: number;
  tax: number;
  total: number;
  returned_total?: number;
  paid: number;
  change: number;
  payment_type: number;
  items: CartItem[];
  date: string;
  voided_at?: string;
  void_reason?: string;
  voided_by?: string;
  void_refund_amount?: number;
  receipt_text?: string;
  /** Legacy field: older releases wrote this when the OS accepted a job; new releases write it when the queue reports completion. */
  receipt_printed_at?: string;
  receipt_print_status?: 'queued' | 'completed' | 'failed' | 'unknown' | '';
  receipt_print_status_at?: string;
  receipt_print_job_id?: string;
  receipt_print_printer?: string;
  register_session_id?: number;
};

export type TransactionReturn = {
  id: number;
  transaction_id: number;
  user_id: number;
  user: string;
  reason: string;
  refund_amount: number;
  restocked: boolean;
  refund_method: string;
  items: { id: number; name: string; price: number; quantity: number }[];
  date: string;
};

export type ManagerApproval = { username: string; password: string };

export type RegisterSession = {
  id: number;
  till: number;
  opened_by_id: number;
  opened_by: string;
  opened_at: string;
  opening_float: number;
  closed_by_id: number;
  closed_by: string;
  closed_at: string;
  closing_counted: number;
  expected_cash: number;
  variance: number;
  status: 'open' | 'closed';
  location_id: number;
};

export type Location = { id: number; name: string; active: number };
export type InventoryTransfer = { id: number; reference: string; source_location_id: number; source_name: string; destination_location_id: number; destination_name: string; reason: string; created_by: string; created_at: string; lines: { product_id: number; product_name: string; quantity: number; unit_cost: number }[] };

export type RegisterSummary = {
  opening_float: number;
  cash_sales: number;
  cash_refunds: number;
  cash_in: number;
  cash_out: number;
  expected_cash: number;
  counted_cash?: number;
  variance?: number;
};

export type RegisterCashMovement = {
  id: number;
  session_id: number;
  type: 'in' | 'out';
  amount: number;
  reason: string;
  user_id: number;
  user_name: string;
  date: string;
};

export type AuditLog = {
  id: number;
  date: string;
  user_id: number;
  user_name: string;
  method: string;
  action: string;
  status: number;
};

export type DatabaseBackup = { name: string; size: number; date: string };

export type Supplier = { id: number; name: string; contact: string; phone: string; email: string; notes: string; active: number };
export type PurchaseOrderLine = { id: number; purchase_order_id: number; product_id: number; product_name: string; ordered_quantity: number; received_quantity: number; unit_cost: number };
export type PurchaseOrder = {
  id: number;
  reference: string;
  supplier_id: number;
  supplier_name: string;
  location_id: number;
  status: 'open' | 'partial' | 'received';
  created_by: string;
  created_at: string;
  received_at: string;
  lines: PurchaseOrderLine[];
  receipts: { id: number; received_by: string; received_at: string; note: string }[];
};

export type InventoryMovement = {
  id: number;
  product_id: number;
  product_name: string;
  brand?: string;
  change_qty: number;
  quantity_after: number;
  reason: string;
  reference_type: string;
  reference_id: number;
  user_id: number;
  user_name: string;
  date: string;
  unit_cost: number;
  value_change: number;
  location_id: number;
  location_name: string;
};

export type ProductProfitRow = {
  product_id: number;
  name: string;
  brand: string;
  units_sold: number;
  units_returned: number;
  revenue: number;
  cost: number;
  profit: number;
  margin_percent: number | null;
  missing_cost_items: number;
};

export type DailyProfitPoint = {
  date: string;
  revenue: number;
  cost: number;
  profit: number;
  sales_count: number;
  returns_count: number;
};

export type ProfitReport = {
  revenue: number;
  cost: number;
  profit: number;
  missing_cost_items: number;
  sales_count: number;
  products: ProductProfitRow[];
  daily: DailyProfitPoint[];
};

export type ReportFilters = { location_id?: number; cashier_id?: number; till?: number };
export type SummaryReportRow = { sales_count: number; gross_sales: number; discounts: number; tax: number; total: number; refunds: number; net_total: number; average_sale: number; [key: string]: string | number };
export type ReportBundle = {
  totals: { sales_count: number; gross_sales: number; discounts: number; tax: number; total: number; refunds: number; net_total: number; average_sale: number };
  sales: { daily: SummaryReportRow[]; cashiers: SummaryReportRow[]; tills: SummaryReportRow[]; locations: SummaryReportRow[]; payments: SummaryReportRow[]; categories: { category: string; units_sold: number; net_sales: number; cost: number; gross_profit: number }[]; brands: { brand: string; units_sold: number; net_sales: number; cost: number; gross_profit: number }[] };
  sessions: (RegisterSession & { location_name: string; cash_sales: number; card_sales: number; cash_refunds: number; card_refunds: number; cash_in: number; cash_out: number; transaction_count: number; expected_cash: number; variance: number | null })[];
  discounts: { sale_id: number; date: string; cashier: string; till: number; location: string; subtotal: number; discount: number; discount_reason: string; benefit_type: string; beneficiary_name: string; beneficiary_id: string; sc_pwd_discount: number; vat_exempt_sales: number; vat_exemption: number; vatable_sales: number; total: number; customer_name: string }[];
  approvals: { id: number; date: string; approver: string; action: string }[];
  returns: { id: number; sale_id: number; date: string; staff: string; reason: string; refund_amount: number; refund_method: string; restocked: boolean; quantity: number; till: number; location: string; customer: string }[];
  voids: { sale_id: number; date: string; staff: string; reason: string; refund_amount: number; refund_method: string; till: number; location: string; customer_name: string }[];
  inventory: { product_id: number; name: string; brand: string; category: string; cost_price: number; reorder_level: number; location_id: number; location: string; quantity: number; stock_value: number }[];
  movements: InventoryMovement[];
  purchasing: { orders: { id: number; reference: string; supplier: string; location: string; status: string; created_at: string; ordered_units: number; received_units: number; pending_units: number; received_spend: number }[]; suppliers: { supplier: string; orders: number; ordered_units: number; received_units: number; pending_units: number; received_spend: number }[] };
  customers: { customer_id: number; customer: string; sales_count: number; total: number; refunds: number; net_total: number; discounts: number; tax: number; first_sale: string; last_sale: string }[];
  locations: { id: number; name: string }[];
  cashiers: { id: number; name: string }[];
  tills: number[];
};

let baseUrl = 'http://127.0.0.1:8001/api';

export function setBaseUrl(url: string) {
  baseUrl = url.replace(/\/$/, '');
}

export function getBaseUrl() {
  return baseUrl;
}

export function getUploadsBase() {
  return baseUrl.replace(/\/api$/, '') + '/uploads';
}

export function getStoredToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function getStoredUser(): User | null {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function storeSession(token: string, user: User) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  auth = true
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (auth) {
    const token = getStoredToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${baseUrl}${path}`, { ...options, headers });
  if (!res.ok) {
    let message = res.statusText;
    try {
      const data = await res.json();
      message = data.error || message;
    } catch {
      /* ignore */
    }
    throw new Error(message || `Request failed (${res.status})`);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as T;
  }
}

export async function healthCheck(healthUrl: string) {
  const res = await fetch(healthUrl, { method: 'GET' });
  if (!res.ok) throw new Error('Server unreachable');
  return res.json();
}

export const api = {
  login: (username: string, password: string) =>
    request<{ user: User; token: string }>(
      '/users/login',
      { method: 'POST', body: JSON.stringify({ username, password }) },
      false
    ),

  checkUsers: () => request<{ ready: boolean }>('/users/check', {}, false),

  getUser: (id: number) => request<User>(`/users/user/${id}`),

  logout: (id: number) => request(`/users/logout/${id}`),

  getUsers: () => request<User[]>('/users/all'),

  saveUser: (body: Record<string, unknown>) =>
    request('/users/post', { method: 'POST', body: JSON.stringify(body) }),

  deleteUser: (id: number) =>
    request(`/users/user/${id}`, { method: 'DELETE' }),

  getProducts: (locationId?: number) => request<Product[]>(`/inventory/products${locationId ? `?location_id=${locationId}` : ''}`),
  getBrands: () => request<Brand[]>('/inventory/brands'),
  createBrand: (body: { name: string; allowSimilar?: boolean }) => request<CreateBrandResult>('/inventory/brands', { method: 'POST', body: JSON.stringify(body) }),
  getLocations: () => request<Location[]>('/inventory/locations'),
  createLocation: (name: string) => request<Location>('/inventory/locations', { method: 'POST', body: JSON.stringify({ name }) }),

  getRegisterCurrent: (till: number) => request<{ session: RegisterSession | null; summary: RegisterSummary | null; cash_movements: RegisterCashMovement[] }>(`/register/current?till=${till}`),
  openRegister: (body: { till: number; opening_float: number; location_id: number }) => request<{ session: RegisterSession; summary: RegisterSummary }>('/register/open', { method: 'POST', body: JSON.stringify(body) }),
  addRegisterCashMovement: (body: { session_id: number; type: 'in' | 'out'; amount: number; reason: string }) => request<{ movement: RegisterCashMovement; summary: RegisterSummary }>('/register/cash-movements', { method: 'POST', body: JSON.stringify(body) }),
  closeRegister: (body: { session_id: number; counted_cash: number; cashier_password: string }) => request<{ session: RegisterSession; summary: RegisterSummary }>('/register/close', { method: 'POST', body: JSON.stringify(body) }),
  getRegisterSessions: () => request<(RegisterSession & { summary: RegisterSummary })[]>('/register/sessions'),
  exportSalesHistory: () => request<string>('/transactions/export.csv'),
  exportInventoryHistory: () => request<string>('/inventory/inventory-movements/export.csv'),

  getBackups: () => request<DatabaseBackup[]>('/settings/backups'),
  createBackup: () => request<{ ok: boolean; name: string; backups: DatabaseBackup[] }>('/settings/backups', { method: 'POST' }),
  restoreBackup: (name: string) => request<{ ok: boolean; message: string }>('/settings/backups/restore', { method: 'POST', body: JSON.stringify({ name }) }),
  hardResetPos: (body: { confirmation_phrase: string; admin_password: string }) => request<{ ok: boolean; backup_name: string; message: string }>('/settings/hard-reset', { method: 'POST', body: JSON.stringify(body) }),
  downloadBackup: async (name: string) => {
    const response = await fetch(`${baseUrl}/settings/backups/${encodeURIComponent(name)}/download`, {
      headers: { Authorization: `Bearer ${getStoredToken() || ''}` },
    });
    if (!response.ok) throw new Error('Could not download backup');
    return response.blob();
  },
  getAuditLog: () => request<AuditLog[]>('/settings/audit?limit=500'),

  getInventoryMovements: () => request<InventoryMovement[]>('/inventory/inventory-movements'),
  getSuppliers: () => request<Supplier[]>('/inventory/suppliers'),
  createSupplier: (body: { name: string; contact?: string; phone?: string; email?: string; notes?: string }) => request<Supplier>('/inventory/suppliers', { method: 'POST', body: JSON.stringify(body) }),
  getPurchaseOrders: () => request<PurchaseOrder[]>('/inventory/purchase-orders'),
  getInventoryTransfers: () => request<InventoryTransfer[]>('/inventory/transfers'),
  createInventoryTransfer: (body: { source_location_id: number; destination_location_id: number; reason: string; lines: { product_id: number; quantity: number }[] }) => request<InventoryTransfer>('/inventory/transfers', { method: 'POST', body: JSON.stringify(body) }),
  createPurchaseOrder: (body: { supplier_id: number; location_id: number; reference?: string; lines: { product_id: number; quantity: number; unit_cost: number }[] }) => request<PurchaseOrder>('/inventory/purchase-orders', { method: 'POST', body: JSON.stringify(body) }),
  receivePurchaseOrder: (id: number, body: { note?: string; lines?: { line_id: number; quantity: number }[] }) => request<PurchaseOrder>(`/inventory/purchase-orders/${id}/receive`, { method: 'POST', body: JSON.stringify(body) }),

  recordInventoryMovement: (body: { product_id: number; location_id: number; type: 'receive' | 'adjust' | 'remove' | 'opening'; quantity: number; reason: string; unit_cost?: number }) =>
    request<{ quantity: number; cost_price: number }>('/inventory/inventory-movements', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  saveProduct: (form: FormData) =>
    request('/inventory/product', { method: 'POST', body: form }),

  deleteProduct: (id: number) =>
    request(`/inventory/product/${id}`, { method: 'DELETE' }),

  archiveProduct: (id: number, archived: boolean) =>
    request<{ ok: boolean }>(`/inventory/product/${id}/archive`, {
      method: 'POST',
      body: JSON.stringify({ archived }),
    }),

  deleteProducts: (ids: number[]) =>
    request<{ ok: boolean; deleted: number; archived: number }>('/inventory/products/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),

  findBySku: (skuCode: string) =>
    request<Product | null>('/inventory/product/sku', {
      method: 'POST',
      body: JSON.stringify({ skuCode }),
    }),

  getCategories: () => request<Category[]>('/categories/all'),

  saveCategory: (body: { name: string }) =>
    request('/categories/category', { method: 'POST', body: JSON.stringify(body) }),

  updateCategory: (body: { id: number; name: string }) =>
    request('/categories/category', { method: 'PUT', body: JSON.stringify(body) }),

  deleteCategory: (id: number) =>
    request(`/categories/category/${id}`, { method: 'DELETE' }),

  getCustomers: () => request<Customer[]>('/customers/all'),

  saveCustomer: (body: Partial<Customer>) =>
    request('/customers/customer', { method: 'POST', body: JSON.stringify(body) }),

  updateCustomer: (body: Partial<Customer>) =>
    request('/customers/customer', { method: 'PUT', body: JSON.stringify(body) }),

  deleteCustomer: (id: number) =>
    request(`/customers/customer/${id}`, { method: 'DELETE' }),

  getSettings: () => request<{ _id: number; settings: Settings }>('/settings/get'),

  saveSettings: (form: FormData) =>
    request<{ _id: number; settings: Settings }>('/settings/post', {
      method: 'POST',
      body: form,
    }),

  getOnHold: (locationId?: number) => request<Transaction[]>(`/on-hold${locationId ? `?location_id=${locationId}` : ''}`),

  getCustomerOrders: () => request<Transaction[]>('/customer-orders'),

  getByDate: (params: {
    start: string;
    end: string;
    user: number;
    till: number;
    status: number;
  }) => {
    const q = new URLSearchParams({
      start: params.start,
      end: params.end,
      user: String(params.user),
      till: String(params.till),
      status: String(params.status),
    });
    return request<Transaction[]>(`/by-date?${q}`);
  },

  getProfitReport: (start: string, end: string, timezoneOffset = new Date().getTimezoneOffset(), filters: ReportFilters = {}) => {
    const q = new URLSearchParams({ start, end, tz_offset: String(timezoneOffset), ...Object.fromEntries(Object.entries(filters).map(([key, value]) => [key, String(value || 0)])) });
    return request<ProfitReport>(`/profit-report?${q}`);
  },
  getReportBundle: (start: string, end: string, timezoneOffset = new Date().getTimezoneOffset(), filters: ReportFilters = {}) => {
    const q = new URLSearchParams({ start, end, tz_offset: String(timezoneOffset), ...Object.fromEntries(Object.entries(filters).map(([key, value]) => [key, String(value || 0)])) });
    return request<ReportBundle>(`/reports/bundle?${q}`);
  },

  getReturns: (transactionId: number) =>
    request<TransactionReturn[]>(`/transactions/${transactionId}/returns`),

  returnItems: (transactionId: number, body: { items: { id: number; quantity: number }[]; reason: string; restock: boolean; refund_method: 'cash' | 'card'; approval?: ManagerApproval }) =>
    request<{ id: number; refund_amount: number; refund_method: string; items: TransactionReturn['items']; date: string }>(
      `/transactions/${transactionId}/returns`,
      { method: 'POST', body: JSON.stringify(body) }
    ),

  voidTransaction: (transactionId: number, reason: string, refund_method: 'cash' | 'card', approval?: ManagerApproval) =>
    request<{ ok: boolean; refund_amount: number; refund_method: string; voided_at: string; voided_by: string }>(`/transactions/${transactionId}/void`, {
      method: 'POST',
      body: JSON.stringify({ reason, refund_method, approval }),
    }),

  recordReceiptPrintStatus: (transactionId: number, receiptText: string, status: string, jobId = '', printer = '') =>
    request<{ ok: boolean; receipt_print_status: string; receipt_print_status_at: string }>(`/transactions/${transactionId}/receipt-status`, {
      method: 'POST',
      body: JSON.stringify({ receipt_text: receiptText, status, job_id: jobId, printer }),
    }),

  createTransaction: (body: Record<string, unknown>) =>
    request<{ ok: boolean; id: number }>('/new', { method: 'POST', body: JSON.stringify(body) }),

  updateTransaction: (body: Record<string, unknown>) =>
    request('/new', { method: 'PUT', body: JSON.stringify(body) }),

  deleteTransaction: (orderId: number) =>
    request('/delete', { method: 'POST', body: JSON.stringify({ orderId }) }),

  getMediaLibrary: () => request<MediaItem[]>('/media/library'),

  uploadMedia: (file: File, alt = '') => {
    const fd = new FormData();
    fd.append('image', file);
    if (alt) fd.append('alt', alt);
    return request<MediaItem>('/media/upload', { method: 'POST', body: fd });
  },

  deleteMedia: (id: number) =>
    request(`/media/library/${id}`, { method: 'DELETE' }),

  searchPexels: (q: string, page = 1) => {
    const params = new URLSearchParams({ q, page: String(page), per_page: '20' });
    return request<{
      page: number;
      per_page: number;
      total_results: number;
      photos: PexelsPhoto[];
    }>(`/media/pexels/search?${params}`);
  },

  downloadPexels: (body: {
    photoId: number;
    imageUrl: string;
    photographer?: string;
    alt?: string;
  }) =>
    request<MediaItem>('/media/pexels/download', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};
