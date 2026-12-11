// Stock given back: by a patient (against a pharmacy bill) or sent back to a vendor (from a batch).
// See pharmacy_returns / pharmacy_return_lines in the schema.

export type ReturnKind = 'Patient' | 'Vendor';

export const PATIENT_RETURN_REASONS = ['Unused', 'Wrong medicine', 'Doctor changed it', 'Other'] as const;
export const VENDOR_RETURN_REASONS = ['Expiring soon', 'Expired', 'Damaged', 'Wrong item', 'Recalled', 'Other'] as const;

export interface PharmacyReturnLine {
  id: number;
  returnId: string;
  medicationId: string;
  batchId: number | null;
  quantity: number;
  restock: boolean; // patient returns: false = thrown away, not put back into stock
  unitAmount: number; // refunded to the patient / credited by the vendor, per unit
  // joined for display
  medicationName?: string;
  batchNo?: string;
  expiryDate?: string;
}

export interface PharmacyReturn {
  id: string; // RET-0001
  kind: ReturnKind;
  returnDate: string; // yyyy-MM-dd
  billId?: string | null;
  patientId?: number | null;
  patientName?: string | null;
  vendorId?: string | null;
  vendorName?: string | null;
  reason: string;
  amount: number; // refunded to the patient / credit from the vendor
  refundMethod?: string;
  refundPaymentId?: string | null;
  creditPaymentId?: string | null; // the vendor payment that deducted this credit
  notes?: string | null;
  recordedByStaffName?: string | null;
  createdAt: string;
  lines?: PharmacyReturnLine[];
}

export interface NewPharmacyReturn {
  kind: ReturnKind;
  returnDate?: string;
  billId?: string;
  vendorId?: string;
  reason: string;
  amount: number;
  refundMethod?: string;
  notes?: string;
  lines: Array<{ medicationId: string; batchId: number | null; quantity: number; restock?: boolean; unitAmount: number }>;
}
