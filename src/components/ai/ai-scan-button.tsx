"use client";

import { useRef, useState } from 'react';
import { Loader2, ScanLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { AI_ERROR_MESSAGES } from '@/ai/messages';
import type { AiResult } from '@/ai/actions';
import { fileToAiDataUrl } from '@/lib/ai-files';

// "Scan …": pick or take a photo (or a PDF), have the AI read it, and hand the result to the
// form as a draft. Nothing is saved here; the person checks what was filled in.
export function AiScanButton<T>({ label, scan, onResult, onFile, disabled, className }: {
  label: string;
  scan: (dataUrl: string) => Promise<AiResult<T>>;
  onResult: (data: T) => void;
  onFile?: (file: File) => void; // the picked file, e.g. to keep the photo with the record
  disabled?: boolean;
  className?: string;
}) {
  const t = useT();
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const pick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    onFile?.(file);
    try {
      const result = await scan(await fileToAiDataUrl(file));
      if (result.error) toast({ title: t('Could not read it'), description: t(AI_ERROR_MESSAGES[result.error]), variant: 'destructive' });
      else onResult(result.data as T);
    } catch (e) {
      toast({ title: t('Could not read it'), description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input ref={input} type="file" accept="image/*,application/pdf" className="hidden" onChange={pick} />
      <Button type="button" variant="outline" size="sm" className={className} disabled={disabled || busy} onClick={() => input.current?.click()}>
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ScanLine className="mr-2 h-4 w-4" />}
        {busy ? t('Reading…') : label}
      </Button>
    </>
  );
}
