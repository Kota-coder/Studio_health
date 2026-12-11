"use client";

import { useEffect, useMemo, useState } from 'react';
import Link from '@/components/app-link';
import { useRouter, useSearchParams } from 'next/navigation';
import { PackagePlus, PlusCircle, Save, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { AiScanButton } from '@/components/ai/ai-scan-button';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { scanVendorInvoice, type ScannedInvoice } from '@/ai/actions';
import { medications as medicationsRepo, vendorBills, vendors as vendorsRepo } from '@/lib/data';
import { formatExpiry, invoiceTotals, lineAmount, localDate, parseExpiry } from '@/lib/batches';
import { formatINR } from '@/lib/format';
import type { Medication } from '@/types/medication';
import type { Vendor } from '@/types/vendor';
import type { PurchaseInvoice } from '@/types/vendorBill';

interface Line {
  key: number; medicationId: string; productName: string; hsnCode: string; pack: string; manufacturer: string; batchNo: string;
  expiry: string; quantity: string; freeQuantity: string; mrp: string; purchaseRate: string; discountPercent: string; gstPercent: string;
}
const blankLine = (key: number): Line => ({ key, medicationId: '', productName: '', hsnCode: '', pack: '', manufacturer: '', batchNo: '', expiry: '', quantity: '', freeQuantity: '', mrp: '', purchaseRate: '', discountPercent: '', gstPercent: '' });
// A typed number: "1,250.50" is fine; anything else that is not a number is NaN (checked before saving).
const parse = (v: string) => (v.trim() === '' ? 0 : Number(v.replace(/[,\s₹]/g, '')));
const n = (v: string) => { const x = parse(v); return Number.isFinite(x) ? x : 0; };
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

// Best guess at which pharmacy item an invoice line is: the name contains the other, else most shared words.
function matchMedicine(name: string, meds: Medication[]): string {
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

  const [meds, setMeds] = useState<Medication[]>([]);
  const [vendorList, setVendorList] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<PurchaseInvoice | null>(null);

  const [vendorName, setVendorName] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [gstin, setGstin] = useState('');
  const [licences, setLicences] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(localDate());
  const [billType, setBillType] = useState<'Cash' | 'Credit'>('Credit');
  const [paid, setPaid] = useState(false);
  const [discount, setDiscount] = useState('');
  const [printedTotal, setPrintedTotal] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([blankLine(1)]);

  useEffect(() => {
    Promise.all([medicationsRepo.list(), vendorsRepo.list(), viewId ? vendorBills.get(viewId) : Promise.resolve(null)])
      .then(([m, v, inv]) => {
        setMeds(m); setVendorList(v);
        if (inv) setSaved(inv); else if (viewId) { toast({ title: t('Vendor bill not found'), variant: 'destructive' }); router.replace('/vendor-bills'); }
      })
      .catch(() => toast({ title: t('Error'), description: t('Could not load the page.'), variant: 'destructive' }))
      .finally(() => setLoading(false));
  }, [viewId, toast, t, router]);

  const totals = useMemo(() => invoiceTotals(lines.map(l => ({ quantity: n(l.quantity), purchaseRate: n(l.purchaseRate), discountPercent: n(l.discountPercent), gstPercent: n(l.gstPercent) })), n(discount)), [lines, discount]);
  const selectedVendor = vendorList.find(v => v.id === vendorId);
  const pickVendor = (id: string) => {
    const v = vendorList.find(x => x.id === id);
    setVendorId(id); setVendorName(v?.name ?? ''); setGstin(v?.gstin ?? ''); setLicences(v?.drugLicenceNumbers ?? '');
  };
  const setLine = (key: number, patch: Partial<Line>) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)));

  const applyScan = (scan: ScannedInvoice) => {
    const vendor = vendorList.find(v => norm(v.name) === norm(scan.vendorName)) ?? vendorList.find(v => scan.vendorName && (norm(v.name).includes(norm(scan.vendorName)) || norm(scan.vendorName).includes(norm(v.name))));
    setVendorName(vendor?.name ?? scan.vendorName); setVendorId(vendor?.id ?? '');
    setGstin(scan.vendorGstin || vendor?.gstin || ''); setLicences(scan.vendorDrugLicences || vendor?.drugLicenceNumbers || '');
    if (scan.invoiceNumber) setInvoiceNumber(scan.invoiceNumber);
    if (scan.invoiceDate) setInvoiceDate(scan.invoiceDate);
    if (scan.billType) setBillType(scan.billType);
    setDiscount(scan.discountAmount ? String(scan.discountAmount) : ''); setPrintedTotal(scan.totalAmount);
    setLines(scan.lines.map((l, i) => ({
      key: i + 1, medicationId: matchMedicine(l.productName, meds), productName: l.productName, hsnCode: l.hsnCode, pack: l.pack, manufacturer: l.manufacturer, batchNo: l.batchNo,
      expiry: parseExpiry(l.expiry) ? formatExpiry(parseExpiry(l.expiry)) : l.expiry, quantity: String(l.quantity || ''), freeQuantity: l.freeQuantity ? String(l.freeQuantity) : '',
      mrp: l.mrp ? String(l.mrp) : '', purchaseRate: l.purchaseRate ? String(l.purchaseRate) : '', discountPercent: l.discountPercent ? String(l.discountPercent) : '', gstPercent: l.gstPercent ? String(l.gstPercent) : '',
    })));
    toast({ title: t('Invoice read'), description: t('Check every line, and match each to a pharmacy item, before saving.') });
  };

  const save = async () => {
    const problems: string[] = [];
    if (!vendorName.trim()) problems.push(t('Vendor name is required.'));
    if (!invoiceNumber.trim()) problems.push(t('Invoice number is required.'));
    lines.forEach((l, i) => {
      const label = `${t('Line')} ${i + 1}`;
      if (!l.medicationId) problems.push(`${label}: ${t('choose the pharmacy item.')}`);
      if (!l.batchNo.trim()) problems.push(`${label}: ${t('batch number is required.')}`);
      if (!parseExpiry(l.expiry)) problems.push(`${label}: ${t('expiry should look like 08/27.')}`);
      if (n(l.quantity) <= 0) problems.push(`${label}: ${t('quantity is required.')}`);
      if ((['quantity', 'freeQuantity', 'mrp', 'purchaseRate', 'discountPercent', 'gstPercent'] as const).some(f => !Number.isFinite(parse(l[f]))))
        problems.push(`${label}: ${t('a number is not valid.')}`);
      else if (n(l.purchaseRate) <= 0 && n(l.freeQuantity) < n(l.quantity)) problems.push(`${label}: ${t('rate is required.')}`);
    });
    if (problems.length) { toast({ title: t('Check the form'), description: problems.slice(0, 4).join(' '), variant: 'destructive' }); return; }
    setSaving(true);
    try {
      const inv = await vendorBills.create({
        vendorId: vendorId || undefined, vendorName: vendorName.trim(), vendorGstin: gstin.trim(), vendorDrugLicences: licences.trim(),
        invoiceNumber: invoiceNumber.trim(), invoiceDate, billType, paymentStatus: paid ? 'Paid' : 'Unpaid', paidOn: paid ? invoiceDate : undefined,
        ...totals, notes: notes.trim() || undefined, attachments: [],
      }, lines.map(l => ({
        medicationId: l.medicationId, productName: l.productName.trim() || meds.find(m => m.id === l.medicationId)?.name || '', hsnCode: l.hsnCode.trim(), manufacturer: l.manufacturer.trim(), pack: l.pack.trim(),
        batchNo: l.batchNo.trim(), expiryDate: parseExpiry(l.expiry)!, mrp: n(l.mrp) || null, quantity: n(l.quantity), freeQuantity: n(l.freeQuantity),
        purchaseRate: n(l.purchaseRate), discountPercent: n(l.discountPercent), gstPercent: n(l.gstPercent),
      })));
      toast({ title: t('Saved'), description: t('Stock was added for each batch.') });
      router.push(`/vendor-bills/form?id=${inv.id}`);
    } catch (e) {
      toast({ title: t('Could not save'), description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!saved || !window.confirm(t('Delete this vendor bill and take its batches out of stock?'))) return;
    try { await vendorBills.remove(saved.id); router.push('/vendor-bills'); }
    catch (e) { toast({ title: t('Could not delete'), description: e instanceof Error ? e.message : undefined, variant: 'destructive' }); }
  };

  if (loading) return <PageLoading />;

  // An invoice already recorded: read-only.
  if (saved) return (
    <PageBody>
      <PageHeader icon={PackagePlus} back={{ href: '/vendor-bills', label: t('Vendor Bills') }} title={`${saved.vendorName} · ${saved.invoiceNumber}`}
        description={`${saved.invoiceDate} · ${t(saved.billType)} · ${t(saved.paymentStatus)}${saved.vendorGstin ? ` · GSTIN ${saved.vendorGstin}` : ''}`}
        actions={<>
          {saved.paymentStatus === 'Unpaid' && <Button variant="outline" onClick={async () => { try { await vendorBills.markPaid(saved.id, localDate()); setSaved(await vendorBills.get(saved.id)); } catch (e) { toast({ title: t('Could not update'), description: e instanceof Error ? e.message : undefined, variant: 'destructive' }); } }}>{t('Mark paid')}</Button>}
          <Button variant="outline" onClick={remove}><Trash2 className="mr-2 h-4 w-4" />{t('Delete')}</Button>
        </>} />
      <Card><CardContent className="overflow-x-auto pt-6">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-muted-foreground">{['Product', 'HSN', 'Pack', 'Mfr', 'Batch', 'Expiry', 'Qty', 'Free', 'MRP', 'Rate', 'Disc %', 'GST %', 'Amount'].map(h => <th key={h} className="px-2 py-2 font-medium">{t(h)}</th>)}</tr></thead>
          <tbody>{(saved.batches ?? []).map(b => (
            <tr key={b.id} className="border-b"><td className="px-2 py-2">{b.productName}</td><td className="px-2">{b.hsnCode}</td><td className="px-2">{b.pack}</td><td className="px-2">{b.manufacturer}</td><td className="px-2">{b.batchNo}</td>
              <td className="px-2">{formatExpiry(b.expiryDate)}</td><td className="px-2">{b.quantity}</td><td className="px-2">{b.freeQuantity || ''}</td><td className="px-2">{b.mrp ?? ''}</td><td className="px-2">{b.purchaseRate}</td>
              <td className="px-2">{b.discountPercent || ''}</td><td className="px-2">{b.gstPercent}</td><td className="px-2">{formatINR(b.lineAmount)}</td></tr>))}</tbody>
        </table>
        <dl className="ml-auto mt-4 grid max-w-xs grid-cols-2 gap-1 text-sm">
          <dt>{t('Sub-total')}</dt><dd className="text-right">{formatINR(saved.subTotal)}</dd>
          <dt>{t('Discount')}</dt><dd className="text-right">−{formatINR(saved.discountAmount)}</dd>
          <dt>GST</dt><dd className="text-right">{formatINR(saved.gstAmount)}</dd>
          <dt>{t('Rounding')}</dt><dd className="text-right">{formatINR(saved.rounding)}</dd>
          <dt className="font-semibold">{t('Net payable')}</dt><dd className="text-right font-semibold">{formatINR(saved.totalAmount)}</dd>
        </dl>
      </CardContent></Card>
    </PageBody>
  );

  return (
    <PageBody>
      <PageHeader icon={PackagePlus} back={{ href: '/vendor-bills', label: t('Vendor Bills') }} title={t('Add Vendor Bill')} description={t('Type the invoice in, or scan a photo and check what was read.')}
        actions={<AiScanButton label={t('Scan invoice')} scan={dataUrl => scanVendorInvoice({ dataUrl })} onResult={applyScan} />} />
      <Card>
        <CardHeader><CardTitle className="text-base">{t('Invoice')}</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          <div className="md:col-span-3">
            <Label>{t('Vendor')} *</Label>
            <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={vendorId} onChange={e => pickVendor(e.target.value)}>
              <option value="">{vendorName && !vendorId ? `${vendorName} (${t('not in Vendors')})` : t('Choose a vendor…')}</option>
              {vendorList.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
            {vendorName && !vendorId && <p className="mt-1 text-xs text-amber-600">{t('This vendor is not in your Vendors list yet.')} <Link className="underline" href="/vendors/form">{t('Add Vendor')}</Link></p>}
            {selectedVendor && (
              <div className="mt-2 grid gap-1 rounded-md bg-muted/50 p-3 text-sm md:grid-cols-2">
                <p><span className="text-muted-foreground">GSTIN: </span>{selectedVendor.gstin || '—'}</p>
                <p><span className="text-muted-foreground">{t('Drug licence numbers')}: </span>{selectedVendor.drugLicenceNumbers || '—'}</p>
                {selectedVendor.address && <p className="md:col-span-2"><span className="text-muted-foreground">{t('Address')}: </span>{selectedVendor.address}</p>}
                <p className="md:col-span-2"><span className="text-muted-foreground">{t('Contacts')}: </span>{(selectedVendor.contacts?.length ? selectedVendor.contacts : [{ name: selectedVendor.contactPerson ?? '', phone: selectedVendor.phoneNumber }]).filter(c => c.name || c.phone).map(c => [c.name, c.role && `(${c.role})`, c.phone].filter(Boolean).join(' ')).join(' · ') || '—'}</p>
                <p className="md:col-span-2 text-xs text-muted-foreground">{t('Taken from the vendor page.')} <Link className="underline" href={`/vendors/form?id=${selectedVendor.id}`}>{t('Edit vendor')}</Link></p>
              </div>)}
          </div>
          <div><Label>{t('Invoice no.')} *</Label><Input value={invoiceNumber} onChange={e => setInvoiceNumber(e.target.value)} /></div>
          <div><Label>{t('Invoice date')}</Label><Input type="date" value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)} /></div>
          <div><Label>{t('Type')}</Label>
            <select className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={billType} onChange={e => setBillType(e.target.value as 'Cash' | 'Credit')}><option value="Cash">{t('Cash')}</option><option value="Credit">{t('Credit')}</option></select></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={paid} onChange={e => setPaid(e.target.checked)} /> {t('Already paid to the vendor')}</label>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">{t('Medicines (each line is a batch)')}</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <div className="space-y-4">
            {lines.map((l, i) => {
              const field = (f: keyof Line, label: string, extra?: { placeholder?: string; decimal?: boolean; required?: boolean }) => (
                <div><Label className="text-xs">{t(label)}{extra?.required ? ' *' : ''}</Label>
                  <Input className="h-9" inputMode={extra?.decimal ? 'decimal' : undefined} placeholder={extra?.placeholder} value={l[f] as string} onChange={e => setLine(l.key, { [f]: e.target.value })} /></div>);
              return (
                <div key={l.key} className="rounded-lg border p-4">
                  <div className="mb-3 flex items-center justify-between"><p className="text-sm font-semibold">{t('Line')} {i + 1}</p>
                    <Button type="button" variant="ghost" size="icon" aria-label={t('Remove line')} disabled={lines.length === 1} onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))}><Trash2 className="h-4 w-4" /></Button></div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="sm:col-span-2"><Label className="text-xs">{t('Pharmacy item')} *</Label>
                      <select className="h-9 w-full rounded-md border bg-background px-2 text-sm" value={l.medicationId} onChange={e => setLine(l.key, { medicationId: e.target.value })}>
                        <option value="">{t('Choose…')}</option>{meds.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
                    <div className="sm:col-span-2">{field('productName', 'Printed name')}</div>
                    {field('manufacturer', 'Manufacturer')}{field('hsnCode', 'HSN')}{field('pack', 'Pack')}{field('mrp', 'MRP', { decimal: true })}
                    {field('batchNo', 'Batch', { required: true })}{field('expiry', 'Expiry', { placeholder: '08/27', required: true })}
                    {field('quantity', 'Qty', { decimal: true, required: true })}{field('freeQuantity', 'Free', { decimal: true })}
                    {field('purchaseRate', 'Rate', { decimal: true })}{field('discountPercent', 'Disc %', { decimal: true })}{field('gstPercent', 'GST %', { decimal: true })}
                    <div><Label className="text-xs">{t('Amount')}</Label><p className="flex h-9 items-center text-sm font-medium">{formatINR(lineAmount({ quantity: n(l.quantity), purchaseRate: n(l.purchaseRate), discountPercent: n(l.discountPercent) }))}</p></div>
                  </div>
                </div>);
            })}
          </div>
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setLines(ls => [...ls, blankLine(Math.max(...ls.map(x => x.key)) + 1)])}><PlusCircle className="mr-2 h-4 w-4" />{t('Add line')}</Button>
          <p className="mt-2 text-xs text-muted-foreground">{t('Quantities are in the pharmacy item\'s own unit (the unit its price is for).')}</p>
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
      <Card><CardContent className="pt-6"><Label>{t('Notes')}</Label><Textarea value={notes} onChange={e => setNotes(e.target.value)} /></CardContent>
        <CardFooter className="flex justify-between"><Button variant="outline" asChild><Link href="/vendor-bills">{t('Cancel')}</Link></Button>
          <Button onClick={save} disabled={saving}><Save className="mr-2 h-4 w-4" />{saving ? t('Saving…') : t('Save Vendor Bill')}</Button></CardFooter></Card>
    </PageBody>
  );
}
