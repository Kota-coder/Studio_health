"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { HeartPulse, Link2, Printer, Unlink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { camps as campsRepo, patients as patientsRepo, quickVisits as visitsRepo, type PatientMatch } from '@/lib/data';
import { formatDate, patientDisplayId } from '@/lib/format';
import { vitalFlags } from '@/lib/vitals';
import type { Patient } from '@/types/patient';
import type { Camp, QuickVisit } from '@/types/quickVisit';

const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();

// Patients who may be the person: name, ID, date of birth and mobile, with why they matched.
export function PatientMatchList({ matches, onPick, pickLabel }: { matches: PatientMatch[]; onPick: (m: PatientMatch) => void; pickLabel?: string }) {
  const t = useT();
  return (
    <ul className="grid gap-2">
      {matches.map(m => (
        <li key={m.id} className="flex items-center justify-between gap-3 rounded-md border p-2 text-sm">
          <div className="min-w-0">
            <p className="font-medium">{fullName(m)} <span className="text-xs text-muted-foreground">· ID {patientDisplayId(m.id)}</span></p>
            <p className="text-xs text-muted-foreground">{[m.gender, m.dateOfBirth && `${t('Born')} ${m.dateOfBirth}`, m.mobileNumber].filter(Boolean).join(' · ')}</p>
            <Badge variant="secondary" className="mt-1">{m.reason === 'mobile' ? t('Same mobile number') : t('Same name')}</Badge>
          </div>
          <Button type="button" size="sm" onClick={() => onPick(m)}><Link2 className="mr-1 h-4 w-4" /> {pickLabel ?? t('Link')}</Button>
        </li>
      ))}
    </ul>
  );
}

// Links a saved quick visit to a patient record (or removes the link), so the person's check-ups
// and their patient record are in one place.
export function LinkPatientDialog({ visit, onClose, onChanged }: { visit: QuickVisit | null; onClose: () => void; onChanged: (visit: QuickVisit) => void }) {
  const t = useT();
  const { toast } = useToast();
  const [matches, setMatches] = useState<PatientMatch[] | null>(null);
  const [term, setTerm] = useState('');
  const [busy, setBusy] = useState(false);

  const search = useCallback(async (name: string, mobile: string) => {
    setMatches(null);
    try { setMatches(await patientsRepo.findMatchesForPerson({ name, mobileNumber: mobile })); }
    catch { setMatches([]); toast({ title: t('Could not search patients'), variant: 'destructive' }); }
  }, [t, toast]);

  useEffect(() => {
    if (!visit) return;
    setTerm('');
    void search(visit.name, visit.mobileNumber ?? '');
  }, [visit, search]);

  if (!visit) return null;
  const set = async (convertedPatientId: number | null, patientAlreadyRegistered: boolean) => {
    setBusy(true);
    try {
      const saved = await visitsRepo.update(visit.id, { convertedPatientId, patientAlreadyRegistered });
      toast({ title: convertedPatientId ? t('Linked') : t('Link removed') });
      onChanged(saved);
      onClose();
    } catch (error) {
      toast({ title: t('Could not save'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally { setBusy(false); }
  };
  const searchBox = () => {
    const digits = term.replace(/\D/g, '');
    void (digits.length >= 7 ? search('', term) : search(term, ''));
  };

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('Link {name} to a patient', { name: visit.name })}</DialogTitle>
          <DialogDescription>{t('If this person is already registered, link this visit to their record so everything is in one place.')}</DialogDescription>
        </DialogHeader>
        {visit.convertedPatientId && (
          <div className="flex items-center justify-between gap-2 rounded-md bg-muted p-2 text-sm">
            <span>{t('Linked to patient ID {id}', { id: patientDisplayId(visit.convertedPatientId) })}</span>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => set(null, false)}><Unlink className="mr-1 h-4 w-4" /> {t('Remove link')}</Button>
          </div>
        )}
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); searchBox(); }}>
          <Input aria-label={t('Search by full name or mobile number')} placeholder={t('Search by full name or mobile number')} value={term} onChange={e => setTerm(e.target.value)} />
          <Button type="submit" variant="secondary" disabled={term.trim().length < 3}>{t('Search')}</Button>
        </form>
        {matches === null ? <p className="text-sm text-muted-foreground">{t('Loading...')}</p>
          : matches.length === 0 ? <p className="text-sm text-muted-foreground">{t('No matching patient found.')}</p>
          : <PatientMatchList matches={matches} onPick={m => set(m.id, true)} />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t('Close')}</Button>
          {!visit.convertedPatientId && <Button asChild><Link href={`/patients/new?quickVisitId=${visit.id}`}>{t('Register as a new patient')}</Link></Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// On the patient's page: every quick visit linked to them, and earlier unlinked visits that look
// like the same person (same mobile number or name) with a button to link each.
export function PatientQuickVisitsCard({ patient }: { patient: Pick<Patient, 'id' | 'firstName' | 'lastName' | 'mobileNumber'> }) {
  const t = useT();
  const { toast } = useToast();
  const [visits, setVisits] = useState<QuickVisit[] | null>(null);
  const [suggested, setSuggested] = useState<Array<QuickVisit & { reason: 'mobile' | 'name' }>>([]);
  const [camps, setCamps] = useState<Map<string, Camp>>(new Map());

  const load = useCallback(async () => {
    try {
      const [linked, maybe, campList] = await Promise.all([
        visitsRepo.forPatient(patient.id),
        visitsRepo.unlinkedMatches({ firstName: patient.firstName, lastName: patient.lastName, mobileNumber: patient.mobileNumber }),
        campsRepo.list(),
      ]);
      setVisits(linked); setSuggested(maybe); setCamps(new Map(campList.map(c => [c.id, c])));
    } catch { setVisits([]); }
  }, [patient.id, patient.firstName, patient.lastName, patient.mobileNumber]);
  useEffect(() => { void load(); }, [load]);

  const link = async (visit: QuickVisit) => {
    try {
      await visitsRepo.update(visit.id, { convertedPatientId: patient.id, patientAlreadyRegistered: true });
      toast({ title: t('Linked') });
      await load();
    } catch { toast({ title: t('Could not save'), variant: 'destructive' }); }
  };

  if (!visits || (visits.length === 0 && suggested.length === 0)) return null;
  const where = (v: QuickVisit) => (v.campId ? camps.get(v.campId)?.name ?? t('Camp') : t('Hospital'));

  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><HeartPulse className="h-4 w-4" /> {t('Quick visits')}</CardTitle></CardHeader>
      <CardContent className="grid gap-3">
        {visits.map(v => {
          const flags = vitalFlags(v);
          return (
            <div key={v.id} className="rounded-md border p-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium">{formatDate(v.visitDate)} · {where(v)}</p>
                <Button variant="ghost" size="icon" asChild aria-label={t('Print {name}', { name: v.name })}><Link href={`/quick-visits/print?id=${v.id}`}><Printer className="h-4 w-4" /></Link></Button>
              </div>
              <p>{[v.bpSystolic != null && v.bpDiastolic != null ? `BP ${v.bpSystolic}/${v.bpDiastolic}` : '', v.pulse != null ? `P ${v.pulse}` : '', v.spo2 != null ? `SpO₂ ${v.spo2}` : '', v.bloodSugar != null ? `${t('Sugar')} ${v.bloodSugar}` : ''].filter(Boolean).join(' · ') || '—'}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                {flags.map(fl => <Badge key={fl.label} variant={fl.severity === 'urgent' ? 'destructive' : 'secondary'}>{t(fl.label)}</Badge>)}
                {v.ecgResult !== 'Not done' && <Badge variant={v.ecgResult === 'Normal' ? 'outline' : 'destructive'}>ECG {t(v.ecgResult)}</Badge>}
              </div>
              {v.tests.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{v.tests.map(x => x.name).join(', ')}</p>}
              {v.advice && <p className="mt-1 text-xs">{v.advice}</p>}
            </div>
          );
        })}
        {suggested.length > 0 && (
          <div className="grid gap-2">
            <p className="text-sm font-medium">{t('Earlier visits that may be this person')}</p>
            {suggested.map(v => (
              <div key={v.id} className="flex items-center justify-between gap-3 rounded-md border border-dashed p-2 text-sm">
                <div className="min-w-0">
                  <p>{v.name} · {formatDate(v.visitDate)} · {where(v)}</p>
                  <Badge variant="secondary">{v.reason === 'mobile' ? t('Same mobile number') : t('Same name')}</Badge>
                </div>
                <Button size="sm" onClick={() => link(v)}><Link2 className="mr-1 h-4 w-4" /> {t('Link')}</Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
