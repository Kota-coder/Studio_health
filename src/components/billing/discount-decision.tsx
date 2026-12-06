"use client";

import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { bills } from '@/lib/data';
import { formatINR } from '@/lib/format';
import type { Bill } from '@/types/billing';

// The Super Admin's Approve / Reject for a bill's discount, each with an optional note (a reason
// is asked for when rejecting). Rejecting puts the bill back to its full price.
export function DiscountDecision({ bill, onDecided }: { bill: Pick<Bill, 'id' | 'billingCode' | 'patientName' | 'discountAmount'>; onDecided: () => void }) {
  const t = useT();
  const { toast } = useToast();
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);
  const [note, setNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const close = () => { setDeciding(null); setNote(''); };

  const confirm = async () => {
    if (!deciding) return;
    if (deciding === 'reject' && !note.trim()) {
      toast({ title: t('Give a reason'), description: t('Say why the discount is rejected, so the person who asked knows.'), variant: 'destructive' });
      return;
    }
    setIsSaving(true);
    try {
      await bills.decideDiscount(bill.id, deciding === 'approve', note);
      toast({ title: deciding === 'approve' ? t('Discount approved') : t('Discount rejected'), description: bill.billingCode ?? bill.id });
      close();
      onDecided();
    } catch (e) {
      toast({ title: t('Could not save the decision'), description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setDeciding('approve')}><Check className="mr-2 h-4 w-4" /> {t('Approve')}</Button>
        <Button size="sm" variant="outline" className="text-destructive" onClick={() => setDeciding('reject')}><X className="mr-2 h-4 w-4" /> {t('Reject')}</Button>
      </div>
      <Dialog open={deciding !== null} onOpenChange={open => { if (!open) close(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{deciding === 'approve' ? t('Approve this discount?') : t('Reject this discount?')}</DialogTitle>
            <DialogDescription>
              {bill.billingCode ?? bill.id} · {bill.patientName} · {formatINR(bill.discountAmount ?? 0)}
              {deciding === 'reject' ? ` · ${t('The bill goes back to its full price.')}` : ` · ${t('The bill can then be paid.')}`}
            </DialogDescription>
          </DialogHeader>
          <div>
            <Label htmlFor="decisionNote">{deciding === 'reject' ? t('Reason') : t('Note (optional)')}</Label>
            <Textarea id="decisionNote" rows={2} value={note} onChange={e => setNote(e.target.value)} />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={close}>{t('Cancel')}</Button>
            <Button onClick={confirm} disabled={isSaving} variant={deciding === 'reject' ? 'destructive' : 'default'}>
              {isSaving ? t('Saving…') : deciding === 'approve' ? t('Approve') : t('Reject')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
