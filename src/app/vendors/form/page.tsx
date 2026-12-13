"use client";

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { useRouter, useSearchParams } from 'next/navigation';
import { PlusCircle, Save, Trash2, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { vendors as vendorsRepo } from '@/lib/data';
import { VENDOR_CATEGORIES, type Vendor, type VendorCategory, type VendorContact } from '@/types/vendor';

// Both optional: empty is fine.
const validEmail = (email: string) => !email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
const validPhone = (phone: string) => !phone.trim() || /^[0-9\s\-()+]{7,15}$/.test(phone.trim());

// Add or edit a vendor. Access is checked by PageGuard.
export default function VendorFormPage() {
  const t = useT();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const editId = searchParams.get('id');

  const [name, setName] = useState('');
  const [categories, setCategories] = useState<VendorCategory[]>(['Pharmacy']);
  const [contacts, setContacts] = useState<VendorContact[]>([{ name: '' }]);
  const [address, setAddress] = useState('');
  const [gstin, setGstin] = useState('');
  const [licences, setLicences] = useState('');
  const [notes, setNotes] = useState('');
  const [isLoading, setIsLoading] = useState(!!editId);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!editId) return;
    vendorsRepo.get(editId).then(vendor => {
      if (!vendor) {
        toast({ title: 'Vendor not found', variant: 'destructive' });
        router.push('/vendors');
        return;
      }
      setName(vendor.name);
      const saved = vendor.contacts?.length ? vendor.contacts
        : (vendor.contactPerson || vendor.phoneNumber || vendor.email) ? [{ name: vendor.contactPerson || '', phone: vendor.phoneNumber, email: vendor.email }] : [{ name: '' }];
      setContacts(saved);
      setAddress(vendor.address || '');
      setGstin(vendor.gstin || '');
      setCategories(vendor.categories?.length ? vendor.categories : ['Pharmacy']);
      setLicences(vendor.drugLicenceNumbers || '');
      setNotes(vendor.notes || '');
    }).catch(() => toast({ title: 'Could not load the vendor', variant: 'destructive' }))
      .finally(() => setIsLoading(false));
  }, [editId, router, toast]);

  const setContact = (i: number, patch: Partial<VendorContact>) => setContacts(cs => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const phoneError = contacts.every(c => validPhone(c.phone ?? '')) ? null : 'Please enter a valid phone number.';
  const emailError = contacts.every(c => validEmail(c.email ?? '')) ? null : 'Please enter a valid email address.';

  const handleSubmit = async () => {
    const problems = [!name.trim() && 'Vendor name is required.', categories.length === 0 && 'Choose what this vendor supplies.', phoneError, emailError].filter(Boolean);
    if (problems.length) {
      toast({ title: 'Check the form', description: problems.join(' '), variant: 'destructive' });
      return;
    }
    const kept = contacts.map(c => ({ name: c.name.trim(), phone: c.phone?.trim() || undefined, email: c.email?.trim() || undefined, role: c.role?.trim() || undefined }))
      .filter(c => c.name || c.phone || c.email);
    const data: Omit<Vendor, 'id'> = {
      name: name.trim(),
      categories,
      contacts: kept,
      contactPerson: kept[0]?.name || undefined,
      phoneNumber: kept[0]?.phone,
      email: kept[0]?.email,
      address: address.trim() || undefined,
      gstin: gstin.trim().toUpperCase() || undefined,
      drugLicenceNumbers: licences.trim() || undefined,
      notes: notes.trim() || undefined,
    };
    setIsSaving(true);
    try {
      if (editId) await vendorsRepo.update(editId, data);
      else await vendorsRepo.create(data);
      toast({ title: 'Saved', description: editId ? 'Vendor details updated.' : 'Vendor added.' });
      router.push('/vendors');
    } catch (e) {
      toast({ title: 'Could not save the vendor', description: e instanceof Error && e.message ? e.message : 'Please check your connection and try again.', variant: 'destructive' });
      setIsSaving(false);
    }
  };

  if (isLoading) return <PageLoading />;

  return (
    <PageBody width="narrow">
      <PageHeader icon={Truck} back={{ href: '/vendors', label: t('Vendors') }}
        title={editId ? t('Edit Vendor') : t('Add Vendor')}
        description={editId ? t('Update the details of this vendor.') : t('Fill in the details of the new vendor.')} />
      <Card>
        <CardContent className="grid gap-5 pt-6">
          <div>
            <Label htmlFor="name">Vendor name *</Label>
            <Input id="name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g., ABC Medical Supplies" />
          </div>
          <div>
            <Label>{t('Supplies')} *</Label>
            <div className="mt-1 flex flex-wrap gap-4" role="group" aria-label={t('Supplies')}>
              {VENDOR_CATEGORIES.map(c => (
                <label key={c} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4" checked={categories.includes(c)}
                    onChange={e => setCategories(cs => e.target.checked ? [...cs, c] : cs.filter(x => x !== c))} />{t(c)}
                </label>))}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t('Pharmacy: medicines. Material: hospital supplies. Other: services and anything else. A vendor can be in more than one.')}</p>
          </div>
          <div className="space-y-3">
            <Label>Contact people</Label>
            {contacts.map((c, i) => (
              <div key={i} className="grid grid-cols-1 gap-2 rounded-md border p-3 md:grid-cols-[1fr_1fr_1fr_1fr_auto]">
                <Input aria-label="Contact name" placeholder="Name, e.g., Ravi Kumar" value={c.name} onChange={e => setContact(i, { name: e.target.value })} />
                <Input aria-label="Role" placeholder="Role, e.g., Sales rep" value={c.role ?? ''} onChange={e => setContact(i, { role: e.target.value })} />
                <Input aria-label="Phone" type="tel" placeholder="Phone" value={c.phone ?? ''} onChange={e => setContact(i, { phone: e.target.value })} aria-invalid={!validPhone(c.phone ?? '')} />
                <Input aria-label="Email" type="email" placeholder="Email" value={c.email ?? ''} onChange={e => setContact(i, { email: e.target.value })} aria-invalid={!validEmail(c.email ?? '')} />
                <Button type="button" variant="ghost" size="icon" aria-label="Remove contact" disabled={contacts.length === 1} onClick={() => setContacts(cs => cs.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
            {phoneError && <p className="text-sm text-destructive">{phoneError}</p>}
            {emailError && <p className="text-sm text-destructive">{emailError}</p>}
            <Button type="button" variant="outline" size="sm" onClick={() => setContacts(cs => [...cs, { name: '' }])}><PlusCircle className="mr-2 h-4 w-4" /> Add another contact</Button>
          </div>
          <div>
            <Label htmlFor="address">Address (optional)</Label>
            <Textarea id="address" value={address} onChange={e => setAddress(e.target.value)} placeholder="e.g., 12 Main Road, Hyderabad" />
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <Label htmlFor="gstin">GSTIN (optional)</Label>
              <Input id="gstin" value={gstin} onChange={e => setGstin(e.target.value)} placeholder="e.g., 36ABCDE1234F1Z5" />
            </div>
            <div>
              <Label htmlFor="licences">Drug licence numbers (optional)</Label>
              <Input id="licences" value={licences} onChange={e => setLicences(e.target.value)} placeholder="e.g., 20B 1234, 21B 1234" />
            </div>
          </div>
          <div>
            <Label htmlFor="notes">Additional notes (optional)</Label>
            <Textarea id="notes" value={notes} onChange={e => setNotes(e.target.value)} placeholder="e.g., Payment terms, delivery schedule, products" />
          </div>
        </CardContent>
        <CardFooter className="flex justify-between gap-2">
          <Button variant="outline" asChild><Link href="/vendors">{t('Cancel')}</Link></Button>
          <Button onClick={handleSubmit} disabled={isSaving}>
            <Save className="mr-2 h-4 w-4" /> {isSaving ? t('Saving…') : editId ? t('Save Changes') : t('Add Vendor')}
          </Button>
        </CardFooter>
      </Card>
    </PageBody>
  );
}
