"use client";

import { useEffect, useMemo, useState } from 'react';
import Link from '@/components/app-link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Save, Search, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { usePaymentMethods } from '@/hooks/use-payment-methods';
import { pharmacyReturns, stockBatches, vendors as vendorsRepo } from '@/lib/data';
import { formatDate, formatINR } from '@/lib/format';
import { methodChoices } from '@/types/paymentMethod';
import { PATIENT_RETURN_REASONS, VENDOR_RETURN_REASONS, type NewPharmacyReturn } from '@/types/pharmacyReturn';
import type { Vendor } from '@/types/vendor';
import type { BatchStock, DispensedRow } from '@/types/vendorBill';

const money = (n: number) => Math.round(n * 100) / 100;
const num = (v: string) => (v.trim() === '' ? 0 : Number(v));

// One thing coming back: a medicine given on a bill (patient) or a batch in stock (vendor).
interface Pick { key: string; medicationId: string; batchId: number | null; label: string; detail: string; max: number; unitAmount: number }

export default function ReturnFormPage() {
  const t = useT();
  const router = useRouter();
  const { toast } = useToast();
  const params = useSearchParams();
  const kind = params.get('kind') === 'Vendor' ? 'Vendor' : 'Patient';
  const methods = usePaymentMethods();

  const [term, setTerm] = useState('');
  const [bills, setBills] = useState<Array<{ id: string; billingCode?: string; patientName: string; billDate: string }> | null>(null);
  const [billId, setBillId] = useState('');
  const [billLabel, setBillLabel] = useState('');
  const [vendors, setVendors] = useState<Vendor[] | null>(null);
  const [vendorId, setVendorId] = useState('');
  const [picks, setPicks] = useState<Pick[] | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [restock, setRestock] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState('');
  const [amountText, setAmountText] = useState<string | null>(null); // null: follow the lines
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const searchBills = () => {
    setBills(null);
    pharmacyReturns.findBills(term).then(setBills).catch(() => { setBills([]); toast({ title: 'Error', description: 'Could not search the bills.', variant: 'destructive' }); });
  };
  useEffect(() => { if (kind === 'Patient') searchBills(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [kind]);
  useEffect(() => { if (kind === 'Vendor') vendorsRepo.list().then(setVendors).catch(() => setVendors([])); }, [kind]);

  const chooseBill = (bill: { id: string; billingCode?: string; patientName: string }) => {
    setBillId(bill.id);
    setBillLabel(`${bill.billingCode ?? bill.id} · ${bill.patientName}`);
    setPicks(null); setQty({}); setAmountText(null);
    pharmacyReturns.givenOnBill(bill.id).then((rows: DispensedRow[]) => setPicks(rows
      .map(r => ({
        key: `${r.medicationId}:${r.batchId ?? 0}`, medicationId: r.medicationId, batchId: r.batchId ?? null,
        label: r.medicine, detail: [r.batchNo && `${t('batch')} ${r.batchNo}`, `${t('given')} ${r.quantity}`, r.returnedQuantity ? `${t('already returned')} ${r.returnedQuantity}` : ''].filter(Boolean).join(' · '),
        max: Math.max(0, r.quantity - (r.returnedQuantity ?? 0)), unitAmount: r.sellingPrice ?? r.listPrice ?? 0,
      }))
      .filter(p => p.max > 0)))
      .catch(() => { setPicks([]); toast({ title: 'Error', description: 'Could not load what was given on that bill.', variant: 'destructive' }); });
  };

  const chooseVendor = (id: string) => {
    setVendorId(id); setPicks(null); setQty({}); setAmountText(null);
    const vendor = vendors?.find(v => v.id === id);
    stockBatches.list({ inStockOnly: true }).then(list => setPicks(list
      .filter((b: BatchStock) => b.vendorName === vendor?.name)
      .map((b: BatchStock) => ({
        key: `${b.medicationId}:${b.id}`, medicationId: b.medicationId, batchId: b.id,
        label: b.medicationName, detail: `${t('batch')} ${b.batchNo} · ${t('expires')} ${b.expiryDate ? formatDate(b.expiryDate, 'MM/yyyy') : '—'} · ${t('in stock')} ${b.remaining}`,
        max: b.remaining, unitAmount: b.unitCost ?? 0,
      }))))
      .catch(() => { setPicks([]); toast({ title: 'Error', description: 'Could not load the batches.', variant: 'destructive' }); });
  };

  const chosen = useMemo(() => (picks ?? []).filter(p => num(qty[p.key] ?? '') > 0), [picks, qty]);
  const suggested = money(chosen.reduce((n, p) => n + num(qty[p.key]) * p.unitAmount, 0));
  const amount = amountText === null ? suggested : num(amountText);
  const reasons = kind === 'Patient' ? PATIENT_RETURN_REASONS : VENDOR_RETURN_REASONS;

  const save = async () => {
    const fail = (title: string, description?: string) => toast({ title, description, variant: 'destructive' });
    if (kind === 'Patient' && !billId) return fail('Choose the pharmacy bill');
    if (kind === 'Vendor' && !vendorId) return fail('Choose the vendor');
    if (chosen.length === 0) return fail('Enter a quantity', 'Enter how much of at least one medicine is coming back.');
    const over = chosen.find(p => num(qty[p.key]) > p.max);
    if (over) return fail('Too many', `Only ${over.max} of ${over.label} can come back.`);
    if (!reason) return fail('Choose the reason');
    if (!(amount >= 0)) return fail('Check the amount');
    if (kind === 'Patient' && amount > 0 && !method) return fail('Choose how the refund was paid');
    const input: NewPharmacyReturn = {
      kind, reason, amount, notes: notes.trim() || undefined,
      ...(kind === 'Patient' ? { billId, refundMethod: amount > 0 ? method : undefined } : { vendorId }),
      lines: chosen.map(p => ({ medicationId: p.medicationId, batchId: p.batchId, quantity: num(qty[p.key]), restock: kind === 'Patient' ? restock[p.key] !== false : undefined, unitAmount: p.unitAmount })),
    };
    setSaving(true);
    try {
      const id = await pharmacyReturns.record(input);
      toast({ title: 'Return recorded', description: id });
      router.push('/returns');
    } catch (e) {
      fail('Could not record the return', e instanceof Error ? e.message : undefined);
      setSaving(false);
    }
  };

  if (kind === 'Vendor' && !vendors) return <PageLoading />;

  return (
    <PageBody width="narrow">
      <PageHeader icon={Undo2} back={{ href: '/returns', label: t('Returns') }}
        title={kind === 'Patient' ? t('Patient return') : t('Return to vendor')}
        description={kind === 'Patient' ? t('A patient brings medicine back. It goes back into stock and the refund is recorded in Payments.') : t('Send stock back to a vendor. It leaves stock, and the credit is deducted from your next payment to that vendor.')} />
      <Card>
        <CardContent className="grid gap-5 pt-6">
          {kind === 'Patient' ? (
            <div>
              <Label htmlFor="billSearch">{t('Pharmacy bill')} *</Label>
              <div className="flex gap-2">
                <Input id="billSearch" value={term} onChange={e => setTerm(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') searchBills(); }} placeholder={t('Patient name or bill code')} />
                <Button variant="outline" onClick={searchBills} aria-label={t('Search')}><Search className="h-4 w-4" /></Button>
              </div>
              {billLabel && <p className="mt-2 text-sm">{t('Selected')}: <span className="font-medium">{billLabel}</span></p>}
              <div className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                {bills === null ? <p className="text-sm text-muted-foreground">{t('Loading...')}</p>
                  : bills.length === 0 ? <p className="text-sm text-muted-foreground">{t('No pharmacy bills found.')}</p>
                  : bills.map(b => (
                    <button key={b.id} type="button" onClick={() => chooseBill(b)}
                      className={`flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-sm hover:bg-muted ${b.id === billId ? 'border-primary bg-muted' : ''}`}>
                      <span className="min-w-0 truncate">{b.billingCode ?? b.id} · {b.patientName}</span>
                      <span className="ml-2 shrink-0 text-xs text-muted-foreground">{formatDate(b.billDate, 'dd/MM/yyyy')}</span>
                    </button>
                  ))}
              </div>
            </div>
          ) : (
            <div>
              <Label htmlFor="vendor">{t('Vendor')} *</Label>
              <Select value={vendorId} onValueChange={chooseVendor}>
                <SelectTrigger id="vendor"><SelectValue placeholder={t('Select vendor')} /></SelectTrigger>
                <SelectContent>{(vendors ?? []).map(v => <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}

          {(billId || vendorId) && (
            <div>
              <Label>{kind === 'Patient' ? t('What is coming back') : t('Batches to send back')}</Label>
              {picks === null ? <p className="mt-2 text-sm text-muted-foreground">{t('Loading...')}</p>
                : picks.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{kind === 'Patient' ? t('Nothing left to return on this bill.') : t('No batches in stock for this vendor.')}</p>
                : (
                  <div className="mt-2 space-y-2">
                    {picks.map(p => (
                      <div key={p.key} className="rounded-md border p-3">
                        <div className="flex flex-wrap items-end justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium">{p.label}</p>
                            <p className="text-xs text-muted-foreground">{p.detail} · {formatINR(p.unitAmount)} {t('each')}</p>
                          </div>
                          <div>
                            <Label htmlFor={`q-${p.key}`} className="text-xs">{t('Qty back')} ({t('max')} {p.max})</Label>
                            <Input id={`q-${p.key}`} type="number" inputMode="decimal" min="0" max={p.max} step="any" className="w-28 text-right"
                              value={qty[p.key] ?? ''} onChange={e => { setQty(q => ({ ...q, [p.key]: e.target.value })); setAmountText(null); }} />
                          </div>
                        </div>
                        {kind === 'Patient' && num(qty[p.key] ?? '') > 0 && (
                          <div className="mt-2 flex items-center gap-2">
                            <Checkbox id={`r-${p.key}`} checked={restock[p.key] !== false} onCheckedChange={v => setRestock(r => ({ ...r, [p.key]: v === true }))} />
                            <Label htmlFor={`r-${p.key}`} className="text-sm font-normal">{t('Put back into stock (untick if it must be thrown away)')}</Label>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="reason">{t('Reason')} *</Label>
              <Select value={reason} onValueChange={setReason}>
                <SelectTrigger id="reason"><SelectValue placeholder={t('Choose the reason')} /></SelectTrigger>
                <SelectContent>{reasons.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="amount">{kind === 'Patient' ? t('Refund to patient (₹)') : t('Credit from vendor (₹)')}</Label>
              <Input id="amount" type="number" inputMode="decimal" min="0" step="0.01" value={amountText ?? (suggested ? suggested.toFixed(2) : '')} onChange={e => setAmountText(e.target.value)} />
              <p className="mt-1 text-xs text-muted-foreground">{kind === 'Patient' ? t('Worked out from what the patient paid. Change it if you refund a different amount, or 0 for none.') : t('Worked out from the batch cost. Change it to match the vendor\'s credit note.')}</p>
            </div>
            {kind === 'Patient' && amount > 0 && (
              <div className="sm:col-span-2">
                <Label htmlFor="method">{t('Refund paid by')} *</Label>
                <Select value={method} onValueChange={setMethod}>
                  <SelectTrigger id="method"><SelectValue placeholder={t('Select payment method')} /></SelectTrigger>
                  <SelectContent>{methodChoices(methods, 'Payments', method).map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
          </div>
          <div>
            <Label htmlFor="notes">{t('Notes (optional)')}</Label>
            <Textarea id="notes" value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
        </CardContent>
        <CardFooter className="flex justify-between gap-2">
          <Button variant="outline" asChild><Link href="/returns">{t('Cancel')}</Link></Button>
          <Button onClick={save} disabled={saving}><Save className="mr-2 h-4 w-4" /> {saving ? t('Saving…') : t('Record return')}</Button>
        </CardFooter>
      </Card>
    </PageBody>
  );
}
