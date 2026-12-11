"use client";

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { format } from 'date-fns';
import { Edit3, HeartPulse, PlusCircle, Tent, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { camps as campsRepo, quickVisits as visitsRepo, vitalTemplates as templatesRepo } from '@/lib/data';
import { formatDate } from '@/lib/format';
import type { Camp, VitalTemplate } from '@/types/quickVisit';

const today = () => format(new Date(), 'yyyy-MM-dd');
const EMPTY = { name: '', campDate: today(), place: '', notes: '', active: true, template: 'none' };

// Check-up camps outside the hospital: name, date and place, and how many people each one saw.
// Access and the feature switch are checked by PageGuard (src/config/navigation.ts).
export default function CampsPage() {
  const t = useT();
  const { toast } = useToast();
  const [camps, setCamps] = useState<Camp[] | null>(null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [templates, setTemplates] = useState<VitalTemplate[]>([]);
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const [c, n, tpl] = await Promise.all([campsRepo.list(), visitsRepo.campCounts(), templatesRepo.list().catch(() => [] as VitalTemplate[])]);
      setTemplates(tpl);
      setCamps([...c].sort((a, b) => b.campDate.localeCompare(a.campDate)));
      setCounts(n);
    } catch {
      toast({ title: t('Error'), description: t('Could not load camps.'), variant: 'destructive' });
      setCamps([]);
    }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const open = (camp?: Camp) => {
    setForm(camp ? { name: camp.name, campDate: camp.campDate, place: camp.place ?? '', notes: camp.notes ?? '', active: camp.active, template: camp.vitalTemplateId ?? 'none' } : { ...EMPTY, campDate: today() });
    setEditing({ id: camp?.id ?? null });
  };

  const save = async () => {
    if (!form.name.trim()) { toast({ title: t('Check the form'), description: t('Camp name is required.'), variant: 'destructive' }); return; }
    if (!form.campDate) { toast({ title: t('Check the form'), description: t('Camp date is required.'), variant: 'destructive' }); return; }
    const data = { name: form.name.trim(), campDate: form.campDate, place: form.place.trim() || undefined, notes: form.notes.trim() || undefined, active: form.active, vitalTemplateId: form.template === 'none' ? null : form.template };
    setSaving(true);
    try {
      if (editing?.id) await campsRepo.update(editing.id, data);
      else await campsRepo.create(data);
      toast({ title: t('Saved') });
      setEditing(null);
      await load();
    } catch (error) {
      toast({ title: t('Could not save the camp'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally { setSaving(false); }
  };

  if (!camps) return <PageLoading />;

  return (
    <PageBody>
      <PageHeader icon={Tent} title={t('Camps')} description={t('Check-up camps outside the hospital. Add one, then record each person seen from the Quick Visit screen.')}
        actions={<Button onClick={() => open()}><PlusCircle className="mr-2 h-4 w-4" /> {t('Add Camp')}</Button>} />

      <Card>
        <CardContent className="pt-6">
          {camps.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('No camps yet. Add one before you go out.')}</p>
          ) : (
            <ul className="grid gap-3">
              {camps.map(camp => (
                <li key={camp.id} className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium">{camp.name} {!camp.active && <Badge variant="secondary" className="ml-1">{t('Closed')}</Badge>}</p>
                    <p className="text-sm text-muted-foreground">{[formatDate(camp.campDate), camp.place].filter(Boolean).join(' · ')}</p>
                    <p className="text-sm">{t('Seen')}: <strong>{counts.get(camp.id) ?? 0}</strong>{camp.vitalTemplateId && templates.some(x => x.id === camp.vitalTemplateId) ? <span className="text-muted-foreground"> · {templates.find(x => x.id === camp.vitalTemplateId)?.name}</span> : null}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {camp.active && (
                      <Button size="sm" asChild><Link href={`/quick-visits/form?campId=${camp.id}`}><HeartPulse className="mr-1 h-4 w-4" /> {t('New visit')}</Link></Button>
                    )}
                    <Button variant="outline" size="sm" asChild aria-label={t('People seen at {name}', { name: camp.name })}>
                      <Link href={`/quick-visits?camp=${camp.id}`}><Users className="mr-1 h-4 w-4" /> {t('Seen')}</Link>
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => open(camp)} aria-label={t('Edit {name}', { name: camp.name })}><Edit3 className="h-4 w-4" /></Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!editing} onOpenChange={o => { if (!o) setEditing(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editing?.id ? t('Edit Camp') : t('Add Camp')}</DialogTitle></DialogHeader>
          <div className="grid gap-4">
            <div>
              <Label htmlFor="campName">{t('Camp name')} *</Label>
              <Input id="campName" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g., Heart check-up camp, Nandyal" />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="campDate">{t('Date')} *</Label>
                <Input id="campDate" type="date" value={form.campDate} onChange={e => setForm(f => ({ ...f, campDate: e.target.value }))} />
              </div>
              <div>
                <Label htmlFor="campPlace">{t('Place')}</Label>
                <Input id="campPlace" value={form.place} onChange={e => setForm(f => ({ ...f, place: e.target.value }))} placeholder="e.g., Community hall" />
              </div>
            </div>
            {templates.length > 0 && (
              <div>
                <Label>{t('Vitals template')}</Label>
                <Select value={form.template} onValueChange={v => setForm(f => ({ ...f, template: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t('None (all vitals)')}</SelectItem>
                    {templates.filter(x => x.active || x.id === form.template).map(x => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="mt-1 text-xs text-muted-foreground">{t('The visit form starts with these vitals for this camp. It can still be changed per visit.')}</p>
              </div>
            )}
            <div>
              <Label htmlFor="campNotes">{t('Notes')}</Label>
              <Textarea id="campNotes" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
            </div>
            <div className="flex items-center gap-3">
              <Switch id="campActive" checked={form.active} onCheckedChange={v => setForm(f => ({ ...f, active: v }))} />
              <Label htmlFor="campActive">{t('Open (offered when recording visits)')}</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>{t('Cancel')}</Button>
            <Button onClick={save} disabled={saving}>{saving ? t('Saving...') : t('Save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageBody>
  );
}
