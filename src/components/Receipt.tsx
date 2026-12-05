import type { CartItem, Settings } from '../api/client';
import { getUploadsBase } from '../api/client';
import type { CSSProperties } from 'react';

export type ReceiptOptions = {
  items: Array<Pick<CartItem, 'name' | 'quantity' | 'price'>>;
  symbol: string;
  settings?: Settings | null;
  customer?: string;
  subtotal: number;
  tax: number;
  taxRate?: number;
  discount: number;
  benefitType?: 'senior' | 'pwd' | '';
  beneficiaryName?: string;
  beneficiaryId?: string;
  scPwdDiscount?: number;
  vatExemptSales?: number;
  vatExemption?: number;
  vatableSales?: number;
  total: number;
  paid: number;
  change: number;
  paymentType: number;
  till: number;
  cashier: string;
  date: string;
  transactionId?: number;
  widthMm?: 58 | 80;
};

const peso = (symbol: string, amount: number) => `${symbol}${Number(amount || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function Receipt({ options }: { options: ReceiptOptions }) {
  const { settings, symbol, items, widthMm = 58 } = options;
  const logo = settings?.img ? `${getUploadsBase()}/${settings.img}` : '';
  const address = [settings?.address_one, settings?.address_two].filter(Boolean).join(', ');
  const reference = options.transactionId ? `SALE-${options.transactionId}` : '';
  return (
    <article className="thermal-receipt" style={{ '--receipt-width': `${widthMm}mm` } as CSSProperties}>
      {(logo || settings?.store || address || settings?.contact) && (
        <header className="thermal-header">
          {logo && <img className="thermal-logo" src={logo} alt="" />}
          {settings?.store && <h1>{settings.store}</h1>}
          {address && <p>{address}</p>}
          {settings?.contact && <p>{settings.contact}</p>}
        </header>
      )}

      <div className="thermal-title">SALES RECEIPT</div>
      <dl className="thermal-meta">
        {reference && <Meta label="Receipt" value={reference} />}
        <Meta label="Date" value={new Date(options.date).toLocaleString()} />
        {options.cashier && <Meta label="Cashier" value={options.cashier} />}
        {options.customer && options.customer !== 'Walk-in' && <Meta label="Customer" value={options.customer} />}
        {options.till > 0 && <Meta label="Register" value={`Till ${options.till}`} />}
        {options.benefitType && <>
          <Meta label="Benefit" value={options.benefitType === 'senior' ? 'Senior Citizen' : 'PWD'} />
          <Meta label="Beneficiary" value={options.beneficiaryName || '—'} />
          <Meta label={options.benefitType === 'senior' ? 'OSCA / ID No.' : 'PWD ID No.'} value={options.beneficiaryId || 'Not provided'} />
        </>}
      </dl>

      <div className="thermal-section-label">ITEMS</div>
      <div className="thermal-items">
        {items.map((item, index) => (
          <div className="thermal-item" key={`${item.name}-${index}`}>
            <div className="thermal-item-name">{item.name}</div>
            <div className="thermal-item-detail">
              <span>{item.quantity} × {peso(symbol, item.price)}</span>
              <strong>{peso(symbol, item.price * item.quantity)}</strong>
            </div>
          </div>
        ))}
      </div>

      <div className="thermal-summary">
        <Amount label="Subtotal" symbol={symbol} value={options.subtotal} />
        {options.benefitType && <>
          <div className="thermal-amount"><span>VAT-exempt sales (included)</span><strong>{peso(symbol, options.vatExemptSales || 0)}</strong></div>
          <Amount label={`${options.benefitType === 'senior' ? 'Senior Citizen' : 'PWD'} discount (20%)`} symbol={symbol} value={-(options.scPwdDiscount || 0)} />
          <div className="thermal-amount"><span>VATable sales (before VAT)</span><strong>{peso(symbol, options.vatableSales || 0)}</strong></div>
        </>}
        {!options.benefitType && options.discount > 0 && <Amount label="Discount" symbol={symbol} value={-options.discount} />}
        {options.tax > 0 && <Amount label={`${options.benefitType ? 'VAT' : settings?.tax || 'Tax'}${options.taxRate ? ` (${options.taxRate}%)` : ''}`} symbol={symbol} value={options.tax} />}
        <div className="thermal-grand-total"><span>Total</span><strong>{peso(symbol, options.total)}</strong></div>
      </div>

      <div className="thermal-payments">
        <div className="thermal-section-label">PAYMENT</div>
        <Amount label="Method" valueText={options.paymentType === 3 ? 'Card' : 'Cash'} />
        <Amount label="Amount due" symbol={symbol} value={options.total} />
        <Amount label="Amount received" symbol={symbol} value={options.paid} />
        {options.change > 0
          ? <Amount label="Change due" symbol={symbol} value={options.change} />
          : options.paid < options.total
            ? <Amount label="Balance due" symbol={symbol} value={options.total - options.paid} />
            : <Amount label="Change due" symbol={symbol} value={0} />}
      </div>

      <footer className="thermal-footer">
        {options.benefitType && <div className="thermal-signature">SC/PWD signature: ____________________</div>}
        {reference && <Code39 value={String(options.transactionId)} />}
        {reference && <div className="thermal-reference">{reference}</div>}
        <p>{settings?.footer || 'Thank you for shopping with us.'}</p>
      </footer>
    </article>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return <div className="thermal-meta-row"><dt>{label}</dt><dd>{value}</dd></div>;
}

function Amount({ label, symbol, value, valueText }: { label: string; symbol?: string; value?: number; valueText?: string }) {
  const amount = value || 0;
  const formatted = valueText ?? (amount < 0 ? `−${peso(symbol || '₱', Math.abs(amount))}` : peso(symbol || '₱', amount));
  return <div className="thermal-amount"><span>{label}</span><strong>{formatted}</strong></div>;
}

const CODE39: Record<string, string> = {
  '*': 'nwnnwnwnn',
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw', '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn', '9': 'nnwwnnwnn',
};

function Code39({ value }: { value: string }) {
  const encoded = `*${value.replace(/[^0-9]/g, '')}*`;
  let x = 0;
  const bars: Array<{ x: number; width: number }> = [];
  [...encoded].forEach((char, charIndex) => {
    const pattern = CODE39[char] || CODE39['0'];
    [...pattern].forEach((size, index) => {
      const width = size === 'w' ? 3 : 1;
      if (index % 2 === 0) bars.push({ x, width });
      x += width;
    });
    if (charIndex < encoded.length - 1) x += 1;
  });
  return <svg className="thermal-barcode" viewBox={`0 0 ${x} 36`} role="img" aria-label={`Barcode ${value}`}>
    {bars.map((bar, index) => <rect key={index} x={bar.x} y="0" width={bar.width} height="36" />)}
  </svg>;
}
