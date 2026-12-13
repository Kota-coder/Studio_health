// The camps, the test price list, the vitals to record, the care note templates, the team and the payment methods, kept on the device so the quick visit screen can be used
// without internet. This is hospital reference data (names of camps, test names and prices),
// not patient details. (The team is just each person's name and role.)
import type { Camp, VitalTemplate, VitalType } from '@/types/quickVisit';
import type { TreatmentTemplate } from '@/config/treatmentTemplates';
import type { MedicalTestCatalogItem } from '@/types/medicalTestCatalogItem';

const KEY = 'seva.quickVisit.refdata';

export interface RefData { savedAt: number; camps: Camp[]; tests: MedicalTestCatalogItem[]; vitals?: VitalType[]; templates?: VitalTemplate[];
  careTemplates?: TreatmentTemplate[]; team?: TeamMember[]; payMethods?: string[]; medicines?: PickMedicine[] }
export interface PickMedicine { id: string; name: string; unit: string }
export interface TeamMember { id: number; name: string; role: string }

export function saveRefData(camps: Camp[], tests: MedicalTestCatalogItem[], extra: Partial<Omit<RefData, 'savedAt' | 'camps' | 'tests'>> = {}) {
  try { localStorage.setItem(KEY, JSON.stringify({ savedAt: Date.now(), camps, tests, ...extra } satisfies RefData)); } catch { /* storage full or blocked */ }
}

export function loadRefData(): RefData | null {
  try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') as RefData | null; } catch { return null; }
}

// True for the errors a missing connection produces (as opposed to a refusal from the database).
export const isNetworkError = (error: unknown) =>
  error instanceof TypeError || /failed to fetch|network|load failed|fetch failed|offline/i.test(error instanceof Error ? error.message : String(error ?? ''));
