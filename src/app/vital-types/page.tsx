"use client";

import { useEffect, useState } from 'react';
import { Activity, Edit3, PlusCircle, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { vitalTypes as vitalsRepo } from '@/lib/data';
import type { VitalType } from '@/types/quickVisit';

const EMPTY = { name: '', unit: '', low: '', high: '', active: true, order: '' };
const FIXED = ['Blood pressure', 'Pulse', 'Temperature', 'SpO₂', 'Weight', 'Height', 'Blood sugar'];

// The vitals a camp or clinic records on a quick visit, beyond the fixed ones. They can change
// with the need of the hour: add one, give it a unit and a normal range (readings outside it are
// flagged), and switch it off when it is not needed. Access is checked by PageGuard.
export default function VitalTypesPage() {
  const t = useT();
  const { toast } = useToast();
  const [items, setItems] = useState<VitalType[] | null>(null);
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  const load = () => vitalsRepo.list().then(setItems).catch(() => { toast({ title: t('Error'), description: t('Could not load the vitals.'), variant: 'destructive' }); setItems([]); });
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const open = (item?: VitalType) => {
    setForm(item ? { name: item.name, unit: item.unit, low: item.normalLow != null ? String(item.normalLow) : '', high: item.normalHigh != null ? String(item.normalHigh) : '', active: item.active, order: String(item.sortOrder) }
      : { ...EMPTY, order: String((items?.length ?? 0) + 1) });
    setEditing({ id: item?.id ?? null });
  };

  const save = async () => {
    const name = form.name.trim();
    const low = form.low.trim() === '' ? null : Number(form.low);
    const high = form.high.trim() === '' ? null : Number(form.high);
    const fail = (description: string) => toast({ title: t('Check the form'), description, variant: 'destructive' });
    if (!name) return fail(t('A name is required.'));
    if (FIXED.some(f => f.toLowerCase() === name.toLowerCase())) return fail(t('That vital is already on the form.'));
    if ((low != null && Number.isNaN(low)) || (high != null && Number.isNaN(high))) return fail(t('The normal range must be numbers.'));
    if (low != null && high != null && low > high) return fail(t('The lowest normal value cannot be above the highest.'));
    const data = { name, unit: form.unit.trim(), normalLow: low, normalHigh: high, active: form.active, sortOrder: Number(form.order) || 0 };
    setSaving(true);
    try {
      if (editing?.id) await vitalsRepo.update(editing.id, data); else await vitalsRepo.create(data as Omit<VitalType, 'id'>);
      toast({ title: t('Saved') });
      setEditing(null);
      await load();
    } catch (error) {
      toast({ title: t('Could not save the vital'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  const remove = async () => {
    if (!editing?.id || !window.confirm(t('Delete this vital? Readings already recorded on visits are kept.'))) return;
    try { await vitalsRepo.remove(editing.id); setEditing(null); await load(); }
    catch (error) { toast({ title: t('Could not delete the vital'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }); }
  };

  if (!items) return <PageLoading />;

  return (
    <PageBody width="medium">
      <PageHeader icon={Activity} title={t('Vitals')}
        description={t('Extra vitals to record on quick visits. Blood pressure, pulse, temperature, SpO₂, weight, height and blood sugar are always there.')}
        actions={<Button onClick={() => open()}><PlusCircle className="mr-2 h-4 w-4" /> {t('Add vital')}</Button>} />
      <Card>
        <CardContent className="pt-6">
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('No extra vitals yet. Add one such as respiratory rate, waist or a rapid test result when a camp needs it.')}</p>
          ) : (
            <ul className="grid gap-3">
              {items.map(item => (
                <li key={item.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                  <div className="min-w-0">
                    <p className="font-medium">{item.name}{item.unit ? <span className="text-muted-foreground"> ({item.unit})</span> : null} {!item.active && <Badge variant="secondary" className="ml-1">{t('Off')}</Badge>}</p>
                    <p className="text-sm text-muted-foreground">
                      {item.normalLow != null || item.normalHigh != null ? `${t('Normal')}: ${item.normalLow ?? '…'} – ${item.normalHigh ?? '…'}` : t('No normal range')}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => open(item)} aria-label={t('Edit {name}', { name: item.name })}><Edit3 className="h-4 w-4" /></Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!editing} onOpenChange={o => { if (!o) setEditing(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editing?.id ? t('Edit vital') : t('Add vital')}</DialogTitle></DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label htmlFor="vName">{t('Name')} *</Label><Input id="vName" className="mt-1" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g., Respiratory rate" /></div>
              <div><Label htmlFor="vUnit">{t('Unit')}</Label><Input id="vUnit" className="mt-1" value={form.unit} onChange={e => setForm(f => ({ ...f, unit: e.target.value }))} placeholder="e.g., /min" /></div>
              <div><Label htmlFor="vLow">{t('Lowest normal')}</Label><Input id="vLow" type="number" inputMode="decimal" className="mt-1" value={form.low} onChange={e => setForm(f => ({ ...f, low: e.target.value }))} /></div>
              <div><Label htmlFor="vHigh">{t('Highest normal')}</Label><Input id="vHigh" type="number" inputMode="decimal" className="mt-1" value={form.high} onChange={e => setForm(f => ({ ...f, high: e.target.value }))} /></div>
              <div><Label htmlFor="vOrder">{t('Order on the form')}</Label><Input id="vOrder" type="number" inputMode="numeric" className="mt-1" value={form.order} onChange={e => setForm(f => ({ ...f, order: e.target.value }))} /></div>
            </div>
            <div className="flex items-center gap-3">
              <Switch id="vActive" checked={form.active} onCheckedChange={v => setForm(f => ({ ...f, active: v }))} />
              <Label htmlFor="vActive">{t('Show on the quick visit form')}</Label>
            </div>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            {editing?.id ? <Button variant="ghost" className="text-destructive" onClick={remove}><Trash2 className="mr-1 h-4 w-4" /> {t('Delete')}</Button> : <span />}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setEditing(null)}>{t('Cancel')}</Button>
              <Button onClick={save} disabled={saving}>{saving ? t('Saving...') : t('Save')}</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageBody>
  );
}
