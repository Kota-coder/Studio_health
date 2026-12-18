"use client";

import Link from '@/components/app-link';
import { UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useT } from '@/components/language-provider';
import { patientDisplayId } from '@/lib/format';
import type { PatientMatch } from '@/lib/data';

// How the person was matched: the mobile number first, then the ID card or the name.
export type MatchBasis = 'id' | 'name' | 'phone' | 'details';
export type ExistingMatch = PatientMatch & { basis: MatchBasis };

const BASIS_LABEL: Record<MatchBasis, string> = {
  id: 'Same mobile number and ID number',
  name: 'Same mobile number and name',
  phone: 'Same mobile number',
  details: 'Same name and date of birth',
};

// "This patient already exists": shown while registering, so the person is updated instead of
// registered twice. Someone with the same mobile number and ID number is the same person and
// cannot be registered again; for any other match the staff member can confirm it is a different
// patient and carry on.
export function ExistingPatientDialog({ open, matches, onDifferent, onClose, differentLabel }: {
  open: boolean;
  matches: ExistingMatch[];
  onDifferent: () => void;
  onClose: () => void;
  differentLabel?: string;
}) {
  const t = useT();
  const same = matches.some(m => m.basis === 'id');
  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><UserCheck className="h-5 w-5 text-primary" /> {matches.length === 1 ? t('This patient already exists') : t('These patients already exist')}</DialogTitle>
          <DialogDescription>
            {same
              ? t('The mobile number and ID number belong to a registered patient. Open their profile to update it instead of registering again.')
              : t('Is this one of them? Open their profile to update it. If this is a different person, confirm and carry on.')}
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-2">
          {matches.map(m => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
              <div className="min-w-0 text-sm">
                <p className="font-semibold">{m.firstName} {m.lastName} <span className="font-normal text-muted-foreground">· ID {patientDisplayId(m.id)}</span></p>
                <p className="text-xs text-muted-foreground">
                  {[m.gender, m.dateOfBirth, m.mobileNumber].filter(Boolean).join(' · ')}
                </p>
                <p className="mt-1 inline-block rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">{t(BASIS_LABEL[m.basis])}</p>
              </div>
              <Button size="sm" asChild>
                <Link href={`/patients/new?editPatientId=${m.id}`}>{t('Open and update')}</Link>
              </Button>
            </li>
          ))}
        </ul>
        <DialogFooter className="gap-2 sm:gap-0">
          {same
            ? <Button variant="outline" onClick={onClose}>{t('Go back and check the number or ID')}</Button>
            : <>
                <Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
                <Button variant="outline" onClick={onDifferent}>{differentLabel ?? t('This is a different patient')}</Button>
              </>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
