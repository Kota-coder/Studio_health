
export interface Material {
  id: string;
  name: string;
  category?: string;
  unitOfMeasure: string; // e.g., "pack", "box", "each", "roll"
  listPrice?: number | null; // Price per unitOfMeasure, typed by hand (may be blank)
  costPrice?: number | null; // What the latest vendor bill paid per unitOfMeasure
  hsnCode?: string;
  associatedTreatmentTemplateName?: string; // Optional: Name of the TreatmentTemplate this material is often used with
  notes?: string;
  reorderLevel?: number | null; // warn on the Inventory page when stock falls to this
}
