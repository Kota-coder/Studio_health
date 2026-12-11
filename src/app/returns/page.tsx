"use client";

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from '@/components/app-link';
import { PlusCircle, Trash2, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { DEFAULT_DATE_FILTER, DateRangeFilter, dateFilterRange, type DateFilterValue } from '@/components/date-range-filter';
import { useT } from '@/components/language-provider';
import { useStaff } from '@/context/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { pharmacyReturns } from '@/lib/data';
import { formatDate, formatINR } from '@/lib/format';
import type { PharmacyReturn, ReturnKind } from '@/types/pharmacyReturn';

// Stock given back by patients and sent back to vendors. Access is checked by PageGuard.
export default function ReturnsPage() {
  const t = useT();
  const { toast } = useToast();
  const user = useStaff();
  const [date, setDate] = useState<DateFilterValue>(DEFAULT_DATE_FILTER);
  const [kind, setKind] = useState<'all' | ReturnKind>('all');
  const [rows, setRows] = useState<PharmacyReturn[] | null>(null);
  const [toDelete, setToDelete] = useState<PharmacyReturn | null>(null);
  const canDelete = user.role === 'Super Admin' || user.role === 'Admin';

  const load = useCallback(() => {
    setRows(null);
    pharmacyReturns.list({ ...dateFilterRange(date), ...(kind === 'all' ? {} : { kind }) })
      .then(setRows)
      .catch(() => { setRows([]); toast({ title: 'Error', description: 'Could not load the returns.', variant: 'destructive' }); });
  }, [date, kind, toast]);
  useEffect(load, [load]);

  const totals = useMemo(() => {
    const sum = (k: ReturnKind) => (rows ?? []).filter(r => r.kind === k).reduce((n, r) => n + r.amount, 0);
    return { refunded: sum('Patient'), credit: sum('Vendor') };
  }, [rows]);

  const confirmDelete = async () => {
    if (!toDelete) return;
    try {
      await pharmacyReturns.remove(toDelete.id);
      toast({ title: 'Return deleted', description: `${toDelete.id}: its stock change was reversed.` });
      setToDelete(null);
      load();
    } catch (e) {
      toast({ title: 'Could not delete the return', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
      setToDelete(null);
    }
  };

  return (
    <PageBody>
      <PageHeader icon={Undo2} title={t('Returns')} description={t('Medicines given back by patients, and stock sent back to vendors.')}
        actions={<>
          <Button variant="outline" asChild><Link href="/returns/form?kind=Vendor"><PlusCircle className="mr-2 h-4 w-4" /> {t('Return to vendor')}</Link></Button>
          <Button asChild><Link href="/returns/form?kind=Patient"><PlusCircle className="mr-2 h-4 w-4" /> {t('Patient return')}</Link></Button>
        </>} />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <DateRangeFilter value={date} onChange={setDate} idPrefix="returnsDate" className="w-full sm:w-auto [&_button]:mt-1" />
        <Tabs value={kind} onValueChange={v => setKind(v as 'all' | ReturnKind)}>
          <TabsList>
            <TabsTrigger value="all">{t('All')}</TabsTrigger>
            <TabsTrigger value="Patient">{t('From patients')}</TabsTrigger>
            <TabsTrigger value="Vendor">{t('To vendors')}</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {!rows ? <PageLoading /> : (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <p className="text-sm text-muted-foreground">
              {t('Refunded to patients')}: <span className="font-medium text-foreground">{formatINR(totals.refunded)}</span>
              {' · '}{t('Credit from vendors')}: <span className="font-medium text-foreground">{formatINR(totals.credit)}</span>
            </p>
            {rows.length === 0 && <p className="text-sm text-muted-foreground">{t('No returns in this period.')}</p>}
            {rows.map(r => (
              <div key={r.id} className="rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{r.id}</span>
                    <Badge variant={r.kind === 'Patient' ? 'secondary' : 'outline'}>{r.kind === 'Patient' ? t('From patient') : t('To vendor')}</Badge>
                    <span className="text-muted-foreground">{formatDate(r.returnDate, 'dd/MM/yyyy')}</span>
                  </div>
                  <span className="font-medium tabular-nums">{formatINR(r.amount)}</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {r.kind === 'Patient' ? r.patientName : r.vendorName} · {r.reason}
                  {r.kind === 'Patient' && r.refundPaymentId ? ` · ${t('refund')} ${r.refundPaymentId}${r.refundMethod ? ` (${r.refundMethod})` : ''}` : ''}
                  {r.kind === 'Vendor' ? ` · ${r.creditPaymentId ? `${t('deducted in')} ${r.creditPaymentId}` : t('credit not used yet')}` : ''}
                </p>
                <ul className="mt-2 space-y-0.5 text-xs">
                  {(r.lines ?? []).map(l => (
                    <li key={l.id}>
                      {l.quantity} × {l.medicationName}{l.batchNo ? ` · ${t('batch')} ${l.batchNo}` : ''}
                      {r.kind === 'Patient' && !l.restock ? ` · ${t('thrown away')}` : ''}
                    </li>
                  ))}
                </ul>
                {canDelete && (
                  <div className="mt-2 text-right">
                    <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10" onClick={() => setToDelete(r)}>
                      <Trash2 className="mr-1 h-4 w-4" /> {t('Delete')}
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <AlertDialog open={toDelete !== null} onOpenChange={open => { if (!open) setToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Delete this return?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('The stock change is reversed. A refund payment already recorded stays in Payments, so delete it there too if the refund did not happen.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete}>{t('Delete')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageBody>
  );
}
