// The three prices and the codes that go with them. A product has a cost (what we pay the
// vendor), a list price (what we quote) and a selling price (what we charge, after the
// discount; empty means the list price). Tests and procedures usually have no cost.
import type { BillCategory } from '@/types/billing';
import type { DrugSchedule } from '@/types/medication';
import type { ServiceType } from '@/types/medicalTestCatalogItem';

export const sellingPriceOf = (item: { listPrice?: number | null; defaultPrice?: number | null; sellingPrice?: number | null }): number =>
  item.sellingPrice ?? item.listPrice ?? item.defaultPrice ?? 0;

const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (text: string) => (text.trim() === '' ? null : Number(text));

// Discount in percent from the list price to the selling price (0 when there is none).
export function discountPercent(list: number | null | undefined, selling: number | null | undefined): number {
  if (!list || list <= 0 || selling == null || selling >= list) return 0;
  return round2(((list - selling) / list) * 100);
}

// Profit as a percent of the selling price (null when the cost is not known).
export function marginPercent(cost: number | null | undefined, selling: number | null | undefined): number | null {
  if (cost == null || !selling || selling <= 0) return null;
  return round2(((selling - cost) / selling) * 100);
}

// The selling price for a list price and a discount in percent, and the discount for a
// selling price, as the strings the price fields hold.
export const sellingFrom = (list: string, discount: string): string => {
  const l = num(list), d = num(discount);
  return l == null || d == null || !Number.isFinite(l) || !Number.isFinite(d) ? '' : String(round2(l * (1 - d / 100)));
};
export const discountFrom = (list: string, selling: string): string => {
  const l = num(list), s = num(selling);
  return l == null || s == null || !Number.isFinite(l) || !Number.isFinite(s) || l <= 0 || s >= l ? '' : String(discountPercent(l, s));
};
export const priceOrNull = (text: string): number | null => {
  const n = num(text);
  return n == null || !Number.isFinite(n) ? null : n;
};

export const DRUG_SCHEDULES: Array<{ value: DrugSchedule; label: string; hint: string }> = [
  { value: 'OTC', label: 'OTC', hint: 'Sold without a prescription' },
  { value: 'H', label: 'Schedule H', hint: 'Prescription needed' },
  { value: 'H1', label: 'Schedule H1', hint: 'Prescription needed; a register entry is kept (e.g. some antibiotics)' },
  { value: 'H2', label: 'Schedule H2', hint: 'Prescription needed' },
  { value: 'X', label: 'Schedule X', hint: 'Strictly controlled (e.g. psychotropics)' },
];
export const isDrugSchedule = (value: string): value is DrugSchedule => DRUG_SCHEDULES.some(s => s.value === value);
// Needs a prescription and, for H1 and X, a register entry at the counter.
export const needsRegisterEntry = (schedule?: string | null) => schedule === 'H1' || schedule === 'X';

export const SERVICE_TYPES: Array<{ value: ServiceType; label: string; category: BillCategory }> = [
  { value: 'Lab Test', label: 'Lab test', category: 'Lab' },
  { value: 'Radiology', label: 'Radiology', category: 'Radiology' },
  { value: 'Procedure', label: 'Procedure / treatment', category: 'Treatment' },
  { value: 'Room', label: 'Bed / ICU charge (per day)', category: 'Room' },
];
export const categoryForService = (type?: string | null): BillCategory => SERVICE_TYPES.find(s => s.value === type)?.category ?? 'Lab';
export const isServiceType = (value: string): value is ServiceType => SERVICE_TYPES.some(s => s.value === value);
// Lenient match for CSV imports ("lab", "X-Ray", "radiology"...).
export function parseServiceType(text?: string): ServiceType | undefined {
  const key = (text ?? '').trim().toLowerCase();
  if (!key) return undefined;
  if (/^lab/.test(key)) return 'Lab Test';
  if (/radio|imaging|x-?ray|scan/.test(key)) return 'Radiology';
  if (/bed|icu|room|ward/.test(key)) return 'Room';
  if (/proc|treat|surg|consult/.test(key)) return 'Procedure';
  return undefined;
}

export const BILL_CATEGORIES: Array<{ value: BillCategory; label: string; prefix: string }> = [
  { value: 'Pharmacy', label: 'Pharmacy', prefix: 'PHA' },
  { value: 'Lab', label: 'Lab test', prefix: 'LAB' },
  { value: 'Radiology', label: 'Radiology', prefix: 'RAD' },
  { value: 'Treatment', label: 'Treatment / consultation', prefix: 'TRT' },
  { value: 'Room', label: 'Bed / ICU', prefix: 'BED' },
  { value: 'Visit', label: 'Quick visit', prefix: 'VIS' },
];
// Room charges suggested on a Bed / ICU bill until the hospital has set its own prices (Setup → Medical Tests, service type Bed / ICU charge). Quantity is the number of days.
export const ROOM_CHARGES = ['General ward bed', 'Semi-private room', 'Private room', 'Deluxe room', 'ICU bed', 'NICU bed', 'HDU bed', 'Ventilator charges', 'Oxygen', 'Nursing charges', 'Bed side procedure'];
export const billCategoryLabel = (category?: string | null) => BILL_CATEGORIES.find(c => c.value === category)?.label ?? 'Treatment / consultation';
