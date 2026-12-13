"use client";

import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { medications as medicationsRepo, pharmacyOrders } from '@/lib/data';
import { needsRegisterEntry } from '@/lib/pricing';
import type { Medication } from '@/types/medication';
import type { PharmacyOrder } from '@/types/pharmacyOrder';

interface Pick { medication: Medication; quantity: string }

// A counter sale to someone who is not a patient of the hospital, often with a prescription
// written elsewhere: the customer's name, who prescribed it, and the medicines. Continuing
// makes a pharmacy order, which the pharmacist then dispenses the usual way (earliest-expiry
// batch first, with the bill) in the Dispense window.
export function WalkInDialog({ open, onOpenChange, onCreated }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (order: PharmacyOrder) => void;
}) {
  const t = useT();
  const { toast } = useToast();
  const [meds, setMeds] = useState<Medication[]>([]);
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [prescriber, setPrescriber] = useState('');
  const [search, setSearch] = useState('');
  const [picks, setPicks] = useState<Pick[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(''); setMobile(''); setPrescriber(''); setSearch(''); setPicks([]);
    medicationsRepo.list().then(setMeds).catch(() => toast({ title: t('Could not load the medicines'), variant: 'destructive' }));
  }, [open, t, toast]);

  const term = search.trim().toLowerCase();
  const matches = term ? meds.filter(m => !picks.some(p => p.medication.id === m.id) && m.name.toLowerCase().includes(term)) : [];
  const scheduled = picks.filter(p => needsRegisterEntry(p.medication.drugSchedule));
  const needsPrescriber = scheduled.length > 0 && !prescriber.trim();
  const qtyOk = picks.length > 0 && picks.every(p => Number(p.quantity) > 0);
  const canContinue = !isSaving && name.trim() !== '' && qtyOk && !needsPrescriber;

  const submit = async () => {
    setIsSaving(true);
    try {
      const order = await pharmacyOrders.createWalkIn({
        customerName: name, mobile, prescriber,
        items: picks.map(p => ({ medicationId: p.medication.id, medicationName: p.medication.name, quantity: Number(p.quantity) })),
      });
      onOpenChange(false);
      onCreated(order);
    } catch (e) {
      toast({ title: t('Could not start the sale'), description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Walk-in sale')}</DialogTitle>
          <DialogDescription>{t('For someone who is not a patient of the hospital, for example with a prescription from another doctor. The next step shows stock, batches and prices.')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="wiName">{t("Customer's name")} *</Label>
              <Input id="wiName" value={name} onChange={e => setName(e.target.value)} autoComplete="off" />
            </div>
            <div>
              <Label htmlFor="wiMobile">{t('Mobile number')}</Label>
              <Input id="wiMobile" type="tel" inputMode="tel" value={mobile} onChange={e => setMobile(e.target.value)} autoComplete="off" />
            </div>
          </div>
          <div>
            <Label htmlFor="wiPrescriber">{t('Prescribed by (doctor or clinic)')}{scheduled.length > 0 ? ' *' : ''}</Label>
            <Input id="wiPrescriber" value={prescriber} onChange={e => setPrescriber(e.target.value)} placeholder={t('Blank if no prescription')} />
            {needsPrescriber && <p className="mt-1 text-xs text-destructive">{t('{names} needs a prescription. Enter who prescribed it.', { names: scheduled.map(p => p.medication.name).join(', ') })}</p>}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="wiSearch">{t('Medicines')} *</Label>
            <Input id="wiSearch" placeholder={t('Search medicines')} value={search} onChange={e => setSearch(e.target.value)} autoComplete="off" />
            {term !== '' && (
              <div className="flex flex-wrap gap-2">
                {matches.slice(0, 8).map(m => (
                  <Button key={m.id} type="button" size="sm" variant="outline" className="h-auto whitespace-normal py-1 text-left"
                    onClick={() => { setPicks(prev => [...prev, { medication: m, quantity: '1' }]); setSearch(''); }}>
                    + {m.name}{m.unitOfMeasure ? ` (${m.unitOfMeasure})` : ''}
                  </Button>
                ))}
                {matches.length === 0 && <p className="text-sm text-muted-foreground">{t('Not in the pharmacy list. Add it under Pharmacy first.')}</p>}
              </div>
            )}
            {picks.map((p, i) => (
              <div key={p.medication.id} className="flex items-center gap-2 rounded-md border p-2">
                <Label htmlFor={`wi-qty-${i}`} className="min-w-0 flex-1 break-words text-sm font-medium">
                  {p.medication.name}{p.medication.unitOfMeasure ? <span className="font-normal text-muted-foreground"> ({p.medication.unitOfMeasure})</span> : null}
                </Label>
                <Input id={`wi-qty-${i}`} className="w-20" type="number" inputMode="decimal" min={0} step="any" aria-label={t('Quantity of {name}', { name: p.medication.name })}
                  value={p.quantity} onChange={e => setPicks(prev => prev.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
                <Button type="button" size="icon" variant="ghost" aria-label={t('Remove {name}', { name: p.medication.name })}
                  onClick={() => setPicks(prev => prev.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
          </div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
          <Button onClick={submit} disabled={!canContinue}>{t('Continue to dispense')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
