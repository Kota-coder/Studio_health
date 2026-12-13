"use client";

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { Edit3, Layers, Pill, PlusCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { CsvImport } from '@/components/csv-import';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { inventory as inventoryRepo, medications as medicationsRepo, stockBatches as batchesRepo } from '@/lib/data';
import { formatDate, formatINR } from '@/lib/format';
import { discountPercent, isDrugSchedule, sellingPriceOf } from '@/lib/pricing';
import type { Medication } from '@/types/medication';
import type { InventoryItem } from '@/types/inventory';
import type { BatchStock } from '@/types/vendorBill';

// Medicines and other items the pharmacy sells (stock on hand is under Inventory).
// Access and the feature switch are checked by PageGuard (src/config/navigation.ts).
export default function PharmacyPage() {
  const t = useT();
  const { toast } = useToast();
  const [items, setItems] = useState<Medication[] | null>(null);
  const [stock, setStock] = useState<Map<string, InventoryItem>>(new Map());
  const [batchesFor, setBatchesFor] = useState<Medication | null>(null);
  const [batches, setBatches] = useState<BatchStock[] | null>(null);

  useEffect(() => {
    medicationsRepo.list()
      .then(setItems)
      .catch(() => {
        toast({ title: 'Error', description: 'Could not load pharmacy items.', variant: 'destructive' });
        setItems([]);
      });
    // Stock on hand is a nice-to-have here: the list still works without it (or with inventory switched off).
    inventoryRepo.summary()
      .then(rows => setStock(new Map(rows.filter(r => r.kind === 'pharmacy').map(r => [r.id, r]))))
      .catch(() => undefined);
  }, [toast]);

  const openBatches = (med: Medication) => {
    setBatchesFor(med);
    setBatches(null);
    batchesRepo.list({ medicationId: med.id, inStockOnly: true })
      .then(setBatches)
      .catch(() => { setBatches([]); toast({ title: 'Error', description: 'Could not load the batches.', variant: 'destructive' }); });
  };

  const importRows = async (rows: Record<string, string>[]) => {
    const valid: Omit<Medication, 'id'>[] = [];
    for (const r of rows) {
      const mrpText = (r.mrp ?? r.listprice ?? '').trim();
      const listPrice = mrpText === '' ? null : Number(mrpText);
      const quantity = r.quantityinpackage ? Number(r.quantityinpackage) : undefined;
      const costPrice = r.costprice ? Number(r.costprice) : null;
      const sellingPrice = r.sellingprice ? Number(r.sellingprice) : null;
      const schedule = (r.drugschedule ?? '').trim().toUpperCase().replace(/^SCHEDULE\s*/, '');
      if (!r.name || !r.unitofmeasure || (listPrice !== null && !(Number.isFinite(listPrice) && listPrice >= 0))) continue;
      if (quantity !== undefined && !(Number.isInteger(quantity) && quantity > 0)) continue;
      if (costPrice !== null && !(Number.isFinite(costPrice) && costPrice >= 0)) continue;
      if (sellingPrice !== null && !(Number.isFinite(sellingPrice) && sellingPrice >= 0 && (listPrice === null || sellingPrice <= listPrice))) continue;
      if (schedule && !isDrugSchedule(schedule)) continue;
      if (r.maxlevel && !(Number.isFinite(Number(r.maxlevel)) && Number(r.maxlevel) >= 0)) continue;
      valid.push({
        name: r.name,
        treatment: r.treatment ?? '',
        listPrice,
        costPrice,
        sellingPrice: sellingPrice !== null && sellingPrice !== listPrice ? sellingPrice : null,
        drugSchedule: schedule ? (schedule as Medication['drugSchedule']) : null,
        quantityInPackage: quantity,
        unitOfMeasure: r.unitofmeasure,
        additionalNotes: r.additionalnotes ?? '',
        manufacturer: r.manufacturer ?? '',
        hsnCode: r.hsncode ?? '',
        maxLevel: r.maxlevel ? Number(r.maxlevel) : null,
      });
    }
    if (valid.length) {
      await medicationsRepo.createMany(valid);
      setItems(await medicationsRepo.list());
    }
    return { imported: valid.length, skipped: rows.length - valid.length };
  };

  if (!items) return <PageLoading />;

  const packageDetails = (med: Medication) =>
    med.quantityInPackage != null ? `${med.quantityInPackage} ${med.unitOfMeasure}` : med.unitOfMeasure;

  return (
    <PageBody>
      <PageHeader icon={Pill} title={t('Pharmacy')} description={t('Medicines and other items the pharmacy sells. Stock on hand is under Inventory.')}
        actions={<>
          <CsvImport what={t('pharmacy items')} templateFile="pharmacy-items-template.csv" importRows={importRows}
            columns={[
              { name: 'Name', required: true },
              { name: 'Treatment', hint: 'purpose (optional)' },
              { name: 'CostPrice', hint: 'what we pay the vendor, for the package, e.g. 105' },
              { name: 'MRP', hint: 'optional; leave blank if not known (vendor bills fill it in). ListPrice also works' },
              { name: 'SellingPrice', hint: 'what we charge after the discount (not above the MRP); empty = the MRP' },
              { name: 'DrugSchedule', hint: 'OTC, H, H1, H2 or X; empty = not recorded' },
              { name: 'QuantityInPackage', hint: 'whole number, e.g. 10' },
              { name: 'UnitOfMeasure', required: true, hint: 'e.g. tablet, ml, bottle' },
              { name: 'Manufacturer', hint: 'who makes it' },
              { name: 'HSNCode', hint: 'e.g. 30049099' },
              { name: 'MaxLevel', hint: 'the most to keep in stock, in the unit above' },
              { name: 'AdditionalNotes' },
            ]}
            example={'Name,Treatment,CostPrice,MRP,SellingPrice,DrugSchedule,QuantityInPackage,UnitOfMeasure,Manufacturer,HSNCode,MaxLevel,AdditionalNotes\nAmoxicillin 500mg,Antibiotic,105,150.75,140,H,20,tablet,Cipla Ltd,30042039,400,Take with food\nParacetamol 650mg,Fever,18,30,30,OTC,15,tablet,Micro Labs,30049099,600,'} />
          <Button asChild><Link href="/pharmacy/form"><PlusCircle className="mr-2 h-4 w-4" /> {t('Add Pharmacy Item')}</Link></Button>
        </>} />

      <Card>
        <CardContent className="pt-6">
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('No pharmacy items yet. Add one, or import a list from a CSV file.')}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead className="hidden sm:table-cell">{t('Purpose')}</TableHead>
                  <TableHead className="hidden text-right lg:table-cell">Cost</TableHead>
                  <TableHead className="text-right">MRP</TableHead>
                  <TableHead className="text-right">Selling price</TableHead>
                  <TableHead className="hidden md:table-cell">Package</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">{t('In stock')}</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...items].sort((a, b) => a.name.localeCompare(b.name)).map(med => (
                  <TableRow key={med.id}>
                    <TableCell className="font-medium">
                      {med.name}
                      {(med.manufacturer || med.hsnCode) && <span className="block text-xs font-normal text-muted-foreground">{[med.manufacturer, med.hsnCode && `HSN ${med.hsnCode}`].filter(Boolean).join(' · ')}</span>}
                      {med.drugSchedule && <Badge variant={med.drugSchedule === 'OTC' ? 'outline' : 'secondary'} className="ml-2">{med.drugSchedule}</Badge>}
                    </TableCell>
                    <TableCell className="hidden max-w-xs sm:table-cell"><span className="block truncate">{med.treatment}</span>{(med.treatmentTemplateIds ?? []).length > 0 && <span className="block text-xs text-muted-foreground">{t('{n} care templates', { n: (med.treatmentTemplateIds ?? []).length })}</span>}</TableCell>
                    <TableCell className="hidden text-right tabular-nums lg:table-cell">{med.costPrice != null ? formatINR(med.costPrice) : '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{med.listPrice != null ? formatINR(med.listPrice) : '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {med.sellingPrice == null && med.listPrice == null ? '—' : formatINR(sellingPriceOf(med))}
                      {discountPercent(med.listPrice, med.sellingPrice) > 0 && <span className="block text-xs text-muted-foreground">{t('{n}% off', { n: discountPercent(med.listPrice, med.sellingPrice) })}</span>}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{packageDetails(med)}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">
                      {(() => {
                        const row = stock.get(med.id);
                        if (!row) return '—';
                        const low = med.reorderLevel != null && row.onHand <= med.reorderLevel;
                        return (
                          <>
                            <span className={low ? 'font-semibold text-destructive' : ''}>{row.onHand}</span>
                            {(med.reorderLevel != null || med.maxLevel != null) && (
                              <span className="block text-xs text-muted-foreground">{t('min')} {med.reorderLevel ?? '—'} · {t('max')} {med.maxLevel ?? '—'}</span>
                            )}
                          </>
                        );
                      })()}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" className="mr-2" onClick={() => openBatches(med)} aria-label={`Batches of ${med.name}`} title={t('Batches')}>
                        <Layers className="h-4 w-4" />
                      </Button>
                      <Button variant="outline" size="sm" asChild aria-label={`Edit ${med.name}`}>
                        <Link href={`/pharmacy/form?id=${med.id}`}><Edit3 className="h-4 w-4" /></Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={batchesFor !== null} onOpenChange={open => { if (!open) setBatchesFor(null); }}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{batchesFor?.name} — {t('Batches in stock')}</DialogTitle>
            <DialogDescription>{t('Each batch comes from a vendor invoice. Medicines are given from the earliest expiry first.')}</DialogDescription>
          </DialogHeader>
          {batches === null ? <p className="text-sm text-muted-foreground">{t('Loading...')}</p>
            : batches.length === 0 ? <p className="text-sm text-muted-foreground">{t('No batches in stock. Record a vendor bill to add some.')}</p>
            : (
              <div className="space-y-2">
                {batches.map(batch => (
                  <div key={batch.id} className="rounded-md border p-3 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-medium">{t('Batch')} {batch.batchNo}</span>
                      <span className="tabular-nums">{batch.remaining} {batchesFor?.unitOfMeasure}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t('Expires')} {batch.expiryDate ? formatDate(batch.expiryDate, 'MM/yyyy') : '—'}
                      {batch.manufacturer ? ` · ${batch.manufacturer}` : ''}{batch.hsnCode ? ` · HSN ${batch.hsnCode}` : ''}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {batch.vendorName} · {batch.invoiceNumber}{batch.unitCost != null ? ` · ${t('cost')} ${formatINR(batch.unitCost)}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
        </DialogContent>
      </Dialog>
    </PageBody>
  );
}
