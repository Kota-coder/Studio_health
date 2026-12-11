// Quick screening ranges for the quick visit screen. These flag readings that need a doctor's
// look; they are not a diagnosis. Adult ranges.
import type { QuickVisit } from '@/types/quickVisit';

export type Severity = 'ok' | 'watch' | 'urgent';
export interface Flag { label: string; severity: Exclude<Severity, 'ok'> }

type Readings = Pick<QuickVisit, 'bpSystolic' | 'bpDiastolic' | 'pulse' | 'temperatureF' | 'spo2' | 'bloodSugar' | 'sugarType'>;
const has = (n: number | null | undefined): n is number => n != null && !Number.isNaN(n);

export function bmi(weightKg?: number | null, heightCm?: number | null): number | null {
  if (!has(weightKg) || !has(heightCm) || weightKg <= 0 || heightCm <= 0) return null;
  const m = heightCm / 100;
  return Math.round((weightKg / (m * m)) * 10) / 10;
}

export function bpFlag(sys?: number | null, dia?: number | null): Flag | null {
  if (!has(sys) || !has(dia)) return null;
  if (sys >= 180 || dia >= 120) return { label: 'BP very high', severity: 'urgent' };
  if (sys >= 140 || dia >= 90) return { label: 'BP high', severity: 'watch' };
  if (sys < 90 || dia < 60) return { label: 'BP low', severity: 'watch' };
  return null;
}

export function vitalFlags(v: Readings): Flag[] {
  const flags: Flag[] = [];
  const bp = bpFlag(v.bpSystolic, v.bpDiastolic);
  if (bp) flags.push(bp);
  if (has(v.pulse)) {
    if (v.pulse > 130 || v.pulse < 40) flags.push({ label: 'Pulse out of range', severity: 'urgent' });
    else if (v.pulse > 110) flags.push({ label: 'Pulse fast', severity: 'watch' });
    else if (v.pulse < 50) flags.push({ label: 'Pulse slow', severity: 'watch' });
  }
  if (has(v.temperatureF)) {
    if (v.temperatureF >= 103) flags.push({ label: 'High fever', severity: 'urgent' });
    else if (v.temperatureF > 100.4) flags.push({ label: 'Fever', severity: 'watch' });
  }
  if (has(v.spo2)) {
    if (v.spo2 < 90) flags.push({ label: 'SpO₂ very low', severity: 'urgent' });
    else if (v.spo2 < 94) flags.push({ label: 'SpO₂ low', severity: 'watch' });
  }
  if (has(v.bloodSugar)) {
    if (v.bloodSugar < 70) flags.push({ label: 'Sugar low', severity: 'urgent' });
    else if (v.bloodSugar >= 300) flags.push({ label: 'Sugar very high', severity: 'urgent' });
    else if (v.sugarType === 'Fasting' ? v.bloodSugar >= 126 : v.bloodSugar >= 200) flags.push({ label: 'Sugar high', severity: 'watch' });
  }
  return flags;
}

export const worstSeverity = (flags: Flag[]): Severity =>
  flags.some(f => f.severity === 'urgent') ? 'urgent' : flags.length ? 'watch' : 'ok';

// The tests most often ticked at a cardiology check-up or camp, matched against the hospital's
// own price list by name.
export const CARDIAC_TEST_HINTS = ['ecg', 'ekg', 'lipid', 'echo', '2d echo', 'tmt', 'treadmill', 'random blood sugar', 'rbs', 'fasting blood sugar', 'fbs', 'hba1c', 'troponin'];
export const isCardiacTest = (name: string, category?: string) => {
  const n = name.toLowerCase();
  return /cardio/i.test(category ?? '') || CARDIAC_TEST_HINTS.some(h => n.includes(h));
};
