"use client";

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HospitalLetterhead } from '@/components/hospital-letterhead';
import { PageBody, PageLoading } from '@/components/page';
import { camps as campsRepo, quickVisits as visitsRepo } from '@/lib/data';
import { formatDate, formatINR } from '@/lib/format';
import { bmi, vitalFlags } from '@/lib/vitals';
import type { QuickVisit } from '@/types/quickVisit';

// A one-page slip for the person: readings, ECG, tests, advice and follow-up, on the hospital's
// letterhead. Stays in English like the other printed pages.
export default function VisitPrint() {
  const id = useSearchParams().get('id');
  const [visit, setVisit] = useState<QuickVisit | null | undefined>(undefined);
  const [campName, setCampName] = useState('');

  useEffect(() => {
    if (!id) { setVisit(null); return; }
    visitsRepo.get(id).then(async v => {
      setVisit(v);
      if (v?.campId) setCampName((await campsRepo.get(v.campId))?.name ?? '');
    }).catch(() => setVisit(null));
  }, [id]);

  if (visit === undefined) return <PageLoading />;
  if (!visit) {
    return (
      <PageBody width="narrow" className="text-center">
        <p>Visit not found.</p>
        <Button variant="outline" asChild><Link href="/quick-visits"><ArrowLeft className="mr-2 h-4 w-4" /> Quick Visits</Link></Button>
      </PageBody>
    );
  }

  const flags = vitalFlags(visit);
  const bmiValue = bmi(visit.weightKg, visit.heightCm);
  const readings: Array<[string, string]> = ([
    ['Blood pressure', visit.bpSystolic != null && visit.bpDiastolic != null ? `${visit.bpSystolic}/${visit.bpDiastolic} mmHg` : ''],
    ['Pulse', visit.pulse != null ? `${visit.pulse} /min` : ''],
    ['Temperature', visit.temperatureF != null ? `${visit.temperatureF} °F` : ''],
    ['SpO₂', visit.spo2 != null ? `${visit.spo2} %` : ''],
    ['Blood sugar', visit.bloodSugar != null ? `${visit.bloodSugar} mg/dL${visit.sugarType ? ` (${visit.sugarType.toLowerCase()})` : ''}` : ''],
    ['Weight', visit.weightKg != null ? `${visit.weightKg} kg` : ''],
    ['Height', visit.heightCm != null ? `${visit.heightCm} cm` : ''],
    ['BMI', bmiValue != null ? String(bmiValue) : ''],
    ...(visit.customVitals ?? []).map(c => [c.name, `${c.value}${c.unit ? ` ${c.unit}` : ''}`]),
  ] as Array<[string, string]>).filter(([, value]) => value);

  return (
    <PageBody width="narrow">
      <div className="flex justify-between gap-2 print:hidden">
        <Button variant="outline" asChild><Link href="/quick-visits"><ArrowLeft className="mr-2 h-4 w-4" /> Quick Visits</Link></Button>
        <Button onClick={() => window.print()}><Printer className="mr-2 h-4 w-4" /> Print</Button>
      </div>

      <div className="space-y-4 rounded-md border bg-white p-6 text-black print:border-0 print:p-0">
        <HospitalLetterhead />
        <div className="flex flex-wrap justify-between gap-2">
          <div>
            <p className="text-lg font-semibold">{visit.name}</p>
            <p className="text-sm">{[visit.age != null ? `${visit.age} years` : '', visit.dateOfBirth ? `DOB ${formatDate(visit.dateOfBirth)}` : '', visit.gender, visit.mobileNumber].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="text-right text-sm">
            <p>{formatDate(visit.visitDate)}</p>
            <p>{visit.visitType === 'Camp' ? `Camp${campName ? `: ${campName}` : ''}` : 'Outpatient check-up'}</p>
          </div>
        </div>

        {readings.length > 0 && (
          <section>
            <h2 className="mb-1 font-semibold">Readings</h2>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
              {readings.map(([label, value]) => <div key={label}><dt className="text-xs text-gray-600">{label}</dt><dd>{value}</dd></div>)}
            </dl>
            {flags.length > 0 && <p className="mt-2 text-sm font-medium">Please note: {flags.map(f => f.label).join(', ')}.</p>}
          </section>
        )}

        {(visit.ecgResult !== 'Not done' || visit.ecgNotes) && (
          <section>
            <h2 className="mb-1 font-semibold">ECG</h2>
            <p className="text-sm">{visit.ecgResult}{visit.ecgNotes ? ` — ${visit.ecgNotes}` : ''}</p>
          </section>
        )}

        {visit.tests.length > 0 && (
          <section>
            {(visit.medicines ?? []).length > 0 && (
              <div className="mb-3">
                <h2 className="mb-1 font-semibold">Medicines</h2>
                <ul className="text-sm">{(visit.medicines ?? []).map(m => <li key={m.medicationId}><span className="font-medium">{m.medicationName}</span>{m.dosage ? ` — ${m.dosage}` : ''}</li>)}</ul>
                <p className="mt-1 text-xs">Collect these from the pharmacy.</p>
              </div>)}
            <h2 className="mb-1 font-semibold">Tests</h2>
            <p className="text-sm">{visit.tests.map(x => x.name).join(', ')}</p>
            {visit.tests.some(x => x.result || (x.findings ?? []).length > 0) && (
              <div className="mt-2 grid gap-2">
                {visit.tests.filter(x => x.result || (x.findings ?? []).length > 0).map(x => (
                  <div key={x.testId} className="text-sm">
                    <p className="font-medium">{x.name}{x.result ? <span className="font-normal"> — {x.result}</span> : null}</p>
                    {(x.findings ?? []).length > 0 && <ul className="ml-4 list-disc">{(x.findings ?? []).map((fd, i) => <li key={i}>{fd.label}: {fd.value}</li>)}</ul>}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {visit.notes && <section><h2 className="mb-1 font-semibold">Notes</h2><p className="whitespace-pre-wrap text-sm">{visit.notes}</p></section>}
        {visit.advice && <section><h2 className="mb-1 font-semibold">Advice</h2><p className="whitespace-pre-wrap text-sm">{visit.advice}</p></section>}
        {visit.followUp && <section><h2 className="mb-1 font-semibold">Follow-up</h2><p className="text-sm">{visit.followUpNote || 'Please come for a follow-up visit.'}</p></section>}

        <div className="flex justify-between border-t pt-3 text-xs text-gray-600">
          <span>{visit.fee > 0 ? `Fee ${formatINR(visit.fee, { whole: true })}${visit.feePaid ? ` (paid${visit.feePaymentMethod ? ` by ${visit.feePaymentMethod}` : ''})` : ''}` : 'No charge'}</span>
          <span className="text-right">
            {visit.doctorName ? `Seen by ${visit.doctorName}` : visit.createdByStaffName ? `Seen by ${visit.createdByStaffName}` : ''}
            {(visit.assistingStaffNames ?? []).length > 0 && <><br />With {(visit.assistingStaffNames ?? []).join(', ')}</>}
          </span>
        </div>
        <p className="text-xs text-gray-600">This is a screening check-up, not a diagnosis. Please show it to your doctor.</p>
      </div>
    </PageBody>
  );
}
