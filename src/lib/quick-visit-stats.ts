// Numbers behind the Visit Insights page: people seen per day, and how each camp location
// (and the hospital's own outpatient check-ups) is doing. Pure functions over the visits and
// camps already loaded, so they are easy to check.
import { format, parseISO, addDays, differenceInCalendarDays } from 'date-fns';
import { vitalFlags } from '@/lib/vitals';
import type { Camp, QuickVisit } from '@/types/quickVisit';

export const HOSPITAL_LABEL = 'Hospital (OP)';
export const NO_PLACE_LABEL = 'No place set';

// Needs a doctor's look: a flagged reading, or an ECG that is abnormal or needs review.
export const isFlagged = (v: QuickVisit) =>
  vitalFlags(v).length > 0 || v.ecgResult === 'Abnormal' || v.ecgResult === 'Needs review';
// Someone we can follow up with: agreed to be contacted and gave a number.
export const isContactable = (v: QuickVisit) => v.contactConsent && !!v.mobileNumber?.trim();
// Became business: a booked lead or admitted as a patient.
// A returning patient who was already registered is not a new conversion.
export const isConverted = (v: QuickVisit) => v.leadStatus === 'Booked' || (!!v.convertedPatientId && !v.patientAlreadyRegistered);

export interface Period { from?: string; to?: string } // yyyy-MM-dd, inclusive
export const inPeriod = (date: string, { from, to }: Period) => (!from || date >= from) && (!to || date <= to);

export interface DayPoint { label: string; key: string; camp: number; hospital: number; total: number }

// People seen per day (per month when the period is long), with days that had nobody filled in.
export function dailyCounts(visits: QuickVisit[], period: Period): { points: DayPoint[]; unit: 'day' | 'month' } {
  if (visits.length === 0) return { points: [], unit: 'day' };
  const dates = visits.map(v => v.visitDate).sort();
  const from = period.from ?? dates[0];
  const to = period.to ?? dates[dates.length - 1];
  const span = differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;
  const unit = span > 62 ? 'month' : 'day';
  const keyOf = (date: string) => (unit === 'day' ? date : date.slice(0, 7));
  const buckets = new Map<string, DayPoint>();
  if (unit === 'day') {
    for (let i = 0; i < span; i++) {
      const key = format(addDays(parseISO(from), i), 'yyyy-MM-dd');
      buckets.set(key, { key, label: format(parseISO(key), 'd MMM'), camp: 0, hospital: 0, total: 0 });
    }
  }
  for (const v of visits) {
    const key = keyOf(v.visitDate);
    const point = buckets.get(key) ?? { key, label: unit === 'day' ? format(parseISO(key), 'd MMM') : format(parseISO(`${key}-01`), 'MMM yyyy'), camp: 0, hospital: 0, total: 0 };
    if (v.visitType === 'Camp') point.camp++; else point.hospital++;
    point.total++;
    buckets.set(key, point);
  }
  return { points: [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key)), unit };
}

export interface Totals {
  seen: number; camp: number; hospital: number; activeDays: number; perActiveDay: number;
  busiestDay: { date: string; count: number } | null;
  flagged: number; followUp: number; contactable: number; converted: number;
}

export function totals(visits: QuickVisit[]): Totals {
  const perDay = new Map<string, number>();
  for (const v of visits) perDay.set(v.visitDate, (perDay.get(v.visitDate) ?? 0) + 1);
  let busiest: Totals['busiestDay'] = null;
  for (const [date, count] of perDay) if (!busiest || count > busiest.count) busiest = { date, count };
  return {
    seen: visits.length,
    camp: visits.filter(v => v.visitType === 'Camp').length,
    hospital: visits.filter(v => v.visitType === 'Outpatient').length,
    activeDays: perDay.size,
    perActiveDay: perDay.size ? Math.round((visits.length / perDay.size) * 10) / 10 : 0,
    busiestDay: busiest,
    flagged: visits.filter(isFlagged).length,
    followUp: visits.filter(v => v.followUp).length,
    contactable: visits.filter(isContactable).length,
    converted: visits.filter(isConverted).length,
  };
}

export interface PerformanceRow {
  key: string;
  label: string;
  camps: number; // camps held (hospital row: 0)
  seen: number;
  perCamp: number | null; // average people per camp
  flagged: number;
  followUp: number;
  contactable: number;
  converted: number;
  conversionPct: number; // converted / seen
  fees: number; // fees charged
}

const normalize = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

export function locationOf(v: QuickVisit, camps: Map<string, Camp>): { key: string; label: string } {
  if (v.visitType !== 'Camp') return { key: '__hospital', label: HOSPITAL_LABEL };
  const place = v.campId ? camps.get(v.campId)?.place?.trim() : '';
  return place ? { key: normalize(place), label: place } : { key: '__none', label: NO_PLACE_LABEL };
}

function rowFrom(key: string, label: string, camps: number, list: QuickVisit[]): PerformanceRow {
  const seen = list.length;
  const converted = list.filter(isConverted).length;
  return {
    key, label, camps, seen,
    perCamp: camps > 0 ? Math.round((seen / camps) * 10) / 10 : null,
    flagged: list.filter(isFlagged).length,
    followUp: list.filter(v => v.followUp).length,
    contactable: list.filter(isContactable).length,
    converted,
    conversionPct: seen ? Math.round((converted / seen) * 100) : 0,
    fees: list.reduce((sum, v) => sum + (v.fee || 0), 0),
  };
}

// One row per camp location, plus the hospital's own check-ups. Camps held in the period with
// nobody seen still count (a camp nobody came to is part of how a place is doing).
export function byLocation(visits: QuickVisit[], camps: Camp[], period: Period): PerformanceRow[] {
  const campById = new Map(camps.map(c => [c.id, c]));
  const groups = new Map<string, { label: string; visits: QuickVisit[]; campIds: Set<string> }>();
  const group = (key: string, label: string) => {
    if (!groups.has(key)) groups.set(key, { label, visits: [], campIds: new Set() });
    return groups.get(key)!;
  };
  for (const camp of camps) {
    if (!inPeriod(camp.campDate, period)) continue;
    const place = camp.place?.trim();
    const g = group(place ? normalize(place) : '__none', place || NO_PLACE_LABEL);
    g.campIds.add(camp.id);
  }
  for (const v of visits) {
    const { key, label } = locationOf(v, campById);
    const g = group(key, label);
    g.visits.push(v);
    if (v.visitType === 'Camp' && v.campId) g.campIds.add(v.campId);
  }
  return [...groups.entries()]
    .map(([key, g]) => rowFrom(key, g.label, key === '__hospital' ? 0 : g.campIds.size, g.visits))
    .sort((a, b) => b.seen - a.seen || a.label.localeCompare(b.label));
}

export interface CampRow extends PerformanceRow { camp: Camp }

// One row per camp held in the period (newest first).
export function byCamp(visits: QuickVisit[], camps: Camp[], period: Period): CampRow[] {
  return camps
    .filter(c => inPeriod(c.campDate, period))
    .map(camp => ({ camp, ...rowFrom(camp.id, camp.name, 1, visits.filter(v => v.campId === camp.id)) }))
    .sort((a, b) => b.camp.campDate.localeCompare(a.camp.campDate));
}
