"use client";

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Pill, Save } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { PriceFields, emptyPrices, pricesFrom, readPrices, type PriceState } from '@/components/price-fields';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { TREATMENT_TEMPLATES, type TreatmentTemplate } from '@/config/treatmentTemplates';
import { medications as medicationsRepo, treatmentTemplates as templatesRepo } from '@/lib/data';
import { DRUG_SCHEDULES } from '@/lib/pricing';
import type { DrugSchedule, Medication } from '@/types/medication';

// Add or edit a pharmacy item. Access is checked by PageGuard.
export default function PharmacyItemFormPage() {
  const t = useT();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const editId = searchParams.get('id');

  const [name, setName] = useState('');
  const [treatment, setTreatment] = useState(''); // the purpose typed by hand (optional when a template is linked)
  const [linkedIds, setLinkedIds] = useState<string[]>([]);
  const [templates, setTemplates] = useState<TreatmentTemplate[]>([]);
  const [prices, setPrices] = useState<PriceState>(emptyPrices);
  const [drugSchedule, setDrugSchedule] = useState<DrugSchedule | ''>('');
  const [quantityInPackage, setQuantityInPackage] = useState('');
  const [unitOfMeasure, setUnitOfMeasure] = useState('');
  const [additionalNotes, setAdditionalNotes] = useState('');
  const [reorderLevel, setReorderLevel] = useState('');
  const [maxLevel, setMaxLevel] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [hsnCode, setHsnCode] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    const own = (list: TreatmentTemplate[]) => list.filter(tpl => tpl.id !== 'none');
    const loadTemplates = templatesRepo.list()
      .then(custom => { const all = own([...TREATMENT_TEMPLATES, ...custom]); setTemplates(all); return all; })
      .catch(() => {
        const all = own(TREATMENT_TEMPLATES);
        setTemplates(all);
        toast({ title: 'Could not load custom treatment templates' });
        return all;
      });
    const loadItem = editId
      ? Promise.all([medicationsRepo.get(editId), loadTemplates]).then(([med, all]) => {
          if (!med) {
            toast({ title: 'Pharmacy item not found', variant: 'destructive' });
            router.push('/pharmacy');
            return;
          }
          setName(med.name);
          // Links to a template that has since been deleted are dropped; a purpose that is only the
          // linked names (saved that way) is shown as "nothing typed".
          const ids = (med.treatmentTemplateIds ?? []).filter(id => all.some(tpl => tpl.id === id));
          setLinkedIds(ids);
          const joined = ids.map(id => all.find(tpl => tpl.id === id)?.name).join(', ');
          setTreatment(ids.length > 0 && med.treatment === joined ? '' : med.treatment);
          setPrices(pricesFrom({ cost: med.costPrice, list: med.listPrice, selling: med.sellingPrice }));
          setDrugSchedule(med.drugSchedule ?? '');
          setQuantityInPackage(med.quantityInPackage != null ? String(med.quantityInPackage) : '');
          setUnitOfMeasure(med.unitOfMeasure);
          setAdditionalNotes(med.additionalNotes || '');
          setReorderLevel(med.reorderLevel != null ? String(med.reorderLevel) : '');
          setMaxLevel(med.maxLevel != null ? String(med.maxLevel) : '');
          setManufacturer(med.manufacturer ?? '');
          setHsnCode(med.hsnCode ?? '');
        }).catch(() => toast({ title: 'Could not load the pharmacy item', variant: 'destructive' }))
      : Promise.resolve();
    Promise.all([loadTemplates, loadItem]).finally(() => setIsLoading(false));
  }, [editId, router, toast]);

  const invalid = (title: string, description: string) => toast({ title, description, variant: 'destructive' });

  const handleSubmit = async () => {
    if (!name.trim()) return invalid('Enter the name', 'Name is required.');
    const read = readPrices(prices, { listRequired: false, listName: 'MRP' });
    if (typeof read === 'string') return invalid('Check the prices', read);
    let quantity: number | undefined;
    if (quantityInPackage.trim() !== '') {
      quantity = Number(quantityInPackage);
      if (!Number.isInteger(quantity) || quantity <= 0) return invalid('Check the quantity', 'Quantity in package must be a whole number above 0.');
    }
    if (!unitOfMeasure.trim()) return invalid('Enter the unit', 'Unit of measure is required.');
    const reorderValue = reorderLevel.trim() === '' ? null : Number(reorderLevel);
    if (reorderValue !== null && (!Number.isFinite(reorderValue) || reorderValue < 0)) return invalid('Check the refill level', 'Enter 0 or more, or leave it empty.');

    const maxValue = maxLevel.trim() === '' ? null : Number(maxLevel);
    if (maxValue !== null && (!Number.isFinite(maxValue) || maxValue < 0)) return invalid('Check the keep-up-to level', 'Enter 0 or more, or leave it empty.');
    if (maxValue !== null && reorderValue !== null && maxValue < reorderValue) return invalid('Check the levels', 'The keep-up-to level must not be below the refill level.');

    const data: Omit<Medication, 'id'> = {
      name: name.trim(),
      // What the lists show: the typed purpose, else the names of the linked templates.
      treatment: treatment.trim() || linkedIds.map(id => templates.find(tpl => tpl.id === id)?.name).filter(Boolean).join(', '),
      treatmentTemplateIds: linkedIds,
      listPrice: read.list,
      costPrice: read.cost,
      sellingPrice: read.selling,
      drugSchedule: drugSchedule || null,
      quantityInPackage: quantity,
      unitOfMeasure: unitOfMeasure.trim(),
      additionalNotes: additionalNotes.trim(),
      reorderLevel: reorderValue,
      maxLevel: maxValue,
      manufacturer: manufacturer.trim(),
      hsnCode: hsnCode.trim(),
    };
    setIsSaving(true);
    try {
      if (editId) await medicationsRepo.update(editId, data);
      else await medicationsRepo.create(data);
      toast({ title: 'Saved', description: editId ? 'Pharmacy item updated.' : 'Pharmacy item added.' });
      router.push('/pharmacy');
    } catch (e) {
      toast({ title: 'Could not save the pharmacy item', description: e instanceof Error && e.message ? e.message : 'Please check your connection and try again.', variant: 'destructive' });
      setIsSaving(false);
    }
  };

  if (isLoading) return <PageLoading />;

  return (
    <PageBody width="narrow">
      <PageHeader icon={Pill} back={{ href: '/pharmacy', label: t('Pharmacy') }}
        title={editId ? t('Edit Pharmacy Item') : t('Add Pharmacy Item')}
        description={editId ? t('Update the details of this pharmacy item.') : t('Fill in the details of the new pharmacy item.')} />
      <Card>
        <CardContent className="grid gap-5 pt-6">
          <div>
            <Label htmlFor="name">Medicine / item name *</Label>
            <Input id="name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g., Amoxicillin 500mg" />
          </div>
          <div>
            <Label htmlFor="treatment">{t('Purpose')}</Label>
            <Input id="treatment" value={treatment} onChange={e => setTreatment(e.target.value)} placeholder={t('e.g., Fever, blood pressure, infection')} />
            <p className="mt-1 text-xs text-muted-foreground">{t('Optional. Type the purpose, or link care templates below, or both. Linking needs no typing.')}</p>
          </div>
          {templates.length > 0 && (
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{t('Care templates this medicine is for')}</legend>
              <div className="grid max-h-56 gap-2 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">
                {templates.map(tpl => {
                  const on = linkedIds.includes(tpl.id);
                  return (
                    <div key={tpl.id} className="flex items-start gap-2">
                      <Checkbox id={`tpl-${tpl.id}`} className="mt-0.5" checked={on}
                        onCheckedChange={v => setLinkedIds(ids => v === true ? (ids.includes(tpl.id) ? ids : [...ids, tpl.id]) : ids.filter(id => id !== tpl.id))} />
                      <Label htmlFor={`tpl-${tpl.id}`} className="font-normal leading-snug">{tpl.name}</Label>
                    </div>
                  );
                })}
              </div>
              {linkedIds.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{t('{n} linked', { n: linkedIds.length })}</p>}
            </fieldset>
          )}
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <Label htmlFor="manufacturer">{t('Manufacturer')}</Label>
              <Input id="manufacturer" value={manufacturer} onChange={e => setManufacturer(e.target.value)} placeholder="e.g., Cipla Ltd" />
            </div>
            <div>
              <Label htmlFor="hsnCode">{t('HSN code')}</Label>
              <Input id="hsnCode" inputMode="numeric" value={hsnCode} onChange={e => setHsnCode(e.target.value)} placeholder="e.g., 30049099" />
            </div>
          </div>
          <div>
            <Label htmlFor="drugSchedule">{t('Drug category (schedule)')}</Label>
            <Select onValueChange={value => setDrugSchedule(value === 'none' ? '' : value as DrugSchedule)} value={drugSchedule || 'none'}>
              <SelectTrigger id="drugSchedule"><SelectValue placeholder={t('Not recorded')} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{t('Not recorded')}</SelectItem>
                {DRUG_SCHEDULES.map(s => <SelectItem key={s.value} value={s.value}>{s.label} — {s.hint}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="mt-1 text-xs text-muted-foreground">{t('Shown to the pharmacist when dispensing and on the patient\'s receipt.')}</p>
          </div>
          <PriceFields idPrefix="med" value={prices} onChange={setPrices} unit={t('for the package')} listRequired={false}
            listLabel="MRP (₹)" listHelp="From the latest vendor bill that prints one; you can also type it. Leave blank if there is none: the price is then typed at billing."
            costLabel={t('Cost price (₹)')} costHelp={t('What we pay the vendor. Filled from the latest vendor bill.')} />
          <div>
            <Label htmlFor="quantityInPackage">Quantity in package (optional, whole number)</Label>
            <Input id="quantityInPackage" type="number" inputMode="numeric" value={quantityInPackage} onChange={e => setQuantityInPackage(e.target.value)} placeholder="e.g., 10, 100" min="0" step="1" />
          </div>
          <div>
            <Label htmlFor="unitOfMeasure">Unit of measure *</Label>
            <Input id="unitOfMeasure" value={unitOfMeasure} onChange={e => setUnitOfMeasure(e.target.value)} placeholder="e.g., tablet, ml, bottle, strip" />
          </div>
          <div>
            <Label htmlFor="reorderLevel">Refill when stock falls to (optional)</Label>
            <Input id="reorderLevel" type="number" inputMode="decimal" min="0" step="any" value={reorderLevel} onChange={e => setReorderLevel(e.target.value)} placeholder="e.g., 10" />
            <p className="mt-1 text-xs text-muted-foreground">In the unit above (the unit the price is for). The Inventory page lists the item under &quot;Needs refill&quot; at or below this.</p>
          </div>
          <div>
            <Label htmlFor="maxLevel">{t('Keep up to (optional)')}</Label>
            <Input id="maxLevel" type="number" inputMode="decimal" min="0" step="any" value={maxLevel} onChange={e => setMaxLevel(e.target.value)} placeholder="e.g., 200" />
            <p className="mt-1 text-xs text-muted-foreground">{t('The most to hold in stock. Shown on the Pharmacy list and Inventory so you know how much to order.')}</p>
          </div>
          <div>
            <Label htmlFor="additionalNotes">Additional notes (optional)</Label>
            <Textarea id="additionalNotes" value={additionalNotes} onChange={e => setAdditionalNotes(e.target.value)} placeholder="e.g., Storage instructions, common side effects, manufacturer" />
          </div>
        </CardContent>
        <CardFooter className="flex justify-between gap-2">
          <Button variant="outline" asChild><Link href="/pharmacy">{t('Cancel')}</Link></Button>
          <Button onClick={handleSubmit} disabled={isSaving}>
            <Save className="mr-2 h-4 w-4" /> {isSaving ? t('Saving…') : editId ? t('Save Changes') : t('Add Pharmacy Item')}
          </Button>
        </CardFooter>
      </Card>
    </PageBody>
  );
}
