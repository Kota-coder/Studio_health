'use server';

import { getCurrentStaff } from '@/lib/supabase/server';
import { AiError, generateJson, generateText, type AiErrorCode } from '@/ai/provider';

// AI helpers for staff. Server actions are public endpoints, so each one checks the caller is
// signed-in staff first. None of them saves anything: they return a draft for a person to check.

export type AiResult<T> = { data: T; error?: undefined } | { data?: undefined; error: AiErrorCode };

const SYSTEM = `You help staff of an Indian hospital with paperwork. Read carefully and never invent values: if something is not in the document, leave it out or empty. Text can be English, Telugu or mixed. Reply only in the format asked for.`;

async function run<T>(work: () => Promise<T>): Promise<AiResult<T>> {
  if (!(await getCurrentStaff())) throw new Error('Not authorised');
  try {
    return { data: await work() };
  } catch (error) {
    if (error instanceof AiError) {
      if (error.code === 'failed') console.error('AI error:', error.message);
      return { error: error.code };
    }
    console.error('AI error:', error);
    return { error: 'failed' };
  }
}

const str = (value: unknown) => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');
const num = (value: unknown) => { const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : undefined; };
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object') : []);
// Only an id the model was actually given counts as a match.
const known = (value: unknown, ids: Set<string>) => { const id = str(value); return id && ids.has(id) ? id : undefined; };

// ---- Prescription: a photo of a doctor's prescription becomes medicine lines for the pharmacy.
export interface PrescriptionLine { medicationId?: string; medicationName: string; dosage: string; quantity?: number }
export async function scanPrescription(input: { dataUrl: string; catalog: Array<{ id: string; name: string }> }): Promise<AiResult<{ lines: PrescriptionLine[]; notes: string }>> {
  return run(async () => {
    const ids = new Set(input.catalog.map(m => m.id));
    const json = await generateJson({
      system: SYSTEM, files: [{ dataUrl: input.dataUrl }], maxTokens: 2048,
      prompt: `This is a doctor's prescription. List each medicine prescribed.
For each give: "name" as written; "dosage" (strength, how often, for how long, as written); "quantity" (total units to dispense if stated or clearly implied, else null); "catalogId" (the id of the SAME medicine in the catalog below if you are confident, else null).
Also "notes": any other instruction on the page (empty if none).
Return {"lines":[{"name":"","dosage":"","quantity":null,"catalogId":null}],"notes":""}. If the picture is not a prescription, return {"lines":[],"notes":""}.
Catalog (id | name):
${input.catalog.slice(0, 800).map(m => `${m.id} | ${m.name}`).join('\n')}`,
    });
    const lines = list(json.lines).map(l => ({
      medicationId: known(l.catalogId, ids), medicationName: str(l.name), dosage: str(l.dosage), quantity: num(l.quantity),
    })).filter(l => l.medicationName);
    if (!lines.length) throw new AiError('unreadable');
    return { lines, notes: str(json.notes) };
  });
}

// ---- Outside lab report: a photo or PDF becomes values for a test's parameters.
export interface ReportParameter { id: string; label: string; type: string; unit?: string; options?: string[] }
export async function scanLabReport(input: { dataUrl: string; testName: string; parameters: ReportParameter[] }): Promise<AiResult<{ values: Record<string, string>; summary: string }>> {
  return run(async () => {
    const byId = new Map(input.parameters.map(p => [p.id, p]));
    const json = await generateJson({
      system: SYSTEM, files: [{ dataUrl: input.dataUrl }], maxTokens: 2048,
      prompt: `This is a laboratory report for the test "${input.testName}". Read the result for each parameter below.
Return {"values":{"<parameter id>":"<result as printed, number only for numeric parameters>"},"summary":"<the report's own conclusion or remarks, if any>"}.
Leave a parameter out if the report does not show it. For choice parameters use exactly one of the options.
Parameters (id | name | type | unit | options):
${input.parameters.map(p => `${p.id} | ${p.label} | ${p.type} | ${p.unit ?? ''} | ${(p.options ?? []).join('/')}`).join('\n')}`,
    });
    const raw = json.values && typeof json.values === 'object' ? json.values as Record<string, unknown> : {};
    const values: Record<string, string> = {};
    for (const [id, value] of Object.entries(raw)) {
      const parameter = byId.get(id);
      const text = str(value);
      if (!parameter || !text) continue;
      if (parameter.type === 'number') { const n = num(text.replace(/[^\d.,-]/g, '')); if (n !== undefined) values[id] = String(n); }
      else if (parameter.type === 'choice') { const option = parameter.options?.find(o => o.toLowerCase() === text.toLowerCase()); if (option) values[id] = option; }
      else values[id] = text;
    }
    if (!Object.keys(values).length && !str(json.summary)) throw new AiError('unreadable');
    return { values, summary: str(json.summary) };
  });
}

// ---- Vendor (supplier) invoice: a photo or PDF becomes a draft of the invoice and its lines.
export interface ScannedInvoiceLine {
  productName: string; unit: string; hsnCode: string; pack: string; manufacturer: string; batchNo: string;
  expiry: string; // as printed, e.g. 08/27 or 08/2027
  quantity: number; freeQuantity: number; mrp: number | null; purchaseRate: number; discountPercent: number; gstPercent: number;
}
export interface ScannedInvoice {
  vendorName: string; vendorGstin: string; vendorDrugLicences: string; vendorAddress: string; vendorPhone: string; invoiceNumber: string;
  category: 'Pharmacy' | 'Material' | 'Other' | ''; // what the bill is for, as far as the products show
  invoiceDate: string; // yyyy-MM-dd
  billType: 'Cash' | 'Credit' | ''; discountAmount: number; totalAmount: number | null; lines: ScannedInvoiceLine[];
}
export async function scanVendorInvoice(input: { dataUrl: string }): Promise<AiResult<ScannedInvoice>> {
  return run(async () => {
    const json = await generateJson({
      system: SYSTEM, files: [{ dataUrl: input.dataUrl }], maxTokens: 6000,
      prompt: `This is a medicine supplier's invoice (it may be a rotated photo with handwriting). Read it.
Return {"vendorName":"","vendorGstin":"","vendorDrugLicences":"","vendorAddress":"","vendorPhone":"","category":"Pharmacy|Material|Other","invoiceNumber":"","invoiceDate":"yyyy-MM-dd","billType":"Cash|Credit","discountAmount":0,"totalAmount":0,
"lines":[{"productName":"","unit":"strip, bottle, box, each…","hsnCode":"","pack":"","manufacturer":"","batchNo":"","expiry":"MM/YY as printed","quantity":0,"freeQuantity":0,"mrp":0,"purchaseRate":0,"discountPercent":0,"gstPercent":0}]}.
Rules: category is Pharmacy when the products are medicines, Material for hospital supplies and consumables (gloves, syringes, dressings…), Other for services or anything else. vendorAddress and vendorPhone are the seller's, as printed. unit is the pack unit the quantity counts (strip, bottle, box…), or "" if not printed. One entry per printed product line, in order. purchaseRate is the per-unit rate (not the line amount). mrp is per unit. Use 0 for a missing number and "" for missing text; never guess a batch number, expiry or rate. discountAmount is the discount for the whole invoice in rupees (0 if none); discountPercent is a line's own discount. gstPercent is the line's total GST (CGST+SGST added together, or IGST). totalAmount is the net payable printed at the bottom. Ignore handwritten notes except to read an obvious date or "Paid".`,
    });
    const rawLines = Array.isArray(json.lines) ? json.lines as Array<Record<string, unknown>> : [];
    const lines: ScannedInvoiceLine[] = rawLines.map(l => ({
      productName: str(l.productName), unit: str(l.unit), hsnCode: str(l.hsnCode), pack: str(l.pack), manufacturer: str(l.manufacturer), batchNo: str(l.batchNo), expiry: str(l.expiry),
      quantity: num(l.quantity) ?? 0, freeQuantity: num(l.freeQuantity) ?? 0, mrp: num(l.mrp) || null,
      purchaseRate: num(l.purchaseRate) ?? 0, discountPercent: num(l.discountPercent) ?? 0, gstPercent: num(l.gstPercent) ?? 0,
    })).filter(l => l.productName);
    if (lines.length === 0) throw new AiError('unreadable');
    const date = str(json.invoiceDate);
    const billType = str(json.billType);
    return {
      vendorName: str(json.vendorName), vendorGstin: str(json.vendorGstin), vendorDrugLicences: str(json.vendorDrugLicences),
      vendorAddress: str(json.vendorAddress), vendorPhone: str(json.vendorPhone),
      category: ['Pharmacy', 'Material', 'Other'].includes(str(json.category)) ? str(json.category) as 'Pharmacy' | 'Material' | 'Other' : '',
      invoiceNumber: str(json.invoiceNumber), invoiceDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
      billType: billType === 'Cash' || billType === 'Credit' ? billType : '',
      discountAmount: num(json.discountAmount) ?? 0, totalAmount: num(json.totalAmount) ?? null, lines,
    };
  });
}

// ---- Text helpers (the cheaper, quicker model).
// A short recap of the patient for the doctor. The digest is built in the browser without the
// patient's name, number or contact details.
export async function summarizePatient(input: { digest: string }): Promise<AiResult<string>> {
  return run(async () => (await generateText({
    system: `${SYSTEM} You write for a doctor taking over or reviewing a case.`, fast: true, maxTokens: 700,
    prompt: `Summarise this patient's record in under 150 words: the reason for admission, key history and allergies, what has been done (tests and their abnormal results, medicines), the current condition, and what appears still open. Plain text, short sentences, no headings. State only what the record says.\n\n${input.digest.slice(0, 20000)}`,
  })).trim());
}

// Turns what a clinician said or jotted into a tidy care note. Dictation may be Telugu or mixed.
export async function draftCareNote(input: { dictation: string; language: 'en' | 'te' }): Promise<AiResult<string>> {
  return run(async () => (await generateText({
    system: SYSTEM, fast: true, maxTokens: 1000,
    prompt: `Rewrite this dictated clinical note as a clear care note in ${input.language === 'te' ? 'Telugu' : 'English'}. Keep every fact, dose and number exactly; fix grammar and order; do not add anything. Return only the note.\n\n${input.dictation.slice(0, 8000)}`,
  })).trim());
}

export async function translateText(input: { text: string; to: 'te' | 'en' }): Promise<AiResult<string>> {
  return run(async () => (await generateText({
    system: SYSTEM, fast: true, maxTokens: 2000,
    prompt: `Translate into ${input.to === 'te' ? 'Telugu' : 'English'}. Keep numbers, doses, names and medical terms exact. Return only the translation.\n\n${input.text.slice(0, 8000)}`,
  })).trim());
}
