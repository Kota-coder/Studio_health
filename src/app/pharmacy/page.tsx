"use client";

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { Edit3, Pill, PlusCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { CsvImport } from '@/components/csv-import';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { medications as medicationsRepo } from '@/lib/data';
import { formatINR } from '@/lib/format';
import { discountPercent, isDrugSchedule, sellingPriceOf } from '@/lib/pricing';
import type { Medication } from '@/types/medication';

// Medicines and other items the pharmacy sells (stock on hand is under Inventory).
// Access and the feature switch are checked by PageGuard (src/config/navigation.ts).
export default function PharmacyPage() {
  const t = useT();
  const { toast } = useToast();
  const [items, setItems] = useState<Medication[] | null>(null);

  useEffect(() => {
    medicationsRepo.list()
      .then(setItems)
      .catch(() => {
        toast({ title: 'Error', description: 'Could not load pharmacy items.', variant: 'destructive' });
        setItems([]);
      });
  }, [toast]);

  const importRows = async (rows: Record<string, string>[]) => {
    const valid: Omit<Medication, 'id'>[] = [];
    for (const r of rows) {
      const listPrice = Number(r.listprice);
      const quantity = r.quantityinpackage ? Number(r.quantityinpackage) : undefined;
      const costPrice = r.costprice ? Number(r.costprice) : null;
      const sellingPrice = r.sellingprice ? Number(r.sellingprice) : null;
      const schedule = (r.drugschedule ?? '').trim().toUpperCase().replace(/^SCHEDULE\s*/, '');
      if (!r.name || !r.unitofmeasure || r.listprice === '' || !Number.isFinite(listPrice) || listPrice < 0) continue;
      if (quantity !== undefined && !(Number.isInteger(quantity) && quantity > 0)) continue;
      if (costPrice !== null && !(Number.isFinite(costPrice) && costPrice >= 0)) continue;
      if (sellingPrice !== null && !(Number.isFinite(sellingPrice) && sellingPrice >= 0 && sellingPrice <= listPrice)) continue;
      if (schedule && !isDrugSchedule(schedule)) continue;
      valid.push({
        name: r.name,
        treatment: r.treatment || 'N/A',
        listPrice,
        costPrice,
        sellingPrice: sellingPrice !== null && sellingPrice !== listPrice ? sellingPrice : null,
        drugSchedule: schedule ? (schedule as Medication['drugSchedule']) : null,
        quantityInPackage: quantity,
        unitOfMeasure: r.unitofmeasure,
        additionalNotes: r.additionalnotes ?? '',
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
              { name: 'Treatment', hint: 'treatment template name' },
              { name: 'CostPrice', hint: 'what we pay the vendor, for the package, e.g. 105' },
              { name: 'ListPrice', required: true, hint: 'what we quote, for the package, e.g. 150.75' },
              { name: 'SellingPrice', hint: 'what we charge after the discount (not above ListPrice); empty = ListPrice' },
              { name: 'DrugSchedule', hint: 'OTC, H, H1, H2 or X; empty = not recorded' },
              { name: 'QuantityInPackage', hint: 'whole number, e.g. 10' },
              { name: 'UnitOfMeasure', required: true, hint: 'e.g. tablet, ml, bottle' },
              { name: 'AdditionalNotes' },
            ]}
            example={'Name,Treatment,CostPrice,ListPrice,SellingPrice,DrugSchedule,QuantityInPackage,UnitOfMeasure,AdditionalNotes\nAmoxicillin 500mg,Antibiotic,105,150.75,140,H,20,tablet,Take with food\nParacetamol 650mg,Fever,18,30,30,OTC,15,tablet,'} />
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
                  <TableHead className="text-right">List price</TableHead>
                  <TableHead className="text-right">Selling price</TableHead>
                  <TableHead className="hidden md:table-cell">Package</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...items].sort((a, b) => a.name.localeCompare(b.name)).map(med => (
                  <TableRow key={med.id}>
                    <TableCell className="font-medium">
                      {med.name}
                      {med.drugSchedule && <Badge variant={med.drugSchedule === 'OTC' ? 'outline' : 'secondary'} className="ml-2">{med.drugSchedule}</Badge>}
                    </TableCell>
                    <TableCell className="hidden max-w-xs sm:table-cell"><span className="block truncate">{med.treatment}</span>{(med.treatmentTemplateIds ?? []).length > 0 && <span className="block text-xs text-muted-foreground">{t('{n} care templates', { n: (med.treatmentTemplateIds ?? []).length })}</span>}</TableCell>
                    <TableCell className="hidden text-right tabular-nums lg:table-cell">{med.costPrice != null ? formatINR(med.costPrice) : '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatINR(med.listPrice)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatINR(sellingPriceOf(med))}
                      {discountPercent(med.listPrice, med.sellingPrice) > 0 && <span className="block text-xs text-muted-foreground">{t('{n}% off', { n: discountPercent(med.listPrice, med.sellingPrice) })}</span>}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{packageDetails(med)}</TableCell>
                    <TableCell className="text-right">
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
    </PageBody>
  );
}
