
// OTC (sold without a prescription), or the schedule the drug falls under.
export type DrugSchedule = 'OTC' | 'H' | 'H1' | 'H2' | 'X';

export interface Medication {
  id: string;
  name: string;
  treatment: string; // Name of the selected TreatmentTemplate
  listPrice: number; // Price for the 'quantityInPackage' of 'unitOfMeasure'
  // The three prices (same package as listPrice): what the vendor charges us, what we quote
  // the customer (listPrice) and what we charge after the discount (empty: the list price).
  costPrice?: number | null;
  sellingPrice?: number | null;
  drugSchedule?: DrugSchedule | null;
  quantityInPackage?: number; // e.g., 10, 100.5. This is the "number of units" that can be decimal.
  unitOfMeasure: string; // e.g., "tablet", "ml", "bottle", "strip". This is the old 'units' field, renamed.
  additionalNotes?: string;
  reorderLevel?: number | null; // warn on the Inventory page when stock falls to this
}
