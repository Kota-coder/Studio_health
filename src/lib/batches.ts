// Batches of medicine: expiry dates as printed on invoices, picking which batches a sale comes
// from (earliest expiry first), and the totals of a supplier invoice.

import type { BillItemBatch } from '@/types/billing';
import type { BatchStock } from '@/types/vendorBill';

const pad = (n: number) => String(n).padStart(2, '0');

// "05/28", "5/2028", "05-28", "May 2028" -> the last day of that month, yyyy-MM-dd; null if it
// is not a month and year.
export function parseExpiry(text: string): string | null {
  const t = text.trim();
  let month: number; let year: number;
  const numeric = /^(\d{1,2})\s*[\/.\-]\s*(\d{2}|\d{4})$/.exec(t);
  const named = /^([A-Za-z]{3,9})\.?\s*[\/.\-\s]?\s*(\d{2}|\d{4})$/.exec(t);
  if (numeric) { month = Number(numeric[1]); year = Number(numeric[2]); }
  else if (named) {
    month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(named[1].slice(0, 3).toLowerCase()) + 1;
    year = Number(named[2]);
    if (month === 0) return null;
  } else return null;
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || year < 2000 || year > 2100) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad(month)}-${pad(lastDay)}`;
}

// yyyy-MM-dd -> "05/28", as invoices print it.
export function formatExpiry(date: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-\d{2}/.exec(date ?? '');
  return m ? `${m[2]}/${m[1].slice(2)}` : '';
}

// The local calendar date (not the UTC one, which is still yesterday in India until 5:30 am).
export const localDate = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export const isExpired = (expiry: string, today = new Date()) => expiry < localDate(today);

// Whole days from today to the expiry (negative once expired).
export function daysToExpiry(expiry: string, today = new Date()): number {
  const t = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const [y, m, d] = expiry.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - t) / 86400000);
}

export interface Allocation {
  batches: BillItemBatch[];
  allocated: number;
  shortBy: number; // quantity not covered by a usable batch
  skippedExpired: number; // stock in expired batches, not used
}

// Takes `quantity` of one medicine from its batches, earliest expiry first (then oldest batch),
// leaving out expired and empty ones. Anything the batches cannot cover is reported in shortBy
// (the pharmacy can still dispense it: it comes out of the medicine without a batch).
export function allocateFefo(batches: Pick<BatchStock, 'id' | 'expiryDate' | 'remaining'>[], quantity: number, today = new Date()): Allocation {
  let left = Math.max(quantity, 0);
  const picked: BillItemBatch[] = [];
  let skippedExpired = 0;
  const usable = [...batches].sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.id - b.id);
  for (const batch of usable) {
    if (batch.remaining <= 0) continue;
    if (isExpired(batch.expiryDate, today)) { skippedExpired += batch.remaining; continue; }
    if (left <= 0) continue;
    const take = Math.min(batch.remaining, left);
    picked.push({ batchId: batch.id, quantity: take });
    left -= take;
  }
  return { batches: picked, allocated: quantity - left, shortBy: left, skippedExpired };
}

export interface InvoiceLineAmounts {
  quantity: number;
  purchaseRate: number;
  discountPercent: number;
  gstPercent: number;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// A line's amount: quantity x rate after the line's own discount, before tax.
export const lineAmount = (l: Pick<InvoiceLineAmounts, 'quantity' | 'purchaseRate' | 'discountPercent'>) =>
  round2(l.quantity * l.purchaseRate * (1 - l.discountPercent / 100));

export interface InvoiceTotals {
  subTotal: number;
  discountAmount: number;
  taxableAmount: number;
  gstAmount: number;
  rounding: number;
  totalAmount: number;
}

// What an invoice should add up to: the lines, less a discount on the whole invoice (if any),
// plus GST on what remains (each line at its own rate), rounded to the whole rupee. Pass the
// discount printed on the invoice; it is not worked out.
export function invoiceTotals(lines: InvoiceLineAmounts[], discountAmount = 0): InvoiceTotals {
  const amounts = lines.map(lineAmount);
  const subTotal = round2(amounts.reduce((a, b) => a + b, 0));
  const discount = Math.min(Math.max(discountAmount, 0), subTotal);
  const factor = subTotal > 0 ? (subTotal - discount) / subTotal : 1;
  const taxableAmount = round2(subTotal - discount);
  const gstAmount = round2(lines.reduce((sum, l, i) => sum + amounts[i] * factor * (l.gstPercent / 100), 0));
  const exact = taxableAmount + gstAmount;
  const totalAmount = Math.round(exact);
  return { subTotal, discountAmount: round2(discount), taxableAmount, gstAmount, rounding: round2(totalAmount - exact), totalAmount };
}
