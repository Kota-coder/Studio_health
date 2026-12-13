"use client";

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { differenceInMonths, differenceInYears, format, isValid, parseISO } from 'date-fns';
import { ChevronDown, ClipboardList, HeartPulse, Pill, Printer, Save, SkipForward, Trash2, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { ImageAttachments } from '@/components/registration/image-attachments';
import { OfflineQueueBar, useOfflineQueue } from '@/components/offline-queue';
import { PatientMatchList } from '@/components/quick-visit-link';
import { TemplateFields, templateFindings, type TemplateValue } from '@/components/template-fields';
import { loadTreatmentTemplates } from '@/components/patient/use-load-once';
import { useStaff } from '@/context/AuthContext';
import { useFeatures } from '@/hooks/use-features';
import type { TreatmentTemplate } from '@/config/treatmentTemplates';
import { methodChoices } from '@/types/paymentMethod';
import { useT } from '@/components/language-provider';
import { useToast } from '@/hooks/use-toast';
import { camps as campsRepo, medications as medicationsRepo, patients as patientsRepo, paymentMethods as paymentMethodsRepo, quickVisits as visitsRepo, staff as staffRepo, testCatalog, vitalTemplates as templatesRepo, vitalTypes as vitalsRepo, type PatientMatch } from '@/lib/data';
import { formatINR, patientDisplayId } from '@/lib/format';
import { enqueue, offlineSupported } from '@/lib/offline/queue';
import { isNetworkError, loadRefData, saveRefData, type PickMedicine, type RefData, type TeamMember } from '@/lib/offline/refdata';
import { sellingPriceOf } from '@/lib/pricing';
import { uploadNewImages } from '@/lib/storage';
import { bmi, isCardiacTest, vitalFlags } from '@/lib/vitals';
import { cn } from '@/lib/utils';
import { LEAD_STATUSES, type CustomVital, type VitalTemplate, type VitalType, type Camp, type EcgResult, type LeadStatus, type QuickVisit, type QuickVisitMedicine, type QuickVisitTest, type VisitType } from '@/types/quickVisit';
import type { MedicalTestCatalogItem } from '@/types/medicalTestCatalogItem';

const today = () => format(new Date(), 'yyyy-MM-dd');
const num = (text: string) => (text.trim() === '' ? null : Number(text));
const GENDERS = ['Male', 'Female', 'Other'];

interface Fields {
  name: string; dob: string; age: string; gender: string; mobile: string;
  sys: string; dia: string; pulse: string; temp: string; spo2: string; weight: string; height: string; sugar: string; sugarType: '' | 'Fasting' | 'Random';
  ecgResult: EcgResult; ecgNotes: string; notes: string; advice: string;
  followUp: boolean; followUpNote: string; leadStatus: LeadStatus; contactConsent: boolean; recordConsent: boolean;
}
const EMPTY: Fields = {
  name: '', dob: '', age: '', gender: '', mobile: '', sys: '', dia: '', pulse: '', temp: '', spo2: '', weight: '', height: '', sugar: '', sugarType: '',
  ecgResult: 'Not done', ecgNotes: '', notes: '', advice: '', followUp: false, followUpNote: '', leadStatus: 'New', contactConsent: false, recordConsent: false,
};

// [label, key, placeholder, min, max]
const VITALS: Array<[string, keyof Fields, string, number, number]> = [
  ['BP upper', 'sys', 'mmHg', 50, 300], ['BP lower', 'dia', 'mmHg', 30, 200], ['Pulse', 'pulse', '/min', 20, 250], ['Temp °F', 'temp', '°F', 90, 110],
  ['SpO₂', 'spo2', '%', 50, 100], ['Weight', 'weight', 'kg', 1, 300], ['Height', 'height', 'cm', 30, 250], ['Sugar', 'sugar', 'mg/dL', 20, 800],
];

// Which template key each vital field belongs to (blood pressure is two fields).
const TEMPLATE_KEY: Partial<Record<keyof Fields, string>> = { sys: 'bp', dia: 'bp', pulse: 'pulse', temp: 'temperature', spo2: 'spo2', weight: 'weight', height: 'height', sugar: 'sugar' };
const LAST_TEMPLATE_KEY = 'seva.quickVisit.template';
// The people working today: picked once a day on this device, offered as the doctor and helpers on every visit.
// It is keyed by the date, so tomorrow starts empty and someone else can be picked.
const todayKey = () => new Date().toLocaleDateString('en-CA');
const dayTeam = {
  read: (): number[] | null => { try { const v = JSON.parse(localStorage.getItem('seva.quickVisit.dayTeam') ?? 'null'); return v && v.date === todayKey() && Array.isArray(v.ids) ? v.ids : null; } catch { return null; } },
  write: (ids: number[]) => { try { localStorage.setItem('seva.quickVisit.dayTeam', JSON.stringify({ date: todayKey(), ids })); } catch { /* storage blocked */ } },
};
// What this device used last (the team, the payment method, the care note template for each test), so a camp
// that runs all day with the same people and the same tests does not pick them again for every person.
const memory = {
  read<T>(key: string, fallback: T): T { try { return JSON.parse(localStorage.getItem(`seva.quickVisit.${key}`) ?? 'null') ?? fallback; } catch { return fallback; } },
  write(key: string, value: unknown) { try { localStorage.setItem(`seva.quickVisit.${key}`, JSON.stringify(value)); } catch { /* storage blocked */ } },
};
const lastTemplate = () => { try { return localStorage.getItem(LAST_TEMPLATE_KEY) ?? ''; } catch { return ''; } };

// One screen for a quick check-up, in the hospital (Outpatient) or at a camp: who, vitals, ECG,
// tests, advice and follow-up. "Save & next" clears the form for the next person.
export default function QuickVisitFormPage() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();
  const editId = params.get('id');

  const [visitType, setVisitType] = useState<VisitType>(params.get('campId') ? 'Camp' : 'Outpatient');
  const [campId, setCampId] = useState(params.get('campId') ?? '');
  const [f, setF] = useState<Fields>(EMPTY);
  const [visitDate, setVisitDate] = useState(today());
  const [ecgImages, setEcgImages] = useState<string[]>([]);
  const [chosen, setChosen] = useState<QuickVisitTest[]>([]);
  const [testSearch, setTestSearch] = useState('');
  const [medList, setMedList] = useState<PickMedicine[]>([]); // the pharmacy list, to pick from
  const [rx, setRx] = useState<QuickVisitMedicine[]>([]); // medicines prescribed on this visit
  const [medSearch, setMedSearch] = useState('');
  const { isOn } = useFeatures();
  const prescribing = isOn('pharmacyOrders') && isOn('medications');
  const [fee, setFee] = useState('');
  const [feeTouched, setFeeTouched] = useState(false);
  const [feePaid, setFeePaid] = useState(false);
  const [camps, setCamps] = useState<Camp[]>([]);
  const [catalog, setCatalog] = useState<MedicalTestCatalogItem[]>([]);
  // The extra vitals set up by the Admin (Setup → Vitals), and the readings typed for them.
  const [vitalList, setVitalList] = useState<VitalType[]>([]);
  // The vitals template picked for this visit ('' = every vital), and the ones that can be picked.
  const [templates, setTemplates] = useState<VitalTemplate[]>([]);
  const [templateId, setTemplateId] = useState('');
  const currentUser = useStaff();
  // Who saw the person and who helped; the care note templates for a test's findings; how the fee was paid.
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [doctorId, setDoctorId] = useState('');
  const [assistIds, setAssistIds] = useState<number[]>([]);
  const [careTemplates, setCareTemplates] = useState<TreatmentTemplate[]>([]);
  const [openTests, setOpenTests] = useState<string[]>([]);
  const [payOptions, setPayOptions] = useState<string[]>([]);
  const [payMethod, setPayMethod] = useState('');
  const [dayIds, setDayIds] = useState<number[] | null>(null);
  const [teamOpen, setTeamOpen] = useState(false);
  const [teamDraft, setTeamDraft] = useState<number[]>([]);
  const [teamSearch, setTeamSearch] = useState('');
  const [extra, setExtra] = useState<Record<string, string>>({});
  const [existing, setExisting] = useState<QuickVisit | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [savedCount, setSavedCount] = useState(0);
  const queue = useOfflineQueue();
  // The patient record this person turns out to be (they came before and are already registered).
  const [link, setLink] = useState<{ id: number; label: string } | null>(null);
  const [matches, setMatches] = useState<PatientMatch[]>([]);

  useEffect(() => {
    // Camps and the price list are kept on the device so this screen also opens without internet.
    const load = async () => {
      // No connection: don't wait for the database client to give up, use what was saved.
      const offlineData = !editId && !navigator.onLine ? loadRefData() : null;
      const fromDevice = (d: RefData) => ({ c: d.camps, tests: d.tests, visit: null as QuickVisit | null, vitals: d.vitals ?? [], tpls: d.templates ?? [], care: d.careTemplates ?? [], team: d.team ?? [], methods: d.payMethods ?? [], meds: d.medicines ?? [] });
      if (offlineData) return fromDevice(offlineData);
      try {
        const [c, tests, visit, vitals, tpls, care, members, methods, medRows] = await Promise.all([
          campsRepo.list(), testCatalog.list(), editId ? visitsRepo.get(editId) : Promise.resolve(null), vitalsRepo.list(), templatesRepo.list(),
          loadTreatmentTemplates(), staffRepo.list(), paymentMethodsRepo.list(), medicationsRepo.list().catch(() => []),
        ]);
        const medicines: PickMedicine[] = medRows.map(m => ({ id: m.id, name: m.name, unit: m.unitOfMeasure }));
        const teamList: TeamMember[] = members.map(m => ({ id: m.id, name: m.name, role: m.role }));
        const careList = care.filter(x => x.id !== 'none');
        const methodNames = methodChoices(methods, 'Bills');
        saveRefData(c, tests, { vitals, templates: tpls, careTemplates: careList, team: teamList, payMethods: methodNames, medicines });
        return { c, tests, visit, vitals, tpls, care: careList, team: teamList, methods: methodNames, meds: medicines };
      } catch (error) {
        const saved = !editId && isNetworkError(error) ? loadRefData() : null;
        if (!saved) throw error;
        return fromDevice(saved);
      }
    };
    load()
      .then(({ c, tests, visit, vitals, tpls, care, team: members, methods, meds }) => {
        setVitalList(vitals.filter(v => v.active));
        setMedList(meds);
        setCareTemplates(care);
        setTeam(members);
        setPayOptions(methods);
        // The people: an edited visit keeps its own; a new one starts from today's team.
        const ids = dayTeam.read();
        setDayIds(ids);
        if (visit) {
          setDoctorId(visit.doctorStaffId != null ? String(visit.doctorStaffId) : '');
          setAssistIds(visit.assistingStaffIds ?? []);
        } else applyDay(ids, members);
        const remembered = memory.read<string>('payMethod', '');
        setPayMethod(visit?.feePaymentMethod || (methods.includes(remembered) ? remembered : methods[0] ?? ''));
        const activeTemplates = tpls.filter(x => x.active);
        setTemplates(activeTemplates);
        // Start from the edited visit's template, else the camp's own, else the one used last on this device.
        const wanted = visit ? visit.vitalTemplateId : c.find(x => x.id === params.get('campId'))?.vitalTemplateId || lastTemplate();
        setTemplateId(wanted && activeTemplates.some(x => x.id === wanted) ? wanted : '');
        setCamps(c.filter(x => x.active || x.id === visit?.campId));
        setCatalog(tests.filter(x => x.serviceType !== 'Room'));
        if (editId && !visit) { toast({ title: t('Visit not found'), variant: 'destructive' }); router.replace('/quick-visits'); return; }
        if (visit) {
          setExisting(visit);
          if (visit.convertedPatientId) setLink({ id: visit.convertedPatientId, label: `${t('Patient')} ${patientDisplayId(visit.convertedPatientId)}` });
          setVisitType(visit.visitType); setCampId(visit.campId ?? ''); setVisitDate(visit.visitDate);
          setF({
            name: visit.name, dob: visit.dateOfBirth ?? '', age: visit.age?.toString() ?? '', gender: visit.gender ?? '', mobile: visit.mobileNumber ?? '',
            sys: visit.bpSystolic?.toString() ?? '', dia: visit.bpDiastolic?.toString() ?? '', pulse: visit.pulse?.toString() ?? '', temp: visit.temperatureF?.toString() ?? '',
            spo2: visit.spo2?.toString() ?? '', weight: visit.weightKg?.toString() ?? '', height: visit.heightCm?.toString() ?? '', sugar: visit.bloodSugar?.toString() ?? '',
            sugarType: visit.sugarType ?? '', ecgResult: visit.ecgResult, ecgNotes: visit.ecgNotes ?? '', notes: visit.notes ?? '', advice: visit.advice ?? '',
            followUp: visit.followUp, followUpNote: visit.followUpNote ?? '', leadStatus: visit.leadStatus, contactConsent: visit.contactConsent, recordConsent: true,
          });
          setEcgImages(visit.attachments);
          setExtra(Object.fromEntries((visit.customVitals ?? []).map(c => [c.id, String(c.value)])));
          setChosen(visit.tests);
          setRx(visit.medicines ?? []);
          setFee(String(visit.fee)); setFeeTouched(true); setFeePaid(visit.feePaid);
        }
      })
      .catch(error => toast({ title: t('Error'), description: isNetworkError(error) ? t('Open this screen once with internet first, so the camps and test prices can be kept for offline use.') : t('Could not load the form.'), variant: 'destructive' }))
      .finally(() => setLoading(false));
  }, [editId, params, router, toast, t, currentUser]);

  const set = <K extends keyof Fields>(key: K, value: Fields[K]) => setF(prev => ({ ...prev, [key]: value }));

  // Looks for an existing patient with the same mobile number or full name while the details are
  // typed, so a returning person is linked to their record instead of becoming a stranger.
  useEffect(() => {
    if (link || !queue.online) { setMatches([]); return; }
    const digits = f.mobile.replace(/\D/g, '');
    if (digits.length < 7 && f.name.trim().split(/\s+/).length < 2) { setMatches([]); return; }
    const timer = setTimeout(() => {
      patientsRepo.findMatchesForPerson({ name: f.name, mobileNumber: f.mobile }).then(setMatches).catch(() => setMatches([]));
    }, 600);
    return () => clearTimeout(timer);
  }, [f.name, f.mobile, link, queue.online]);

  // Camp visits are free unless a fee is typed; outpatient visits total the ticked tests until the fee is edited.
  const testsTotal = chosen.reduce((sum, x) => sum + x.price, 0);
  useEffect(() => {
    if (feeTouched) return;
    setFee(visitType === 'Camp' ? '' : testsTotal ? String(testsTotal) : '');
  }, [visitType, testsTotal, feeTouched]);

  const toggleTest = (item: MedicalTestCatalogItem) =>
    setChosen(prev => {
      if (prev.some(x => x.testId === item.id)) return prev.filter(x => x.testId !== item.id);
      // A test that always uses the same care note template gets it again without choosing.
      const last = memory.read<Record<string, string>>('testTemplates', {})[item.id];
      return [...prev, { testId: item.id, name: item.name, price: sellingPriceOf(item), ...(last && careTemplates.some(c => c.id === last) ? { templateId: last } : {}) }];
    });
  // Today's doctor is the one doctor on the team (or the signed-in doctor if there are several); everyone else on
  // the team is a helper by default. Each visit can untick someone.
  function applyDay(ids: number[] | null, members: TeamMember[]) {
    const people = members.filter(m => ids?.includes(m.id));
    const doctors = people.filter(m => m.role === 'Doctor');
    const doctor = doctors.length === 1 ? doctors[0] : doctors.find(m => m.id === currentUser.id) ?? null;
    setDoctorId(doctor ? String(doctor.id) : '');
    setAssistIds(people.filter(m => m.id !== doctor?.id && m.role !== 'Doctor').map(m => m.id));
  }
  const patchTest = (testId: string, patch: Partial<QuickVisitTest>) => setChosen(prev => prev.map(x => x.testId === testId ? { ...x, ...patch } : x));
  const pickFindingsTemplate = (testId: string, id: string) => {
    patchTest(testId, { templateId: id === 'none' ? undefined : id, templateFieldsData: {} });
    memory.write('testTemplates', { ...memory.read<Record<string, string>>('testTemplates', {}), [testId]: id === 'none' ? '' : id });
  };
  // Today's team: who is offered as the doctor and as helpers (an edited visit keeps its own people too).
  const visibleTeam = useMemo(() => team.filter(m => dayIds?.includes(m.id) || String(m.id) === doctorId || assistIds.includes(m.id)), [team, dayIds, doctorId, assistIds]);
  const doctorOptions = useMemo(() => visibleTeam.filter(m => m.role === 'Doctor'), [visibleTeam]);
  const helperOptions = useMemo(() => visibleTeam.filter(m => String(m.id) !== doctorId), [visibleTeam, doctorId]);
  const saveTeam = () => { dayTeam.write(teamDraft); setDayIds(teamDraft); applyDay(teamDraft, team); setTeamOpen(false); };

  const cardiac = useMemo(() => catalog.filter(x => isCardiacTest(x.name, x.category)), [catalog]);
  const others = useMemo(() => {
    const q = testSearch.trim().toLowerCase();
    if (!q) return [];
    return catalog.filter(x => !cardiac.includes(x) && (x.name.toLowerCase().includes(q) || x.category.toLowerCase().includes(q))).slice(0, 8);
  }, [catalog, cardiac, testSearch]);

  const flags = vitalFlags({
    bpSystolic: num(f.sys), bpDiastolic: num(f.dia), pulse: num(f.pulse), temperatureF: num(f.temp), spo2: num(f.spo2), bloodSugar: num(f.sugar), sugarType: f.sugarType,
  });
  const bmiValue = bmi(num(f.weight), num(f.height));

  // Age comes from the date of birth, on the day of the visit; it is typed only when the date is not known.
  const dobDate = f.dob ? parseISO(f.dob) : null;
  const dobOk = !!dobDate && isValid(dobDate) && f.dob >= '1900-01-01' && f.dob <= visitDate;
  const ageFromDob = dobOk ? differenceInYears(parseISO(visitDate), dobDate!) : null;
  const monthsOld = dobOk && ageFromDob === 0 ? differenceInMonths(parseISO(visitDate), dobDate!) : null;
  const tpl = templates.find(x => x.id === templateId);
  const shows = (key: keyof Fields) => !tpl || tpl.vitals.includes(TEMPLATE_KEY[key] ?? '') || (f[key] as string).trim() !== '';
  const showsExtra = (id: string) => !tpl || tpl.vitals.includes(id) || (extra[id] ?? '').trim() !== '';
  const pickTemplate = (value: string) => {
    const id = value === 'all' ? '' : value;
    setTemplateId(id);
    try { localStorage.setItem(LAST_TEMPLATE_KEY, id); } catch { /* storage blocked */ }
  };
  const pickCamp = (id: string) => {
    setCampId(id);
    const own = camps.find(c => c.id === id)?.vitalTemplateId;
    if (own && templates.some(x => x.id === own)) setTemplateId(own);
  };

  const validate = (): string[] => {
    const problems: string[] = [];
    if (!f.name.trim()) problems.push(t('Name is required.'));
    if (f.dob) {
      if (!dobDate || !isValid(dobDate) || f.dob < '1900-01-01') problems.push(t('Enter a valid date of birth.'));
      else if (f.dob > visitDate) problems.push(t('The date of birth cannot be after the visit.'));
      else if (ageFromDob! > 120) problems.push(t('Age must be a whole number from 0 to 120.'));
    } else {
      const age = num(f.age);
      if (age !== null && (!Number.isInteger(age) || age < 0 || age > 120)) problems.push(t('Age must be a whole number from 0 to 120.'));
    }
    if (f.mobile.trim() && !/^[0-9\s\-()+]{10,15}$/.test(f.mobile.trim())) problems.push(t('Enter a valid mobile number.'));
    if (f.contactConsent && !f.mobile.trim()) problems.push(t('A mobile number is needed to contact this person.'));
    if (visitType === 'Camp' && !campId) problems.push(t('Choose the camp.'));
    if ((num(fee) ?? 0) > 0 && feePaid && payOptions.length > 0 && !payMethod) problems.push(t('Choose the payment method'));
    for (const [label, key, , min, max] of VITALS) {
      const v = num(f[key] as string);
      if (v !== null && (Number.isNaN(v) || v < min || v > max)) problems.push(t('{name} should be between {min} and {max}.', { name: t(label), min, max }));
    }
    if ((f.sys.trim() === '') !== (f.dia.trim() === '')) problems.push(t('Enter both BP numbers, or neither.'));
    const feeValue = num(fee);
    if (feeValue !== null && (Number.isNaN(feeValue) || feeValue < 0)) problems.push(t('The fee cannot be negative.'));
    if (!f.recordConsent) problems.push(t('Confirm the person agrees to have the check-up recorded.'));
    return problems;
  };

  const save = async (then: 'next' | 'print' | 'list') => {
    const problems = validate();
    setErrors(problems);
    if (problems.length) { toast({ title: t('Check the form'), description: problems[0], variant: 'destructive' }); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    setSaving(true);
    // Readings for the extra vitals; ones for a vital that has since been switched off are kept on an edited visit.
    const customVitals: CustomVital[] = [
      ...(existing?.customVitals ?? []).filter(c => !vitalList.some(v => v.id === c.id)),
      ...vitalList.flatMap(v => { const n = num(extra[v.id] ?? ''); return n === null || Number.isNaN(n) ? [] : [{ id: v.id, name: v.name, unit: v.unit, value: n }]; }),
    ];
    const doctor = team.find(m => String(m.id) === doctorId) ?? (existing?.doctorStaffId != null && String(existing.doctorStaffId) === doctorId ? { id: existing.doctorStaffId, name: existing.doctorName ?? '' } : null);
    const helpers = assistIds.map(id => team.find(m => m.id === id) ?? (existing?.assistingStaffIds ?? []).map((sid, i) => ({ id: sid, name: existing?.assistingStaffNames?.[i] ?? '' })).find(m => m.id === id)).filter((m): m is { id: number; name: string } => !!m);
    // Findings: label/value pairs next to the template that was used, so the slip and the export need no template.
    const withFindings: QuickVisitTest[] = chosen.map(x => {
      const tpl = careTemplates.find(c => c.id === x.templateId);
      if (!tpl) return { testId: x.testId, name: x.name, price: x.price, ...(x.result?.trim() ? { result: x.result.trim() } : {}) };
      return { ...x, result: x.result?.trim() || undefined, templateName: tpl.name, findings: templateFindings(tpl.careNoteFields, (x.templateFieldsData ?? {}) as Record<string, TemplateValue>) };
    });
    const build = (attachments: string[]): Omit<QuickVisit, 'id'> => ({
      campId: visitType === 'Camp' ? campId : null, visitType, visitDate, name: f.name.trim(),
      dateOfBirth: f.dob || null, age: ageFromDob ?? num(f.age), gender: f.gender || '', mobileNumber: f.mobile.trim(),
      bpSystolic: num(f.sys), bpDiastolic: num(f.dia), pulse: num(f.pulse), temperatureF: num(f.temp), spo2: num(f.spo2),
      weightKg: num(f.weight), heightCm: num(f.height), bloodSugar: num(f.sugar), sugarType: num(f.sugar) === null ? '' : f.sugarType,
      ecgResult: f.ecgResult, ecgNotes: f.ecgNotes.trim(), tests: withFindings, medicines: rx.map(m => ({ ...m, dosage: m.dosage.trim() })), notes: f.notes.trim(), advice: f.advice.trim(),
      followUp: f.followUp, followUpNote: f.followUp ? f.followUpNote.trim() : '', leadStatus: f.leadStatus, contactConsent: f.contactConsent,
      customVitals, vitalTemplateId: templateId || null,
      doctorStaffId: doctor?.id ?? null, doctorName: doctor?.name ?? '',
      assistingStaffIds: helpers.map(m => m.id), assistingStaffNames: helpers.map(m => m.name),
      attachments, fee: num(fee) ?? 0, feePaid: (num(fee) ?? 0) > 0 && feePaid,
      feePaymentMethod: (num(fee) ?? 0) > 0 && feePaid ? payMethod : '',
      convertedPatientId: link?.id ?? null, patientAlreadyRegistered: link ? (existing?.convertedPatientId === link.id ? !!existing.patientAlreadyRegistered : true) : false,
    });
    if ((num(fee) ?? 0) > 0 && feePaid && payMethod) memory.write('payMethod', payMethod);
    const clearForNext = () => {
      setF(EMPTY); setExtra({}); setLink(null); setMatches([]);
      setEcgImages([]); setChosen([]); setTestSearch(''); setRx([]); setMedSearch(''); setFee(''); setFeeTouched(false); setFeePaid(false); setErrors([]);
      setSavedCount(c => c + 1);
      setSaving(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    // No connection: keep the visit, locked, on this device; it is sent when the internet is back.
    const saveOnDevice = async () => {
      if (!offlineSupported()) { toast({ title: t('This browser cannot save visits without internet.'), variant: 'destructive' }); setSaving(false); return; }
      if (!(await queue.ask())) { setSaving(false); return; }
      await enqueue(build(ecgImages));
      await queue.refresh();
      toast({ title: t('Saved on this device'), description: t('{name} will be sent when you are back online.', { name: f.name.trim() }) });
      clearForNext();
    };
    try {
      if (!existing && !navigator.onLine) { await saveOnDevice(); return; }
      let saved: QuickVisit;
      try {
        const attachments = await uploadNewImages(ecgImages, 'quick-visits');
        const data = build(attachments);
        saved = existing ? await visitsRepo.update(existing.id, data) : await visitsRepo.create(data);
      } catch (error) {
        if (!existing && isNetworkError(error)) { await saveOnDevice(); return; }
        throw error;
      }
      toast({ title: t('Saved'), description: f.name.trim() });
      if (then === 'print') { router.push(`/quick-visits/print?id=${saved.id}`); return; }
      if (then === 'list' || existing) { router.push('/quick-visits'); return; }
      clearForNext();
    } catch (error) {
      toast({ title: t('Could not save the visit'), description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
      setSaving(false);
    }
  };

  if (loading) return <PageLoading />;

  const flagClass = (sev: 'watch' | 'urgent') => (sev === 'urgent' ? 'bg-destructive text-destructive-foreground' : 'bg-amber-500 text-white');

  return (
    <PageBody width="narrow">
      <PageHeader icon={HeartPulse} back={{ href: '/quick-visits', label: t('Quick Visits') }}
        title={existing ? t('Edit Quick Visit') : t('Quick Visit')}
        description={savedCount > 0 ? t('{count} saved in this sitting. Next person:', { count: savedCount }) : t('A fast check-up: who, vitals, ECG, tests and advice on one screen.')} />

      <OfflineQueueBar queue={queue} />
      {queue.dialog}

      {errors.length > 0 && (
        <div role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          <ul className="list-disc pl-5">{errors.map(e => <li key={e}>{e}</li>)}</ul>
        </div>
      )}

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">{t('Where')}</CardTitle></CardHeader>
        <CardContent className="grid gap-4">
          <div role="radiogroup" aria-label={t('Visit type')} className="grid grid-cols-2 gap-2">
            {(['Outpatient', 'Camp'] as VisitType[]).map(type => (
              <Button key={type} type="button" role="radio" aria-checked={visitType === type} variant={visitType === type ? 'default' : 'outline'} onClick={() => setVisitType(type)}>
                {type === 'Outpatient' ? t('In the hospital (OP)') : t('At a camp')}
              </Button>
            ))}
          </div>
          {visitType === 'Camp' && (
            <div>
              <Label>{t('Camp')} *</Label>
              {camps.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('No open camps. Add one under Camps first.')}</p>
              ) : (
                <Select value={campId} onValueChange={pickCamp}>
                  <SelectTrigger><SelectValue placeholder={t('Choose the camp')} /></SelectTrigger>
                  <SelectContent>{camps.map(c => <SelectItem key={c.id} value={c.id}>{c.name} · {c.campDate}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">{t('Person')}</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <div className="col-span-2">
            <Label htmlFor="qvName">{t('Name')} *</Label>
            <Input id="qvName" autoComplete="off" value={f.name} onChange={e => set('name', e.target.value)} />
          </div>
          <div className="col-span-2">
            <Label htmlFor="qvDob">{t('Date of birth')}</Label>
            <Input id="qvDob" type="date" value={f.dob} min="1900-01-01" max={visitDate} onChange={e => set('dob', e.target.value)} />
            <p id="qvAgeHelp" className="mt-1 text-xs text-muted-foreground">{f.dob ? t('Age is worked out from the date of birth.') : t('Do not know it? Leave it empty and type the age.')}</p>
          </div>
          <div>
            <Label htmlFor="qvAge">{t('Age')}</Label>
            {ageFromDob !== null
              ? <Input id="qvAge" readOnly tabIndex={-1} className="bg-muted" value={monthsOld !== null ? `${monthsOld} ${t('months')}` : String(ageFromDob)} aria-describedby="qvAgeHelp" />
              : <Input id="qvAge" inputMode="numeric" value={f.age} aria-describedby="qvAgeHelp" onChange={e => set('age', e.target.value.replace(/\D/g, '').slice(0, 3))} />}
          </div>
          <div>
            <Label>{t('Gender')}</Label>
            <Select value={f.gender} onValueChange={v => set('gender', v)}>
              <SelectTrigger><SelectValue placeholder="—" /></SelectTrigger>
              <SelectContent>{GENDERS.map(g => <SelectItem key={g} value={g}>{t(g)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="col-span-2">
            <Label htmlFor="qvMobile">{t('Mobile number')}</Label>
            <Input id="qvMobile" type="tel" inputMode="tel" value={f.mobile} onChange={e => set('mobile', e.target.value)} />
          </div>
          {(link || matches.length > 0) && (
            <div className="col-span-2 grid gap-2 rounded-md border border-primary/40 bg-primary/5 p-3 md:col-span-4">
              {link ? (
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span>{t('Linked to')} <strong>{link.label}</strong>. {t('This check-up will be on their patient record.')}</span>
                  <Button type="button" variant="outline" size="sm" onClick={() => setLink(null)}>{t('Remove link')}</Button>
                </div>
              ) : (
                <>
                  <p className="text-sm font-medium">{t('Already a patient here? Link this check-up to their record.')}</p>
                  <PatientMatchList matches={matches} onPick={m => { setLink({ id: m.id, label: `${m.firstName} ${m.lastName} (ID ${patientDisplayId(m.id)})` }); setMatches([]); }} />
                </>
              )}
            </div>
          )}
          <div className="col-span-2">
            <Label htmlFor="qvDate">{t('Date')}</Label>
            <Input id="qvDate" type="date" value={visitDate} max={today()} onChange={e => setVisitDate(e.target.value)} />
          </div>
        </CardContent>
      </Card>

      {team.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-3">
            <CardTitle className="text-base">{t('Seen by')}</CardTitle>
            <Button type="button" size="sm" variant="outline" onClick={() => { setTeamDraft(dayIds ?? []); setTeamSearch(''); setTeamOpen(true); }}>
              <Users className="mr-2 h-4 w-4" /> {dayIds && dayIds.length > 0 ? t("Edit today's team") : t('Choose who is working today')}
            </Button>
          </CardHeader>
          <CardContent className="grid gap-4">
            {visibleTeam.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('Pick the few people working today. Only they are offered here, and tomorrow starts fresh.')}</p>
            ) : (
              <>
                <div className="max-w-sm">
                  <Label>{t('Doctor')}</Label>
                  <Select value={doctorId || 'none'} onValueChange={v => { setDoctorId(v === 'none' ? '' : v); setAssistIds(ids => ids.filter(id => String(id) !== v)); }}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('Not recorded')}</SelectItem>
                      {doctorOptions.map(m => <SelectItem key={m.id} value={String(m.id)}>{m.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                {helperOptions.length > 0 && (
                  <div>
                    <Label>{t('Staff who helped')}</Label>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {helperOptions.map(m => {
                        const on = assistIds.includes(m.id);
                        return (
                          <Button key={m.id} type="button" size="sm" aria-pressed={on} variant={on ? 'default' : 'outline'}
                            onClick={() => setAssistIds(ids => ids.includes(m.id) ? ids.filter(id => id !== m.id) : [...ids, m.id])}>
                            {m.name} <span className="ml-1 text-xs opacity-80">{t(m.role)}</span>
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-col gap-2 space-y-0 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-base">{t('Vitals')}</CardTitle>
          {templates.length > 0 && (
            <div className="flex items-center gap-2">
              <Label htmlFor="qvTemplate" className="text-sm font-normal text-muted-foreground">{t('Template')}</Label>
              <Select value={templateId || 'all'} onValueChange={pickTemplate}>
                <SelectTrigger id="qvTemplate" className="w-full min-w-44 sm:w-56"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('All vitals')}</SelectItem>
                  {templates.map(x => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {VITALS.filter(([, key]) => shows(key)).map(([label, key, unit, min, max]) => (
              <div key={key}>
                <Label htmlFor={`qv-${key}`}>{t(label)} <span className="text-xs text-muted-foreground">({unit})</span></Label>
                <Input id={`qv-${key}`} inputMode="decimal" value={f[key] as string} min={min} max={max} onChange={e => set(key, e.target.value.replace(/[^0-9.]/g, '') as never)} />
              </div>
            ))}
          </div>
          {vitalList.some(v => showsExtra(v.id)) && (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {vitalList.filter(v => showsExtra(v.id)).map(v => (
                <div key={v.id}>
                  <Label htmlFor={`qv-x-${v.id}`}>{v.name}{v.unit ? <span className="text-xs text-muted-foreground"> ({v.unit})</span> : null}</Label>
                  <Input id={`qv-x-${v.id}`} inputMode="decimal" value={extra[v.id] ?? ''} onChange={e => setExtra(prev => ({ ...prev, [v.id]: e.target.value.replace(/[^0-9.]/g, '') }))} />
                </div>
              ))}
            </div>
          )}
          {f.sugar.trim() !== '' && (
            <div role="radiogroup" aria-label={t('Sugar type')} className="flex gap-2">
              {(['Fasting', 'Random'] as const).map(type => (
                <Button key={type} type="button" size="sm" role="radio" aria-checked={f.sugarType === type} variant={f.sugarType === type ? 'default' : 'outline'} onClick={() => set('sugarType', type)}>{t(type)}</Button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2" aria-live="polite">
            {bmiValue !== null && <Badge variant="outline">BMI {bmiValue}</Badge>}
            {flags.map(flag => <Badge key={flag.label} className={cn(flagClass(flag.severity))}>{t(flag.label)}</Badge>)}
            {vitalList.map(v => {
              const n = num(extra[v.id] ?? '');
              if (n === null || Number.isNaN(n)) return null;
              const off = v.normalHigh != null && n > v.normalHigh ? t('high') : v.normalLow != null && n < v.normalLow ? t('low') : '';
              return off ? <Badge key={v.id} className={cn(flagClass('watch'))}>{v.name} {off}</Badge> : null;
            })}
            {flags.length === 0 && bmiValue === null && <span className="text-sm text-muted-foreground">{t('Readings outside the normal range are flagged here.')}</span>}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">{t('Tests')}</CardTitle></CardHeader>
        <CardContent className="grid gap-4">
          <div>
            {cardiac.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {cardiac.map(item => {
                  const on = chosen.some(x => x.testId === item.id);
                  return (
                    <Button key={item.id} type="button" size="sm" aria-pressed={on} variant={on ? 'default' : 'outline'} onClick={() => toggleTest(item)}>
                      {item.name} <span className="ml-1 text-xs opacity-80">{formatINR(sellingPriceOf(item), { whole: true })}</span>
                    </Button>
                  );
                })}
              </div>
            )}
            <Input className="mt-3" aria-label={t('Search other tests')} placeholder={t('Search other tests')} value={testSearch} onChange={e => setTestSearch(e.target.value)} />
            {others.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {others.map(item => {
                  const on = chosen.some(x => x.testId === item.id);
                  return <Button key={item.id} type="button" size="sm" aria-pressed={on} variant={on ? 'default' : 'outline'} onClick={() => toggleTest(item)}>{item.name} <span className="ml-1 text-xs opacity-80">{formatINR(sellingPriceOf(item), { whole: true })}</span></Button>;
                })}
              </div>
            )}
            {chosen.length > 0 && (
              <p className="mt-2 text-sm text-muted-foreground">{t('Chosen')}: {chosen.map(x => x.name).join(', ')} · {formatINR(testsTotal, { whole: true })}</p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">{t('Results')}</CardTitle></CardHeader>
        <CardContent className="grid gap-4">
          {chosen.length === 0 && <p className="text-sm text-muted-foreground">{t('Tick the tests above and their results are entered here.')}</p>}
          {chosen.map(x => {
            const tpl = careTemplates.find(c => c.id === x.templateId);
            const open = openTests.includes(x.testId) || !!tpl;
            return (
              <div key={x.testId} className="rounded-md border p-3">
                <Label htmlFor={`qv-result-${x.testId}`} className="text-sm font-medium">{x.name}</Label>
                <Textarea id={`qv-result-${x.testId}`} className="mt-1" rows={2} value={x.result ?? ''} placeholder={t('Result, e.g., ST changes in V4–V6')}
                  onChange={e => patchTest(x.testId, { result: e.target.value })} />
                {careTemplates.length > 0 && (
                  <div className="mt-2">
                    <button type="button" className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground" aria-expanded={open}
                      onClick={() => setOpenTests(o => o.includes(x.testId) ? o.filter(id => id !== x.testId) : [...o, x.testId])}>
                      <ClipboardList className="h-4 w-4 shrink-0" /> {tpl ? `${t('Findings template')}: ${tpl.name}` : t('Use a care note template')}
                      <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
                    </button>
                    {open && (
                      <div className="mt-3 grid gap-3">
                        <div className="max-w-sm">
                          <Label>{t('Findings template')}</Label>
                          <Select value={x.templateId || 'none'} onValueChange={v => pickFindingsTemplate(x.testId, v)}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">{t('No template')}</SelectItem>
                              {careTemplates.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </div>
                        {tpl && (
                          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                            <TemplateFields fields={tpl.careNoteFields} values={(x.templateFieldsData ?? {}) as Record<string, TemplateValue>} showRequired={false}
                              idPrefix={`qvf-${x.testId}`} onChange={(fieldId, value) => patchTest(x.testId, { templateFieldsData: { ...(x.templateFieldsData ?? {}), [fieldId]: value as string | number } })} />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <ImageAttachments images={ecgImages} onChange={setEcgImages} itemLabel={t('Report')} uploadedTitle={t('Photo added')} />
        </CardContent>
      </Card>

      {prescribing && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><Pill className="h-4 w-4" />{t('Medicines')}</CardTitle></CardHeader>
          <CardContent className="grid gap-3">
            <p className="text-xs text-muted-foreground">{t('Prescribe medicines from the pharmacy list. Saving sends them to the pharmacy, which dispenses them from stock and makes a separate bill.')}</p>
            <Input aria-label={t('Search medicines')} placeholder={t('Search medicines')} value={medSearch} onChange={e => setMedSearch(e.target.value)} />
            {medSearch.trim() !== '' && (
              <div className="flex flex-wrap gap-2">
                {medList.filter(m => !rx.some(r => r.medicationId === m.id) && m.name.toLowerCase().includes(medSearch.trim().toLowerCase())).slice(0, 8).map(m => (
                  <Button key={m.id} type="button" size="sm" variant="outline" onClick={() => { setRx(r => [...r, { medicationId: m.id, medicationName: m.name, dosage: '' }]); setMedSearch(''); }}>+ {m.name}{m.unit ? ` (${m.unit})` : ''}</Button>))}
                {medList.filter(m => m.name.toLowerCase().includes(medSearch.trim().toLowerCase())).length === 0 && <p className="text-sm text-muted-foreground">{t('Not in the pharmacy list. Add it under Pharmacy, or write it in the notes.')}</p>}
              </div>)}
            {rx.map((m, i) => (
              <div key={m.medicationId} className="flex items-start gap-2 rounded-md border p-3">
                <div className="min-w-0 flex-1">
                  <Label htmlFor={`qv-rx-${i}`} className="text-sm font-medium">{m.medicationName}</Label>
                  <Input id={`qv-rx-${i}`} className="mt-1" value={m.dosage} placeholder={t('e.g., 1 tablet twice daily for 5 days')}
                    onChange={e => setRx(r => r.map((x, j) => (j === i ? { ...x, dosage: e.target.value } : x)))} />
                </div>
                <Button type="button" variant="ghost" size="icon" aria-label={`${t('Remove')} ${m.medicationName}`} onClick={() => setRx(r => r.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
              </div>))}
            {rx.length === 0 && medSearch.trim() === '' && <p className="text-sm text-muted-foreground">{t('No medicines prescribed.')}</p>}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">{t('Notes and follow-up')}</CardTitle></CardHeader>
        <CardContent className="grid gap-4">
          <div>
            <Label htmlFor="qvNotes">{t('Notes')}</Label>
            <Textarea id="qvNotes" rows={2} value={f.notes} onChange={e => set('notes', e.target.value)} />
          </div>
          <div>
            <Label htmlFor="qvAdvice">{t('Advice')}</Label>
            <Textarea id="qvAdvice" rows={2} value={f.advice} onChange={e => set('advice', e.target.value)} placeholder="e.g., Reduce salt, review in 1 week" />
          </div>
          <div className="flex items-center gap-3">
            <Checkbox id="qvFollow" checked={f.followUp} onCheckedChange={v => set('followUp', v === true)} />
            <Label htmlFor="qvFollow">{t('Needs follow-up')}</Label>
          </div>
          {f.followUp && <Input aria-label={t('Follow-up note')} placeholder={t('What for, and by when')} value={f.followUpNote} onChange={e => set('followUpNote', e.target.value)} />}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <Label>{t('Lead status')}</Label>
              <Select value={f.leadStatus} onValueChange={v => set('leadStatus', v as LeadStatus)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{LEAD_STATUSES.map(s => <SelectItem key={s} value={s}>{t(s)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="qvFee">{t('Fee')} (₹) <span className="text-xs text-muted-foreground">{visitType === 'Camp' ? t('usually no charge') : ''}</span></Label>
              <div className="flex items-center gap-3">
                <Input id="qvFee" inputMode="decimal" value={fee} placeholder="0" onChange={e => { setFee(e.target.value.replace(/[^0-9.]/g, '')); setFeeTouched(true); }} />
                <div className="flex items-center gap-2">
                  <Checkbox id="qvPaid" checked={feePaid} disabled={(num(fee) ?? 0) <= 0} onCheckedChange={v => setFeePaid(v === true)} />
                  <Label htmlFor="qvPaid">{t('Paid')}</Label>
                </div>
              </div>
              {feePaid && (num(fee) ?? 0) > 0 && payOptions.length > 0 && (
                <div className="mt-2 max-w-xs">
                  <Label>{t('Payment method')}</Label>
                  <Select value={payMethod} onValueChange={setPayMethod}>
                    <SelectTrigger><SelectValue placeholder={t('Choose the payment method')} /></SelectTrigger>
                    <SelectContent>{payOptions.map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </div>
          <div className="grid gap-3 rounded-md border p-3">
            <div className="flex items-start gap-3">
              <Checkbox id="qvConsent" className="mt-1" checked={f.recordConsent} onCheckedChange={v => set('recordConsent', v === true)} />
              <Label htmlFor="qvConsent" className="font-normal">{t('The person agrees to have this check-up recorded. *')}</Label>
            </div>
            <div className="flex items-start gap-3">
              <Checkbox id="qvContact" className="mt-1" checked={f.contactConsent} onCheckedChange={v => set('contactConsent', v === true)} />
              <Label htmlFor="qvContact" className="font-normal">{t('OK to call or message about follow-up and hospital services.')}</Label>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="sticky bottom-0 z-10 -mx-4 border-t bg-background/95 p-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
        {queue.online ? (
          <div className="grid grid-cols-3 gap-2 sm:flex sm:justify-end">
            <Button type="button" variant="outline" className="px-2" disabled={saving} onClick={() => save('print')}><Printer className="mr-1 h-4 w-4 shrink-0 sm:mr-2" /> {t('Save & print')}</Button>
            {!existing ? <Button type="button" variant="secondary" className="px-2" disabled={saving} onClick={() => save('next')}><SkipForward className="mr-1 h-4 w-4 shrink-0 sm:mr-2" /> {t('Save & next')}</Button> : <span className="sm:hidden" />}
            <Button type="button" className="px-2" disabled={saving} onClick={() => save('list')}><Save className="mr-1 h-4 w-4 shrink-0 sm:mr-2" /> {saving ? t('Saving...') : t('Save')}</Button>
          </div>
        ) : (
          <div className="flex sm:justify-end">
            <Button type="button" className="w-full sm:w-auto" disabled={saving} onClick={() => save('next')}><Save className="mr-2 h-4 w-4" /> {saving ? t('Saving...') : t('Save on this device & next')}</Button>
          </div>
        )}
      </div>
      <Dialog open={teamOpen} onOpenChange={setTeamOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('Who is working today?')}</DialogTitle>
            <DialogDescription>{t('Only the people picked here are offered as the doctor and helpers today. Tomorrow starts empty.')}</DialogDescription>
          </DialogHeader>
          <Input aria-label={t('Search staff')} placeholder={t('Search staff')} value={teamSearch} onChange={e => setTeamSearch(e.target.value)} />
          <div className="grid max-h-72 gap-2 overflow-y-auto">
            {team.filter(m => !teamSearch.trim() || `${m.name} ${m.role}`.toLowerCase().includes(teamSearch.trim().toLowerCase())).map(m => (
              <div key={m.id} className="flex items-center gap-3">
                <Checkbox id={`day-${m.id}`} checked={teamDraft.includes(m.id)}
                  onCheckedChange={v => setTeamDraft(d => v === true ? (d.includes(m.id) ? d : [...d, m.id]) : d.filter(id => id !== m.id))} />
                <Label htmlFor={`day-${m.id}`} className="font-normal">{m.name} <span className="text-xs text-muted-foreground">· {t(m.role)}</span></Label>
              </div>
            ))}
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setTeamOpen(false)}>{t('Cancel')}</Button>
            <Button type="button" onClick={saveTeam}>{t('Save team')} ({teamDraft.length})</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageBody>
  );
}
