"use client";

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FlaskConical, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { useT } from '@/components/language-provider';
import { PriceFields, emptyPrices, pricesFrom, readPrices, type PriceState } from '@/components/price-fields';
import { TestParametersEditor, fromDrafts, toDrafts, type ParameterDraft } from '@/components/test-parameters-editor';
import { SERVICE_TYPES } from '@/lib/pricing';
import { builtinParameters } from '@/lib/test-templates';
import { useToast } from '@/hooks/use-toast';
import { testCatalog as testCatalogRepo } from '@/lib/data';
import type { MedicalTestCatalogItem, ServiceType } from '@/types/medicalTestCatalogItem';

// Add or edit a medical test: its price and its result template (the parameters the lab
// fills in). Access is checked by PageGuard.
export default function MedicalTestFormPage() {
  const t = useT();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const editId = searchParams.get('id');

  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [prices, setPrices] = useState<PriceState>(emptyPrices);
  const [serviceType, setServiceType] = useState<ServiceType>('Lab Test');
  const [parameters, setParameters] = useState<ParameterDraft[]>([]);
  const [isLoading, setIsLoading] = useState(!!editId);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!editId) return;
    testCatalogRepo.get(editId).then(item => {
      if (!item) {
        toast({ title: 'Medical test not found', variant: 'destructive' });
        router.push('/medical-tests');
        return;
      }
      setName(item.name);
      setCategory(item.category);
      setDescription(item.description || '');
      setPrices(pricesFrom({ cost: item.costPrice, list: item.defaultPrice, selling: item.sellingPrice }));
      setServiceType(item.serviceType ?? 'Lab Test');
      // A test without its own template starts from the built-in one for its name, if any.
      setParameters(toDrafts(item.fields?.length ? item.fields : builtinParameters(item.name)));
    }).catch(() => toast({ title: 'Could not load the medical test', variant: 'destructive' }))
      .finally(() => setIsLoading(false));
  }, [editId, router, toast]);

  const invalid = (title: string, description: string) => toast({ title, description, variant: 'destructive' });

  const handleSubmit = async () => {
    if (!name.trim()) return invalid('Enter the name', 'Test name is required.');
    if (!category.trim()) return invalid('Enter the category', 'Category is required.');
    const read = readPrices(prices, { listRequired: false });
    if (typeof read === 'string') return invalid('Check the prices', read);
    const fields = fromDrafts(parameters);
    if (typeof fields === 'string') return invalid('Check the result parameters', fields);
    const data: Omit<MedicalTestCatalogItem, 'id'> = {
      name: name.trim(),
      category: category.trim(),
      description: description.trim() || undefined,
      defaultPrice: read.list ?? undefined,
      sellingPrice: read.selling,
      costPrice: read.cost,
      serviceType,
      fields,
    };
    setIsSaving(true);
    try {
      if (editId) await testCatalogRepo.update(editId, data);
      else await testCatalogRepo.create(data);
      toast({ title: 'Saved', description: editId ? 'Medical test updated.' : 'Medical test added.' });
      router.push('/medical-tests');
    } catch {
      toast({ title: 'Could not save the medical test', description: 'Please check your connection and try again.', variant: 'destructive' });
      setIsSaving(false);
    }
  };

  if (isLoading) return <PageLoading />;

  return (
    <PageBody width="narrow">
      <PageHeader icon={FlaskConical} back={{ href: '/medical-tests', label: t('Medical Tests') }}
        title={editId ? t('Edit Test') : t('Add Test')}
        description={editId ? t('Update the details of this test.') : t('Fill in the details of the new test.')} />
      <Card>
        <CardContent className="grid gap-5 pt-6">
          <div>
            <Label htmlFor="testName">Test name *</Label>
            <Input id="testName" value={name} onChange={e => setName(e.target.value)} placeholder="e.g., Complete Blood Count (CBC)" />
          </div>
          <div>
            <Label htmlFor="category">Category *</Label>
            <Input id="category" value={category} onChange={e => setCategory(e.target.value)} placeholder="e.g., Blood Work, Imaging, Cardiology" />
          </div>
          <div>
            <Label htmlFor="description">Description (optional)</Label>
            <Textarea id="description" value={description} onChange={e => setDescription(e.target.value)} placeholder="What the test is for, or what it includes" />
          </div>
          <div>
            <Label htmlFor="serviceType">{t('Kind of service')}</Label>
            <Select value={serviceType} onValueChange={v => setServiceType(v as ServiceType)}>
              <SelectTrigger id="serviceType"><SelectValue /></SelectTrigger>
              <SelectContent>{SERVICE_TYPES.map(s => <SelectItem key={s.value} value={s.value}>{t(s.label)}</SelectItem>)}</SelectContent>
            </Select>
            <p className="mt-1 text-xs text-muted-foreground">{t('Decides the billing code of its bills: LAB for lab tests, RAD for radiology, TRT for procedures.')}</p>
          </div>
          <PriceFields idPrefix="test" value={prices} onChange={setPrices} listRequired={false}
            costLabel={t('Cost price (₹) (optional)')} costHelp={t('Usually empty. Only for tests we send out and pay for.')} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{t('Result template')}</CardTitle>
          <CardDescription>{t('What the lab technician fills in for this test. Numbers can have a unit and a normal range; results outside it are marked High or Low.')}</CardDescription>
        </CardHeader>
        <CardContent>
          <TestParametersEditor value={parameters} onChange={setParameters} />
        </CardContent>
        <CardFooter className="flex justify-between gap-2">
          <Button variant="outline" asChild><Link href="/medical-tests">{t('Cancel')}</Link></Button>
          <Button onClick={handleSubmit} disabled={isSaving}>
            <Save className="mr-2 h-4 w-4" /> {isSaving ? t('Saving…') : editId ? t('Save Changes') : t('Add Test')}
          </Button>
        </CardFooter>
      </Card>
    </PageBody>
  );
}
