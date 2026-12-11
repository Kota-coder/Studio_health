"use client";

import { useEffect, useState } from 'react';
import { Activity, ClipboardList, Edit3, PlusCircle, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { vitalTemplates as templatesRepo, vitalTypes as vitalsRepo } from '@/lib/data';
import { FIXED_VITALS, type VitalTemplate, type VitalType } from '@/types/quickVisit';

const EMPTY = { name: '', unit: '', low: '', high: '', active: true, order: '' };
const FIXED = FIXED_VITALS.map(v => v.label);
const EMPTY_TEMPLATE = { name: '', vitals: [] as string[], active: true, order: '' };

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
  // Templates: named sets of vitals to pick from on the visit form.
  const [templates, setTemplates] = useState<VitalTemplate[]>([]);
  const [editingTemplate, setEditingTemplate] = useState<{ id: string | null } | null>(null);
  const [tForm, setTForm] = useState(EMPTY_TEMPLATE);

  const load = () => Promise.all([vitalsRepo.list(), templatesRepo.list()])
    .then(([v, tpl]) => { setItems(v); setTemplates(tpl); })
    .catch(() => { toast({ title: t('Error'), description: t('Could not load the vitals.'), variant: 'destructive' }); setItems([]); });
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

  const nameOf = (key: string) => FIXED_VITALS.find(v => v.key === key)?.label ?? items?.find(v => v.id === key)?.name;
  const openTemplate = (tpl?: VitalTemplate) => {
    setTForm(tpl ? { name: tpl.name, vitals: tpl.vitals, active: tpl.active, order: String(tpl.sortOrder) } : { ...EMPTY_TEMPLATE, order: String(templates.length + 1) });
    setEditingTemplate({ id: tpl?.id ?? null });
  };
  const toggleVital = (key: string, on: boolean) => setTForm(f => ({ ...f, vitals: on ? [...f.vitals, key] : f.vitals.filter(k => k !== key) }));
  const saveTemplate = async () => {
    const name = tForm.name.trim();
    const fail = (description: string) => toast({ title: t('Check the form'), description, variant: 'destructive' });
    if (!name) return fail(t('A name is required.'));
    if (tForm.vitals.length === 0) return fail(t('Pick at least one vital.'));
    // Keep the order of the form: the fixed vitals first, then the extra ones.
    const order = [...FIXED_VITALS.map(v => v.key), ...(items ?? []).map(v => v.id)];
    const vitals = order.filter(k => tForm.vitals.includes(k));
    const data = { name, vitals, active: tForm.active, sortOrder: Number(tForm.order) || 0 };
    setSaving(true);
    try {
      if (editingTemplate?.id) await templatesRepo.update(editingTemplate.id, data); else await templatesRepo.create(data as Omit<VitalTemplate, 'id'>);
      toast({ title: t('Saved') });
      setEditingTemplate(null);
      await load();
    } catch (error) {
      toast({ title: t('Could not save the template'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally { setSaving(false); }
  };
  const removeTemplate = async () => {
    if (!editingTemplate?.id || !window.confirm(t('Delete this template? Visits already recorded keep their readings.'))) return;
    try { await templatesRepo.remove(editingTemplate.id); setEditingTemplate(null); await load(); }
    catch (error) { toast({ title: t('Could not delete the template'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' }); }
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

      <Card>
        <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 pb-3">
          <div>
            <CardTitle className="text-base">{t('Templates')}</CardTitle>
            <p className="text-sm text-muted-foreground">{t('A template is a set of vitals for one kind of check-up, such as a cardiac camp. Pick it at the top of the Vitals box on a visit; a camp can start with its own.')}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => openTemplate()}><ClipboardList className="mr-2 h-4 w-4" /> {t('Add template')}</Button>
        </CardHeader>
        <CardContent>
          {templates.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('No templates yet. Until you add one, the visit form shows every vital.')}</p>
          ) : (
            <ul className="grid gap-3">
              {templates.map(tpl => (
                <li key={tpl.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                  <div className="min-w-0">
                    <p className="font-medium">{tpl.name} {!tpl.active && <Badge variant="secondary" className="ml-1">{t('Off')}</Badge>}</p>
                    <p className="text-sm text-muted-foreground">{tpl.vitals.map(nameOf).filter(Boolean).map(n => t(n as string)).join(', ')}</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => openTemplate(tpl)} aria-label={t('Edit {name}', { name: tpl.name })}><Edit3 className="h-4 w-4" /></Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!editingTemplate} onOpenChange={o => { if (!o) setEditingTemplate(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editingTemplate?.id ? t('Edit template') : t('Add template')}</DialogTitle></DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label htmlFor="tName">{t('Name')} *</Label><Input id="tName" className="mt-1" value={tForm.name} onChange={e => setTForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g., Cardiac camp" /></div>
              <div><Label htmlFor="tOrder">{t('Order in the list')}</Label><Input id="tOrder" type="number" inputMode="numeric" className="mt-1" value={tForm.order} onChange={e => setTForm(f => ({ ...f, order: e.target.value }))} /></div>
            </div>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{t('Vitals in this template')} *</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[...FIXED_VITALS.map(v => ({ key: v.key, label: t(v.label) })), ...items.filter(v => v.active || tForm.vitals.includes(v.id)).map(v => ({ key: v.id, label: v.name }))].map(v => (
                  <div key={v.key} className="flex items-center gap-2">
                    <Checkbox id={`tv-${v.key}`} checked={tForm.vitals.includes(v.key)} onCheckedChange={c => toggleVital(v.key, c === true)} />
                    <Label htmlFor={`tv-${v.key}`} className="font-normal">{v.label}</Label>
                  </div>
                ))}
              </div>
            </fieldset>
            <div className="flex items-center gap-3">
              <Switch id="tActive" checked={tForm.active} onCheckedChange={v => setTForm(f => ({ ...f, active: v }))} />
              <Label htmlFor="tActive">{t('Offer on the quick visit form')}</Label>
            </div>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            {editingTemplate?.id ? <Button variant="ghost" className="text-destructive" onClick={removeTemplate}><Trash2 className="mr-1 h-4 w-4" /> {t('Delete')}</Button> : <span />}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setEditingTemplate(null)}>{t('Cancel')}</Button>
              <Button onClick={saveTemplate} disabled={saving}>{saving ? t('Saving...') : t('Save')}</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
