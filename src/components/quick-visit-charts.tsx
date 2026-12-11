"use client";

// Charts on the Visit Insights page. Loaded separately (next/dynamic) so the numbers and tables
// show before the charting library has downloaded.
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer, type ChartConfig } from '@/components/ui/chart';
import { useT } from '@/components/language-provider';
import type { DayPoint, PerformanceRow } from '@/lib/quick-visit-stats';

const CAMP = 'hsl(var(--chart-1))';
const HOSPITAL = 'hsl(var(--chart-2))';

export default function QuickVisitCharts({ days, unit, locations }: { days: DayPoint[]; unit: 'day' | 'month'; locations: PerformanceRow[] }) {
  const t = useT();
  const config: ChartConfig = { camp: { label: t('At camps'), color: CAMP }, hospital: { label: t('In the hospital'), color: HOSPITAL }, seen: { label: t('People seen'), color: CAMP } };
  const places = locations.slice(0, 10).map(l => ({ name: l.label.length > 22 ? `${l.label.slice(0, 21)}…` : l.label, seen: l.seen }));
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{unit === 'day' ? t('People seen each day') : t('People seen each month')}</CardTitle>
          <CardDescription>{t('Camps and the hospital, stacked.')}</CardDescription>
        </CardHeader>
        <CardContent className="h-[300px]">
          {days.length === 0 ? <p className="text-sm text-muted-foreground">{t('No visits in this period.')}</p> : (
            <ChartContainer config={config} className="h-full w-full">
              <ResponsiveContainer>
                <BarChart data={days}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} stroke="#888888" fontSize={12} interval="preserveStartEnd" minTickGap={16} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} stroke="#888888" fontSize={12} width={28} />
                  <Tooltip cursor={{ fill: 'hsl(var(--muted))' }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="camp" name={t('At camps')} stackId="a" fill={CAMP} />
                  <Bar dataKey="hospital" name={t('In the hospital')} stackId="a" fill={HOSPITAL} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartContainer>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('People seen by location')}</CardTitle>
          <CardDescription>{t('Camp places and the hospital, most people first.')}</CardDescription>
        </CardHeader>
        <CardContent style={{ height: Math.max(160, places.length * 38 + 30) }}>
          {places.length === 0 ? <p className="text-sm text-muted-foreground">{t('No visits in this period.')}</p> : (
            <ChartContainer config={config} className="h-full w-full">
              <ResponsiveContainer>
                <BarChart data={places} layout="vertical" margin={{ left: 8, right: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} stroke="#888888" fontSize={12} />
                  <YAxis type="category" dataKey="name" width={110} tickLine={false} axisLine={false} stroke="#888888" fontSize={12} />
                  <Tooltip cursor={{ fill: 'hsl(var(--muted))' }} />
                  <Bar dataKey="seen" name={t('People seen')} fill={CAMP} radius={[0, 3, 3, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartContainer>
          )}
        </CardContent>
      </Card>
    </>
  );
}
