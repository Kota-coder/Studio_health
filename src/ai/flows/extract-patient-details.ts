'use server';
/**
 * Reads name, date of birth, address and ID number from a photo of an ID card, with whichever
 * AI provider is set up (see src/ai/provider.ts).
 */

import { getCurrentStaff } from '@/lib/supabase/server';
import { AiError, generateJson } from '@/ai/provider';
import type { AiErrorCode } from '@/ai/messages';

export interface ExtractPatientDetailsInput {
  imageBase64: string; // data:<mime>;base64,<data>
  idCardType: string;  // e.g. Aadhar Card, Driver's License, PAN Card
}
export interface ExtractPatientDetailsOutput {
  identityData?: { name: string; dateOfBirth: string; address: string; idNumber: string };
  error?: AiErrorCode;
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');

export async function extractPatientDetails(input: ExtractPatientDetailsInput): Promise<ExtractPatientDetailsOutput> {
  // Server actions are public endpoints; only signed-in staff may use the AI key.
  if (!(await getCurrentStaff())) throw new Error('Not authorised');
  try {
    const json = await generateJson({
      system: 'You are an expert at reading Indian identity documents. Never invent values.',
      files: [{ dataUrl: input.imageBase64 }],
      prompt: `This should be an ID card of type: ${input.idCardType}. Return {"name":"","dateOfBirth":"dd/mm/yyyy","address":"","idNumber":""}: the holder's full name, date of birth in dd/mm/yyyy, address, and the ID number. Leave a field empty if it is not on the card. If the picture is not an ID card, return all fields empty.`,
    });
    const identityData = { name: text(json.name), dateOfBirth: text(json.dateOfBirth), address: text(json.address), idNumber: text(json.idNumber) };
    // A card that could not be read comes back empty.
    if (!Object.values(identityData).some(Boolean)) return { error: 'unreadable' };
    return { identityData };
  } catch (error) {
    if (error instanceof AiError) return { error: error.code };
    console.error('Error extracting identity data:', error);
    return { error: 'failed' };
  }
}
