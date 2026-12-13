// Medicines prescribed on the patient page and sent to the pharmacy, which dispenses and
// bills them (Pharmacy Orders feature).
export type PharmacyOrderStatus = 'Requested' | 'Dispensed' | 'Cancelled';

export interface PharmacyOrderItem {
  medicationId: string;
  medicationName: string;
  dosage?: string;
  quantity?: number; // set by the pharmacy when dispensing
  unitPrice?: number; // the selling price charged, kept when dispensing
}

export interface PharmacyOrder {
  id: string;
  patientId?: number | null; // empty for a quick visit's order when the person has no patient record
  quickVisitId?: string | null;
  walkIn?: boolean; // a counter sale to someone who is not a patient of the hospital
  customerMobile?: string | null;
  prescriber?: string | null; // who wrote the prescription, when it came from outside
  careNoteId?: string;
  items: PharmacyOrderItem[];
  notes?: string;
  status: PharmacyOrderStatus;
  requestedByStaffId?: number;
  requestedByStaffName?: string;
  dispensedByStaffName?: string;
  dispensedAt?: string;
  billId?: string;
  createdAt: string;
  patientName?: string; // filled in by the pharmacy queue
  bill?: { id: string; status: string; amount: number; code?: string }; // code: the billing code
}
