"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Printer } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { useWorkflow } from '@/hooks/use-workflow';
import { inventory, medications as medicationsRepo, pharmacyOrders, stockBatches } from '@/lib/data';
import { allocateFefo, formatExpiry } from '@/lib/batches';
import type { BatchStock } from '@/types/vendorBill';
import { formatINR } from '@/lib/format';
import { formatQty } from '@/lib/inventory';
import { discountPercent, needsRegisterEntry, sellingPriceOf } from '@/lib/pricing';
import type { PharmacyOrder } from '@/types/pharmacyOrder';

interface Line {
  medicationId: string; medicationName: string; dosage?: string; quantity: string;
  listPrice: number; unitPrice: number; // list price, and the selling price charged
  schedule?: string | null; onHand: number | null; unit: string;
  batches: BatchStock[]; // batches with stock, for picking earliest expiry first
}

type After = 'none' | 'print' | 'pay';

// Dispenses a pharmacy order: the pharmacist sets how much of each medicine is given (0 to
// leave one out), sees the stock, the drug schedule and the prices (the selling price is what
// is charged), and confirms. That makes the pharmacy bill (Unpaid; it gets a PHA billing code),
// takes the medicines out of stock, and can print the patient's receipt or collect payment.
export function DispenseDialog({ order, patientName, open, onOpenChange, onDone }: {
  order: PharmacyOrder;
  patientName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const t = useT();
  const router = useRouter();
  const { toast } = useToast();
  const canTakePayment = useWorkflow().canCollect('Pharmacy');
  const [lines, setLines] = useState<Line[] | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLines(null);
    Promise.all([medicationsRepo.list(), inventory.summary().catch(() => []), stockBatches.list({ inStockOnly: true }).catch(() => [] as BatchStock[])]).then(([meds, stock, batches]) => {
      setLines(order.items.map(item => {
        const med = meds.find(m => m.id === item.medicationId);
        const onHand = stock.find(s => s.kind === 'pharmacy' && s.id === item.medicationId)?.onHand ?? null;
        return {
          medicationId: item.medicationId, medicationName: item.medicationName, dosage: item.dosage,
          quantity: String(item.quantity ?? 1), listPrice: med?.listPrice ?? 0, unitPrice: med ? sellingPriceOf(med) : 0,
          schedule: med?.drugSchedule, onHand, unit: med?.unitOfMeasure ?? '',
          batches: batches.filter(b => b.medicationId === item.medicationId),
        };
      }));
    }).catch(() => toast({ title: t('Could not load the medicines'), variant: 'destructive' }));
  }, [open, order, t, toast]);

  const qty = (line: Line) => Math.max(Number(line.quantity) || 0, 0);
  const total = (lines ?? []).reduce((sum, line) => sum + qty(line) * line.unitPrice, 0);
  const canSubmit = !isSaving && !!lines && lines.some(l => qty(l) > 0);

  const dispense = async (after: After) => {
    if (!lines) return;
    setIsSaving(true);
    try {
      const bill = await pharmacyOrders.dispense(order, patientName, lines.map(line => ({
        medicationId: line.medicationId, medicationName: line.medicationName, dosage: line.dosage, quantity: qty(line),
        unitPrice: line.unitPrice, listPrice: line.listPrice, drugSchedule: line.schedule,
        batches: allocateFefo(line.batches, qty(line)).batches,
      })));
      toast({ title: t('Dispensed'), description: t('Bill {id} for {amount} is waiting for payment.', { id: bill.billingCode ?? bill.id, amount: formatINR(total) }) });
      onOpenChange(false);
      onDone();
      if (after === 'pay') router.push(`/billing/form?billId=${bill.id}`);
      if (after === 'print') router.push(`/billing/print?billId=${bill.id}`);
    } catch (e) {
      toast({ title: t('Could not dispense'), description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Dispense medicines')}</DialogTitle>
          <DialogDescription>{patientName}{order.requestedByStaffName ? ` · ${t('asked by {name}', { name: order.requestedByStaffName })}` : ''}</DialogDescription>
        </DialogHeader>
        {!lines ? <p className="text-sm text-muted-foreground">{t('Loading…')}</p> : (
          <div className="space-y-3">
            {lines.map((line, index) => {
              const short = line.onHand != null && qty(line) > line.onHand;
              const discount = discountPercent(line.listPrice, line.unitPrice);
              return (
                <div key={index} className="rounded-md border p-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-medium break-words">
                        {line.medicationName}
                        {line.schedule && line.schedule !== 'OTC' && <Badge variant={needsRegisterEntry(line.schedule) ? 'destructive' : 'secondary'}>{t('Schedule {s}', { s: line.schedule })}</Badge>}
                      </p>
                      {line.dosage && <p className="text-xs text-muted-foreground break-words">{line.dosage}</p>}
                      <p className={`text-xs ${short ? 'font-semibold text-destructive' : 'text-muted-foreground'}`}>
                        {t('In stock')}: {line.onHand != null ? `${formatQty(line.onHand)}${line.unit ? ` ${line.unit}` : ''}` : '—'} · {formatINR(line.unitPrice)} {t('each')}
                        {discount > 0 && <> ({t('list')} <s>{formatINR(line.listPrice)}</s>, {t('{n}% off', { n: discount })})</>}
                      </p>
                      {line.batches.length > 0 && qty(line) > 0 && (() => {
                        const plan = allocateFefo(line.batches, qty(line));
                        return (
                          <p className="text-xs text-muted-foreground break-words">
                            {t('Batches')}: {plan.batches.map(p => { const b = line.batches.find(x => x.id === p.batchId); return `${b?.batchNo ?? p.batchId} (${t('exp')} ${formatExpiry(b?.expiryDate)}) × ${formatQty(p.quantity)}`; }).join(', ') || '—'}
                            {plan.shortBy > 0 && <span className="text-destructive"> · {formatQty(plan.shortBy)} {t('not covered by a batch')}{plan.skippedExpired > 0 ? ` (${t('expired stock not used')})` : ''}</span>}
                          </p>
                        );
                      })()}
                      {needsRegisterEntry(line.schedule) && <p className="text-xs text-destructive">{t('Schedule {s}: keep the register entry for this sale.', { s: line.schedule ?? '' })}</p>}
                    </div>
                    <div className="w-20 shrink-0">
                      <Input type="number" inputMode="decimal" min={0} step="any" aria-label={t('Quantity of {name}', { name: line.medicationName })}
                        value={line.quantity} onChange={e => setLines(prev => prev && prev.map((l, i) => (i === index ? { ...l, quantity: e.target.value } : l)))} />
                    </div>
                  </div>
                </div>
              );
            })}
            <p className="text-xs text-muted-foreground">{t('Set a quantity to 0 to leave a medicine out.')}</p>
            <p className="text-right font-semibold">{t('Total')}: {formatINR(total)}</p>
          </div>
        )}
        <DialogFooter className="gap-2 sm:flex-wrap">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
          <Button variant="outline" onClick={() => dispense('none')} disabled={!canSubmit}>{t('Dispense & bill')}</Button>
          {canTakePayment && <Button variant="outline" onClick={() => dispense('pay')} disabled={!canSubmit}>{t('Dispense & collect payment')}</Button>}
          <Button onClick={() => dispense('print')} disabled={!canSubmit}><Printer className="mr-2 h-4 w-4" /> {t('Dispense & print receipt')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
