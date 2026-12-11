// Insurance and Aarogyasri. A patient carries their scheme details; a bill can have an insurer
// share that is claimed from the insurer, and a claim groups the bills sent to it together.

export const INSURANCE_SCHEMES = ['None', 'Aarogyasri', 'Private insurance', 'CGHS', 'ESI', 'Other government scheme'] as const;
export type InsuranceScheme = typeof INSURANCE_SCHEMES[number];

export const CLAIM_STATUSES = ['Preparing', 'Submitted', 'Query', 'Approved', 'Settled', 'Rejected'] as const;
export type ClaimStatus = typeof CLAIM_STATUSES[number];

// A claim is still open until the insurer has paid or turned it down.
export const isOpenClaim = (status: ClaimStatus) => status !== 'Settled' && status !== 'Rejected';

export interface InsuranceClaim {
  id: string;
  patientId: number;
  scheme: InsuranceScheme;
  insurerName?: string;
  claimNumber?: string;
  status: ClaimStatus;
  submittedOn?: string | null; // yyyy-MM-dd
  approvedAmount?: number | null;
  receivedAmount: number;
  receivedOn?: string | null; // yyyy-MM-dd
  paymentReference?: string;
  notes?: string; // queries from the insurer, reasons for rejection
  documents?: string[]; // storage paths in the patient-files bucket
  createdByStaffId?: number | null;
  createdByStaffName?: string | null;
  createdAt: string;
  updatedAt: string;
}
