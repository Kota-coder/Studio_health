"use client";

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from '@/components/app-link';
import { useSearchParams } from 'next/navigation';
import { BarChart3, Download, Edit3, HeartPulse, Link2, PlusCircle, Printer, UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { OfflineQueueBar, useOfflineQueue } from '@/components/offline-queue';
import { LinkPatientDialog } from '@/components/quick-visit-link';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { camps as campsRepo, quickVisits as visitsRepo } from '@/lib/data';
import { DEFAULT_DATE_FILTER, DateRangeFilter, dateFilterRange, describeDateFilter, type DateFilterValue } from '@/components/date-range-filter';
import { downloadCsv, csvFilename } from '@/lib/csv';
import { formatDate } from '@/lib/format';
import { vitalFlags, worstSeverity } from '@/lib/vitals';
import { LEAD_STATUSES, type Camp, type LeadStatus, type QuickVisit } from '@/types/quickVisit';

const ALL = 'all';

function QuickVisitsList() {
  const t = useT();
  const { toast } = useToast();
  const [visits, setVisits] = useState<QuickVisit[] | null>(null);
  const [camps, setCamps] = useState<Camp[]>([]);
  const [dateFilter, setDateFilter] = useState<DateFilterValue>(DEFAULT_DATE_FILTER);
  const [reading, setReading] = useState(false);
  const [campFilter, setCampFilter] = useState(useSearchParams().get('camp') ?? ALL);
  const [typeFilter, setTypeFilter] = useState(ALL);
  const [search, setSearch] = useState('');
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [onlyFollowUp, setOnlyFollowUp] = useState(false);
  const queue = useOfflineQueue();
  const [linking, setLinking] = useState<QuickVisit | null>(null);

  // Only the chosen days are read from the database, so the list stays quick as visits pile up.
  useEffect(() => {
    let stale = false;
    setReading(true);
    Promise.all([visitsRepo.list(dateFilterRange(dateFilter)), campsRepo.list()])
      .then(([v, c]) => { if (!stale) { setVisits(v); setCamps(c); } })
      .catch(() => { if (!stale) { toast({ title: t('Error'), description: t('Could not load quick visits.'), variant: 'destructive' }); setVisits(prev => prev ?? []); } })
      .finally(() => { if (!stale) setReading(false); });
    return () => { stale = true; };
  }, [dateFilter, toast, t]);

  const campName = useMemo(() => new Map(camps.map(c => [c.id, c.name])), [camps]);
  const severity = (v: QuickVisit) => worstSeverity(vitalFlags(v)) !== 'ok' || v.ecgResult === 'Abnormal' ? (worstSeverity(vitalFlags(v)) === 'urgent' ? 'urgent' : 'watch') : 'ok';

  const rows = useMemo(() => (visits ?? []).filter(v => {
    if (campFilter !== ALL && v.campId !== campFilter) return false;
    if (typeFilter !== ALL && v.visitType !== typeFilter) return false;
    if (onlyFlagged && severity(v) === 'ok') return false;
    if (onlyFollowUp && !v.followUp) return false;
    const q = search.trim().toLowerCase();
    return !q || v.name.toLowerCase().includes(q) || (v.mobileNumber ?? '').includes(q);
  }), [visits, campFilter, typeFilter, onlyFlagged, onlyFollowUp, search]);

  const stats = useMemo(() => ({
    seen: rows.length,
    flagged: rows.filter(v => severity(v) !== 'ok').length,
    followUp: rows.filter(v => v.followUp).length,
    contactable: rows.filter(v => v.contactConsent && v.mobileNumber).length,
    admitted: rows.filter(v => v.convertedPatientId).length,
  }), [rows]);

  const setLead = async (visit: QuickVisit, leadStatus: LeadStatus) => {
    const before = visits;
    setVisits(prev => prev && prev.map(v => (v.id === visit.id ? { ...v, leadStatus } : v)));
    try { await visitsRepo.update(visit.id, { leadStatus }); }
    catch { setVisits(before); toast({ title: t('Could not update the lead'), variant: 'destructive' }); }
  };

  const exportCsv = () => downloadCsv([
    ['Date', 'Type', 'Camp', 'Name', 'Date of birth', 'Age', 'Gender', 'Mobile', 'BP', 'Pulse', 'Temp F', 'SpO2', 'Weight kg', 'Height cm', 'Sugar', 'Sugar type', 'ECG', 'ECG notes', 'Tests', 'Flags', 'Other vitals', 'Notes', 'Medicines', 'Advice', 'Follow-up', 'Follow-up note', 'Lead status', 'OK to contact', 'Fee', 'Fee paid', 'Payment method', 'Admitted as patient', 'Doctor', 'Assisted by', 'Results', 'Recorded by'],
    ...rows.map(v => [
      v.visitDate, v.visitType, v.campId ? campName.get(v.campId) ?? '' : '', v.name, v.dateOfBirth ?? '', v.age ?? '', v.gender ?? '', v.mobileNumber ?? '',
      v.bpSystolic != null && v.bpDiastolic != null ? `${v.bpSystolic}/${v.bpDiastolic}` : '', v.pulse ?? '', v.temperatureF ?? '', v.spo2 ?? '', v.weightKg ?? '', v.heightCm ?? '',
      v.bloodSugar ?? '', v.sugarType ?? '', v.ecgResult, v.ecgNotes ?? '', v.tests.map(x => x.name).join('; '), vitalFlags(v).map(x => x.label).join('; '),
      (v.customVitals ?? []).map(c => `${c.name} ${c.value}${c.unit ? ` ${c.unit}` : ''}`).join('; '),
      v.notes ?? '', (v.medicines ?? []).map(m => `${m.medicationName}${m.dosage ? ` (${m.dosage})` : ''}`).join('; '), v.advice ?? '', v.followUp ? 'Yes' : 'No', v.followUpNote ?? '', v.leadStatus, v.contactConsent ? 'Yes' : 'No', v.fee, v.feePaid ? 'Yes' : 'No', v.feePaymentMethod ?? '',
      v.convertedPatientId ?? '', v.doctorName ?? '', (v.assistingStaffNames ?? []).join('; '),
      v.tests.filter(x => x.result || (x.findings ?? []).length > 0).map(x => `${x.name}: ${[x.result ?? '', ...(x.findings ?? []).map(fd => `${fd.label} ${fd.value}`)].filter(Boolean).join(', ')}`).join(' | '),
      v.createdByStaffName ?? '',
    ]),
  ], csvFilename('quick_visits'));

  if (!visits) return <PageLoading />;

  return (
    <PageBody>
      <PageHeader icon={HeartPulse} title={t('Quick Visits')} description={t('Fast check-ups in the hospital and at camps, with follow-up leads.')}
        actions={<>
          <Button variant="outline" asChild><Link href="/quick-visits/insights"><BarChart3 className="mr-2 h-4 w-4" /> {t('Insights')}</Link></Button>
          <Button variant="outline" onClick={exportCsv} disabled={rows.length === 0}><Download className="mr-2 h-4 w-4" /> {t('Export CSV')}</Button>
          <Button asChild><Link href={campFilter !== ALL ? `/quick-visits/form?campId=${campFilter}` : '/quick-visits/form'}><PlusCircle className="mr-2 h-4 w-4" /> {t('New Quick Visit')}</Link></Button>
        </>} />

      <OfflineQueueBar queue={queue} />
      {queue.dialog}
      <LinkPatientDialog visit={linking} onClose={() => setLinking(null)} onChanged={saved => setVisits(prev => prev && prev.map(v => (v.id === saved.id ? { ...v, ...saved } : v)))} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {([['Seen', stats.seen], ['Flagged', stats.flagged], ['Need follow-up', stats.followUp], ['Can be contacted', stats.contactable], ['Admitted', stats.admitted]] as const).map(([label, value]) => (
          <Card key={label}><CardContent className="p-4"><p className="text-2xl font-bold">{value}</p><p className="text-xs text-muted-foreground">{t(label)}</p></CardContent></Card>
        ))}
      </div>

      <Card>
        <CardContent className="grid grid-cols-1 gap-4 pt-6">
          <DateRangeFilter value={dateFilter} onChange={setDateFilter} idPrefix="visits" />
          <p className="text-sm text-muted-foreground" role="status">{reading ? t('Loading...') : describeDateFilter(dateFilter, t)}</p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <Input aria-label={t('Search name or mobile')} placeholder={t('Search name or mobile')} value={search} onChange={e => setSearch(e.target.value)} />
            <Select value={campFilter} onValueChange={setCampFilter}>
              <SelectTrigger aria-label={t('Camp')}><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>{t('All camps')}</SelectItem>{camps.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
            </Select>
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger aria-label={t('Visit type')}><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>{t('Hospital and camps')}</SelectItem><SelectItem value="Outpatient">{t('In the hospital (OP)')}</SelectItem><SelectItem value="Camp">{t('At a camp')}</SelectItem></SelectContent>
            </Select>
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-2"><Checkbox id="onlyFlagged" checked={onlyFlagged} onCheckedChange={v => setOnlyFlagged(v === true)} /><Label htmlFor="onlyFlagged">{t('Flagged')}</Label></div>
              <div className="flex items-center gap-2"><Checkbox id="onlyFollow" checked={onlyFollowUp} onCheckedChange={v => setOnlyFollowUp(v === true)} /><Label htmlFor="onlyFollow">{t('Follow-up')}</Label></div>
            </div>
          </div>

          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{visits.length === 0 ? t('No quick visits yet.') : t('Nothing matches these filters.')}</p>
          ) : (
            <>
              <div className="hidden md:block">
            <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('Person')}</TableHead>
                      <TableHead className="hidden md:table-cell">{t('Where')}</TableHead>
                      <TableHead>{t('Readings')}</TableHead>
                      <TableHead className="hidden lg:table-cell">{t('Tests')}</TableHead>
                      <TableHead>{t('Lead')}</TableHead>
                      <TableHead className="text-right">{t('Actions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map(v => {
                      const flags = vitalFlags(v);
                      return (
                        <TableRow key={v.id}>
                          <TableCell>
                            <p className="font-medium">{v.name}</p>
                            <p className="text-xs text-muted-foreground">{[v.age != null ? `${v.age}y` : '', v.gender, v.mobileNumber].filter(Boolean).join(' · ') || '—'}</p>
                            <p className="text-xs text-muted-foreground md:hidden">{formatDate(v.visitDate)}</p>
                          </TableCell>
                          <TableCell className="hidden md:table-cell">
                            <p>{v.campId ? campName.get(v.campId) ?? t('Camp') : t('Hospital')}</p>
                            <p className="text-xs text-muted-foreground">{formatDate(v.visitDate)}</p>
                          </TableCell>
                          <TableCell>
                            <p className="text-sm">{[v.bpSystolic != null && v.bpDiastolic != null ? `BP ${v.bpSystolic}/${v.bpDiastolic}` : '', v.pulse != null ? `P ${v.pulse}` : '', v.spo2 != null ? `SpO₂ ${v.spo2}` : ''].filter(Boolean).join(' · ') || '—'}</p>
                            <div className="mt-1 flex flex-wrap gap-1">
                              {flags.map(fl => <Badge key={fl.label} variant={fl.severity === 'urgent' ? 'destructive' : 'secondary'}>{t(fl.label)}</Badge>)}
                              {v.ecgResult !== 'Not done' && <Badge variant={v.ecgResult === 'Normal' ? 'outline' : 'destructive'}>ECG {t(v.ecgResult)}</Badge>}
                              {v.followUp && <Badge variant="secondary">{t('Follow-up')}</Badge>}
                            </div>
                          </TableCell>
                          <TableCell className="hidden lg:table-cell text-sm">{v.tests.map(x => x.name).join(', ') || '—'}{v.doctorName && <span className="block text-xs text-muted-foreground">{v.doctorName}{(v.assistingStaffNames ?? []).length > 0 ? ` + ${(v.assistingStaffNames ?? []).join(', ')}` : ''}</span>}</TableCell>
                          <TableCell>
                            <Select value={v.leadStatus} onValueChange={s => setLead(v, s as LeadStatus)}>
                              <SelectTrigger className="h-8 w-[130px]" aria-label={t('Lead status')}><SelectValue /></SelectTrigger>
                              <SelectContent>{LEAD_STATUSES.map(s => <SelectItem key={s} value={s}>{t(s)}</SelectItem>)}</SelectContent>
                            </Select>
                            {!v.contactConsent && <p className="mt-1 text-xs text-muted-foreground">{t('Do not contact')}</p>}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-2">
                              {v.convertedPatientId ? (
                                <Button variant="outline" size="sm" asChild><Link href={`/patients/${v.convertedPatientId}`}>{t('Patient')}</Link></Button>
                              ) : (
                                <Button variant="outline" size="sm" asChild aria-label={t('Admit {name}', { name: v.name })}><Link href={`/patients/new?quickVisitId=${v.id}`}><UserPlus className="h-4 w-4" /></Link></Button>
                              )}
                              <Button variant="outline" size="sm" onClick={() => setLinking(v)} aria-label={t('Link {name} to a patient', { name: v.name })}><Link2 className="h-4 w-4" /></Button>
                          <Button variant="outline" size="sm" asChild aria-label={t('Print {name}', { name: v.name })}><Link href={`/quick-visits/print?id=${v.id}`}><Printer className="h-4 w-4" /></Link></Button>
                              <Button variant="outline" size="sm" asChild aria-label={t('Edit {name}', { name: v.name })}><Link href={`/quick-visits/form?id=${v.id}`}><Edit3 className="h-4 w-4" /></Link></Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <div className="grid gap-3 md:hidden">
                {rows.map(v => {
                  const flags = vitalFlags(v);
                  return (
                    <div key={v.id} className="grid gap-2 rounded-lg border p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium">{v.name}</p>
                          <p className="text-xs text-muted-foreground">{[v.age != null ? `${v.age}y` : '', v.gender, v.mobileNumber].filter(Boolean).join(' · ') || '—'}</p>
                          <p className="text-xs text-muted-foreground">{(v.campId ? campName.get(v.campId) ?? t('Camp') : t('Hospital'))} · {formatDate(v.visitDate)}</p>
                        </div>
                        {v.convertedPatientId && <Button variant="outline" size="sm" asChild><Link href={`/patients/${v.convertedPatientId}`}>{t('Patient')}</Link></Button>}
                      </div>
                      <p className="text-sm">{[v.bpSystolic != null && v.bpDiastolic != null ? `BP ${v.bpSystolic}/${v.bpDiastolic}` : '', v.pulse != null ? `P ${v.pulse}` : '', v.spo2 != null ? `SpO₂ ${v.spo2}` : ''].filter(Boolean).join(' · ') || '—'}</p>
                      <div className="flex flex-wrap gap-1">
                        {flags.map(fl => <Badge key={fl.label} variant={fl.severity === 'urgent' ? 'destructive' : 'secondary'}>{t(fl.label)}</Badge>)}
                        {v.ecgResult !== 'Not done' && <Badge variant={v.ecgResult === 'Normal' ? 'outline' : 'destructive'}>ECG {t(v.ecgResult)}</Badge>}
                        {v.followUp && <Badge variant="secondary">{t('Follow-up')}</Badge>}
                      </div>
                      {v.tests.length > 0 && <p className="text-xs text-muted-foreground">{v.tests.map(x => x.name).join(', ')}</p>}
                      {v.doctorName && <p className="text-xs text-muted-foreground">{v.doctorName}{(v.assistingStaffNames ?? []).length > 0 ? ` + ${(v.assistingStaffNames ?? []).join(', ')}` : ''}</p>}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <Select value={v.leadStatus} onValueChange={st => setLead(v, st as LeadStatus)}>
                            <SelectTrigger className="h-9 w-[140px]" aria-label={t('Lead status')}><SelectValue /></SelectTrigger>
                            <SelectContent>{LEAD_STATUSES.map(st => <SelectItem key={st} value={st}>{t(st)}</SelectItem>)}</SelectContent>
                          </Select>
                          {!v.contactConsent && <p className="mt-1 text-xs text-muted-foreground">{t('Do not contact')}</p>}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {!v.convertedPatientId && <Button variant="outline" size="icon" asChild aria-label={t('Admit {name}', { name: v.name })}><Link href={`/patients/new?quickVisitId=${v.id}`}><UserPlus className="h-4 w-4" /></Link></Button>}
                          <Button variant="outline" size="icon" onClick={() => setLinking(v)} aria-label={t('Link {name} to a patient', { name: v.name })}><Link2 className="h-4 w-4" /></Button>
                          <Button variant="outline" size="icon" asChild aria-label={t('Print {name}', { name: v.name })}><Link href={`/quick-visits/print?id=${v.id}`}><Printer className="h-4 w-4" /></Link></Button>
                          <Button variant="outline" size="icon" asChild aria-label={t('Edit {name}', { name: v.name })}><Link href={`/quick-visits/form?id=${v.id}`}><Edit3 className="h-4 w-4" /></Link></Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </PageBody>
  );
}

export default function QuickVisitsPage() {
  return <Suspense fallback={<PageLoading />}><QuickVisitsList /></Suspense>;
}
