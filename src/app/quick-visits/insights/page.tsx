"use client";

import { useEffect, useMemo, useState } from 'react';
import Link from '@/components/app-link';
import dynamic from 'next/dynamic';
import { BarChart3, Download, HeartPulse } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DEFAULT_DATE_FILTER, DateRangeFilter, dateFilterRange, describeDateFilter, type DateFilterValue } from '@/components/date-range-filter';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { camps as campsRepo, quickVisits as visitsRepo } from '@/lib/data';
import { csvFilename, downloadCsv } from '@/lib/csv';
import { formatDate, formatINR } from '@/lib/format';
import { HOSPITAL_LABEL, byCamp, byLocation, dailyCounts, inPeriod, totals, type PerformanceRow } from '@/lib/quick-visit-stats';
import type { Camp, QuickVisit } from '@/types/quickVisit';

const QuickVisitCharts = dynamic(() => import('@/components/quick-visit-charts'), {
  ssr: false,
  loading: () => <p className="text-sm text-muted-foreground">Loading charts…</p>,
});

const ALL = 'all';

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <Card><CardContent className="p-4"><p className="text-2xl font-bold">{value}</p><p className="text-xs text-muted-foreground">{label}</p>{hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}</CardContent></Card>
  );
}

// People seen per day, and how each camp location is doing. Access and the feature switch are
// checked by PageGuard (src/config/navigation.ts).
export default function VisitInsightsPage() {
  const t = useT();
  const { toast } = useToast();
  const [visits, setVisits] = useState<QuickVisit[] | null>(null);
  const [camps, setCamps] = useState<Camp[]>([]);
  const [filter, setFilter] = useState<DateFilterValue>(DEFAULT_DATE_FILTER);
  const [type, setType] = useState(ALL);

  const period = useMemo(() => dateFilterRange(filter), [filter]);

  // Only the chosen period is read from the database (up to 20,000 visits), not every visit ever recorded.
  useEffect(() => {
    let stale = false;
    Promise.all([visitsRepo.list({ ...period, limit: 20000 }), campsRepo.list()])
      .then(([v, c]) => { if (!stale) { setVisits(v); setCamps(c); } })
      .catch(() => { if (!stale) { toast({ title: t('Error'), description: t('Could not load quick visits.'), variant: 'destructive' }); setVisits(prev => prev ?? []); } });
    return () => { stale = true; };
  }, [period, toast, t]);
  const inRange = useMemo(() => (visits ?? []).filter(v => inPeriod(v.visitDate, period) && (type === ALL || v.visitType === type)), [visits, period, type]);
  const showCamps = type !== 'Outpatient';
  const stats = useMemo(() => totals(inRange), [inRange]);
  const daily = useMemo(() => dailyCounts(inRange, period), [inRange, period]);
  const locations = useMemo(() => byLocation(inRange, showCamps ? camps : [], period), [inRange, camps, period, showCamps]);
  const perCamp = useMemo(() => (showCamps ? byCamp(inRange, camps, period) : []), [inRange, camps, period, showCamps]);

  const exportCsv = () => downloadCsv([
    ['Location', 'Camps held', 'People seen', 'Average per camp', 'Flagged', 'Needs follow-up', 'Can be contacted', 'Booked or admitted', 'Conversion %', 'Fees'],
    ...locations.map(l => [l.label, l.camps, l.seen, l.perCamp ?? '', l.flagged, l.followUp, l.contactable, l.converted, l.conversionPct, l.fees]),
    [],
    ['Camp', 'Place', 'Date', 'People seen', 'Flagged', 'Needs follow-up', 'Can be contacted', 'Booked or admitted', 'Conversion %'],
    ...perCamp.map(c => [c.camp.name, c.camp.place ?? '', c.camp.campDate, c.seen, c.flagged, c.followUp, c.contactable, c.converted, c.conversionPct]),
    [],
    ['Day', 'At camps', 'In the hospital', 'Total'],
    ...daily.points.map(p => [p.key, p.camp, p.hospital, p.total]),
  ], csvFilename('visit_insights', period));

  if (!visits) return <PageLoading />;

  const label = (row: PerformanceRow) => (row.label === HOSPITAL_LABEL ? t('Hospital (OP)') : row.label);

  return (
    <PageBody>
      <PageHeader icon={BarChart3} back={{ href: '/quick-visits', label: t('Quick Visits') }} title={t('Visit Insights')}
        description={`${t('Who came, on which days, and how each camp location is doing.')} ${describeDateFilter(filter, t)}`}
        actions={<>
          <Button variant="outline" onClick={exportCsv} disabled={inRange.length === 0 && perCamp.length === 0}><Download className="mr-2 h-4 w-4" /> {t('Export CSV')}</Button>
          <Button asChild><Link href="/quick-visits/form"><HeartPulse className="mr-2 h-4 w-4" /> {t('New Quick Visit')}</Link></Button>
        </>} />

      <Card>
        <CardContent className="grid gap-4 pt-6 md:grid-cols-[auto_14rem] md:items-end">
          <DateRangeFilter value={filter} onChange={setFilter} idPrefix="insights" />
          <Select value={type} onValueChange={setType}>
            <SelectTrigger aria-label={t('Visit type')}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('Hospital and camps')}</SelectItem>
              <SelectItem value="Camp">{t('At a camp')}</SelectItem>
              <SelectItem value="Outpatient">{t('In the hospital (OP)')}</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-5">
        <Stat label={t('People seen')} value={stats.seen} hint={`${stats.camp} ${t('at camps')} · ${stats.hospital} ${t('in the hospital')}`} />
        <Stat label={t('Average per day with visits')} value={stats.perActiveDay} hint={`${stats.activeDays} ${t('days with visits')}`} />
        <Stat label={t('Busiest day')} value={stats.busiestDay ? stats.busiestDay.count : '—'} hint={stats.busiestDay ? formatDate(stats.busiestDay.date) : undefined} />
        <Stat label={t('Flagged')} value={stats.flagged} hint={stats.seen ? `${Math.round((stats.flagged / stats.seen) * 100)}%` : undefined} />
        <Stat label={t('Need follow-up')} value={stats.followUp} />
        <Stat label={t('Can be contacted')} value={stats.contactable} />
        <Stat label={t('Booked or admitted')} value={stats.converted} hint={stats.seen ? `${Math.round((stats.converted / stats.seen) * 100)}% ${t('of people seen')}` : undefined} />
        <Stat label={t('Camps held')} value={showCamps ? camps.filter(c => inPeriod(c.campDate, period)).length : '—'} />
        <Stat label={t('Already our patients')} value={inRange.filter(v => v.patientAlreadyRegistered).length} hint={t('Linked to an existing record')} />
        <Stat label={t('Linked to a patient')} value={inRange.filter(v => v.convertedPatientId).length} />
      </div>

      <QuickVisitCharts days={daily.points} unit={daily.unit} locations={locations} />

      <Card>
        <CardHeader>
          <CardTitle>{t('How each location is doing')}</CardTitle>
          <CardDescription>{t('A camp nobody came to still counts, so averages are honest. "Converted" means a lead marked Booked or a person admitted as a patient.')}</CardDescription>
        </CardHeader>
        <CardContent>
          {locations.length === 0 ? <p className="text-sm text-muted-foreground">{t('No visits in this period.')}</p> : (
            <>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('Location')}</TableHead>
                      <TableHead className="text-right">{t('Camps')}</TableHead>
                      <TableHead className="text-right">{t('People seen')}</TableHead>
                      <TableHead className="text-right">{t('Per camp')}</TableHead>
                      <TableHead className="text-right">{t('Flagged')}</TableHead>
                      <TableHead className="text-right">{t('Follow-up')}</TableHead>
                      <TableHead className="text-right">{t('Contactable')}</TableHead>
                      <TableHead className="text-right">{t('Converted')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {locations.map(l => (
                      <TableRow key={l.key}>
                        <TableCell className="font-medium">{label(l)}</TableCell>
                        <TableCell className="text-right">{l.key === '__hospital' ? '—' : l.camps}</TableCell>
                        <TableCell className="text-right font-semibold">{l.seen}</TableCell>
                        <TableCell className="text-right">{l.perCamp ?? '—'}</TableCell>
                        <TableCell className="text-right">{l.flagged}</TableCell>
                        <TableCell className="text-right">{l.followUp}</TableCell>
                        <TableCell className="text-right">{l.contactable}</TableCell>
                        <TableCell className="text-right">{l.converted} <span className="text-xs text-muted-foreground">({l.conversionPct}%)</span></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <ul className="grid gap-3 md:hidden">
                {locations.map(l => (
                  <li key={l.key} className="rounded-lg border p-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="font-medium">{label(l)}</p>
                      <p className="text-lg font-bold">{l.seen}</p>
                    </div>
                    <p className="text-xs text-muted-foreground">{l.key === '__hospital' ? t('People seen') : `${l.camps} ${t('camps')} · ${l.perCamp ?? 0} ${t('per camp')}`}</p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      <Badge variant="secondary">{t('Flagged')} {l.flagged}</Badge>
                      <Badge variant="secondary">{t('Follow-up')} {l.followUp}</Badge>
                      <Badge variant="secondary">{t('Contactable')} {l.contactable}</Badge>
                      <Badge variant="outline">{t('Converted')} {l.converted} ({l.conversionPct}%)</Badge>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardContent>
      </Card>

      {showCamps && perCamp.length > 0 && (
        <Card>
          <CardHeader><CardTitle>{t('Camp by camp')}</CardTitle><CardDescription>{t('Each camp held in this period, newest first.')}</CardDescription></CardHeader>
          <CardContent>
            <ul className="grid gap-3">
              {perCamp.map(c => (
                <li key={c.camp.id} className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium">{c.camp.name}</p>
                    <p className="text-sm text-muted-foreground">{[formatDate(c.camp.campDate), c.camp.place].filter(Boolean).join(' · ')}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge>{t('Seen')} {c.seen}</Badge>
                    <Badge variant="secondary">{t('Flagged')} {c.flagged}</Badge>
                    <Badge variant="secondary">{t('Follow-up')} {c.followUp}</Badge>
                    <Badge variant="outline">{t('Converted')} {c.converted}</Badge>
                    {c.fees > 0 && <Badge variant="outline">{formatINR(c.fees, { whole: true })}</Badge>}
                    <Button variant="ghost" size="sm" asChild><Link href={`/quick-visits?camp=${c.camp.id}`}>{t('People seen')}</Link></Button>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </PageBody>
  );
}
