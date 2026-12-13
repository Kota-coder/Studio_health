
export interface VendorContact {
  name: string;
  phone?: string;
  email?: string;
  role?: string; // e.g. Sales rep, Accounts
}

// What a vendor supplies. One vendor can supply several kinds (its name is unique).
export const VENDOR_CATEGORIES = ['Pharmacy', 'Material', 'Other'] as const;
export type VendorCategory = typeof VENDOR_CATEGORIES[number];

export interface Vendor {
  id: string; // Unique ID for the vendor
  name: string;
  contactPerson?: string;
  phoneNumber?: string;
  email?: string;
  address?: string;
  notes?: string;
  contacts?: VendorContact[]; // all the people to call; the first is also in contactPerson/phoneNumber/email
  gstin?: string; // GST number printed on its invoices
  drugLicenceNumbers?: string; // e.g. DL No 1 and DL No 2
  categories?: VendorCategory[]; // Pharmacy, Material and/or Other; new vendors default to Pharmacy
}
