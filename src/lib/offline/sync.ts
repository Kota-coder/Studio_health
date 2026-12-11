import { quickVisits } from '@/lib/data';
import { uploadNewImages } from '@/lib/storage';
import { getSupabase } from '@/lib/supabase/client';
import type { QuickVisit } from '@/types/quickVisit';
import { isNetworkError } from './refdata';
import { queuedIds, readQueued, removeQueued } from './queue';

export interface SyncResult { sent: number; duplicates: number; failed: number; stoppedOffline: boolean; signedOut: boolean }

let running = false;

// Sends the visits saved on this device (the device must be unlocked and the person signed in).
// A visit the hospital already has (same name, mobile and day) is dropped, so a send that was
// cut off half way and repeated never makes two records.
export async function syncQueuedVisits(): Promise<SyncResult> {
  const result: SyncResult = { sent: 0, duplicates: 0, failed: 0, stoppedOffline: false, signedOut: false };
  if (running) return result;
  running = true;
  try {
    const { data } = await getSupabase().auth.getSession();
    if (!data.session) { result.signedOut = true; return result; }
    for (const id of await queuedIds()) {
      try {
        const payload = await readQueued<Omit<QuickVisit, 'id'>>(id);
        if (!payload) { await removeQueued(id); continue; }
        const attachments = await uploadNewImages(payload.attachments, 'quick-visits');
        await quickVisits.create({ ...payload, attachments });
        await removeQueued(id);
        result.sent++;
      } catch (error) {
        if (isNetworkError(error)) { result.stoppedOffline = true; break; }
        if (error instanceof Error && /already recorded/i.test(error.message)) { await removeQueued(id); result.duplicates++; continue; }
        result.failed++;
      }
    }
    return result;
  } finally { running = false; }
}
