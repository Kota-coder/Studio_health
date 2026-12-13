"use client";

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { Edit3, PlusCircle, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { CsvImport } from '@/components/csv-import';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { vendors as vendorsRepo } from '@/lib/data';
import { VENDOR_CATEGORIES, type Vendor, type VendorCategory } from '@/types/vendor';

// Suppliers of medicines and materials (chosen on Pharmacy and Material purchase payments).
// Access and the feature switch are checked by PageGuard (src/config/navigation.ts).
// "Pharmacy;Material" -> ['Pharmacy', 'Material']; empty or unrecognised means Pharmacy.
function categoriesFrom(text?: string): VendorCategory[] {
  const found = (text ?? '').split(/[;|/]/).map(c => VENDOR_CATEGORIES.find(k => k.toLowerCase() === c.trim().toLowerCase())).filter((c): c is VendorCategory => !!c);
  const unique = found.filter((c, i) => found.indexOf(c) === i);
  return unique.length ? unique : ['Pharmacy'];
}
export default function VendorsPage() {
  const t = useT();
  const { toast } = useToast();
  const [vendors, setVendors] = useState<Vendor[] | null>(null);
  const [kind, setKind] = useState<'' | VendorCategory>('');

  useEffect(() => {
    vendorsRepo.list()
      .then(setVendors)
      .catch(() => {
        toast({ title: t('Error'), description: t('Could not load vendors.'), variant: 'destructive' });
        setVendors([]);
      });
  }, [toast, t]);

  const importRows = async (rows: Record<string, string>[]) => {
    const valid = rows.filter(r => r.name);
    await vendorsRepo.createMany(valid.map(r => ({
      name: r.name,
      categories: categoriesFrom(r.categories),
      gstin: r.gstin?.trim().toUpperCase() || undefined,
      drugLicenceNumbers: r.druglicencenumbers || undefined,
      contactPerson: r.contactperson || undefined,
      phoneNumber: r.phonenumber || undefined,
      email: r.email || undefined,
      address: r.address || undefined,
      notes: r.notes || undefined,
    })));
    setVendors(await vendorsRepo.list());
    return { imported: valid.length, skipped: rows.length - valid.length };
  };

  if (!vendors) return <PageLoading />;

  return (
    <PageBody>
      <PageHeader icon={Truck} title={t('Vendors')} description={t('Suppliers of medicines and materials, chosen when recording a purchase under Payments.')}
        actions={<>
          <CsvImport what={t('vendors')} templateFile="vendors-template.csv" importRows={importRows}
            columns={[{ name: 'Name', required: true }, { name: 'ContactPerson' }, { name: 'PhoneNumber' }, { name: 'Email' }, { name: 'Address' }, { name: 'Notes' }, { name: 'Categories', hint: 'Pharmacy, Material and/or Other, separated by ; (default Pharmacy)' }, { name: 'GSTIN' }, { name: 'DrugLicenceNumbers' }]}
            example={'Name,ContactPerson,PhoneNumber,Email,Address,Notes,Categories,GSTIN,DrugLicenceNumbers\nABC Medical Supplies,John Smith,9876543210,john@abc.com,"12 Main Rd, Hyderabad",Weekly delivery,Pharmacy;Material,36ABCDE1234F1Z5,"20B 1234, 21B 1234"'} />
          <Button asChild><Link href="/vendors/form"><PlusCircle className="mr-2 h-4 w-4" /> {t('Add Vendor')}</Link></Button>
        </>} />

      <Card>
        <CardContent className="pt-6">
          {vendors.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label={t('Show')}>
              {(['', ...VENDOR_CATEGORIES] as const).map(c => (
                <Button key={c || 'all'} type="button" size="sm" variant={kind === c ? 'default' : 'outline'} aria-pressed={kind === c} onClick={() => setKind(c)}>{c ? t(c) : t('All')}</Button>))}
            </div>)}
          {vendors.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('No vendors yet. Add one, or import a list from a CSV file.')}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Name')}</TableHead>
                  <TableHead>{t('Supplies')}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t('Contact person')}</TableHead>
                  <TableHead className="hidden md:table-cell">{t('Phone')}</TableHead>
                  <TableHead className="hidden lg:table-cell">{t('Email')}</TableHead>
                  <TableHead className="text-right">{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...vendors].filter(v => !kind || (v.categories ?? ['Pharmacy']).includes(kind)).sort((a, b) => a.name.localeCompare(b.name)).map(vendor => (
                  <TableRow key={vendor.id}>
                    <TableCell className="font-medium">{vendor.name}</TableCell>
                    <TableCell>{(vendor.categories ?? ['Pharmacy']).map(c => t(c)).join(', ')}</TableCell>
                    <TableCell className="hidden sm:table-cell">{vendor.contacts?.length ? vendor.contacts.map(c => c.name).filter(Boolean).join(', ') || '—' : vendor.contactPerson || '—'}</TableCell>
                    <TableCell className="hidden md:table-cell">{vendor.phoneNumber || '—'}</TableCell>
                    <TableCell className="hidden lg:table-cell">{vendor.email || '—'}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" asChild aria-label={t('Edit {name}', { name: vendor.name })}>
                        <Link href={`/vendors/form?id=${vendor.id}`}><Edit3 className="h-4 w-4" /></Link>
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
