"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { RefreshStamp } from '@/components/refresh-stamp';
import { DiscountDecision } from '@/components/billing/discount-decision';
import { useBranding } from '@/components/branding-provider';
import { useFormat, useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { bills, staff as staffRepo } from '@/lib/data';
import { invalidate } from '@/lib/data/cache';
import { DEFAULT_DISCOUNT_LIMITS } from '@/lib/branding';
import { formatINR, patientDisplayId } from '@/lib/format';
import { billCategoryLabel } from '@/lib/pricing';
import type { Bill } from '@/types/billing';
import type { StaffMember } from '@/types/staff';

// The Super Admin's list of discounts waiting for approval (a discount above the limits set on
// the Hospital Profile), with Approve and Reject, and the latest decisions. Access is checked
// by PageGuard (src/config/navigation.ts).
export default function ApprovalsPage() {
  const t = useT();
  const { date } = useFormat();
  const { toast } = useToast();
  const { profile } = useBranding();
  const limitAmount = profile.discountLimitAmount ?? DEFAULT_DISCOUNT_LIMITS.amount;
  const limitPercent = profile.discountLimitPercent ?? DEFAULT_DISCOUNT_LIMITS.percent;
  const [pending, setPending] = useState<Bill[] | null>(null);
  const [decided, setDecided] = useState<Bill[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, d, s] = await Promise.all([bills.listPendingDiscounts(), bills.listDiscountDecisions(), staffRepo.list()]);
      setPending(p); setDecided(d); setStaff(s); setLoadedAt(new Date());
    } catch {
      toast({ title: t('Could not load the approvals'), variant: 'destructive' });
      setPending(prev => prev ?? []);
    }
  }, [t, toast]);

  useEffect(() => { load(); }, [load]);

  const refresh = () => { setIsRefreshing(true); load().finally(() => setIsRefreshing(false)); };
  const decidedNow = () => { invalidate('summary:'); load(); };
  const who = (id?: number | null) => staff.find(s => s.id === id)?.name;

  if (!pending) return <PageLoading />;

  const percentOf = (bill: Bill) => {
    const gross = bill.totalAmount + (bill.discountAmount ?? 0);
    return gross > 0 ? Math.round(((bill.discountAmount ?? 0) / gross) * 1000) / 10 : 0;
  };

  return (
    <PageBody>
      <PageHeader icon={ShieldCheck} title={t('Approvals')}
        description={t('Discounts above {amount} or {percent}% of the bill wait here for your approval. The bill cannot be paid until you approve it.', { amount: formatINR(limitAmount), percent: limitPercent })} />
      <RefreshStamp loadedAt={loadedAt} onRefresh={refresh} isRefreshing={isRefreshing} className="justify-end" />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('Waiting for approval')} ({pending.length})</h2>
        {pending.length === 0 ? (
          <Card><CardContent className="p-6 text-sm text-muted-foreground">{t('Nothing is waiting for your approval.')}</CardContent></Card>
        ) : pending.map(bill => (
          <Card key={bill.id} className="border-amber-300 dark:border-amber-900">
            <CardHeader className="space-y-1 pb-2">
              <CardTitle className="flex flex-wrap items-center gap-x-3 gap-y-1 text-base">
                <span className="font-mono">{bill.billingCode ?? bill.id}</span>
                <span>{bill.patientName}</span>
                <Badge variant="outline">{t(billCategoryLabel(bill.billCategory))}</Badge>
              </CardTitle>
              <CardDescription>
                {t('Asked by {name}', { name: bill.processedByStaffName ?? '—' })} · {date(bill.createdAt, 'd MMM yyyy, HH:mm')} · {t('ID')} {bill.patientId != null ? patientDisplayId(bill.patientId) : '—'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex flex-wrap gap-x-6 gap-y-1">
                <span>{t('Subtotal')}: <b>{formatINR(bill.totalAmount + (bill.discountAmount ?? 0))}</b></span>
                <span className="text-destructive">{t('Discount')}: <b>{formatINR(bill.discountAmount ?? 0)}</b> ({percentOf(bill)}%)</span>
                <span>{t('Total')}: <b>{formatINR(bill.totalAmount)}</b></span>
              </div>
              {bill.discountReason && <p><span className="text-muted-foreground">{t('Reason')}:</span> {bill.discountReason}</p>}
              <ul className="space-y-0.5 rounded-md border bg-muted/30 p-2 text-xs">
                {bill.items.map((item, i) => (
                  <li key={item.id || i} className="flex justify-between gap-3">
                    <span className="min-w-0 break-words">{item.quantity} × {item.description}</span>
                    <span className="shrink-0 tabular-nums">{formatINR(item.quantity * item.unitPrice)}{item.discountAmount ? <span className="text-destructive"> −{formatINR(item.discountAmount)}</span> : null}</span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <DiscountDecision bill={bill} onDecided={decidedNow} />
                <Button size="sm" variant="ghost" asChild><Link href={`/billing/form?billId=${bill.id}`}>{t('Open the bill')}</Link></Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </section>

      {decided.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">{t('Recent decisions')}</h2>
          <Card>
            <CardContent className="p-0">
              <ul className="divide-y text-sm">
                {decided.map(bill => (
                  <li key={bill.id} className="flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:justify-between">
                    <span className="min-w-0">
                      <span className="font-mono font-medium">{bill.billingCode ?? bill.id}</span> · {bill.patientName}
                      <span className="block text-xs text-muted-foreground">
                        {bill.discountStatus === 'Rejected' ? t('Rejected') : t('Approved')} {t('by {name}', { name: who(bill.discountDecidedBy) ?? '—' })}
                        {bill.discountDecidedAt ? ` · ${date(bill.discountDecidedAt, 'd MMM, HH:mm')}` : ''}
                        {bill.discountDecisionNote ? ` · ${bill.discountDecisionNote}` : ''}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {bill.discountStatus === 'Approved' && <span className="tabular-nums">{formatINR(bill.discountAmount ?? 0)}</span>}
                      <Badge variant={bill.discountStatus === 'Rejected' ? 'destructive' : 'secondary'}>{bill.discountStatus === 'Rejected' ? t('Rejected') : t('Approved')}</Badge>
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </section>
      )}
    </PageBody>
  );
}
