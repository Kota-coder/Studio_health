
export interface Vendor {
  id: string; // Unique ID for the vendor
  name: string;
  contactPerson?: string;
  phoneNumber?: string;
  email?: string;
  address?: string;
  notes?: string;
  gstin?: string; // GST number printed on its invoices
  drugLicenceNumbers?: string; // e.g. DL No 1 and DL No 2
}
