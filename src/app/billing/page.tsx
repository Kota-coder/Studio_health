"use client";

import { useEffect, useMemo, useState } from 'react';
import Link from '@/components/app-link';
import { BedDouble, CreditCard, Download, Eye, HeartPulse, Microscope, Pill, PlusCircle, Printer, ScanLine, Search, Stethoscope, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { MethodTotals } from '@/components/method-totals';
import { DEFAULT_DATE_FILTER, DateRangeFilter, dateFilterRange, describeDateFilter, type DateFilterValue } from '@/components/date-range-filter';
import { useFormat, useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { usePaymentMethods } from '@/hooks/use-payment-methods';
import { bills as billsRepo, quickVisits as visitsRepo, staff as staffRepo } from '@/lib/data';
import { downloadCsv, csvFilename } from '@/lib/csv';
import { DMY, formatDate, formatINR, patientDisplayId } from '@/lib/format';
import { billCategoryLabel } from '@/lib/pricing';
import { cn } from '@/lib/utils';
import type { Bill, PaymentStatus } from '@/types/billing';
import type { StaffMember } from '@/types/staff';
import { methodChoices } from '@/types/paymentMethod';

const STATUSES: PaymentStatus[] = ['Paid', 'Unpaid', 'Partially Paid', 'Cancelled'];

const STATUS_COLORS: Record<string, string> = {
  'Unpaid': 'text-red-600',
  'Partially Paid': 'text-yellow-600',
  'Paid': 'text-emerald-700',
  'Cancelled': 'text-gray-500',
};

const newestFirst = (a: Bill, b: Bill) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);

// Bills for a period. The period, status, method and staff filters run in the database,
// so only matching bills are downloaded ("All time" + "Unpaid" finds every outstanding bill).
export default function BillingPage() {
  const t = useT();
  const { date } = useFormat();
  const { toast } = useToast();
  const methodOptions = usePaymentMethods();
  const router = useRouter();

  const [bills, setBills] = useState<Bill[] | null>(null);
  const [isFiltering, setIsFiltering] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [dateFilter, setDateFilter] = useState<DateFilterValue>(DEFAULT_DATE_FILTER);
  const [filterStatus, setFilterStatus] = useState<PaymentStatus | 'All'>('All');
  const [filterMethod, setFilterMethod] = useState('All');
  const [filterProcessedBy, setFilterProcessedBy] = useState('All');
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [codeSearch, setCodeSearch] = useState('');
  const [finding, setFinding] = useState(false);
  // The bill of a quick visit: its fee and payment are kept on the visit, so it opens here instead of the bill form.
  const [visitBill, setVisitBill] = useState<Bill | null>(null);
  const [visitMethod, setVisitMethod] = useState('');
  const [visitBusy, setVisitBusy] = useState(false);
  const [reload, setReload] = useState(0);

  const openVisitBill = (bill: Bill) => { setVisitMethod(bill.paymentMethod || methodChoices(methodOptions, 'Bills')[0] || ''); setVisitBill(bill); };
  const setVisitPaid = async (paid: boolean) => {
    if (!visitBill?.quickVisitId) return;
    if (paid && !visitMethod) { toast({ title: t('Choose the payment method'), variant: 'destructive' }); return; }
    setVisitBusy(true);
    try {
      await visitsRepo.update(visitBill.quickVisitId, { feePaid: paid, feePaymentMethod: paid ? visitMethod : '' });
      toast({ title: paid ? t('Marked as paid') : t('Marked as unpaid'), description: visitBill.billingCode });
      setVisitBill(null);
      setReload(n => n + 1);
    } catch (error) {
      toast({ title: t('Error'), description: error instanceof Error ? error.message : t('Could not update the payment.'), variant: 'destructive' });
    } finally { setVisitBusy(false); }
  };

  // Finds a bill by its billing code (e.g. PHA-00012) whatever its date, and opens it.
  const findByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeSearch.trim()) return;
    setFinding(true);
    try {
      const bill = await billsRepo.findByCode(codeSearch);
      if (bill?.quickVisitId) openVisitBill(bill);
      else if (bill) router.push(`/billing/form?billId=${bill.id}`);
      else toast({ title: t('No bill with that code'), description: t('Check the code, e.g. PHA-00012, LAB-00003, RAD-00001 or TRT-00007.'), variant: 'destructive' });
    } catch {
      toast({ title: t('Could not look up the code'), variant: 'destructive' });
    } finally {
      setFinding(false);
    }
  };

  useEffect(() => { staffRepo.list().then(setStaffList).catch(() => setStaffList([])); }, []);

  useEffect(() => {
    let live = true;
    setIsFiltering(true);
    billsRepo.list({
      brief: true,
      ...dateFilterRange(dateFilter),
      status: filterStatus === 'All' ? undefined : filterStatus,
      method: filterMethod === 'All' ? undefined : filterMethod,
      processedBy: filterProcessedBy === 'All' ? undefined : Number(filterProcessedBy),
    })
      .then(list => { if (live) setBills(list); })
      .catch(error => {
        console.error('Error loading bills:', error);
        if (!live) return;
        toast({ title: t('Error'), description: 'Could not load bills.', variant: 'destructive' });
        setBills([]);
      })
      .finally(() => { if (live) setIsFiltering(false); });
    return () => { live = false; };
  }, [toast, t, dateFilter, filterStatus, filterMethod, filterProcessedBy, reload]);

  const filteredBills = useMemo(() => {
    const term = searchTerm.toLowerCase();
    return (bills ?? [])
      .filter(bill => !term || bill.patientName.toLowerCase().includes(term) || bill.id.toLowerCase().includes(term) || (bill.billingCode ?? '').toLowerCase().includes(term))
      .sort(newestFirst);
  }, [bills, searchTerm]);

  const handleDownloadCSV = () => {
    if (filteredBills.length === 0) {
      toast({ title: 'Nothing to download', description: 'No bills match these filters.' });
      return;
    }
    const day = (value?: string) => (value ? formatDate(value, DMY) : '');
    downloadCsv([
      ['Billing Code', 'Bill ID', 'Patient ID', 'Patient Name', 'Bill Date', 'Bill Type', 'Bill Category', 'Discount', 'Total Amount', 'Payment Method', 'Payment Status', 'Payment Date', 'Processed By', 'Notes', 'Created At'],
      ...filteredBills.map(bill => [
        bill.billingCode || '', bill.id, bill.patientId ?? '', bill.patientName, day(bill.billDate), bill.billType || 'N/A', billCategoryLabel(bill.billCategory),
        (bill.discountAmount ?? 0).toFixed(2), bill.totalAmount.toFixed(2), bill.paymentMethod || 'N/A', bill.paymentStatus || 'N/A',
        bill.paymentStatus === 'Paid' ? day(bill.paymentDate) : '',
        bill.processedByStaffName || '', bill.notes || '', day(bill.createdAt),
      ]),
    ], csvFilename('bills', dateFilterRange(dateFilter)));
  };

  const deleteBill = async (bill: Bill) => {
    if (!confirm(`Delete unpaid bill ${bill.id}?`)) return;
    try {
      await billsRepo.remove(bill.id);
      setBills(prev => prev?.filter(b => b.id !== bill.id) ?? null);
      toast({ title: 'Bill deleted', description: bill.id });
    } catch (error) {
      toast({ title: t('Error'), description: error instanceof Error ? error.message : 'Could not delete the bill.', variant: 'destructive' });
    }
  };

  if (!bills) return <PageLoading />;

  const filtersOn = dateFilter.preset !== 'all' || filterStatus !== 'All' || filterMethod !== 'All' || filterProcessedBy !== 'All';
  const emptyMessage = bills.length === 0
    ? (filtersOn ? 'No bills match these filters. Choose a longer period, "All time" or another status.' : 'No bills yet. Use "New Bill" to create one.')
    : filteredBills.length === 0 ? 'No bills match your search.' : null;

  return (
    <PageBody>
      <PageHeader icon={CreditCard} title={t('Billing')} description={t('Bills for patients: treatment and pharmacy.')}
        actions={<>
          <Button variant="outline" onClick={handleDownloadCSV}><Download className="mr-2 h-4 w-4" /> {t('Download CSV')}</Button>
          <Button asChild><Link href="/billing/form"><PlusCircle className="mr-2 h-4 w-4" /> {t('New Bill')}</Link></Button>
        </>} />

      <Card>
        <CardHeader><CardTitle className="text-lg">{t('Filters')}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end">
          <form onSubmit={findByCode} className="flex w-full items-end gap-2 rounded-md border bg-muted/30 p-3 sm:w-auto">
            <div className="flex-1">
              <Label htmlFor="findBillingCode">{t('Find a bill by billing code')}</Label>
              <Input id="findBillingCode" placeholder="e.g., PHA-00012" value={codeSearch} onChange={e => setCodeSearch(e.target.value)} className="mt-1 font-mono uppercase" autoComplete="off" />
            </div>
            <Button type="submit" disabled={finding || !codeSearch.trim()}><Search className="mr-2 h-4 w-4" /> {t('Find')}</Button>
          </form>
          <DateRangeFilter value={dateFilter} onChange={setDateFilter} idPrefix="billsDate" className="w-full sm:w-auto [&_button]:mt-1" />
          <div className="w-full sm:flex-grow">
            <Label htmlFor="searchPatientName">Search by patient name, bill ID or billing code</Label>
            <Input id="searchPatientName" placeholder="Patient name, bill ID or code..." value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)} className="mt-1" />
          </div>
          <div className="w-full sm:w-auto sm:min-w-[200px]">
            <Label htmlFor="filterPaymentStatus">Payment status</Label>
            <Select value={filterStatus} onValueChange={value => setFilterStatus(value as PaymentStatus | 'All')}>
              <SelectTrigger id="filterPaymentStatus" className="mt-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="All">{t('All')}</SelectItem>
                {STATUSES.map(status => <SelectItem key={status} value={status}>{t(status)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="w-full sm:w-auto sm:min-w-[180px]">
            <Label htmlFor="filterBillMethod">Payment method</Label>
            <Select value={filterMethod} onValueChange={setFilterMethod}>
              <SelectTrigger id="filterBillMethod" className="mt-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="All">{t('All')}</SelectItem>
                {methodOptions.filter(m => m.usedFor !== 'Payments').map(m => <SelectItem key={m.id} value={m.name}>{m.name}{m.active ? '' : ' (off)'}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="w-full sm:w-auto sm:min-w-[200px]">
            <Label htmlFor="filterBillProcessedBy">Processed by</Label>
            <Select value={filterProcessedBy} onValueChange={setFilterProcessedBy}>
              <SelectTrigger id="filterBillProcessedBy" className="mt-1"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="All">Anyone</SelectItem>
                {staffList.map(s => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {!isFiltering && (
            <MethodTotals label="Received"
              rows={filteredBills.filter(b => b.paymentStatus === 'Paid' || b.paymentStatus === 'Partially Paid').flatMap(b => {
                // What came in: the patient's payments by method, and what the insurer has paid.
                const fromInsurer = b.insurerReceived ? b.insurerAmount ?? 0 : 0;
                const collected = b.collectedAmount ?? (b.paymentStatus === 'Paid' ? b.totalAmount : b.totalAmount / 2);
                return [{ method: b.paymentMethod, amount: collected - fromInsurer }, ...(fromInsurer > 0 ? [{ method: 'Insurance', amount: fromInsurer }] : [])];
              })} />
          )}
          <p className="w-full text-sm text-muted-foreground" role="status">
            {isFiltering ? t('Loading...') : `${filteredBills.length} bill${filteredBills.length === 1 ? '' : 's'} · ${formatINR(filteredBills.reduce((sum, b) => sum + b.totalAmount, 0))} · ${describeDateFilter(dateFilter, t)}`}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('Bills')}</CardTitle>
          <CardDescription>{dateFilter.preset === 'all' ? 'All bills' : `Bills dated ${describeDateFilter(dateFilter)}`}{filterStatus !== 'All' ? ` · ${filterStatus}` : ''}, newest first.</CardDescription>
        </CardHeader>
        <CardContent>
          {emptyMessage ? (
            <p className="text-sm text-muted-foreground">{emptyMessage}</p>
          ) : (
            <Table className="[&_td]:px-2 [&_th]:px-2 sm:[&_td]:px-4 sm:[&_th]:px-4">
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Billing code')}</TableHead>
                  <TableHead className="hidden lg:table-cell">Bill ID</TableHead>
                  <TableHead>Patient</TableHead>
                  <TableHead className="hidden sm:table-cell">Type</TableHead>
                  <TableHead className="hidden md:table-cell">Bill date</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead className="hidden sm:table-cell">Status</TableHead>
                  <TableHead className="hidden lg:table-cell">Paid on</TableHead>
                  <TableHead className="hidden md:table-cell">Method</TableHead>
                  <TableHead className="hidden xl:table-cell">Processed by</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredBills.map(bill => (
                  <TableRow key={bill.id}>
                    <TableCell className="whitespace-nowrap font-mono text-sm font-semibold">
                      {bill.billingCode ?? '—'}
                      {bill.discountStatus === 'Pending' && <span className="mt-1 block rounded-full bg-amber-100 px-2 py-0.5 font-sans text-[10px] font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">{t('Discount pending approval')}</span>}
                    </TableCell>
                    <TableCell className="hidden font-medium lg:table-cell">{bill.id}</TableCell>
                    <TableCell>
                      {bill.patientId != null
                        ? <Link href={`/patients/${patientDisplayId(bill.patientId)}`} className="font-medium text-primary underline-offset-2 hover:underline">{bill.patientName}</Link>
                        : bill.patientName}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      {bill.billCategory === 'Pharmacy' && <Pill className="mr-1 inline-block h-4 w-4 text-green-600" />}
                      {bill.billCategory === 'Lab' && <Microscope className="mr-1 inline-block h-4 w-4 text-purple-600" />}
                      {bill.billCategory === 'Room' && <BedDouble className="mr-1 inline-block h-4 w-4 text-rose-600" />}
                      {bill.billCategory === 'Radiology' && <ScanLine className="mr-1 inline-block h-4 w-4 text-sky-600" />}
                      {bill.billCategory === 'Visit' && <HeartPulse className="mr-1 inline-block h-4 w-4 text-orange-600" />}
                      {(bill.billCategory === 'Treatment' || (!bill.billCategory && bill.billType === 'Treatment')) && <Stethoscope className="mr-1 inline-block h-4 w-4 text-blue-600" />}
                      {bill.billCategory ? t(billCategoryLabel(bill.billCategory)) : bill.billType ? t(bill.billType) : '—'}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{date(bill.billDate)}</TableCell>
                    <TableCell>
                      {formatINR(bill.totalAmount)}
                      {/* On phones the status column is hidden, so show it under the amount. */}
                      <span className={cn('block text-xs font-semibold sm:hidden', STATUS_COLORS[bill.paymentStatus])}>{bill.paymentStatus ? t(bill.paymentStatus) : '—'}</span>
                      {(bill.insurerAmount ?? 0) > 0 && <span className="block text-xs text-muted-foreground">{t('Insurer')} {formatINR(bill.insurerAmount ?? 0)}</span>}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <span className={cn('font-semibold', STATUS_COLORS[bill.paymentStatus])}>{bill.paymentStatus ? t(bill.paymentStatus) : '—'}</span>
                      {(bill.insurerAmount ?? 0) > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          {bill.insurerReceived ? t('Insurer paid') : t('Insurer owes')} {formatINR(bill.insurerAmount ?? 0)}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">{bill.paymentStatus === 'Paid' && bill.paymentDate ? date(bill.paymentDate) : '—'}</TableCell>
                    <TableCell className="hidden md:table-cell">{bill.paymentMethod || '—'}</TableCell>
                    <TableCell className="hidden xl:table-cell">{bill.processedByStaffName || '—'}</TableCell>
                    <TableCell className="space-x-1 whitespace-nowrap text-right sm:space-x-2">
                      {bill.quickVisitId ? (
                        <Button variant="outline" size="sm" aria-label={`${t('View')} ${bill.billingCode ?? bill.id}`} onClick={() => openVisitBill(bill)}><Eye className="h-4 w-4" /></Button>
                      ) : (
                        <Button variant="outline" size="sm" asChild aria-label={`View or edit ${bill.id}`}>
                          <Link href={`/billing/form?billId=${bill.id}`}><Eye className="h-4 w-4" /></Link>
                        </Button>
                      )}
                      <Button variant="outline" size="sm" asChild aria-label={`Print ${bill.id}`} title={bill.paymentStatus === 'Paid' ? 'Print receipt' : 'Print bill'}>
                        <Link href={`/billing/print?billId=${bill.id}`}><Printer className="h-4 w-4" /></Link>
                      </Button>
                      {bill.paymentStatus === 'Unpaid' && !bill.quickVisitId && (
                        <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10" onClick={() => deleteBill(bill)} aria-label={`Delete ${bill.id}`}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!visitBill} onOpenChange={o => { if (!o) setVisitBill(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{visitBill?.billingCode} · {visitBill?.patientName}</DialogTitle>
            <DialogDescription>{t('The bill of a quick visit. Its fee is changed on the visit; the payment can be taken here or on the visit.')}</DialogDescription>
          </DialogHeader>
          {visitBill && (
            <div className="grid gap-3">
              <ul className="divide-y rounded-md border text-sm">
                {visitBill.items?.length ? visitBill.items.map(item => (
                  <li key={item.id} className="flex justify-between gap-3 px-3 py-2"><span className="min-w-0 break-words">{item.description}</span><span className="whitespace-nowrap">{formatINR(item.total)}</span></li>
                )) : <li className="px-3 py-2 text-muted-foreground">{t('Check-up fee')}</li>}
                <li className="flex justify-between px-3 py-2 font-semibold"><span>{t('Total')}</span><span>{formatINR(visitBill.totalAmount)}</span></li>
              </ul>
              <p className="text-sm">{t('Status')}: <strong className={STATUS_COLORS[visitBill.paymentStatus]}>{visitBill.paymentStatus ? t(visitBill.paymentStatus) : '—'}</strong>{visitBill.paymentStatus === 'Paid' && visitBill.paymentMethod ? ` · ${visitBill.paymentMethod}` : ''}</p>
              {visitBill.paymentStatus === 'Unpaid' && (
                <div>
                  <Label htmlFor="visitMethod">{t('Payment method')}</Label>
                  <Select value={visitMethod} onValueChange={setVisitMethod}>
                    <SelectTrigger id="visitMethod"><SelectValue placeholder={t('Choose the payment method')} /></SelectTrigger>
                    <SelectContent>{methodChoices(methodOptions, 'Bills').map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" asChild><Link href={`/billing/print?billId=${visitBill?.id}`}><Printer className="mr-2 h-4 w-4" /> {visitBill?.paymentStatus === 'Paid' ? t('Receipt') : t('Print bill')}</Link></Button>
            {visitBill?.paymentStatus === 'Unpaid' && <Button disabled={visitBusy} onClick={() => setVisitPaid(true)}>{visitBusy ? t('Saving...') : t('Mark as paid')}</Button>}
            {visitBill?.paymentStatus === 'Paid' && <Button variant="outline" disabled={visitBusy} onClick={() => setVisitPaid(false)}>{t('Mark as unpaid')}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageBody>
  );
}
