export type VisitType = 'Camp' | 'Outpatient';
export type EcgResult = 'Not done' | 'Normal' | 'Abnormal' | 'Needs review';
export type LeadStatus = 'New' | 'Called' | 'Booked' | 'Not interested';

export const VISIT_TYPES: VisitType[] = ['Outpatient', 'Camp'];
export const ECG_RESULTS: EcgResult[] = ['Not done', 'Normal', 'Abnormal', 'Needs review'];
export const LEAD_STATUSES: LeadStatus[] = ['New', 'Called', 'Booked', 'Not interested'];

// A camp: a check-up drive outside the hospital, mostly free, to bring people in.
export interface Camp {
  id: string;
  name: string;
  campDate: string; // yyyy-MM-dd
  place?: string;
  notes?: string;
  active: boolean;
}

export interface QuickVisitTest {
  testId: string;
  name: string;
  price: number;
}

// One person seen for a quick check, in the hospital (Outpatient) or at a camp (Camp).
export interface QuickVisit {
  id: string;
  campId?: string | null;
  visitType: VisitType;
  visitDate: string; // yyyy-MM-dd
  name: string;
  age?: number | null;
  gender?: string;
  mobileNumber?: string;
  bpSystolic?: number | null;
  bpDiastolic?: number | null;
  pulse?: number | null;
  temperatureF?: number | null;
  spo2?: number | null;
  weightKg?: number | null;
  heightCm?: number | null;
  bloodSugar?: number | null;
  sugarType?: '' | 'Fasting' | 'Random';
  ecgResult: EcgResult;
  ecgNotes?: string;
  tests: QuickVisitTest[];
  notes?: string;
  advice?: string;
  followUp: boolean;
  followUpNote?: string;
  leadStatus: LeadStatus;
  contactConsent: boolean; // agreed to be called about follow-up and offers
  consentGivenAt?: string | null;
  attachments: string[];
  customVitals?: CustomVital[]; // extra vitals set up by the Admin (see VitalType) // ECG strips and reports
  fee: number; // 0 for most camp visits
  feePaid: boolean;
  convertedPatientId?: number | null; // the patient record this visit is linked to
  patientAlreadyRegistered?: boolean; // they were already a patient when they came
  createdByStaffName?: string;
  createdAt?: string;
}

// A vital the hospital chose to record on quick visits, beyond the fixed ones (Setup → Vitals).
export interface VitalType {
  id: string;
  name: string;
  unit: string;
  normalLow?: number | null;
  normalHigh?: number | null;
  active: boolean;
  sortOrder: number;
  createdAt: string;
}

// One such reading on a visit. The name and unit are kept as they were that day.
export interface CustomVital { id: string; name: string; unit: string; value: number }
