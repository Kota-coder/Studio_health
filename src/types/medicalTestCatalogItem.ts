export type ServiceType = 'Lab Test' | 'Radiology' | 'Procedure' | 'Room';

// One result parameter of a test template, e.g. Hemoglobin, g/dL, normal 12–16.
export interface TestParameter {
  id: string; // key of the value in a result's testData
  label: string;
  type: 'number' | 'text' | 'textarea' | 'choice';
  unit?: string;
  low?: number; // normal range, for numbers
  high?: number;
  options?: string[]; // for choice
  required?: boolean;
}

export interface MedicalTestCatalogItem {
  id: string; // Unique ID for the test catalog item
  name: string; // Name of the medical test
  category: string; // Category of the test (e.g., "Blood Work", "Imaging", "Cardiology")
  description?: string; // Optional description of the test
  defaultPrice?: number; // The list price: what is quoted to the patient
  sellingPrice?: number | null; // What is charged after the discount (empty: the list price)
  costPrice?: number | null; // What it costs us, for outsourced tests (usually empty)
  serviceType?: ServiceType | null; // Decides the bill's billing code
  fields?: TestParameter[]; // the result template; empty uses the built-in one for known tests
}
