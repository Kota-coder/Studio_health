"use client";

import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLanguage, useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';

interface Recognition {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void;
}
type RecognitionCtor = new () => Recognition;
const recognitionCtor = (): RecognitionCtor | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

// Speak instead of typing. Uses the browser's own speech recognition (Chrome, Edge and Android
// support it, in English and Telugu), so it costs nothing and sends no key anywhere.
// Each finished phrase is passed to onText.
export function DictationButton({ onText, className }: { onText: (text: string) => void; className?: string }) {
  const t = useT();
  const { lang } = useLanguage();
  const { toast } = useToast();
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(false);
  const recognition = useRef<Recognition | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  useEffect(() => { setSupported(!!recognitionCtor()); return () => recognition.current?.stop(); }, []);
  if (!supported) return null;

  const toggle = () => {
    if (listening) { recognition.current?.stop(); return; }
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = lang === 'te' ? 'te-IN' : 'en-IN';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = e => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) onTextRef.current(e.results[i][0].transcript.trim());
      }
    };
    rec.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast({ title: t('Microphone blocked'), description: t('Allow the microphone for this site to dictate.'), variant: 'destructive' });
    };
    rec.onend = () => setListening(false);
    recognition.current = rec;
    rec.start();
    setListening(true);
  };

  return (
    <Button type="button" variant={listening ? 'destructive' : 'outline'} size="sm" className={className} onClick={toggle}>
      {listening ? <Square className="mr-2 h-4 w-4" /> : <Mic className="mr-2 h-4 w-4" />}
      {listening ? t('Stop') : t('Dictate')}
    </Button>
  );
}
