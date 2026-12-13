// Supplier invoices and the batches of medicine they bring in (purchase_invoices and
// stock_batches tables). Dates are yyyy-MM-dd. A batch is one invoice line.

import type { VendorCategory } from './vendor';

export type InvoiceBillType = 'Cash' | 'Credit';
export type InvoicePaymentStatus = 'Paid' | 'Unpaid';

export interface StockBatch {
  id: number;
  invoiceId: string;
  medicationId: string;
  productName: string; // as printed on the invoice
  hsnCode: string;
  manufacturer: string;
  pack: string;
  batchNo: string;
  expiryDate: string; // the last day of the printed month
  mrp: number | null; // per unit
  quantity: number; // bought
  freeQuantity: number;
  purchaseRate: number; // per unit, before discount and tax
  discountPercent: number;
  gstPercent: number;
  lineAmount: number; // quantity x rate after discount, before tax (worked out by the database)
  unitCost: number; // line amount over everything received
}

// A line of a Material or Other bill (a Pharmacy line is a StockBatch). A material line adds stock;
// an Other line (materialId empty) is only recorded.
export interface PurchaseInvoiceItem {
  id: number;
  invoiceId: string;
  materialId?: string | null;
  productName: string;
  hsnCode: string;
  unit: string;
  batchNo: string;
  expiryDate?: string | null;
  quantity: number;
  freeQuantity: number;
  purchaseRate: number;
  discountPercent: number;
  gstPercent: number;
  lineAmount: number;
  unitCost: number;
}

export interface PurchaseInvoice {
  id: string;
  category: VendorCategory; // Pharmacy (batches of medicine), Material (stock items) or Other (no stock)
  vendorId?: string;
  vendorName: string;
  vendorGstin: string;
  vendorDrugLicences: string;
  invoiceNumber: string;
  invoiceDate: string;
  billType: InvoiceBillType;
  paymentStatus: InvoicePaymentStatus;
  paidOn?: string;
  subTotal: number;
  discountAmount: number;
  taxableAmount: number;
  gstAmount: number;
  rounding: number;
  totalAmount: number; // net payable, as printed
  notes?: string;
  attachments: string[];
  recordedByStaffName?: string;
  createdAt: string;
  batchCount?: number; // on lists: medicine batches, or material / other lines
  items?: PurchaseInvoiceItem[]; // on one Material or Other invoice
  batches?: StockBatch[]; // on one invoice
}

// A batch with what is left of it, for the Stock by batch report and for dispensing.
export interface BatchStock extends StockBatch {
  medicationName: string;
  vendorName: string;
  invoiceNumber: string;
  invoiceDate: string;
  remaining: number;
}

// One medicine given on a pharmacy bill, from one batch (or none, for older stock).
export interface DispensedRow {
  billId: string;
  billingCode?: string;
  dispensedOn: string;
  patientId: number;
  patientName: string;
  paymentStatus: string;
  dispensedBy?: string;
  medicationId: string;
  medicine: string;
  drugSchedule: string;
  quantity: number;
  sellingPrice: number | null;
  listPrice: number | null;
  batchId?: number;
  batchNo?: string;
  expiryDate?: string;
  manufacturer?: string;
  hsnCode?: string;
  pack?: string;
  mrp?: number | null;
  gstPercent?: number | null;
  purchaseRate?: number | null;
  supplier?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  unitCost?: number | null; // what the batch cost us per unit
  costAmount?: number | null; // unit cost x quantity given (empty when no batch was recorded)
  returnedQuantity?: number; // brought back by the patient
}
