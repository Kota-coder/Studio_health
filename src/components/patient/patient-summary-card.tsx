"use client";

import { useMemo, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { summarizePatient } from '@/ai/actions';
import { AI_ERROR_MESSAGES } from '@/ai/messages';
import { abnormalValues } from '@/components/patient/results-trend';
import { parseStoredDate } from '@/lib/format';
import type { Patient } from '@/types/patient';
import type { PharmacyOrder } from '@/types/pharmacyOrder';
import type { TestRequest } from '@/types/testRequest';

// The record as plain text for the summary. Name, ID number and contact details are left out:
// the AI only needs the clinical picture.
function buildDigest(patient: Patient, requests: TestRequest[], orders: PharmacyOrder[], t: (s: string) => string): string {
  const born = parseStoredDate(patient.dateOfBirth);
  const age = born ? Math.floor((Date.now() - born.getTime()) / (365.25 * 864e5)) : null;
  const lines: string[] = [`Patient: ${age !== null ? `${age}-year-old ` : ''}${patient.gender || ''}`.trim()];
  const add = (label: string, value?: string | null) => { if (value?.trim()) lines.push(`${label}: ${value.trim()}`); };
  add('Admitted', patient.admissionDate); add('Reason for visit', patient.reasonForVisit); add('Condition', patient.condition);
  add('Initial observations', patient.initialObservationsText); add('Allergies', patient.allergies);
  add('Chronic conditions', patient.chronicConditions); add('Past history', patient.pastHistory);
  add('Family history', patient.familyHistory); add('Medicines taken before admission', patient.homeMedications);
  const notes = [...(patient.careNotes ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-15);
  for (const n of notes) lines.push(`Care note ${n.createdAt.slice(0, 10)}${n.templateName ? ` (${n.templateName})` : ''}: ${n.text}${n.medicationsMentioned?.length ? ` Medicines: ${n.medicationsMentioned.map(m => `${m.medicationName} ${m.dosage ?? ''}`).join(', ')}` : ''}`);
  for (const test of patient.tests ?? []) {
    const abnormal = abnormalValues(test, t);
    lines.push(`Result ${test.datePerformed}: ${test.testTypeName}${abnormal.length ? ` — outside normal range: ${abnormal.join(', ')}` : ''}${test.overallResults ? `. ${test.overallResults}` : ''}`);
  }
  for (const r of requests.filter(r => r.status !== 'Done' && r.status !== 'Cancelled')) lines.push(`Test requested, not yet done: ${r.testTypeName}`);
  for (const o of orders) lines.push(`Pharmacy ${o.status}: ${o.items.map(i => i.medicationName).join(', ')}`);
  return lines.join('\n');
}

// An AI recap of the case for the doctor, made on request (it is not saved).
export function PatientSummaryCard({ patient, requests, orders }: { patient: Patient; requests: TestRequest[]; orders: PharmacyOrder[] }) {
  const t = useT();
  const { toast } = useToast();
  const [summary, setSummary] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const digest = useMemo(() => buildDigest(patient, requests, orders, t), [patient, requests, orders, t]);

  const make = async () => {
    setBusy(true);
    try {
      const result = await summarizePatient({ digest });
      if (result.error) toast({ title: t('Could not summarise'), description: t(AI_ERROR_MESSAGES[result.error]), variant: 'destructive' });
      else setSummary(result.data);
    } catch {
      toast({ title: t('Could not summarise'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="shadow-lg">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="flex items-center text-lg"><Sparkles className="mr-2 h-5 w-5 text-primary" />{t('AI summary')}</CardTitle>
        <Button size="sm" variant="outline" onClick={make} disabled={busy}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{summary ? t('Refresh') : t('Summarise this case')}
        </Button>
      </CardHeader>
      <CardContent>
        {summary ? (
          <>
            <p className="whitespace-pre-wrap text-sm">{summary}</p>
            <p className="mt-2 text-xs text-muted-foreground">{t('Made by AI from the record, without the patient\'s name or contact details. Check it against the record before relying on it.')}</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t('A short recap of the history, results, medicines and what is still open.')}</p>
        )}
      </CardContent>
    </Card>
  );
}
