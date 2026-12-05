import { useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  CartItem,
  Category,
  Customer,
  Product,
  Settings,
  Transaction,
  RegisterSession,
  RegisterSummary,
  getUploadsBase,
} from '../api/client';
import { useAuth } from '../context/AuthContext';
import { getPosBridge } from '../bridge';
import { buildReceiptText } from '../utils/receipt';
import { Receipt, ReceiptOptions } from '../components/Receipt';
import Modal from '../components/Modal';
import PaymentPad from '../components/PaymentPad';
import CustomerSelect from '../components/CustomerSelect';

type Props = {
  products: Product[];
  categories: Category[];
  customers: Customer[];
  settings: Settings | null;
  onRefresh: () => Promise<void>;
  holdCount: number;
  onHoldCount: (n: number) => void;
  onOpenSession: () => void;
};

export default function TillView({
  products,
  categories,
  customers,
  settings,
  onRefresh,
  holdCount,
  onHoldCount,
  onOpenSession,
}: Props) {
  const { user, apiInfo, hasPerm } = useAuth();
  const scanRef = useRef<HTMLInputElement>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [customerId, setCustomerId] = useState('0');
  const [discount, setDiscount] = useState('');
  const [benefitType, setBenefitType] = useState<'none' | 'senior' | 'pwd'>('none');
  const [beneficiaryName, setBeneficiaryName] = useState('');
  const [beneficiaryId, setBeneficiaryId] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [approvalUsername, setApprovalUsername] = useState('');
  const [approvalPassword, setApprovalPassword] = useState('');
  const [activeHoldId, setActiveHoldId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHolds, setShowHolds] = useState(false);
  const [holds, setHolds] = useState<Transaction[]>([]);
  const [showPay, setShowPay] = useState(false);
  const [paid, setPaid] = useState('');
  const [paymentType, setPaymentType] = useState(1);
  const [receipt, setReceipt] = useState('');
  const [receiptDetails, setReceiptDetails] = useState<ReceiptOptions | null>(null);
  const [register, setRegister] = useState<{ session: RegisterSession; summary: RegisterSummary } | null>(null);
  const [registerLoaded, setRegisterLoaded] = useState(false);
  const registerLoadId = useRef(0);
  const [tillProducts, setTillProducts] = useState<Product[]>(products);

  const symbol = settings?.symbol || '₱';
  const taxRate = settings?.charge_tax ? Number(settings.percentage) || 0 : 0;
  const receiptWidth: 58 | 80 = settings?.receipt_width === 80 ? 80 : 58;
  const uploads = getUploadsBase();
  const tillNumber = apiInfo?.till || settings?.till || 1;

  const refreshRegister = async () => {
    const loadId = ++registerLoadId.current;
    const result = await api.getRegisterCurrent(tillNumber);
    if (loadId === registerLoadId.current) {
      setRegister(result.session && result.summary ? { session: result.session, summary: result.summary } : null);
      setRegisterLoaded(true);
    }
    return result;
  };

  const refreshHolds = async () => {
    const list = await api.getOnHold(register?.session.location_id || 1);
    setHolds(list);
    onHoldCount(list.length);
  };

  useEffect(() => {
    refreshHolds().catch(() => undefined);
    scanRef.current?.focus();
  }, []);

  useEffect(() => {
    setRegisterLoaded(false);
    refreshRegister().catch((err) => { setRegisterLoaded(true); setError(err.message); });
  }, [tillNumber]);

  useEffect(() => {
    if (register?.session.location_id) {
      api.getProducts(register.session.location_id).then(setTillProducts).catch((err) => setError(err.message));
      refreshHolds().catch(() => undefined);
    } else setTillProducts(products);
  }, [register?.session.location_id, products]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        if (cart.length) openPay();
      }
      if (e.key === 'F4') {
        e.preventDefault();
        openHolds();
      }
      if (e.key === 'Escape' && showPay) {
        setShowPay(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cart, showPay]);

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    // While typing a barcode, keep the grid browsable by category only if empty query feels better
    return tillProducts.filter((p) => !p.archived).filter((p) => {
      const catOk = categoryFilter === 'all' || p.category === categoryFilter;
      if (!q) return catOk;
      return (
        catOk &&
        (p.name.toLowerCase().includes(q) || (p.brand || '').toLowerCase().includes(q) || String(p.id).includes(q) || (p.sku || '').toLowerCase().includes(q) || (p.barcode || '').toLowerCase().includes(q))
      );
    });
  }, [tillProducts, query, categoryFilter]);

  const subtotal = Math.round(cart.reduce((sum, i) => sum + i.price * i.quantity, 0) * 100) / 100;
  const regularDiscount = benefitType === 'none' ? Number(discount) || 0 : 0;
  const eligibleSubtotal = benefitType === 'none' ? 0 : Math.round(cart.reduce((sum, item) => sum + (item.sc_pwd_eligible ? item.price * item.quantity : 0), 0) * 100) / 100;
  const statutoryDiscount = benefitType === 'none' ? 0 : Math.round(eligibleSubtotal * 20) / 100;
  const totalDiscount = regularDiscount + statutoryDiscount;
  const vatableSales = Math.max(0, subtotal - (benefitType === 'none' ? regularDiscount : eligibleSubtotal));
  const vatExemption = benefitType !== 'none' && taxRate ? Math.round(eligibleSubtotal * taxRate) / 100 : 0;
  const tax = Math.round(vatableSales * taxRate) / 100;
  const total = Math.round((subtotal - totalDiscount + tax) * 100) / 100;
  const itemCount = cart.reduce((sum, i) => sum + i.quantity, 0);
  const amountTendered = Number(paid) || 0;
  const changeDue = Math.max(0, Math.round((amountTendered - total) * 100) / 100);
  const balanceDue = Math.max(0, Math.round((total - amountTendered) * 100) / 100);
  const paymentReceiptOptions: ReceiptOptions = {
    items: cart,
    symbol,
    settings,
    customer: customers.find((customer) => String(customer.id) === customerId)?.name || 'Walk-in',
    subtotal,
    tax,
    taxRate,
    discount: totalDiscount,
    benefitType: benefitType === 'none' ? '' : benefitType,
    beneficiaryName: benefitType === 'none' ? '' : beneficiaryName.trim(),
    beneficiaryId: benefitType === 'none' ? '' : beneficiaryId.trim(),
    scPwdDiscount: statutoryDiscount,
    vatExemptSales: eligibleSubtotal,
    vatExemption,
    vatableSales,
    total,
    paid: amountTendered,
    change: changeDue,
    paymentType,
    till: apiInfo?.till || settings?.till || 1,
    cashier: user?.fullname || '',
    date: new Date().toISOString(),
    widthMm: receiptWidth,
  };

  const stockLabel = (p: Product) => {
    if (!p.stock) return { text: 'No stock limit', className: 'stock-badge' };
    const available = p.quantity - Number(p.reserved || 0);
    if (available <= 0) return { text: 'Reserved / out of stock', className: 'stock-badge out' };
    if (p.reorder_level > 0 && available <= p.reorder_level) return { text: `${available} available · reorder`, className: 'stock-badge low' };
    return { text: `${available} in stock`, className: 'stock-badge' };
  };

  const addToCart = (product: Product) => {
    if (product.archived) {
      setError(`${product.name} is archived and cannot be sold`);
      return;
    }
    const ownHoldQty = activeHoldId ? Number(holds.find((hold) => hold.id === activeHoldId)?.items.find((item) => item.id === product.id)?.quantity || 0) : 0;
    const available = product.quantity - Number(product.reserved || 0) + ownHoldQty;
    if (product.stock && available <= 0) {
      setError(`${product.name} is out of stock`);
      return;
    }
    setError(null);
    setCart((prev) => {
      const existing = prev.find((i) => i.id === product.id);
      if (existing) {
        if (product.stock && existing.quantity >= available) {
          setError(`Only ${available} available for ${product.name}`);
          return prev;
        }
        return prev.map((i) =>
          i.id === product.id ? { ...i, quantity: i.quantity + 1 } : i
        );
      }
      return [
        ...prev,
        {
          id: product.id,
          name: product.name,
          price: Number(product.price),
          quantity: 1,
          stock: available,
          sc_pwd_eligible: false,
        },
      ];
    });
  };

  const setItemEligible = (id: number, eligible: boolean) => {
    setCart((prev) => prev.map((item) => item.id === id ? { ...item, sc_pwd_eligible: eligible } : item));
  };

  const chooseBenefit = (next: 'none' | 'senior' | 'pwd') => {
    setBenefitType(next);
    setDiscount('');
    setDiscountReason('');
    setApprovalUsername('');
    setApprovalPassword('');
    setCart((items) => items.map((item) => ({ ...item, sc_pwd_eligible: false })));
    if (next === 'none') { setBeneficiaryName(''); setBeneficiaryId(''); }
  };

  const setQty = (id: number, quantity: number) => {
    setCart((prev) =>
      prev
        .map((i) => (i.id === id ? { ...i, quantity } : i))
        .filter((i) => i.quantity > 0)
    );
  };

  const clearCart = () => {
    setCart([]);
    setDiscount('');
    setBenefitType('none');
    setBeneficiaryName('');
    setBeneficiaryId('');
    setDiscountReason('');
    setApprovalUsername('');
    setApprovalPassword('');
    setActiveHoldId(null);
    setCustomerId('0');
    setError(null);
    scanRef.current?.focus();
  };

  const onScan = async () => {
    const code = query.trim();
    if (!code) return;
    try {
      const product = await api.findBySku(code);
      if (product) {
        addToCart(product);
        setQuery('');
        scanRef.current?.focus();
        return;
      }
      // fallback local match by id or exact name
      const local =
        tillProducts.find((p) => String(p.id) === code || p.sku === code || p.barcode === code) ||
        tillProducts.find((p) => p.name.toLowerCase() === code.toLowerCase());
      if (local) {
        addToCart(local);
        setQuery('');
        scanRef.current?.focus();
      } else {
        setError(`No product for “${code}”`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scan failed');
    }
  };

  const buildTransaction = (status: number, paidAmount: number, changeAmt: number) => {
    const customer = customers.find((c) => String(c.id) === customerId);
    return {
      ref_number: status === 0 ? `H-${Date.now().toString().slice(-6)}` : '',
      customer: customerId,
      customer_name: customer?.name || 'Walk-in',
      status,
      user_id: user?._id || 0,
      user: user?.fullname || '',
      till: apiInfo?.till || settings?.till || 1,
      discount: regularDiscount,
      discount_reason: regularDiscount > 0 ? discountReason.trim() : '',
      benefit_type: benefitType === 'none' ? '' : benefitType,
      beneficiary_name: benefitType === 'none' ? '' : beneficiaryName.trim(),
      beneficiary_id: benefitType === 'none' ? '' : beneficiaryId.trim(),
      ...(regularDiscount > 0 && !hasPerm('perm_discounts') ? { approval: { username: approvalUsername, password: approvalPassword } } : {}),
      subtotal,
      tax,
      total,
      paid: paidAmount,
      change: changeAmt,
      payment_type: paymentType,
      items: cart,
      date: new Date().toISOString(),
    };
  };

  const holdSale = async () => {
    if (!cart.length) return;
    try {
      const body = buildTransaction(0, 0, 0);
      if (activeHoldId) {
        await api.updateTransaction({ ...body, _id: activeHoldId });
      } else {
        await api.createTransaction(body);
      }
      clearCart();
      await onRefresh();
      await refreshRegister();
      await refreshHolds();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not hold sale');
    }
  };

  const openPay = () => {
    if (!register?.session) {
      setError('Open this till’s register before taking payment');
      return;
    }
    if (benefitType !== 'none' && !beneficiaryName.trim()) {
      setError('Enter the Senior Citizen or PWD name');
      return;
    }
    if (benefitType !== 'none' && eligibleSubtotal <= 0) {
      setError('Mark a qualifying cart item for the Senior/PWD benefit, or choose “No statutory benefit” to continue without it');
      return;
    }
    // Cash starts empty so the numpad builds the tendered amount (not appends to total).
    setPaid('');
    setPaymentType(1);
    setShowPay(true);
  };

  const sanitizeTendered = (raw: string) => {
    let next = raw.replace(/[^\d.]/g, '');
    const firstDot = next.indexOf('.');
    if (firstDot !== -1) {
      next =
        next.slice(0, firstDot + 1) + next.slice(firstDot + 1).replace(/\./g, '');
      const [whole, dec = ''] = next.split('.');
      next = `${whole}.${dec.slice(0, 2)}`;
    }
    return next;
  };

  const completeSale = async () => {
    if (!register?.session) {
      setError('Open this till’s register before completing a sale');
      return;
    }
    if (benefitType !== 'none' && !beneficiaryName.trim()) {
      setError('Enter the Senior Citizen or PWD name');
      return;
    }
    if (benefitType !== 'none' && eligibleSubtotal <= 0) {
      setError('Mark at least one qualifying item for the Senior/PWD benefit');
      return;
    }
    const paidNum = parseFloat(paid) || 0;
    if (paidNum + 0.0001 < total) {
      setError('Amount tendered is less than total');
      return;
    }
    const changeAmt = Math.max(0, paidNum - total);
    const body = buildTransaction(1, paidNum, changeAmt);
    const receiptOptions: ReceiptOptions = {
      items: cart,
      symbol,
      settings,
      customer: body.customer_name,
      subtotal,
      tax,
      taxRate,
      discount: totalDiscount,
      benefitType: benefitType === 'none' ? '' : benefitType,
      beneficiaryName: benefitType === 'none' ? '' : beneficiaryName.trim(),
      beneficiaryId: benefitType === 'none' ? '' : beneficiaryId.trim(),
      scPwdDiscount: statutoryDiscount,
      vatExemptSales: eligibleSubtotal,
      vatExemption,
      vatableSales,
      total,
      paid: paidNum,
      change: changeAmt,
      paymentType,
      till: apiInfo?.till || settings?.till || 1,
      cashier: user?.fullname || '',
      date: body.date,
      widthMm: receiptWidth,
    };
    const receiptText = buildReceiptText({
      items: cart, symbol, store: settings?.store, addressOne: settings?.address_one,
      addressTwo: settings?.address_two, contact: settings?.contact, footer: settings?.footer,
      customer: body.customer_name, subtotal, tax, taxRate, discount: totalDiscount,
      benefitType: benefitType === 'none' ? '' : benefitType, beneficiaryName: beneficiaryName.trim(), beneficiaryId: beneficiaryId.trim(),
      scPwdDiscount: statutoryDiscount, vatExemptSales: eligibleSubtotal, vatExemption, vatableSales,
      total, paid: paidNum, change: changeAmt, paymentType,
      till: apiInfo?.till || settings?.till || 1, cashier: user?.fullname || '', date: body.date,
    });
    try {
      let transactionId: number;
      if (activeHoldId) {
        await api.updateTransaction({ ...body, receipt_text: receiptText, _id: activeHoldId, ref_number: '' });
        transactionId = activeHoldId;
      } else {
        const created = await api.createTransaction({ ...body, receipt_text: receiptText });
        transactionId = created.id;
      }
      setReceipt(receiptText);
      setReceiptDetails({ ...receiptOptions, transactionId });
      clearCart();
      setShowPay(false);
      await onRefresh();
      await refreshRegister();
      await refreshHolds();
      setTimeout(async () => {
        try {
          const result = await getPosBridge().printReceipt(`SALE-${transactionId}`);
          if (!result.success) {
            await api.recordReceiptPrintStatus(transactionId, receiptText, 'failed', result.jobId || '', result.printer || '').catch(() => undefined);
            setError(`Sale completed. ${result.error || 'Receipt could not be sent to the printer.'}`);
          } else {
            try {
              const status = result.status || 'unknown';
              await api.recordReceiptPrintStatus(transactionId, receiptText, status, result.jobId || '', result.printer || '');
              if (status === 'unknown') setError('Receipt was sent to the print system, but the queue status could not be confirmed. Check the printer queue.');
              if (status === 'failed') setError('The printer queue reports that the receipt job failed. Check the printer and try again.');
            } catch {
              setError('Receipt was sent to the printer, but its status could not be saved.');
            }
          }
        } catch {
          setError('Sale completed, but the receipt could not be sent to the printer.');
        }
      }, 150);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sale failed');
    }
  };

  const openHolds = async () => {
    await refreshHolds();
    setShowHolds(true);
  };

  const restoreHold = (order: Transaction) => {
    setCart(order.items || []);
    setCustomerId(String(order.customer || '0'));
    setBenefitType(order.benefit_type || 'none');
    setBeneficiaryName(order.beneficiary_name || '');
    setBeneficiaryId(order.beneficiary_id || '');
    setDiscount(order.benefit_type ? '' : order.discount ? String(order.discount) : '');
    setActiveHoldId(order.id);
    setShowHolds(false);
    scanRef.current?.focus();
  };

  const discardHold = async (id: number) => {
    if (!confirm('Delete this held sale?')) return;
    await api.deleteTransaction(id);
    await onRefresh();
    await refreshHolds();
  };

  return (
    <>
      {error && (
        <div className="error">
          {error}{' '}
          <button type="button" className="btn btn-ghost" onClick={() => setError(null)}>
            dismiss
          </button>
        </div>
      )}

      {registerLoaded && !register && hasPerm('perm_transactions') && (
        <div className="notice" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span>Register closed. Open a current session before taking payments.</span>
          <button type="button" className="btn btn-ghost" onClick={onOpenSession}>Open Current session</button>
        </div>
      )}

      <div className="till">
        <section className="panel till-left">
          <div className="scan-bar">
            <input
              ref={scanRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onScan();
              }}
              placeholder="Scan barcode or search — Enter to add"
              autoFocus
            />
            <button type="button" className="btn btn-primary" onClick={onScan}>
              Add
            </button>
          </div>
          <div className="chips">
            <button
              type="button"
              className={`chip ${categoryFilter === 'all' ? 'active' : ''}`}
              onClick={() => setCategoryFilter('all')}
            >
              All
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`chip ${categoryFilter === c.name ? 'active' : ''}`}
                onClick={() => setCategoryFilter(c.name)}
              >
                {c.name}
              </button>
            ))}
          </div>
          <div className="product-grid">
            {filteredProducts.map((p) => {
              const stock = stockLabel(p);
              return (
                <button
                  key={p.id}
                  type="button"
                  className="product-tile"
                  onClick={() => addToCart(p)}
                  disabled={!!p.stock && p.quantity <= 0}
                >
                  {p.img ? (
                    <div className="product-thumb-wrap">
                      <img className="product-thumb" src={`${uploads}/${p.img}`} alt="" />
                    </div>
                  ) : (
                    <div className="product-thumb-wrap">
                      <div className="product-thumb placeholder" />
                    </div>
                  )}
                  <div className="product-tile-body">
                    <strong>{p.name}</strong>
                    {p.brand && <span className="muted" style={{ fontSize: '0.72rem', lineHeight: 1.2 }}>{p.brand}</span>}
                    <span className="price">
                      {symbol}
                      {Number(p.price).toFixed(2)}
                    </span>
                    <span className={stock.className}>{stock.text}</span>
                  </div>
                </button>
              );
            })}
            {!filteredProducts.length && (
              <div className="empty">No products here. Add items in Catalog.</div>
            )}
          </div>
        </section>

        <section className="panel till-right">
          <div className="cart-head">
            <CustomerSelect
              customers={customers}
              value={customerId}
              onChange={setCustomerId}
              onCustomersChanged={onRefresh}
            />
            <button type="button" className="btn" onClick={openHolds}>
              Held {holdCount ? `(${holdCount})` : ''}
              <span className="kbd">F4</span>
            </button>
          </div>

          <div className="cart-list">
            {cart.map((item) => (
              <div className="cart-row" key={item.id}>
                <div>
                  <strong>{item.name}</strong>
                  <div className="muted">
                    {symbol}
                    {item.price.toFixed(2)} each
                  </div>
                  {benefitType !== 'none' && <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.35rem', fontSize: '0.78rem' }}>
                    <input type="checkbox" checked={!!item.sc_pwd_eligible} onChange={(event) => setItemEligible(item.id, event.target.checked)} />
                    Qualifies for 20% discount and VAT exemption
                  </label>}
                </div>
                <div className="qty">
                  <button type="button" onClick={() => setQty(item.id, item.quantity - 1)}>
                    −
                  </button>
                  <span>{item.quantity}</span>
                  <button type="button" onClick={() => setQty(item.id, item.quantity + 1)}>
                    +
                  </button>
                </div>
                <strong>
                  {symbol}
                  {(item.price * item.quantity).toFixed(2)}
                </strong>
              </div>
            ))}
            {!cart.length && (
              <div className="empty">Cart empty — scan or tap a product</div>
            )}
          </div>

          <div className="totals">
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Senior Citizen / PWD benefit</label>
              <select value={benefitType} onChange={(event) => chooseBenefit(event.target.value as typeof benefitType)}>
                <option value="none">No statutory benefit</option>
                <option value="senior">Senior Citizen · 20%</option>
                <option value="pwd">PWD · 20%</option>
              </select>
            </div>
            {benefitType !== 'none' && <>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>{benefitType === 'senior' ? 'Senior Citizen name' : 'PWD name'}</label>
                <input value={beneficiaryName} onChange={(event) => setBeneficiaryName(event.target.value)} placeholder="Name on the ID" />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label>{benefitType === 'senior' ? 'OSCA / government ID number' : 'PWD ID number'} <span className="muted">(optional)</span></label>
                <input value={beneficiaryId} onChange={(event) => setBeneficiaryId(event.target.value)} placeholder="ID number" />
                <small className="muted">BIR sales records call for the ID number; this field is optional in this POS.</small>
              </div>
              <div className="notice" style={{ marginTop: '0.25rem' }}>Mark only goods/services covered by the benefit and for the beneficiary’s personal and exclusive use.</div>
            </>}
            <div className="field" style={{ marginBottom: 0 }}>
              <label>Discount ({symbol})</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                disabled={benefitType !== 'none'}
                placeholder={benefitType !== 'none' ? 'Cannot combine discounts' : undefined}
              />
            </div>
            {regularDiscount > 0 && !hasPerm('perm_discounts') && (
              <div className="notice" style={{ marginTop: '0.5rem' }}>
                Manager approval is required for this discount.
                <div className="field" style={{ marginTop: '0.5rem' }}>
                  <label>Manager username</label>
                  <input autoComplete="username" value={approvalUsername} onChange={(e) => setApprovalUsername(e.target.value)} />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Manager password</label>
                  <input type="password" autoComplete="current-password" value={approvalPassword} onChange={(e) => setApprovalPassword(e.target.value)} />
                </div>
              </div>
            )}
            {regularDiscount > 0 && (
              <div className="field" style={{ marginTop: '0.5rem', marginBottom: 0 }}>
                <label>Discount reason (optional)</label>
                <input value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} placeholder="Promotion, service recovery…" />
              </div>
            )}
            <div className="row">
              <span>
                {itemCount} item{itemCount === 1 ? '' : 's'}
              </span>
              <span>
                {symbol}
                {subtotal.toFixed(2)}
              </span>
            </div>
            {benefitType !== 'none' && <>
              <div className="row"><span>VAT-exempt sales</span><span>{symbol}{eligibleSubtotal.toFixed(2)}</span></div>
              <div className="row"><span>{benefitType === 'senior' ? 'Senior Citizen' : 'PWD'} discount (20%)</span><span>−{symbol}{statutoryDiscount.toFixed(2)}</span></div>
              <div className="row"><span>VATable sales (before VAT)</span><span>{symbol}{vatableSales.toFixed(2)}</span></div>
            </>}
            {regularDiscount > 0 && <div className="row"><span>Discount</span><span>−{symbol}{regularDiscount.toFixed(2)}</span></div>}
            {!!taxRate && (
              <div className="row">
                <span>{benefitType !== 'none' ? `VAT ${taxRate}% on taxable items` : `Tax ${taxRate}%`}</span>
                <span>
                  {symbol}
                  {tax.toFixed(2)}
                </span>
              </div>
            )}
            <div className="row grand">
              <span>Total</span>
              <span>
                {symbol}
                {total.toFixed(2)}
              </span>
            </div>
          </div>

          <div className="cart-actions">
            <button type="button" className="btn" onClick={clearCart} disabled={!cart.length}>
              Clear
            </button>
            <button type="button" className="btn" onClick={holdSale} disabled={!cart.length}>
              Hold
            </button>
            <button
              type="button"
              className="btn btn-primary btn-lg pay"
              onClick={openPay}
              disabled={!cart.length || !register}
            >
              Charge {symbol}
              {total.toFixed(2)}
              <span className="kbd">F2</span>
            </button>
          </div>
        </section>
      </div>

      <div id="receipt-print" className="receipt-print-target" style={{ display: receipt ? 'block' : 'none' }}>
        {receiptDetails && <Receipt options={receiptDetails} />}
      </div>

      <Modal
        title="Payment"
        open={showPay}
        onClose={() => setShowPay(false)}
        wide
        className="payment-modal"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setShowPay(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={completeSale} disabled={!register}>
              Pay
            </button>
          </>
        }
      >
        <div className="payment-layout">
          <div className="payment-controls">
            <div className="field">
              <label>Method</label>
              <select
                value={paymentType}
                onChange={(e) => {
                  const type = Number(e.target.value);
                  setPaymentType(type);
                  if (type === 3) setPaid(total.toFixed(2));
                  else setPaid('');
                }}
              >
                <option value={1}>Cash</option>
                <option value={3}>Card</option>
              </select>
            </div>
            <div className="pay-due">
              Due {symbol}
              {total.toFixed(2)}
            </div>
            <div className="field">
              <label>Tendered</label>
              <input
                value={paid}
                onChange={(e) => setPaid(sanitizeTendered(e.target.value))}
                placeholder={paymentType === 1 ? 'Enter amount received' : total.toFixed(2)}
                inputMode="decimal"
                autoFocus
                readOnly={paymentType === 3}
              />
            </div>
            {paymentType === 1 && (
              <PaymentPad value={paid} onChange={setPaid} due={total} symbol={symbol} />
            )}
            <div className="payment-breakdown" aria-live="polite">
              <div className="payment-breakdown-row">
                <span>Amount due</span><strong>{symbol}{total.toFixed(2)}</strong>
              </div>
              <div className="payment-breakdown-row">
                <span>Amount received</span><strong>{symbol}{amountTendered.toFixed(2)}</strong>
              </div>
              {balanceDue > 0 ? (
                <div className="payment-breakdown-row balance-due">
                  <span>Balance due</span><strong>{symbol}{balanceDue.toFixed(2)}</strong>
                </div>
              ) : (
                <div className="payment-breakdown-row change-due">
                  <span>Change due</span><strong>{symbol}{changeDue.toFixed(2)}</strong>
                </div>
              )}
            </div>
          </div>
          <aside className="payment-preview">
            <div className="payment-preview-heading">
              <strong>Receipt preview</strong>
              <span>{receiptWidth} mm · set in Settings</span>
            </div>
            <div className="payment-preview-paper">
              <Receipt options={paymentReceiptOptions} />
            </div>
          </aside>
        </div>
      </Modal>

      <Modal title="Held sales" open={showHolds} onClose={() => setShowHolds(false)} wide>
        <table className="table">
          <thead>
            <tr>
              <th>Ref</th>
              <th>Customer</th>
              <th>Items</th>
              <th>Total</th>
              <th>When</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {holds.map((h) => (
              <tr key={h.id}>
                <td>{h.ref_number || h.id}</td>
                <td>{h.customer_name}</td>
                <td>{(h.items || []).reduce((n, i) => n + i.quantity, 0)}</td>
                <td>
                  {symbol}
                  {Number(h.total).toFixed(2)}
                </td>
                <td>{new Date(h.date).toLocaleString()}</td>
                <td>
                  <button type="button" className="btn btn-primary" onClick={() => restoreHold(h)}>
                    Resume
                  </button>{' '}
                  <button type="button" className="btn btn-danger" onClick={() => discardHold(h.id)}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!holds.length && <div className="empty">No held sales</div>}
      </Modal>
    </>
  );
}
