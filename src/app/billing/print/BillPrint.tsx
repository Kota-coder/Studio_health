"use client";

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Pencil, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { HospitalLetterhead } from '@/components/hospital-letterhead';
import { PageBody, PageLoading } from '@/components/page';
import { useT } from '@/components/language-provider';
import { bills as billsRepo } from '@/lib/data';
import { rupeesInWords } from '@/lib/amount-in-words';
import { formatDate, formatINR, patientDisplayId } from '@/lib/format';
import { billCategoryLabel } from '@/lib/pricing';
import { cn } from '@/lib/utils';
import type { Bill } from '@/types/billing';

// A bill on the hospital's letterhead, to print or save as PDF for the patient. Once the bill
// is paid it is a receipt (payment date, method and who received it); a pharmacy bill is a
// receipt for the medicines given as soon as they are dispensed, with payment still due until
// it is paid. It shows the billing code (to give to the pharmacist, the payment collector or
// the accountant) and, where there is a discount, the list price, the discount and the price
// charged. The printed bill stays in English.
export default function BillPrint() {
  const t = useT();
  const router = useRouter();
  const billId = useSearchParams().get('billId');
  const [bill, setBill] = useState<Bill | null | undefined>(undefined);

  useEffect(() => {
    if (!billId) { setBill(null); return; }
    billsRepo.get(billId).then(setBill).catch(() => setBill(null));
  }, [billId]);

  if (bill === undefined) return <PageLoading />;
  if (!bill) {
    return (
      <PageBody width="narrow" className="text-center">
        <p>Bill not found.</p>
        <Button variant="outline" asChild><Link href="/billing"><ArrowLeft className="mr-2 h-4 w-4" /> {t('Billing')}</Link></Button>
      </PageBody>
    );
  }

  const paid = bill.paymentStatus === 'Paid';
  const cancelled = bill.paymentStatus === 'Cancelled';
  const pharmacy = bill.billCategory === 'Pharmacy' || bill.billType === 'Pharmacy';
  // A pharmacy bill is the receipt for the medicines given, paid or not.
  const title = pharmacy
    ? (paid ? 'Pharmacy Payment Receipt' : cancelled ? 'Pharmacy Receipt (Cancelled)' : 'Pharmacy Receipt')
    : paid ? 'Payment Receipt' : cancelled ? 'Bill (Cancelled)' : 'Bill';
  // Prices: the list price total, what the lines cost at their prices (subtotal), and the
  // discount on the whole bill, which each line carries its share of.
  const showPrices = bill.items.some(item => (item.originalUnitPrice ?? 0) > item.unitPrice);
  const subtotal = bill.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const listTotal = bill.items.reduce((sum, item) => sum + (item.originalUnitPrice ?? item.unitPrice) * item.quantity, 0);
  const priceDiscount = Math.max(0, listTotal - subtotal);
  const billDiscount = bill.discountAmount ?? 0;
  const saved = priceDiscount + billDiscount;
  // The columns before the amount, for the summary rows' labels.
  const labelSpan = 3 + (showPrices ? 1 : 0) + 1 + (billDiscount > 0 ? 1 : 0);
  const Detail = ({ label, value }: { label: string; value?: string | null }) => (
    <div><dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt><dd className="text-sm font-medium">{value || '—'}</dd></div>
  );

  return (
    <PageBody width="medium" className="print:space-y-4">
      <div className="flex flex-wrap justify-between gap-2 print:hidden">
        <Button variant="outline" onClick={() => (window.history.length > 1 ? router.back() : router.push('/billing'))}>
          <ArrowLeft className="mr-2 h-4 w-4" /> {t('Back')}
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild><Link href={`/billing/form?billId=${bill.id}`}><Pencil className="mr-2 h-4 w-4" /> {t('Edit Bill')}</Link></Button>
          <Button onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" /> {t('Print / Save as PDF')}</Button>
        </div>
      </div>
      {bill.discountStatus === 'Pending' && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200 print:hidden">
          The discount on this bill is waiting for the Super Admin&apos;s approval. It cannot be paid until it is approved.
        </p>
      )}
      {!paid && !cancelled && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200 print:hidden">
          {pharmacy
            ? `This is the receipt for the medicines given. Payment is ${bill.paymentStatus === 'Partially Paid' ? 'partly' : 'still'} due; once it is marked Paid the receipt shows the payment.`
            : `This bill is ${bill.paymentStatus === 'Partially Paid' ? 'partly paid' : 'not paid yet'}. It prints as a bill; once it is marked Paid it prints as a receipt.`}
        </p>
      )}

      <article className="space-y-5 rounded-lg border bg-card p-4 sm:p-6 print:border-0 print:p-0">
        <HospitalLetterhead />

        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">{title}</h1>
            <p className="text-sm text-muted-foreground">{billCategoryLabel(bill.billCategory)} · {bill.id}</p>
            {bill.billingCode && (
              <p className="mt-2 inline-block rounded-md border-2 border-foreground px-3 py-1">
                <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">Billing code</span>
                <span className="font-mono text-xl font-bold tracking-wider">{bill.billingCode}</span>
              </p>
            )}
          </div>
          <span className={cn('rounded-md border-2 px-3 py-1 text-sm font-bold uppercase tracking-wide',
            paid ? 'border-green-600 text-green-700 dark:text-green-400' : cancelled ? 'border-muted-foreground text-muted-foreground' : 'border-amber-600 text-amber-700 dark:text-amber-400')}>
            {bill.paymentStatus || 'Unpaid'}
          </span>
        </header>

        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Detail label="Patient" value={bill.patientName} />
          <Detail label="Patient ID" value={patientDisplayId(bill.patientId)} />
          <Detail label="Bill date" value={formatDate(bill.billDate)} />
          {paid && <Detail label="Paid on" value={formatDate(bill.paymentDate)} />}
          {(paid || bill.paymentStatus === 'Partially Paid') && <Detail label="Payment method" value={bill.paymentMethod} />}
          <Detail label={paid ? 'Received by' : 'Prepared by'} value={bill.processedByStaffName} />
        </dl>

        <Table className="[&_td]:px-2 [&_th]:px-2">
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">#</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              {showPrices && <TableHead className="hidden text-right sm:table-cell print:table-cell">List price</TableHead>}
              <TableHead className="text-right">{showPrices ? 'Price' : 'Rate'}</TableHead>
              {billDiscount > 0 && <TableHead className="text-right">Discount</TableHead>}
              <TableHead className="text-right">Amount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {bill.items.map((item, index) => (
              <TableRow key={item.id || index}>
                <TableCell>{index + 1}</TableCell>
                <TableCell className="break-words">
                  {item.description}
                  {item.drugSchedule && item.drugSchedule !== 'OTC' && <span className="block text-xs text-muted-foreground">Schedule {item.drugSchedule}</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{item.quantity}</TableCell>
                {showPrices && <TableCell className="hidden text-right tabular-nums sm:table-cell print:table-cell">{formatINR(item.originalUnitPrice ?? item.unitPrice)}</TableCell>}
                <TableCell className="text-right tabular-nums">{formatINR(item.unitPrice)}</TableCell>
                {billDiscount > 0 && <TableCell className="text-right tabular-nums">{item.discountAmount ? `−${formatINR(item.discountAmount)}` : '—'}</TableCell>}
                <TableCell className="text-right tabular-nums">{formatINR(item.total)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            {showPrices && (
              <>
                <TableRow>
                  <TableCell colSpan={labelSpan} className="text-right text-muted-foreground">List price total</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(listTotal)}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell colSpan={labelSpan} className="text-right text-muted-foreground">Discount on list prices</TableCell>
                  <TableCell className="text-right tabular-nums">−{formatINR(priceDiscount)}</TableCell>
                </TableRow>
              </>
            )}
            {billDiscount > 0 && (
              <>
                <TableRow>
                  <TableCell colSpan={labelSpan} className="text-right text-muted-foreground">Subtotal</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(subtotal)}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell colSpan={labelSpan} className="text-right text-muted-foreground">
                    Discount{bill.discountPercent ? ` (${bill.discountPercent}%)` : ''}
                    {bill.discountReason && <span className="block text-xs">{bill.discountReason}</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">−{formatINR(billDiscount)}</TableCell>
                </TableRow>
              </>
            )}
            <TableRow>
              <TableCell colSpan={labelSpan} className="text-right font-semibold">Total</TableCell>
              <TableCell className="text-right font-bold tabular-nums">{formatINR(bill.totalAmount)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>

        {saved > 0 && (
          <p className="text-sm">
            <span className="text-muted-foreground">You saved:</span> <span className="font-medium">{formatINR(saved)}</span>
            <span className="text-muted-foreground"> ({Math.round((saved / listTotal) * 1000) / 10}% off the list price total of {formatINR(listTotal)})</span>
          </p>
        )}
        <p className="text-sm"><span className="text-muted-foreground">{paid ? 'Amount received:' : 'Amount:'}</span> <span className="font-medium">{rupeesInWords(bill.totalAmount)}</span></p>
        {bill.notes && <p className="text-sm"><span className="text-muted-foreground">Notes:</span> {bill.notes}</p>}

        <footer className="flex flex-wrap items-end justify-between gap-6 border-t pt-4 text-xs text-muted-foreground">
          <p>{paid ? 'Thank you. ' : ''}This is a computer-generated {paid || pharmacy ? 'receipt' : 'bill'}. Printed {formatDate(new Date(), 'dd MMM yyyy, h:mm a')}.</p>
          <div className="text-center">
            <div className="h-10 w-40 border-b" />
            <p className="mt-1">Authorised signature</p>
          </div>
        </footer>
      </article>
    </PageBody>
  );
}
