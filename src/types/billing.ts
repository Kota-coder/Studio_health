
export type { AuditLogEntry } from './patient';

import type { AuditLogEntry } from './patient'; // Import AuditLogEntry

export interface BillItem {
  id: string; // Unique ID for the item row
  description: string;
  quantity: number;
  unitPrice: number; // This will be the final, offered price.
  originalUnitPrice?: number; // The suggested list price from medication master.
  total: number; // Calculated: quantity * unitPrice
  medicationId?: string; // Pharmacy bills: the pharmacy item sold (takes it out of stock)
  drugSchedule?: string; // Pharmacy bills: OTC, H, H1, H2 or X, as it was when sold
  discountAmount?: number; // This line's share of the bill's discount; total is after it
  // Pharmacy bills: the batches it was given from, earliest expiry first (see lib/batches.ts).
  batches?: BillItemBatch[];
}

export interface BillItemBatch {
  batchId: number;
  quantity: number;
}

// The name of one of the managed payment methods (payment_methods table), e.g. "Cash", "UPI".
export type PaymentMethod = string;
export type PaymentStatus = "Paid" | "Unpaid" | "Partially Paid" | "Cancelled"; // Changed "Pending" to "Cancelled"
export type BillType = "Pharmacy" | "Treatment" | "";
// The kind of bill, which decides its billing code: PHA, LAB, RAD, BED, VIS (a quick visit) or TRT.
export type DiscountStatus = "None" | "Pending" | "Approved" | "Rejected";
export type BillCategory = "Pharmacy" | "Lab" | "Radiology" | "Treatment" | "Room" | "Visit";

export interface Bill {
  id: string; // Unique bill ID (e.g., BILL-001)
  patientId: number | null; // empty for the bill of a quick visit by someone who is not a registered patient
  quickVisitId?: string | null; // the quick visit this bill was made from; its fee and payment follow the visit
  patientName: string; // Denormalized for easier display
  billDate: string; // ISO string or dd/MM/yyyy
  billType: BillType;
  billCategory?: BillCategory; // set by the database from the type (Treatment unless chosen)
  billingCode?: string; // e.g. PHA-00012, given by the database when the bill is created
  items: BillItem[];
  totalAmount: number; // Sum of all item totals (after the discount)
  // A discount on the whole bill, shown to the patient as one amount and kept as a share on
  // each item (item.discountAmount). discountPercent is set when it was entered as a %.
  discountAmount?: number;
  discountPercent?: number | null;
  discountReason?: string | null;
  // A discount over the limits waits for the Super Admin's approval before the bill is paid.
  discountStatus?: DiscountStatus;
  discountDecidedBy?: number | null;
  discountDecidedAt?: string | null;
  discountDecisionNote?: string | null;
  paymentMethod: PaymentMethod | "";
  paymentStatus: PaymentStatus | "";
  notes?: string;
  createdAt: string; // ISO string for when the bill was created/saved
  auditLog: AuditLogEntry[];
  attachments?: string[]; // Storage paths in the patient-files bucket (data: URLs only before upload)
  paymentDate?: string; // dd/MM/yyyy format
  // Who processed the bill. Set to whoever creates it; only the Super Admin can choose someone else.
  processedByStaffId?: number | null;
  processedByStaffName?: string | null; // Filled in by the database from the staff record
  // Insurance: part of the bill can be claimed from the insurer; the patient pays the rest. The
  // bill counts as Paid only once the patient's share is paid and the insurer's claim is settled.
  insurerAmount?: number;
  insuranceClaimId?: string | null;
  patientSharePaid?: boolean; // worked out by the database
  insurerReceived?: boolean; // worked out by the database: the claim is Settled
  collectedAmount?: number; // worked out by the database: what has actually come in
}
