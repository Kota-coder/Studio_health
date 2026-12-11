"use client";

import { useEffect, useMemo, useState } from 'react';
import Link from '@/components/app-link';
import { format } from 'date-fns';
import { Edit3, HeartPulse, PlusCircle, Tent, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { camps as campsRepo, quickVisits as visitsRepo } from '@/lib/data';
import { formatDate } from '@/lib/format';
import type { Camp, QuickVisit } from '@/types/quickVisit';

const today = () => format(new Date(), 'yyyy-MM-dd');
const EMPTY = { name: '', campDate: today(), place: '', notes: '', active: true };

// Check-up camps outside the hospital: name, date and place, and how many people each one saw.
// Access and the feature switch are checked by PageGuard (src/config/navigation.ts).
export default function CampsPage() {
  const t = useT();
  const { toast } = useToast();
  const [camps, setCamps] = useState<Camp[] | null>(null);
  const [visits, setVisits] = useState<QuickVisit[]>([]);
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const [c, v] = await Promise.all([campsRepo.list(), visitsRepo.list()]);
      setCamps([...c].sort((a, b) => b.campDate.localeCompare(a.campDate)));
      setVisits(v);
    } catch {
      toast({ title: t('Error'), description: t('Could not load camps.'), variant: 'destructive' });
      setCamps([]);
    }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of visits) if (v.campId) map.set(v.campId, (map.get(v.campId) ?? 0) + 1);
    return map;
  }, [visits]);

  const open = (camp?: Camp) => {
    setForm(camp ? { name: camp.name, campDate: camp.campDate, place: camp.place ?? '', notes: camp.notes ?? '', active: camp.active } : { ...EMPTY, campDate: today() });
    setEditing({ id: camp?.id ?? null });
  };

  const save = async () => {
    if (!form.name.trim()) { toast({ title: t('Check the form'), description: t('Camp name is required.'), variant: 'destructive' }); return; }
    if (!form.campDate) { toast({ title: t('Check the form'), description: t('Camp date is required.'), variant: 'destructive' }); return; }
    const data = { name: form.name.trim(), campDate: form.campDate, place: form.place.trim() || undefined, notes: form.notes.trim() || undefined, active: form.active };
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
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Camp')}</TableHead>
                  <TableHead>{t('Date')}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t('Place')}</TableHead>
                  <TableHead className="text-right">{t('Seen')}</TableHead>
                  <TableHead className="text-right">{t('Actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {camps.map(camp => (
                  <TableRow key={camp.id}>
                    <TableCell className="font-medium">
                      {camp.name} {!camp.active && <Badge variant="secondary" className="ml-1">{t('Closed')}</Badge>}
                    </TableCell>
                    <TableCell>{formatDate(camp.campDate)}</TableCell>
                    <TableCell className="hidden sm:table-cell">{camp.place || '—'}</TableCell>
                    <TableCell className="text-right">{counts.get(camp.id) ?? 0}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        {camp.active && (
                          <Button size="sm" asChild><Link href={`/quick-visits/form?campId=${camp.id}`}><HeartPulse className="mr-1 h-4 w-4" /> {t('New visit')}</Link></Button>
                        )}
                        <Button variant="outline" size="sm" asChild aria-label={t('People seen at {name}', { name: camp.name })}>
                          <Link href={`/quick-visits?camp=${camp.id}`}><Users className="h-4 w-4" /></Link>
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => open(camp)} aria-label={t('Edit {name}', { name: camp.name })}><Edit3 className="h-4 w-4" /></Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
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
