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
  vitalTemplateId?: string | null; // the vitals this camp asks for by default
}

export interface QuickVisitTest {
  testId: string;
  name: string;
  price: number;
  // Findings entered with a care note template (Care Note Templates): the template used, the values by
  // field id (to edit them again) and the same as label/value pairs (to print and export without it).
  result?: string; // what the test showed, typed on the visit (e.g. "ST changes in V4–V6")
  templateId?: string;
  templateName?: string;
  templateFieldsData?: Record<string, string | number>;
  findings?: Array<{ label: string; value: string }>;
}

// One person seen for a quick check, in the hospital (Outpatient) or at a camp (Camp).
// A medicine prescribed on a visit. Saving the visit sends these to the pharmacy as an order, which
// the pharmacy dispenses from stock and bills separately.
export interface QuickVisitMedicine { medicationId: string; medicationName: string; dosage: string }

export interface QuickVisit {
  id: string;
  campId?: string | null;
  visitType: VisitType;
  visitDate: string; // yyyy-MM-dd
  name: string;
  dateOfBirth?: string | null; // yyyy-MM-dd; age is worked out from it
  age?: number | null; // age on the visit date (typed only when the date of birth is not known)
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
  medicines?: QuickVisitMedicine[];
  notes?: string;
  advice?: string;
  followUp: boolean;
  followUpNote?: string;
  leadStatus: LeadStatus;
  contactConsent: boolean; // agreed to be called about follow-up and offers
  consentGivenAt?: string | null;
  attachments: string[];
  customVitals?: CustomVital[]; // extra vitals set up by the Admin (see VitalType)
  // Who saw the person and who helped, with names as they were that day.
  doctorStaffId?: number | null;
  doctorName?: string;
  assistingStaffIds?: number[];
  assistingStaffNames?: string[];
  vitalTemplateId?: string | null; // the template the visit was recorded with
  fee: number; // 0 for most camp visits; a fee makes a bill in Billing (see quick_visit_sync_bill in the schema)
  feePaid: boolean;
  feePaymentMethod?: string; // how it was paid (a payment method name), when feePaid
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

// The fixed vitals a template can include; the extra ones are VitalTypes, referred to by id.
export const FIXED_VITALS: Array<{ key: string; label: string }> = [
  { key: 'bp', label: 'Blood pressure' }, { key: 'pulse', label: 'Pulse' }, { key: 'temperature', label: 'Temperature' },
  { key: 'spo2', label: 'SpO₂' }, { key: 'weight', label: 'Weight' }, { key: 'height', label: 'Height' }, { key: 'sugar', label: 'Blood sugar' },
];

// A named set of vitals to record: "Cardiac camp", "Diabetes screening", "General OPD" (Setup → Vitals).
export interface VitalTemplate {
  id: string;
  name: string;
  vitals: string[]; // FIXED_VITALS keys and VitalType ids
  active: boolean;
  sortOrder: number;
  createdAt: string;
}
