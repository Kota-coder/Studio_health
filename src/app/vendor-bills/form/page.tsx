"use client";

import { useEffect, useMemo, useState } from 'react';
import Link from '@/components/app-link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Camera, PackagePlus, PlusCircle, Save, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { AiScanButton } from '@/components/ai/ai-scan-button';
import { ImageAttachments } from '@/components/registration/image-attachments';
import { AttachmentList } from '@/components/patient/attachment-picker';
import { ImageSourceButtons } from '@/components/image-source-buttons';
import { compressImageFile, compressImageFiles } from '@/lib/images';
import { uploadNewImages } from '@/lib/storage';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { scanVendorInvoice, type ScannedInvoice } from '@/ai/actions';
import { materials as materialsRepo, medications as medicationsRepo, vendorBills, vendors as vendorsRepo, type NewBillLine } from '@/lib/data';
import { formatExpiry, invoiceTotals, lineAmount, localDate, parseExpiry } from '@/lib/batches';
import { formatINR } from '@/lib/format';
import { VENDOR_CATEGORIES, type Vendor, type VendorCategory } from '@/types/vendor';
import type { PurchaseInvoice } from '@/types/vendorBill';

// One bill line. itemId is the pharmacy item or material it is for; empty means a new item that
// is created from the bill (or found by name and unit) when it is saved.
interface Line {
  key: number; itemId: string; productName: string; unit: string; hsnCode: string; pack: string; manufacturer: string; batchNo: string;
  expiry: string; quantity: string; freeQuantity: string; mrp: string; purchaseRate: string; discountPercent: string; gstPercent: string;
}
const blankLine = (key: number): Line => ({ key, itemId: '', productName: '', unit: '', hsnCode: '', pack: '', manufacturer: '', batchNo: '', expiry: '', quantity: '', freeQuantity: '', mrp: '', purchaseRate: '', discountPercent: '', gstPercent: '' });
interface Pickable { id: string; name: string; unitOfMeasure: string; manufacturer?: string; hsnCode?: string }
// A typed number: "1,250.50" is fine; anything else that is not a number is NaN (checked before saving).
const parse = (v: string) => (v.trim() === '' ? 0 : Number(v.replace(/[,\s₹]/g, '')));
const n = (v: string) => { const x = parse(v); return Number.isFinite(x) ? x : 0; };
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

// Best guess at which existing item (pharmacy item or material) an invoice line is: the name contains the other, else most shared words.
function matchItem(name: string, meds: Pickable[]): string {
  const target = norm(name);
  if (!target) return '';
  const exact = meds.find(m => norm(m.name) === target) ?? meds.find(m => { const x = norm(m.name); return x && (target.includes(x) || x.includes(target)); });
  if (exact) return exact.id;
  // Otherwise the item sharing the most words, ignoring dosage-form words; it must share at least
  // half of the item's own words and be the only best match, else leave it for the person to choose.
  const GENERIC = new Set(['tablet', 'tablets', 'tab', 'capsule', 'capsules', 'cap', 'syrup', 'injection', 'inj', 'suspension', 'drops', 'cream', 'ointment', 'gel']);
  const words = new Set(target.split(' ').filter(w => w.length > 2 && !GENERIC.has(w)));
  let best = ''; let bestScore = 0; let tie = false;
  for (const m of meds) {
    const own = norm(m.name).split(' ').filter(w => w.length > 2 && !GENERIC.has(w));
    const score = own.filter(w => words.has(w)).length;
    if (own.length === 0 || score * 2 < own.length) continue;
    if (score > bestScore) { best = m.id; bestScore = score; tie = false; } else if (score === bestScore) tie = true;
  }
  return bestScore >= 1 && !tie ? best : '';
}

// Record a supplier invoice (or open one). Scanning a photo fills a draft; check it before saving.
export default function VendorBillFormPage() {
  const id = useSearchParams().get('id');
  return <VendorBillForm key={id ?? 'new'} />; // a fresh form for each bill, so Back from a saved bill shows a blank one
}

function VendorBillForm() {
  const t = useT();
  const router = useRouter();
  const { toast } = useToast();
  const viewId = useSearchParams().get('id');

  const [meds, setMeds] = useState<Pickable[]>([]);
  const [mats, setMats] = useState<Pickable[]>([]);
  const [vendorList, setVendorList] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<PurchaseInvoice | null>(null);

  const [category, setCategory] = useState<VendorCategory>('Pharmacy');
  const [vendorName, setVendorName] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [gstin, setGstin] = useState('');
  const [licences, setLicences] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(localDate());
  const [discount, setDiscount] = useState('');
  const [printedTotal, setPrintedTotal] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([blankLine(1)]);
  const [photos, setPhotos] = useState<string[]>([]); // pictures of the bill, kept for later reference

  useEffect(() => {
    Promise.all([medicationsRepo.list(), materialsRepo.list(), vendorsRepo.list(), viewId ? vendorBills.get(viewId) : Promise.resolve(null)])
      .then(([m, mt, v, inv]) => {
        setMeds(m.map(x => ({ id: x.id, name: x.name, unitOfMeasure: x.unitOfMeasure, manufacturer: x.manufacturer, hsnCode: x.hsnCode })));
        setMats(mt.map(x => ({ id: x.id, name: x.name, unitOfMeasure: x.unitOfMeasure, hsnCode: x.hsnCode })));
        setVendorList(v);
        if (inv) setSaved(inv); else if (viewId) { toast({ title: t('Vendor bill not found'), variant: 'destructive' }); router.replace('/vendor-bills'); }
      })
      .catch(() => toast({ title: t('Error'), description: t('Could not load the page.'), variant: 'destructive' }))
      .finally(() => setLoading(false));
  }, [viewId, toast, t, router]);

  const items = category === 'Pharmacy' ? meds : category === 'Material' ? mats : [];
  const totals = useMemo(() => invoiceTotals(lines.map(l => ({ quantity: n(l.quantity), purchaseRate: n(l.purchaseRate), discountPercent: n(l.discountPercent), gstPercent: n(l.gstPercent) })), n(discount)), [lines, discount]);
  const selectedVendor = vendorList.find(v => v.id === vendorId);
  const supplies = (v: Vendor, c: VendorCategory) => (v.categories ?? ['Pharmacy']).includes(c);
  const pickVendor = (id: string) => {
    const v = vendorList.find(x => x.id === id);
    setVendorId(id);
    if (v) { setVendorName(v.name); setGstin(v.gstin ?? ''); setLicences(v.drugLicenceNumbers ?? ''); setAddress(v.address ?? ''); setPhone(v.phoneNumber ?? ''); }
  };
  const setLine = (key: number, patch: Partial<Line>) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)));
  // Choosing another kind of bill: the lines stay, but each is matched again against that list.
  const changeCategory = (c: VendorCategory) => {
    setCategory(c);
    const list = c === 'Pharmacy' ? meds : c === 'Material' ? mats : [];
    setLines(ls => ls.map(l => ({ ...l, itemId: l.productName ? matchItem(l.productName, list) : '' })));
  };
  const pickItem = (key: number, id: string) => {
    const it = items.find(m => m.id === id);
    setLines(ls => ls.map(l => l.key !== key ? l : { ...l, itemId: id,
      ...(it && !l.unit ? { unit: it.unitOfMeasure } : {}), ...(it?.manufacturer && !l.manufacturer ? { manufacturer: it.manufacturer } : {}), ...(it?.hsnCode && !l.hsnCode ? { hsnCode: it.hsnCode } : {}) }));
  };

  const applyScan = (scan: ScannedInvoice) => {
    const cat: VendorCategory = scan.category || category;
    setCategory(cat);
    const vendor = vendorList.find(v => (scan.vendorGstin && v.gstin && v.gstin.toUpperCase() === scan.vendorGstin.toUpperCase()) || norm(v.name) === norm(scan.vendorName))
      ?? vendorList.find(v => scan.vendorName && (norm(v.name).includes(norm(scan.vendorName)) || norm(scan.vendorName).includes(norm(v.name))));
    setVendorId(vendor?.id ?? ''); setVendorName(vendor?.name ?? scan.vendorName);
    setGstin(scan.vendorGstin || vendor?.gstin || ''); setLicences(scan.vendorDrugLicences || vendor?.drugLicenceNumbers || '');
    setAddress(scan.vendorAddress || vendor?.address || ''); setPhone(scan.vendorPhone || vendor?.phoneNumber || '');
    if (scan.invoiceNumber) setInvoiceNumber(scan.invoiceNumber);
    if (scan.invoiceDate) setInvoiceDate(scan.invoiceDate);
    setDiscount(scan.discountAmount ? String(scan.discountAmount) : ''); setPrintedTotal(scan.totalAmount);
    const list = cat === 'Pharmacy' ? meds : cat === 'Material' ? mats : [];
    setLines(scan.lines.map((l, i) => ({
      key: i + 1, itemId: matchItem(l.productName, list), productName: l.productName, unit: l.unit, hsnCode: l.hsnCode, pack: l.pack, manufacturer: l.manufacturer, batchNo: l.batchNo,
      expiry: parseExpiry(l.expiry) ? formatExpiry(parseExpiry(l.expiry)) : l.expiry, quantity: String(l.quantity || ''), freeQuantity: l.freeQuantity ? String(l.freeQuantity) : '',
      mrp: l.mrp ? String(l.mrp) : '', purchaseRate: l.purchaseRate ? String(l.purchaseRate) : '', discountPercent: l.discountPercent ? String(l.discountPercent) : '', gstPercent: l.gstPercent ? String(l.gstPercent) : '',
    })));
    toast({ title: t('Invoice read'), description: t('Check the vendor and every line before saving. Lines not matched to an existing item will be added as new items.') });
  };

  const save = async () => {
    const problems: string[] = [];
    if (!vendorName.trim()) problems.push(t('Vendor name is required.'));
    if (!invoiceNumber.trim()) problems.push(t('Invoice number is required.'));
    lines.forEach((l, i) => {
      const label = `${t('Line')} ${i + 1}`;
      const itemName = l.productName.trim() || items.find(m => m.id === l.itemId)?.name;
      if (!itemName) problems.push(`${label}: ${t('enter the name.')}`);
      if (category === 'Pharmacy') {
        if (!l.batchNo.trim()) problems.push(`${label}: ${t('batch number is required.')}`);
        if (!parseExpiry(l.expiry)) problems.push(`${label}: ${t('expiry should look like 08/27.')}`);
      } else if (l.expiry.trim() && !parseExpiry(l.expiry)) problems.push(`${label}: ${t('expiry should look like 08/27.')}`);
      if (n(l.quantity) <= 0) problems.push(`${label}: ${t('quantity is required.')}`);
      if ((['quantity', 'freeQuantity', 'mrp', 'purchaseRate', 'discountPercent', 'gstPercent'] as const).some(f => !Number.isFinite(parse(l[f]))))
        problems.push(`${label}: ${t('a number is not valid.')}`);
      else if (n(l.purchaseRate) <= 0 && n(l.freeQuantity) < n(l.quantity)) problems.push(`${label}: ${t('rate is required.')}`);
    });
    if (problems.length) { toast({ title: t('Check the form'), description: problems.slice(0, 4).join(' '), variant: 'destructive' }); return; }
    setSaving(true);
    try {
      const payload: NewBillLine[] = lines.map(l => ({
        ...(category === 'Pharmacy' ? { medicationId: l.itemId || undefined } : category === 'Material' ? { materialId: l.itemId || undefined } : {}),
        productName: l.productName.trim() || items.find(m => m.id === l.itemId)?.name || '', unit: l.unit.trim() || undefined, hsnCode: l.hsnCode.trim(),
        manufacturer: l.manufacturer.trim(), pack: l.pack.trim(), batchNo: l.batchNo.trim(), expiryDate: parseExpiry(l.expiry) ?? undefined, mrp: n(l.mrp) || null,
        quantity: n(l.quantity), freeQuantity: n(l.freeQuantity), purchaseRate: n(l.purchaseRate), discountPercent: n(l.discountPercent), gstPercent: n(l.gstPercent),
      }));
      const id = await vendorBills.record(
        { id: vendorId || undefined, name: vendorName.trim(), gstin: gstin.trim(), drugLicences: licences.trim(), address: address.trim(), phone: phone.trim() },
        { category, invoiceNumber: invoiceNumber.trim(), invoiceDate, ...totals, notes: notes.trim() || undefined, attachments: await uploadNewImages(photos, 'vendor-bills') }, payload);
      toast({ title: t('Saved'), description: category === 'Other' ? t('The bill was recorded.') : t('Stock was added, and new items were added to the list.') });
      router.push(`/vendor-bills/form?id=${id}`);
    } catch (e) {
      toast({ title: t('Could not save'), description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
      setSaving(false);
    }
  };

  // Photos added to a bill that is already saved.
  const addMorePhotos = async (files: File[]) => {
    if (!saved) return;
    try {
      const paths = await uploadNewImages(await compressImageFiles(files), 'vendor-bills');
      await vendorBills.addPhotos(saved.id, paths);
      setSaved(await vendorBills.get(saved.id));
      toast({ title: t('Photo added') });
    } catch (e) { toast({ title: t('Could not add the photo'), description: e instanceof Error ? e.message : undefined, variant: 'destructive' }); }
  };

  const remove = async () => {
    if (!saved || !window.confirm(t('Delete this vendor bill and take what it added out of stock?'))) return;
    try { await vendorBills.remove(saved.id); router.push('/vendor-bills'); }
    catch (e) { toast({ title: t('Could not delete'), description: e instanceof Error ? e.message : undefined, variant: 'destructive' }); }
  };

  if (loading) return <PageLoading />;

  // An invoice already recorded: read-only.
  if (saved) {
    const rows = saved.category === 'Pharmacy'
      ? (saved.batches ?? []).map(b => ({ id: b.id, name: b.productName, unit: '', hsn: b.hsnCode, pack: b.pack, mfr: b.manufacturer, batch: b.batchNo, expiry: formatExpiry(b.expiryDate), qty: b.quantity, free: b.freeQuantity, mrp: b.mrp, rate: b.purchaseRate, disc: b.discountPercent, gst: b.gstPercent, amount: b.lineAmount }))
      : (saved.items ?? []).map(b => ({ id: b.id, name: b.productName, unit: b.unit, hsn: b.hsnCode, pack: '', mfr: '', batch: b.batchNo, expiry: formatExpiry(b.expiryDate), qty: b.quantity, free: b.freeQuantity, mrp: null as number | null, rate: b.purchaseRate, disc: b.discountPercent, gst: b.gstPercent, amount: b.lineAmount }));
    return (
      <PageBody>
        <PageHeader icon={PackagePlus} back={{ href: '/vendor-bills', label: t('Vendor Bills') }} title={`${saved.vendorName} · ${saved.invoiceNumber}`}
          description={`${t(saved.category)} · ${saved.invoiceDate} · ${t(saved.paymentStatus)}${saved.paymentStatus === 'Paid' && saved.paidOn ? ` ${saved.paidOn}` : ''}${saved.vendorGstin ? ` · GSTIN ${saved.vendorGstin}` : ''}`}
          actions={<>
            {saved.paymentStatus === 'Unpaid' && <Button variant="outline" asChild><Link href={`/payments/form?vendorBill=${saved.id}`}>{t('Pay from Payments')}</Link></Button>}
            <Button variant="outline" onClick={remove}><Trash2 className="mr-2 h-4 w-4" />{t('Delete')}</Button>
          </>} />
        <Card><CardContent className="overflow-x-auto pt-6">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-muted-foreground">{['Product', 'Unit', 'HSN', 'Mfr', 'Batch', 'Expiry', 'Qty', 'Free', 'MRP', 'Rate', 'Disc %', 'GST %', 'Amount'].map(h => <th key={h} className="px-2 py-2 font-medium">{t(h)}</th>)}</tr></thead>
            <tbody>{rows.map(b => (
              <tr key={b.id} className="border-b"><td className="px-2 py-2">{b.name}</td><td className="px-2">{b.unit}</td><td className="px-2">{b.hsn}</td><td className="px-2">{b.mfr}</td><td className="px-2">{b.batch}</td>
                <td className="px-2">{b.expiry}</td><td className="px-2">{b.qty}</td><td className="px-2">{b.free || ''}</td><td className="px-2">{b.mrp ?? ''}</td><td className="px-2">{b.rate}</td>
                <td className="px-2">{b.disc || ''}</td><td className="px-2">{b.gst}</td><td className="px-2">{formatINR(b.amount)}</td></tr>))}</tbody>
          </table>
          <dl className="ml-auto mt-4 grid max-w-xs grid-cols-2 gap-1 text-sm">
            <dt>{t('Sub-total')}</dt><dd className="text-right">{formatINR(saved.subTotal)}</dd>
            <dt>{t('Discount')}</dt><dd className="text-right">−{formatINR(saved.discountAmount)}</dd>
            <dt>GST</dt><dd className="text-right">{formatINR(saved.gstAmount)}</dd>
            <dt>{t('Rounding')}</dt><dd className="text-right">{formatINR(saved.rounding)}</dd>
            <dt className="font-semibold">{t('Net payable')}</dt><dd className="text-right font-semibold">{formatINR(saved.totalAmount)}</dd>
          </dl>
        </CardContent></Card>
        <Card><CardHeader><CardTitle className="text-base">{t('Photos of the bill')}</CardTitle></CardHeader>
          <CardContent>
            {saved.attachments.length === 0 && <p className="mb-2 text-sm text-muted-foreground">{t('No photo of this bill was kept.')}</p>}
            <AttachmentList paths={saved.attachments} label={t('Bill photos')} size="max-h-64 max-w-[260px]" />
            <div className="mt-3"><ImageSourceButtons onFiles={addMorePhotos} /></div>
          </CardContent></Card>
      </PageBody>
    );
  }

  const sel = 'h-9 w-full rounded-md border bg-background px-2 text-sm';
  const thisKind = vendorList.filter(v => supplies(v, category));
  const otherKind = vendorList.filter(v => !supplies(v, category));
  const field = (l: Line, f: keyof Line, label: string, extra?: { placeholder?: string; decimal?: boolean; required?: boolean }) => (
    <div><Label className="text-xs">{t(label)}{extra?.required ? ' *' : ''}</Label>
      <Input className="h-9" inputMode={extra?.decimal ? 'decimal' : undefined} placeholder={extra?.placeholder} value={l[f] as string} onChange={e => setLine(l.key, { [f]: e.target.value })} /></div>);

  return (
    <PageBody>
      <PageHeader icon={PackagePlus} back={{ href: '/vendor-bills', label: t('Vendor Bills') }} title={t('Add Vendor Bill')} description={t('Type the invoice in, or scan a photo and check what was read. The vendor and items are added from the bill.')}
        actions={<AiScanButton label={t('Scan invoice')} scan={dataUrl => scanVendorInvoice({ dataUrl })} onResult={applyScan}
          onFile={file => { if (file.type.startsWith('image/')) compressImageFile(file).then(p => setPhotos(ph => [...ph, p])).catch(() => undefined); }} />} />
      <Card>
        <CardHeader><CardTitle className="text-base">{t('Invoice')}</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          <div className="md:col-span-3">
            <Label>{t('This bill is for')}</Label>
            <div className="mt-1 flex flex-wrap gap-2" role="radiogroup" aria-label={t('This bill is for')}>
              {VENDOR_CATEGORIES.map(c => (
                <Button key={c} type="button" role="radio" aria-checked={category === c} size="sm" variant={category === c ? 'default' : 'outline'} onClick={() => changeCategory(c)}>{t(c)}</Button>))}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{category === 'Pharmacy' ? t('Medicines: each line becomes a batch, and the pharmacy list is updated from it.') : category === 'Material' ? t('Hospital supplies: each line adds stock to the materials list.') : t('Anything else (services and so on): recorded for payment, with no stock.')}</p>
          </div>
          <div className="md:col-span-3">
            <Label>{t('Vendor')} *</Label>
            <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={vendorId} onChange={e => pickVendor(e.target.value)}>
              <option value="">{t('New vendor (added from this bill)')}</option>
              {thisKind.length > 0 && <optgroup label={`${t(category)} ${t('vendors')}`}>{thisKind.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</optgroup>}
              {otherKind.length > 0 && <optgroup label={t('Other vendors (will also be listed under this kind)')}>{otherKind.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</optgroup>}
            </select>
            {selectedVendor ? (
              <div className="mt-2 grid gap-1 rounded-md bg-muted/50 p-3 text-sm md:grid-cols-2">
                <p><span className="text-muted-foreground">GSTIN: </span>{selectedVendor.gstin || '—'}</p>
                <p><span className="text-muted-foreground">{t('Drug licence numbers')}: </span>{selectedVendor.drugLicenceNumbers || '—'}</p>
                {selectedVendor.address && <p className="md:col-span-2"><span className="text-muted-foreground">{t('Address')}: </span>{selectedVendor.address}</p>}
                <p className="md:col-span-2"><span className="text-muted-foreground">{t('Contacts')}: </span>{(selectedVendor.contacts?.length ? selectedVendor.contacts : [{ name: selectedVendor.contactPerson ?? '', phone: selectedVendor.phoneNumber }]).filter(c => c.name || c.phone).map(c => [c.name, c.role && `(${c.role})`, c.phone].filter(Boolean).join(' ')).join(' · ') || '—'}</p>
                <p className="md:col-span-2 text-xs text-muted-foreground">{t('Taken from the vendor page.')} <Link className="underline" href={`/vendors/form?id=${selectedVendor.id}`}>{t('Edit vendor')}</Link></p>
              </div>
            ) : (
              <div className="mt-2 grid gap-3 rounded-md border border-dashed p-3 md:grid-cols-2">
                <div><Label className="text-xs">{t('Vendor name')} *</Label><Input className="h-9" value={vendorName} onChange={e => setVendorName(e.target.value)} /></div>
                <div><Label className="text-xs">GSTIN</Label><Input className="h-9" value={gstin} onChange={e => setGstin(e.target.value)} /></div>
                {category === 'Pharmacy' && <div><Label className="text-xs">{t('Drug licence numbers')}</Label><Input className="h-9" value={licences} onChange={e => setLicences(e.target.value)} /></div>}
                <div><Label className="text-xs">{t('Phone')}</Label><Input className="h-9" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} /></div>
                <div className="md:col-span-2"><Label className="text-xs">{t('Address')}</Label><Input className="h-9" value={address} onChange={e => setAddress(e.target.value)} /></div>
                <p className="text-xs text-muted-foreground md:col-span-2">{t('If a vendor with this name or GSTIN already exists, it is used. Otherwise a new vendor is added, and its contact people can be filled in later on the Vendors page.')}</p>
              </div>)}
          </div>
          <div><Label>{t('Invoice no.')} *</Label><Input value={invoiceNumber} onChange={e => setInvoiceNumber(e.target.value)} /></div>
          <div><Label>{t('Invoice date')}</Label><Input type="date" value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)} /></div>
          <p className="text-sm text-muted-foreground md:col-span-2">{t('Paying the vendor is done in Payments (type: Vendor Bills), where the method of payment is recorded.')}</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">{category === 'Pharmacy' ? t('Medicines (each line is a batch)') : category === 'Material' ? t('Materials') : t('Items')}</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <div className="space-y-4">
            {lines.map((l, i) => (
              <div key={l.key} className="rounded-lg border p-4">
                <div className="mb-3 flex items-center justify-between"><p className="text-sm font-semibold">{t('Line')} {i + 1}</p>
                  <Button type="button" variant="ghost" size="icon" aria-label={t('Remove line')} disabled={lines.length === 1} onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))}><Trash2 className="h-4 w-4" /></Button></div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {category !== 'Other' && (
                    <div className="sm:col-span-2"><Label className="text-xs">{category === 'Pharmacy' ? t('Pharmacy item') : t('Material')}</Label>
                      <select className={sel} value={l.itemId} onChange={e => pickItem(l.key, e.target.value)}>
                        <option value="">{t('New item (added from this bill)')}</option>{items.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>)}
                  <div className={category === 'Other' ? 'sm:col-span-2 lg:col-span-4' : 'sm:col-span-2'}>{field(l, 'productName', category === 'Other' ? 'Description' : l.itemId ? 'Printed name' : 'Name', { required: !l.itemId })}</div>
                  {category !== 'Other' && <>{field(l, 'unit', 'Unit', { placeholder: category === 'Pharmacy' ? 'strip, bottle…' : 'box, each…' })}{field(l, 'hsnCode', 'HSN')}</>}
                  {category === 'Pharmacy' && <>{field(l, 'manufacturer', 'Manufacturer')}{field(l, 'pack', 'Pack')}</>}
                  {category !== 'Other' && field(l, 'mrp', 'MRP', { decimal: true })}
                  {category !== 'Other' && <>{field(l, 'batchNo', category === 'Pharmacy' ? 'Batch' : 'Batch (optional)', { required: category === 'Pharmacy' })}{field(l, 'expiry', category === 'Pharmacy' ? 'Expiry' : 'Expiry (optional)', { placeholder: '08/27', required: category === 'Pharmacy' })}</>}
                  {field(l, 'quantity', 'Qty', { decimal: true, required: true })}{category !== 'Other' && field(l, 'freeQuantity', 'Free', { decimal: true })}
                  {field(l, 'purchaseRate', 'Rate', { decimal: true })}{field(l, 'discountPercent', 'Disc %', { decimal: true })}{field(l, 'gstPercent', 'GST %', { decimal: true })}
                  <div><Label className="text-xs">{t('Amount')}</Label><p className="flex h-9 items-center text-sm font-medium">{formatINR(lineAmount({ quantity: n(l.quantity), purchaseRate: n(l.purchaseRate), discountPercent: n(l.discountPercent) }))}</p></div>
                </div>
              </div>))}
          </div>
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setLines(ls => [...ls, blankLine(Math.max(...ls.map(x => x.key)) + 1)])}><PlusCircle className="mr-2 h-4 w-4" />{t('Add line')}</Button>
          <p className="mt-2 text-xs text-muted-foreground">{category === 'Other' ? t('Nothing is added to stock for this kind of bill.') : t('The cost and the MRP printed here update the item. The selling price is worked out at billing, from the discount given. Quantities are in the item\'s own unit.')}</p>
        </CardContent>
        <CardFooter className="flex flex-col items-end gap-2">
          <div className="grid w-full max-w-xs grid-cols-2 items-center gap-1 text-sm">
            <span>{t('Sub-total')}</span><span className="text-right">{formatINR(totals.subTotal)}</span>
            <span>{t('Discount (₹, whole invoice)')}</span><Input className="h-8 text-right" inputMode="decimal" value={discount} onChange={e => setDiscount(e.target.value)} />
            <span>GST</span><span className="text-right">{formatINR(totals.gstAmount)}</span>
            <span>{t('Rounding')}</span><span className="text-right">{formatINR(totals.rounding)}</span>
            <span className="font-semibold">{t('Net payable')}</span><span className="text-right font-semibold">{formatINR(totals.totalAmount)}</span>
          </div>
          {printedTotal !== null && Math.abs(printedTotal - totals.totalAmount) >= 1 && (
            <p className="text-sm text-amber-600">{t('The invoice shows')} {formatINR(printedTotal)}, {t('but these lines add up to')} {formatINR(totals.totalAmount)}. {t('Check the quantities, rates and discount.')}</p>)}
        </CardFooter>
      </Card>
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Camera className="h-4 w-4" />{t('Photos of the bill')}</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          <p className="text-xs text-muted-foreground">{t('Take a picture of the bill (or choose one) to keep with this record. A bill read with Scan invoice is kept here automatically.')}</p>
          <ImageAttachments images={photos} onChange={setPhotos} itemLabel={t('Bill')} uploadedTitle={t('Photo added')} />
        </CardContent>
      </Card>
      <Card><CardContent className="pt-6"><Label>{t('Notes')}</Label><Textarea value={notes} onChange={e => setNotes(e.target.value)} /></CardContent>
        <CardFooter className="flex justify-between"><Button variant="outline" asChild><Link href="/vendor-bills">{t('Cancel')}</Link></Button>
          <Button onClick={save} disabled={saving}><Save className="mr-2 h-4 w-4" />{saving ? t('Saving…') : t('Save Vendor Bill')}</Button></CardFooter></Card>
    </PageBody>
  );
}
