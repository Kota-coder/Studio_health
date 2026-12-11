
import type { AuditLogEntry } from './patient';

// "Vendor Bills" pays supplier invoices (it adds no stock); "Refund" is made by a patient return and is not entered here.
export type PaymentType = "Referral/CC" | "Material" | "Pharmacy" | "Vendor Bills" | "Refund" | "Salary" | "Doctor Fee" | "Other" | "";
// The name of one of the managed payment methods (payment_methods table), or "" before one is chosen.
export type PaymentMethodSpent = string;

export interface PurchasedMedicationItem {
  medicationId: string;
  medicationName: string;
  quantityPurchased: number;
  unitPriceAtPurchase?: number; // Price paid per unit for this specific purchase
  listPriceSnapshot?: number; // Snapshot of the medication's list price at time of entry
}

export interface PurchasedMaterialItem {
  materialId: string;
  materialName: string;
  quantityPurchased: number;
  unitPriceAtPurchase?: number; // Price paid per unit for this specific purchase
  listPriceSnapshot?: number; // Snapshot of the material's list price at time of entry
}

export interface Payment {
  id: string; // Unique payment ID (e.g., PAY-001)
  paymentDate: string; // dd/MM/yyyy
  paymentType: PaymentType;
  
  // Payee details - conditional based on paymentType
  payeeId?: string | number; // ID of ReferringDoctor or StaffMember or Vendor
  payeeName?: string; // Name of ReferringDoctor, StaffMember, Vendor or custom payee
  payeeType?: "ReferringDoctor" | "StaffMember" | "Vendor" | "Other";
  associatedPatientIds?: number[]; // Patients this payment covers (referral cases, or the cases a Doctor Fee pays for)

  description: string;
  amount: number; // Total amount of the payment
  paymentMethod: PaymentMethodSpent;
  transactionId?: string;
  notes?: string;
  
  purchasedMedications?: PurchasedMedicationItem[]; // For Pharmacy payment type
  purchasedMaterials?: PurchasedMaterialItem[]; // For Material payment type
  purchaseInvoiceIds?: string[]; // For Vendor Bills: the supplier invoices this payment settles
  appliedReturnIds?: string[]; // For Vendor Bills: stock returned to the vendor, deducted from this payment

  recordedByStaffId: number;
  recordedByStaffName: string;
  createdAt: string; // ISO string for when the payment record was created
  auditLog?: AuditLogEntry[];
}
