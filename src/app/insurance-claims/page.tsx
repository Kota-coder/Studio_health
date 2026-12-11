"use client";

import { useEffect, useMemo, useState } from 'react';
import Link from '@/components/app-link';
import { Download, Edit3, ShieldPlus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { ImageAttachments } from '@/components/registration/image-attachments';
import { useT } from '@/components/language-provider';
import { useStaff } from '@/context/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { insuranceClaims as claimsRepo, patients as patientsRepo, type InsuredBill } from '@/lib/data';
import { downloadCsv, csvFilename } from '@/lib/csv';
import { formatDate, formatINR, patientDisplayId } from '@/lib/format';
import { uploadNewImages } from '@/lib/storage';
import { CLAIM_STATUSES, INSURANCE_SCHEMES, isOpenClaim, type ClaimStatus, type InsuranceClaim } from '@/types/insurance';

const STATUS_STYLE: Record<ClaimStatus, string> = {
  Preparing: 'bg-muted text-foreground',
  Submitted: 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200',
  Query: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  Approved: 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200',
  Settled: 'bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200',
  Rejected: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200',
};

const asNumber = (value: string) => (value.trim() === '' ? null : Number(value));

// Claims to insurers and schemes such as Aarogyasri: what was claimed, where each claim stands,
// and what came back. A bill with an insurer share is Paid only once its claim is Settled.
// Access and the feature switch are checked by PageGuard (src/config/navigation.ts).
export default function InsuranceClaimsPage() {
  const t = useT();
  const { toast } = useToast();
  const staff = useStaff();
  const [claims, setClaims] = useState<InsuranceClaim[] | null>(null);
  const [bills, setBills] = useState<InsuredBill[]>([]);
  const [names, setNames] = useState<Record<number, string>>({});
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('All');
  const [scheme, setScheme] = useState('All');
  const [editing, setEditing] = useState<InsuranceClaim | null>(null);
  const [form, setForm] = useState({ status: 'Preparing' as ClaimStatus, claimNumber: '', insurerName: '', submittedOn: '', approvedAmount: '', receivedAmount: '', receivedOn: '', paymentReference: '', notes: '' });
  const [documents, setDocuments] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const [c, b] = await Promise.all([claimsRepo.list(), claimsRepo.insuredBills()]);
      setClaims(c);
      setBills(b);
      const ids = [...new Set(c.map(x => x.patientId))];
      if (ids.length) {
        const people = await patientsRepo.listNames(ids);
        setNames(Object.fromEntries(people.map(p => [p.id, `${p.firstName} ${p.lastName}`])));
      }
    } catch {
      toast({ title: t('Error'), description: t('Could not load the claims.'), variant: 'destructive' });
      setClaims([]);
    }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const billsByClaim = useMemo(() => {
    const map = new Map<string, InsuredBill[]>();
    for (const b of bills) if (b.insuranceClaimId) map.set(b.insuranceClaimId, [...(map.get(b.insuranceClaimId) ?? []), b]);
    return map;
  }, [bills]);
  const claimed = (id: string) => (billsByClaim.get(id) ?? []).filter(b => b.paymentStatus !== 'Cancelled').reduce((sum, b) => sum + b.insurerAmount, 0);
  const nameOf = (c: InsuranceClaim) => names[c.patientId] ?? billsByClaim.get(c.id)?.[0]?.patientName ?? `#${c.patientId}`;

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (claims ?? []).filter(c => (status === 'All' || c.status === status) && (scheme === 'All' || c.scheme === scheme)
      && (!q || [nameOf(c), c.claimNumber, c.insurerName, c.id, c.paymentReference].some(v => v?.toLowerCase().includes(q))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claims, status, scheme, search, names, billsByClaim]);

  // Money waiting for: the insurer share of every live bill whose claim is not yet settled.
  const owed = bills.filter(b => !b.insurerReceived && b.paymentStatus !== 'Cancelled').reduce((sum, b) => sum + b.insurerAmount, 0);
  const openCount = (claims ?? []).filter(c => isOpenClaim(c.status)).length;
  const received = (claims ?? []).reduce((sum, c) => sum + c.receivedAmount, 0);
  const rejected = (claims ?? []).filter(c => c.status === 'Rejected').length;

  const open = (claim: InsuranceClaim) => {
    setForm({
      status: claim.status, claimNumber: claim.claimNumber ?? '', insurerName: claim.insurerName ?? '', submittedOn: claim.submittedOn ?? '',
      approvedAmount: claim.approvedAmount != null ? String(claim.approvedAmount) : '', receivedAmount: claim.receivedAmount ? String(claim.receivedAmount) : '',
      receivedOn: claim.receivedOn ?? '', paymentReference: claim.paymentReference ?? '', notes: claim.notes ?? '',
    });
    setDocuments(claim.documents ?? []);
    setEditing(claim);
  };

  const save = async () => {
    if (!editing) return;
    const approved = asNumber(form.approvedAmount);
    const got = asNumber(form.receivedAmount) ?? 0;
    const fail = (description: string) => toast({ title: t('Check the claim'), description, variant: 'destructive' });
    if ((approved != null && !(approved >= 0)) || !(got >= 0)) return fail(t('Amounts must be 0 or more.'));
    if (form.status === 'Settled' && !(got > 0)) return fail(t('Enter the amount the insurer paid before marking the claim Settled.'));
    // A claim that has left the hospital was sent on some day; fill today in rather than block.
    const submittedOn = form.submittedOn || (form.status === 'Preparing' || form.status === 'Rejected' ? '' : new Date().toISOString().slice(0, 10));
    setSaving(true);
    try {
      await claimsRepo.update(editing.id, {
        status: form.status, claimNumber: form.claimNumber.trim(), insurerName: form.insurerName.trim(),
        submittedOn: submittedOn || null, approvedAmount: approved, receivedAmount: got,
        receivedOn: form.receivedOn || null, paymentReference: form.paymentReference.trim(), notes: form.notes.trim(),
        documents: await uploadNewImages(documents, `patients/${editing.patientId}/claims`),
      });
      toast({ title: t('Saved'), description: form.status === 'Settled' ? t('The insurer\'s share of the bills is now received.') : undefined });
      setEditing(null);
      await load();
    } catch (error) {
      toast({ title: t('Could not save the claim'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  const remove = async (claim: InsuranceClaim) => {
    if (!window.confirm(t('Delete this empty claim?'))) return;
    try { await claimsRepo.remove(claim.id); setEditing(null); await load(); }
    catch (error) { toast({ title: t('Could not delete the claim'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }); }
  };

  const exportCsv = () => downloadCsv([
    ['Claim', 'Claim number', 'Patient', 'Scheme', 'Insurer / TPA', 'Status', 'Submitted on', 'Claimed (insurer share of bills)', 'Approved', 'Received', 'Received on', 'Payment reference', 'Bills', 'Notes'],
    ...shown.map(c => [c.id, c.claimNumber ?? '', nameOf(c), c.scheme, c.insurerName ?? '', c.status, c.submittedOn ?? '', claimed(c.id), c.approvedAmount ?? '', c.receivedAmount,
      c.receivedOn ?? '', c.paymentReference ?? '', (billsByClaim.get(c.id) ?? []).map(b => b.billingCode || b.id).join(' '), c.notes ?? '']),
  ], csvFilename('insurance_claims'));

  if (!claims) return <PageLoading />;
  const editingBills = editing ? billsByClaim.get(editing.id) ?? [] : [];
  const editingClaimed = editing ? claimed(editing.id) : 0;
  const canDelete = editing && editingBills.length === 0 && ['Super Admin', 'Admin'].includes(staff.role);
  const SELECT_NAME = 'mt-1';

  return (
    <PageBody>
      <PageHeader icon={ShieldPlus} title={t('Insurance Claims')}
        description={t('Claims to insurers and schemes such as Aarogyasri. A bill is Paid once the patient has paid their share and the insurer has paid the claim.')}
        actions={<Button variant="outline" onClick={exportCsv} disabled={shown.length === 0}><Download className="mr-2 h-4 w-4" /> {t('Export CSV')}</Button>} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: t('Waiting from insurers'), value: formatINR(owed), hint: t('insurer share of unsettled bills') },
          { label: t('Open claims'), value: String(openCount), hint: t('not yet settled or rejected') },
          { label: t('Received so far'), value: formatINR(received), hint: t('from settled claims') },
          { label: t('Rejected'), value: String(rejected), hint: t('need a decision') },
        ].map(tile => (
          <Card key={tile.label}><CardContent className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">{tile.label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{tile.value}</p>
            <p className="text-xs text-muted-foreground">{tile.hint}</p>
          </CardContent></Card>
        ))}
      </div>

      <Card>
        <CardContent className="grid gap-3 pt-6 sm:grid-cols-3">
          <div>
            <Label htmlFor="claimSearch">{t('Search')}</Label>
            <Input id="claimSearch" className={SELECT_NAME} value={search} onChange={e => setSearch(e.target.value)} placeholder={t('Patient, claim number, insurer')} />
          </div>
          <div>
            <Label htmlFor="claimStatus">{t('Status')}</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger id="claimStatus" className={SELECT_NAME}><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="All">{t('All')}</SelectItem>{CLAIM_STATUSES.map(s => <SelectItem key={s} value={s}>{t(s)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="claimScheme">{t('Scheme')}</Label>
            <Select value={scheme} onValueChange={setScheme}>
              <SelectTrigger id="claimScheme" className={SELECT_NAME}><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="All">{t('All')}</SelectItem>{INSURANCE_SCHEMES.filter(s => s !== 'None').map(s => <SelectItem key={s} value={s}>{t(s)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          {shown.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {claims.length === 0 ? t('No claims yet. On a bill for an insured patient, enter what the insurer pays and a claim is started.') : t('No claims match.')}
            </p>
          ) : (
            <ul className="grid gap-3">
              {shown.map(claim => {
                const total = claimed(claim.id);
                const count = (billsByClaim.get(claim.id) ?? []).length;
                return (
                  <li key={claim.id} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <p className="font-medium">
                        <Link href={`/patients/${patientDisplayId(claim.patientId)}`} className="hover:underline">{nameOf(claim)}</Link>{' '}
                        <Badge className={STATUS_STYLE[claim.status]}>{t(claim.status)}</Badge>
                      </p>
                      <p className="break-words text-sm text-muted-foreground">
                        {[t(claim.scheme), claim.insurerName, claim.claimNumber && `${t('Claim')} ${claim.claimNumber}`, claim.submittedOn && `${t('sent')} ${formatDate(claim.submittedOn)}`].filter(Boolean).join(' · ')}
                      </p>
                      <p className="text-sm">
                        {t('Claimed')}: <strong>{formatINR(total)}</strong> · {t('Received')}: <strong>{formatINR(claim.receivedAmount)}</strong> · {count} {count === 1 ? t('bill') : t('bills')}
                      </p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => open(claim)} aria-label={t('Open claim for {name}', { name: nameOf(claim) })}>
                      <Edit3 className="mr-1 h-4 w-4" /> {t('Update')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!editing} onOpenChange={o => { if (!o) setEditing(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? nameOf(editing) : ''} · {editing ? t(editing.scheme) : ''}</DialogTitle>
            <DialogDescription>
              {t('Claimed')}: {formatINR(editingClaimed)}{editingBills.length > 0 ? ` · ${editingBills.map(b => b.billingCode || b.id).join(', ')}` : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="cStatus">{t('Status')}</Label>
                <Select value={form.status} onValueChange={v => setForm(f => ({ ...f, status: v as ClaimStatus }))}>
                  <SelectTrigger id="cStatus" className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectContent>{CLAIM_STATUSES.map(s => <SelectItem key={s} value={s}>{t(s)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="cNumber">{t('Claim number')}</Label>
                <Input id="cNumber" className="mt-1" value={form.claimNumber} onChange={e => setForm(f => ({ ...f, claimNumber: e.target.value }))} />
              </div>
              <div>
                <Label htmlFor="cInsurer">{t('Insurer or TPA')}</Label>
                <Input id="cInsurer" className="mt-1" value={form.insurerName} onChange={e => setForm(f => ({ ...f, insurerName: e.target.value }))} />
              </div>
              <div>
                <Label htmlFor="cSent">{t('Sent on')}</Label>
                <Input id="cSent" type="date" className="mt-1" value={form.submittedOn} onChange={e => setForm(f => ({ ...f, submittedOn: e.target.value }))} />
              </div>
              <div>
                <Label htmlFor="cApproved">{t('Approved amount (₹)')}</Label>
                <Input id="cApproved" type="number" inputMode="decimal" min={0} className="mt-1" value={form.approvedAmount} onChange={e => setForm(f => ({ ...f, approvedAmount: e.target.value }))} />
              </div>
              <div>
                <Label htmlFor="cReceived">{t('Received (₹)')}</Label>
                <Input id="cReceived" type="number" inputMode="decimal" min={0} className="mt-1" value={form.receivedAmount} onChange={e => setForm(f => ({ ...f, receivedAmount: e.target.value }))} />
              </div>
              <div>
                <Label htmlFor="cReceivedOn">{t('Received on')}</Label>
                <Input id="cReceivedOn" type="date" className="mt-1" value={form.receivedOn} onChange={e => setForm(f => ({ ...f, receivedOn: e.target.value }))} />
              </div>
              <div>
                <Label htmlFor="cRef">{t('Payment reference')}</Label>
                <Input id="cRef" className="mt-1" value={form.paymentReference} onChange={e => setForm(f => ({ ...f, paymentReference: e.target.value }))} placeholder={t('UTR, cheque or transfer number')} />
              </div>
            </div>
            {form.status === 'Settled' && asNumber(form.receivedAmount) != null && Number(form.receivedAmount) < editingClaimed && (
              <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
                {t('The insurer paid {short} less than claimed. The bills are still marked Paid; note the reason below.', { short: formatINR(editingClaimed - Number(form.receivedAmount)) })}
              </p>
            )}
            <div>
              <Label htmlFor="cNotes">{t('Notes (queries, reasons for rejection)')}</Label>
              <Textarea id="cNotes" className="mt-1" rows={3} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
            </div>
            <div>
              <Label>{t('Documents (claim papers, approval letters)')}</Label>
              <div className="mt-1"><ImageAttachments images={documents} onChange={setDocuments} itemLabel="Claim document" uploadedTitle="Claim documents added" /></div>
            </div>
            {editingBills.length > 0 && (
              <div>
                <p className="text-sm font-medium">{t('Bills in this claim')}</p>
                <ul className="mt-1 divide-y rounded-md border text-sm">
                  {editingBills.map(b => (
                    <li key={b.id} className="flex items-center justify-between gap-2 p-2">
                      <Link href={`/billing/form?billId=${b.id}`} className="font-mono hover:underline">{b.billingCode || b.id}</Link>
                      <span className="text-muted-foreground">{formatDate(b.billDate)}</span>
                      <span className="tabular-nums">{formatINR(b.insurerAmount)} {t('of')} {formatINR(b.totalAmount)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            {canDelete ? <Button variant="ghost" className="text-destructive" onClick={() => editing && remove(editing)}><Trash2 className="mr-1 h-4 w-4" /> {t('Delete')}</Button> : <span />}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setEditing(null)}>{t('Cancel')}</Button>
              <Button onClick={save} disabled={saving}>{saving ? t('Saving...') : t('Save')}</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageBody>
  );
}
