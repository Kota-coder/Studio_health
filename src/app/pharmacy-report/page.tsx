"use client";

import { useEffect, useMemo, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { DEFAULT_DATE_FILTER, DateRangeFilter, dateFilterRange, type DateFilterValue } from '@/components/date-range-filter';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { dispensedReport, medications as medicationsRepo, stockBatches } from '@/lib/data';
import { downloadCsv, csvFilename } from '@/lib/csv';
import { daysToExpiry, formatExpiry } from '@/lib/batches';
import { formatDate, formatINR } from '@/lib/format';
import type { Medication } from '@/types/medication';
import type { BatchStock, DispensedRow } from '@/types/vendorBill';

const SELECT = 'h-10 w-full rounded-md border bg-background px-3 text-sm';

// Pharmacy report: what was given to patients (with the batch, expiry, manufacturer, supplier
// and prices behind it), and what is left of each batch. Both can be filtered and exported.
export default function PharmacyReportPage() {
  const t = useT();
  const { toast } = useToast();
  const [tab, setTab] = useState<'dispensed' | 'batches'>('dispensed');
  const [date, setDate] = useState<DateFilterValue>(DEFAULT_DATE_FILTER);
  const [meds, setMeds] = useState<Medication[]>([]);
  const [f, setF] = useState({ medicationId: '', batchNo: '', supplier: '', manufacturer: '', patient: '', paymentStatus: '', schedule: '', expiringBefore: '' });
  const [rows, setRows] = useState<DispensedRow[] | null>(null);
  const [batches, setBatches] = useState<BatchStock[] | null>(null);
  const set = (patch: Partial<typeof f>) => setF(prev => ({ ...prev, ...patch }));

  useEffect(() => { medicationsRepo.list().then(setMeds).catch(() => {}); }, []);

  // Each load ignores its answer if the filters changed meanwhile, so a slow old reply cannot replace a newer one.
  useEffect(() => {
    if (tab !== 'dispensed') return;
    let stale = false;
    const handle = setTimeout(() => {
      setRows(null);
      dispensedReport.list({ ...dateFilterRange(date), ...f }).then(r => { if (!stale) setRows(r); })
        .catch(() => { if (!stale) { toast({ title: t('Error'), description: t('Could not load the report.'), variant: 'destructive' }); setRows([]); } });
    }, 300);
    return () => { stale = true; clearTimeout(handle); };
  }, [tab, date, f, toast, t]);

  // Batches reload only when the tab or the chosen medicine changes; the other filters work on the loaded list.
  useEffect(() => {
    if (tab !== 'batches') return;
    let stale = false;
    setBatches(null);
    stockBatches.list({ medicationId: f.medicationId || undefined }).then(b => { if (!stale) setBatches(b); })
      .catch(() => { if (!stale) { toast({ title: t('Error'), description: t('Could not load the report.'), variant: 'destructive' }); setBatches([]); } });
    return () => { stale = true; };
  }, [tab, f.medicationId, toast, t]);

  // Batch filters are applied here (the list is small).
  const shownBatches = useMemo(() => (batches ?? []).filter(b => {
    const has = (v: string | undefined, q: string) => !q.trim() || (v ?? '').toLowerCase().includes(q.trim().toLowerCase());
    return has(b.batchNo, f.batchNo) && has(b.vendorName, f.supplier) && has(b.manufacturer, f.manufacturer) && (!f.expiringBefore || b.expiryDate <= f.expiringBefore);
  }), [batches, f]);

  const dispensedQty = (rows ?? []).reduce((s, r) => s + r.quantity, 0);
  const dispensedValue = (rows ?? []).reduce((s, r) => s + r.quantity * (r.sellingPrice ?? 0), 0);

  const exportCsv = () => {
    if (tab === 'dispensed') {
      downloadCsv([
        ['Date', 'Bill', 'Patient ID', 'Patient', 'Payment', 'Dispensed by', 'Medicine', 'Schedule', 'Qty', 'Selling price', 'List price', 'Batch', 'Expiry', 'Manufacturer', 'HSN', 'Pack', 'MRP', 'GST %', 'Purchase rate', 'Supplier', 'Invoice no.', 'Invoice date'],
        ...(rows ?? []).map(r => [r.dispensedOn, r.billingCode ?? r.billId, r.patientId, r.patientName, r.paymentStatus, r.dispensedBy ?? '', r.medicine, r.drugSchedule, r.quantity, r.sellingPrice ?? '', r.listPrice ?? '',
          r.batchNo ?? '', r.expiryDate ?? '', r.manufacturer ?? '', r.hsnCode ?? '', r.pack ?? '', r.mrp ?? '', r.gstPercent ?? '', r.purchaseRate ?? '', r.supplier ?? '', r.invoiceNumber ?? '', r.invoiceDate ?? '']),
      ], csvFilename('pharmacy-dispensed', dateFilterRange(date)));
    } else {
      downloadCsv([
        ['Medicine', 'Batch', 'Expiry', 'Manufacturer', 'HSN', 'Pack', 'MRP', 'Bought', 'Free', 'Remaining', 'Rate', 'Disc %', 'GST %', 'Unit cost', 'Supplier', 'Invoice no.', 'Invoice date'],
        ...shownBatches.map(b => [b.medicationName, b.batchNo, b.expiryDate, b.manufacturer, b.hsnCode, b.pack, b.mrp ?? '', b.quantity, b.freeQuantity, b.remaining, b.purchaseRate, b.discountPercent, b.gstPercent, b.unitCost, b.vendorName, b.invoiceNumber, b.invoiceDate]),
      ], csvFilename('pharmacy-batches'));
    }
  };

  const loading = tab === 'dispensed' ? rows === null : batches === null;
  return (
    <PageBody>
      <PageHeader icon={FileSpreadsheet} title={t('Pharmacy Report')} description={t('Medicines given to patients, with the batch and supplier behind each, and what is left of every batch.')}
        actions={<Button variant="outline" onClick={exportCsv} disabled={loading}><Download className="mr-2 h-4 w-4" />{t('Export CSV')}</Button>} />
      <Tabs value={tab} onValueChange={v => setTab(v as 'dispensed' | 'batches')}>
        <TabsList><TabsTrigger value="dispensed">{t('Dispensed to patients')}</TabsTrigger><TabsTrigger value="batches">{t('Stock by batch')}</TabsTrigger></TabsList>
      </Tabs>
      <Card><CardContent className="grid gap-3 pt-6 sm:grid-cols-2 lg:grid-cols-4">
        {tab === 'dispensed' && <div className="sm:col-span-2 lg:col-span-4"><DateRangeFilter value={date} onChange={setDate} idPrefix="pharmacyReportDate" className="w-full sm:w-auto [&_button]:mt-1" /></div>}
        <div><Label>{t('Medicine')}</Label><select className={SELECT} value={f.medicationId} onChange={e => set({ medicationId: e.target.value })}><option value="">{t('All')}</option>{meds.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
        <div><Label>{t('Batch no.')}</Label><Input value={f.batchNo} onChange={e => set({ batchNo: e.target.value })} /></div>
        <div><Label>{t('Supplier')}</Label><Input value={f.supplier} onChange={e => set({ supplier: e.target.value })} /></div>
        <div><Label>{t('Manufacturer')}</Label><Input value={f.manufacturer} onChange={e => set({ manufacturer: e.target.value })} /></div>
        <div><Label>{t('Expiring on or before')}</Label><Input type="date" value={f.expiringBefore} onChange={e => set({ expiringBefore: e.target.value })} /></div>
        {tab === 'dispensed' && <>
          <div><Label>{t('Patient')}</Label><Input value={f.patient} onChange={e => set({ patient: e.target.value })} /></div>
          <div><Label>{t('Payment')}</Label><select className={SELECT} value={f.paymentStatus} onChange={e => set({ paymentStatus: e.target.value })}><option value="">{t('All')}</option>{['Paid', 'Unpaid', 'Partially Paid'].map(s => <option key={s} value={s}>{t(s)}</option>)}</select></div>
          <div><Label>{t('Drug schedule')}</Label><select className={SELECT} value={f.schedule} onChange={e => set({ schedule: e.target.value })}><option value="">{t('All')}</option>{['OTC', 'H', 'H1', 'H2', 'X'].map(s => <option key={s} value={s}>{s}</option>)}</select></div>
        </>}
      </CardContent></Card>
      {loading ? <PageLoading /> : tab === 'dispensed' ? (
        <Card><CardContent className="overflow-x-auto pt-6">
          <p className="mb-3 text-sm text-muted-foreground">{rows!.length} {t('rows')} · {t('Quantity')} {dispensedQty} · {t('Value')} {formatINR(dispensedValue)}</p>
          {rows!.length === 0 ? <p className="text-sm text-muted-foreground">{t('Nothing matches these filters.')}</p> : (
            <Table><TableHeader><TableRow>{['Date', 'Bill', 'Patient', 'Medicine', 'Qty', 'Price', 'Batch', 'Expiry', 'Manufacturer', 'HSN', 'MRP', 'GST %', 'Supplier', 'Invoice'].map(h => <TableHead key={h}>{t(h)}</TableHead>)}</TableRow></TableHeader>
              <TableBody>{rows!.map((r, i) => (
                <TableRow key={`${r.billId}-${r.medicationId}-${r.batchId ?? 'x'}-${i}`}>
                  <TableCell>{formatDate(r.dispensedOn)}</TableCell><TableCell>{r.billingCode ?? r.billId}</TableCell><TableCell>{r.patientName}</TableCell>
                  <TableCell>{r.medicine}{r.drugSchedule && r.drugSchedule !== 'OTC' ? ` (${r.drugSchedule})` : ''}</TableCell><TableCell>{r.quantity}</TableCell><TableCell>{r.sellingPrice != null ? formatINR(r.sellingPrice) : ''}</TableCell>
                  <TableCell>{r.batchNo ?? '—'}</TableCell><TableCell>{r.expiryDate ? formatExpiry(r.expiryDate) : ''}</TableCell><TableCell>{r.manufacturer ?? ''}</TableCell><TableCell>{r.hsnCode ?? ''}</TableCell>
                  <TableCell>{r.mrp ?? ''}</TableCell><TableCell>{r.gstPercent ?? ''}</TableCell><TableCell>{r.supplier ?? ''}</TableCell><TableCell>{r.invoiceNumber ?? ''}</TableCell>
                </TableRow>))}</TableBody></Table>)}
          {rows!.length >= 2000 && <p className="mt-2 text-xs text-muted-foreground">{t('Showing the first 2000 rows; narrow the filters.')}</p>}
        </CardContent></Card>
      ) : (
        <Card><CardContent className="overflow-x-auto pt-6">
          {shownBatches.length === 0 ? <p className="text-sm text-muted-foreground">{t('Nothing matches these filters.')}</p> : (
            <Table><TableHeader><TableRow>{['Medicine', 'Batch', 'Expiry', 'Manufacturer', 'HSN', 'Pack', 'MRP', 'Bought', 'Free', 'Remaining', 'Rate', 'GST %', 'Supplier', 'Invoice'].map(h => <TableHead key={h}>{t(h)}</TableHead>)}</TableRow></TableHeader>
              <TableBody>{shownBatches.map(b => {
                const days = daysToExpiry(b.expiryDate);
                return (
                  <TableRow key={b.id}>
                    <TableCell>{b.medicationName}</TableCell><TableCell>{b.batchNo}</TableCell>
                    <TableCell className={days < 0 ? 'font-semibold text-destructive' : days <= 90 ? 'text-amber-600' : ''}>{formatExpiry(b.expiryDate)}{days < 0 ? ` (${t('expired')})` : ''}</TableCell>
                    <TableCell>{b.manufacturer}</TableCell><TableCell>{b.hsnCode}</TableCell><TableCell>{b.pack}</TableCell><TableCell>{b.mrp ?? ''}</TableCell><TableCell>{b.quantity}</TableCell><TableCell>{b.freeQuantity || ''}</TableCell>
                    <TableCell className="font-medium">{b.remaining}</TableCell><TableCell>{b.purchaseRate}</TableCell><TableCell>{b.gstPercent}</TableCell><TableCell>{b.vendorName}</TableCell><TableCell>{b.invoiceNumber}</TableCell>
                  </TableRow>);
              })}</TableBody></Table>)}
        </CardContent></Card>
      )}
    </PageBody>
  );
}
