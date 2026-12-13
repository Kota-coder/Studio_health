"use client";

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { PackagePlus, PlusCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { DEFAULT_DATE_FILTER, DateRangeFilter, dateFilterRange, type DateFilterValue } from '@/components/date-range-filter';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { vendorBills } from '@/lib/data';
import { formatDate, formatINR } from '@/lib/format';
import type { PurchaseInvoice } from '@/types/vendorBill';

// Supplier invoices: each line brings a batch of medicine into stock.
export default function VendorBillsPage() {
  const t = useT();
  const { toast } = useToast();
  const [filter, setFilter] = useState<DateFilterValue>(DEFAULT_DATE_FILTER);
  const [invoices, setInvoices] = useState<PurchaseInvoice[] | null>(null);
  const [kind, setKind] = useState<'' | 'Pharmacy' | 'Material' | 'Other'>('');

  useEffect(() => {
    setInvoices(null);
    vendorBills.list(dateFilterRange(filter)).then(setInvoices)
      .catch(() => { toast({ title: t('Error'), description: t('Could not load vendor bills.'), variant: 'destructive' }); setInvoices([]); });
  }, [filter, toast, t]);

  return (
    <PageBody>
      <PageHeader icon={PackagePlus} title={t('Vendor Bills')} description={t('Supplier invoices. Medicine lines become batches in stock, and the pharmacy list, materials and vendors are filled in from the bill.')}
        actions={<Button asChild><Link href="/vendor-bills/form"><PlusCircle className="mr-2 h-4 w-4" /> {t('Add Vendor Bill')}</Link></Button>} />
      <DateRangeFilter value={filter} onChange={setFilter} idPrefix="vendorBillDate" className="w-full sm:w-auto [&_button]:mt-1" />
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('Show')}>
        {(['', 'Pharmacy', 'Material', 'Other'] as const).map(c => (
          <Button key={c || 'all'} type="button" size="sm" variant={kind === c ? 'default' : 'outline'} aria-pressed={kind === c} onClick={() => setKind(c)}>{c ? t(c) : t('All')}</Button>))}
      </div>
      {!invoices ? <PageLoading /> : (
        <Card>
          <CardContent className="pt-6">
            {invoices.filter(i => !kind || i.category === kind).length === 0 ? <p className="text-sm text-muted-foreground">{t('No vendor bills in this period.')}</p> : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('Date')}</TableHead><TableHead>{t('Invoice no.')}</TableHead><TableHead>{t('Vendor')}</TableHead><TableHead className="hidden sm:table-cell">{t('Kind')}</TableHead>
                    <TableHead className="hidden sm:table-cell">{t('Paid on')}</TableHead><TableHead className="hidden sm:table-cell text-right">{t('Lines')}</TableHead>
                    <TableHead className="text-right">{t('Total')}</TableHead><TableHead>{t('Status')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invoices.filter(i => !kind || i.category === kind).map(inv => (
                    <TableRow key={inv.id}>
                      <TableCell>{formatDate(inv.invoiceDate)}</TableCell>
                      <TableCell><Link className="font-medium underline-offset-2 hover:underline" href={`/vendor-bills/form?id=${inv.id}`}>{inv.invoiceNumber}</Link></TableCell>
                      <TableCell>{inv.vendorName}</TableCell>
                      <TableCell className="hidden sm:table-cell">{t(inv.category ?? 'Pharmacy')}</TableCell>
                      <TableCell className="hidden sm:table-cell">{inv.paymentStatus === 'Paid' && inv.paidOn ? formatDate(inv.paidOn) : '—'}</TableCell>
                      <TableCell className="hidden sm:table-cell text-right">{inv.batchCount ?? 0}</TableCell>
                      <TableCell className="text-right">{formatINR(inv.totalAmount)}</TableCell>
                      <TableCell><Badge variant={inv.paymentStatus === 'Paid' ? 'secondary' : 'outline'}>{t(inv.paymentStatus)}</Badge></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
    </PageBody>
  );
}
