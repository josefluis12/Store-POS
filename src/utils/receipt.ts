import type { CartItem } from '../api/client';

type ReceiptOptions = {
  items: Array<Pick<CartItem, 'name' | 'quantity' | 'price'>>;
  symbol: string;
  store?: string;
  addressOne?: string;
  addressTwo?: string;
  contact?: string;
  footer?: string;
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
};

const RECEIPT_WIDTH = 30;

export function buildReceiptText(options: ReceiptOptions) {
  const { symbol } = options;
  const width = RECEIPT_WIDTH;
  const lines = [
    ...wrapReceiptText(options.store || 'Jumpspark POS', width).map((line) => centerReceiptLine(line, width)),
    ...wrapReceiptText(options.addressOne || '', width).map((line) => centerReceiptLine(line, width)),
    ...wrapReceiptText(options.addressTwo || '', width).map((line) => centerReceiptLine(line, width)),
    ...wrapReceiptText(options.contact || '', width).map((line) => centerReceiptLine(line, width)),
    centerReceiptLine('SALES RECEIPT', width),
    ...wrapReceiptText(`Date: ${new Date(options.date).toLocaleString()}`, width),
    ...wrapReceiptText(`Cashier: ${options.cashier || 'Staff'}`, width),
    ...wrapReceiptText(`Customer: ${options.customer || 'Walk-in'}`, width),
    ...(options.benefitType ? [
      ...wrapReceiptText(`Benefit: ${options.benefitType === 'senior' ? 'Senior Citizen' : 'PWD'}`, width),
      ...wrapReceiptText(`Beneficiary: ${options.beneficiaryName || ''}`, width),
      ...wrapReceiptText(`${options.benefitType === 'senior' ? 'OSCA/ID' : 'PWD ID'}: ${options.beneficiaryId || 'Not provided'}`, width),
    ] : []),
    '─'.repeat(width),
    centerReceiptLine('ITEMS', width),
    ...options.items.flatMap((item) => receiptItemLines(item, symbol, width)),
    '─'.repeat(width),
    formatReceiptAmount('Subtotal', symbol, options.subtotal, width),
    ...(options.benefitType ? [
      ...wrapReceiptText(`VAT-exempt sales included: ${formatPeso(symbol, options.vatExemptSales || 0)}`, width),
      formatReceiptAmount(`${options.benefitType === 'senior' ? 'Senior' : 'PWD'} discount (20%)`, symbol, -(options.scPwdDiscount || 0), width),
      ...wrapReceiptText(`VATable sales before VAT: ${formatPeso(symbol, options.vatableSales || 0)}`, width),
    ] : options.discount ? [formatReceiptAmount('Discount', symbol, -options.discount, width)] : []),
    options.tax ? formatReceiptAmount(`${options.benefitType ? 'VAT' : 'Tax'}${options.taxRate ? ` ${options.taxRate}%` : ''}`, symbol, options.tax, width) : '',
    '─'.repeat(width),
    formatReceiptAmount('TOTAL', symbol, options.total, width),
    '-'.repeat(width),
    formatReceiptAmount(options.paymentType === 3 ? 'Card paid' : 'Cash received', symbol, options.paid, width),
    formatReceiptAmount('Change', symbol, options.change, width),
    ...(options.benefitType ? wrapReceiptText('SC/PWD signature: ____________________', width) : []),
    ...wrapReceiptText(`Till ${options.till}`, width),
    ...wrapReceiptText(options.footer || 'Thank you', width),
  ];
  return lines.filter(Boolean).join('\n');
}

function wrapReceiptText(value: string, width: number) {
  return String(value || '').split(/\r?\n/).flatMap((paragraph) => {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
      if (word.length > width) {
        if (line) lines.push(line);
        line = '';
        for (let index = 0; index < word.length; index += width) {
          const chunk = word.slice(index, index + width);
          if (chunk.length === width) lines.push(chunk);
          else line = chunk;
        }
      } else if (!line) {
        line = word;
      } else if (line.length + word.length + 1 <= width) {
        line += ` ${word}`;
      } else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    return lines;
  });
}

function centerReceiptLine(value: string, width: number) {
  const line = value.slice(0, width);
  return `${' '.repeat(Math.floor((width - line.length) / 2))}${line}`;
}

function receiptItemLines(item: Pick<CartItem, 'name' | 'quantity' | 'price'>, symbol: string, width: number) {
  const unitPrice = formatPeso(symbol, Number(item.price));
  const lineTotal = formatPeso(symbol, item.price * item.quantity);
  return [
    ...wrapReceiptText(item.name, width),
    receiptColumns(`${item.quantity} x ${unitPrice}`, lineTotal, width),
  ];
}

function receiptColumns(left: string, right: string, width: number) {
  if (left.length + right.length + 1 <= width) {
    return `${left}${' '.repeat(width - left.length - right.length)}${right}`;
  }
  return `${left}\n${right.padStart(width)}`;
}

function formatReceiptAmount(label: string, symbol: string, value: number, width: number) {
  const amount = formatPeso(symbol, Math.abs(value));
  const fullLabel = value < 0 ? `${label} -` : label;
  if (fullLabel.length + amount.length >= width) {
    return [...wrapReceiptText(fullLabel, width), amount.padStart(width)].join('\n');
  }
  return `${fullLabel}${' '.repeat(width - fullLabel.length - amount.length)}${amount}`;
}

function formatPeso(symbol: string, value: number) {
  return `${symbol}${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
