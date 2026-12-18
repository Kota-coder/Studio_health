"use client";

import { useFeatures } from '@/hooks/use-features';
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from '@/components/app-link';
import { Save, UserPlus } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { format, parseISO } from 'date-fns';
import { DateField, parseDMY } from '@/components/date-field';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { ImageAttachments } from '@/components/registration/image-attachments';
import { AttachmentPicker } from '@/components/patient/attachment-picker';
import type { ScannedDetails } from '@/components/registration/id-card-scan';
import { useT } from '@/components/language-provider';
import { useStaff } from '@/context/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { isAadhaarCard, maskAadhaarNumber } from '@/lib/aadhaar';
import { patients as patientsRepo, quickVisits as quickVisitsRepo, referringDoctors as referringDoctorsRepo, type PatientFields, type PatientMatch } from '@/lib/data';
import { ExistingPatientDialog, type ExistingMatch } from '@/components/patient/existing-patient-dialog';
import { formatDate, patientDisplayId } from '@/lib/format';
import { uploadNewImages } from '@/lib/storage';
import { cn } from '@/lib/utils';
import type { PatientAdmissionCondition, PatientCondition, PatientType } from '@/types/patient';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import type { ReferringDoctor } from '@/types/referringDoctor';
import { INSURANCE_SCHEMES, type InsuranceScheme } from '@/types/insurance';

const ExtractButton = ({ onClick, disabled }: { onClick?: () => void; disabled?: boolean }) => (
  <Button type="button" onClick={onClick} disabled={disabled} className="w-full bg-accent text-accent-foreground hover:bg-accent/90">
    Extract Details from First ID Image
  </Button>
);

// The ID scan (and the AI server action it calls) is only downloaded once there is an image to scan.
const IdCardScan = dynamic(() => import('@/components/registration/id-card-scan'), {
  ssr: false,
  loading: () => <ExtractButton disabled />,
});

const ID_CARD_TYPES = ["Aadhar Card", "Driver's License", "PAN Card", "Voter ID", "Passport"];
const GENDER_OPTIONS = ["Male", "Female", "Other"];
const REASONS_FOR_VISIT = [
  'Routine Checkup', 'New Symptom', 'Follow-up', 'Emergency', 'Injury', 'Pre-operative Assessment',
  'Post-operative Care', 'Referral', 'Second Opinion', 'Medication Refill', 'Other',
];
const ADMISSION_CONDITIONS: PatientAdmissionCondition[] = ['Stable', 'Guarded', 'Serious', 'Critical', 'Undetermined'];
const PATIENT_CONDITIONS: PatientCondition[] = ["Critical", "Medium", "Low", "Unassigned"];

// Bump when the consent wording below changes, so records show which text was agreed to.
const CONSENT_VERSION = "2026-10-v1";
const CONSENT_TEXT = "The patient (or their guardian) consents to the clinic collecting and using their personal and health information for treatment, billing and follow-up, as required under the Digital Personal Data Protection Act, 2023.";

const isValidEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const isValidMobileNumber = (number: string) => /^[0-9]{10}$/.test(number);

type FormFields = Pick<PatientFields, 'firstName' | 'lastName' | 'gender' | 'dateOfBirth' | 'mobileNumber' | 'emailAddress' | 'address'
  | 'idCardType' | 'idNumber' | 'emergencyContactName' | 'emergencyContactNumber'> & { condition: PatientCondition; idCardType: string; patientType: PatientType | '' };

const EMPTY_FORM: FormFields = {
  firstName: '', lastName: '', gender: '', dateOfBirth: '', mobileNumber: '', emailAddress: '', address: '',
  idCardType: '', idNumber: '', emergencyContactName: '', emergencyContactNumber: '', condition: 'Unassigned', patientType: 'Outpatient',
};
const PATIENT_TYPES: Array<{ value: PatientType; label: string; hint: string }> = [
  { value: 'Outpatient', label: 'Outpatient (OP)', hint: 'Visits and goes home the same day' },
  { value: 'Inpatient', label: 'Inpatient (IP)', hint: 'Admitted to a bed or ICU' },
  { value: 'Other', label: 'Other', hint: 'Emergency, day care, check-up or anything else' },
];

// Registers a patient, or edits one with ?editPatientId=7. Records DPDP consent for new
// patients; Aadhaar card images are never stored and only the last 4 digits are kept.
export default function RegisterPatientPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const aiOn = useFeatures().isOn('aiAssist');
  const referralsOn = useFeatures().isOn('referringDoctors');
  const insuranceOn = useFeatures().isOn('insurance');
  const t = useT();
  const currentUser = useStaff();

  const editParam = searchParams.get('editPatientId');
  // ?quickVisitId=qv_3 registers a quick visit's person as a patient, with what was already entered.
  const quickVisitId = searchParams.get('quickVisitId');
  const editingId = editParam ? parseInt(editParam, 10) : null;

  const [form, setForm] = useState<FormFields>(EMPTY_FORM);
  // Who is already registered with this mobile number (and ID number): one person is registered once.
  const [known, setKnown] = useState<{ exact: PatientMatch | null; samePhone: Array<PatientMatch & { nameMatch: boolean }> }>({ exact: null, samePhone: [] });
  // The pop-up that says this patient exists; "different patient" answers are remembered for this form.
  const [confirmedDifferent, setConfirmedDifferent] = useState<number[]>([]);
  const [shownKey, setShownKey] = useState('');
  const [askOpen, setAskOpen] = useState(false);
  const [saveMatches, setSaveMatches] = useState<ExistingMatch[] | null>(null); // matches found by name and date of birth when saving
  const [idCardImages, setIdCardImages] = useState<string[]>([]);
  const [patientPhotos, setPatientPhotos] = useState<string[]>([]);
  const [consentGiven, setConsentGiven] = useState(false);
  // Admission details, on the same page as the registration.
  const [referringDoctors, setReferringDoctors] = useState<ReferringDoctor[]>([]);
  const [referredDoctorId, setReferredDoctorId] = useState('');
  const [reasonForVisit, setReasonForVisit] = useState('');
  const [admissionCondition, setAdmissionCondition] = useState<PatientAdmissionCondition>('');
  const [observations, setObservations] = useState('');
  const [observationFiles, setObservationFiles] = useState<string[]>([]);
  const [admissionDate, setAdmissionDate] = useState<string | undefined>();
  // Insurance or a scheme such as Aarogyasri, for claiming part of the bills later.
  const [insuranceScheme, setInsuranceScheme] = useState<InsuranceScheme>('None');
  const [insurerName, setInsurerName] = useState('');
  const [insuranceNumber, setInsuranceNumber] = useState('');
  const [insuranceMemberName, setInsuranceMemberName] = useState('');
  const [insuranceValidTill, setInsuranceValidTill] = useState('');
  const [insuranceNotes, setInsuranceNotes] = useState('');
  const [insuranceDocuments, setInsuranceDocuments] = useState<string[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(editingId !== null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (referralsOn) referringDoctorsRepo.list().then(setReferringDoctors).catch(() => {});
  }, [referralsOn]);

  useEffect(() => {
    setFieldErrors({});
    if (editingId === null) {
      setForm(EMPTY_FORM);
      setIdCardImages([]);
      setPatientPhotos([]);
      setConsentGiven(false);
      setReferredDoctorId(''); setReasonForVisit(''); setAdmissionCondition(''); setObservations(''); setObservationFiles([]); setAdmissionDate(undefined);
      setInsuranceScheme('None'); setInsurerName(''); setInsuranceNumber(''); setInsuranceMemberName(''); setInsuranceValidTill(''); setInsuranceNotes(''); setInsuranceDocuments([]);
      if (quickVisitId) {
        quickVisitsRepo.get(quickVisitId).then(visit => {
          if (!visit) return;
          const [first, ...rest] = visit.name.trim().split(/\s+/);
          setForm(prev => ({
            ...prev, firstName: first ?? '', lastName: rest.join(' '), mobileNumber: visit.mobileNumber ?? '',
            gender: GENDER_OPTIONS.includes(visit.gender ?? '') ? visit.gender! : prev.gender,
            dateOfBirth: visit.dateOfBirth ? format(parseISO(visit.dateOfBirth), 'dd/MM/yyyy') : prev.dateOfBirth,
            patientType: 'Outpatient',
          }));
          setReasonForVisit(visit.notes ?? '');
          toast({ title: 'Details filled in from the quick visit', description: visit.dateOfBirth ? 'Add the ID, then save.' : `Add the date of birth and ID, then save.${visit.age != null ? ` (Age was ${visit.age}.)` : ''}` });
        }).catch(() => {}).finally(() => setIsLoading(false));
        return;
      }
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    patientsRepo.get(editingId).then(patient => {
      if (!patient) {
        toast({ title: "Error", description: "Patient to edit not found.", variant: "destructive" });
        router.push('/dashboard');
        return;
      }
      setForm({
        firstName: patient.firstName,
        lastName: patient.lastName,
        gender: patient.gender,
        dateOfBirth: patient.dateOfBirth || '',
        mobileNumber: patient.mobileNumber,
        emailAddress: patient.emailAddress || '',
        address: patient.address || '',
        idCardType: patient.idCardType || '',
        idNumber: patient.idNumber,
        emergencyContactName: patient.emergencyContactName,
        emergencyContactNumber: patient.emergencyContactNumber,
        condition: patient.condition || 'Unassigned',
        patientType: patient.patientType || '',
      });
      setIdCardImages(patient.idCardImages || []);
      setPatientPhotos(patient.patientPhotos || []);
      setConsentGiven(!!patient.consentGivenAt);
      setReferredDoctorId(patient.referredDoctorId?.toString() || '');
      setReasonForVisit(patient.reasonForVisit || '');
      setAdmissionCondition(patient.admissionCondition || '');
      setObservations(patient.initialObservationsText || '');
      setObservationFiles(patient.initialObservationAttachments || []);
      setAdmissionDate(patient.admissionDate || undefined);
      setInsuranceScheme(patient.insuranceScheme || 'None');
      setInsurerName(patient.insurerName || '');
      setInsuranceNumber(patient.insuranceNumber || '');
      setInsuranceMemberName(patient.insuranceMemberName || '');
      setInsuranceValidTill(patient.insuranceValidTill || '');
      setInsuranceNotes(patient.insuranceNotes || '');
      setInsuranceDocuments(patient.insuranceDocuments || []);
    }).catch(error => {
      console.error("Error loading patient:", error);
      toast({ title: "Error", description: "Could not load patient.", variant: "destructive" });
    }).finally(() => setIsLoading(false));
  }, [editingId, quickVisitId, router, toast]);

  // Sets a field and clears its error.
  const set = <K extends keyof FormFields>(field: K, value: FormFields[K], error = '') => {
    setForm(prev => ({ ...prev, [field]: value }));
    setFieldErrors(prev => (prev[field] || error ? { ...prev, [field]: error } : prev));
  };

  const applyScan = (details: ScannedDetails) => {
    setForm(prev => ({ ...prev, ...details }));
  };

  const validate = (): FormFields | null => {
    // Field id -> message, shown under the field and listed in the error message.
    const errors: Record<string, string> = {};
    const dob = form.dateOfBirth.trim();
    if (!form.firstName.trim()) errors.firstName = "First Name is required.";
    if (!form.lastName.trim()) errors.lastName = "Last Name is required.";
    if (!form.gender) errors.gender = "Select a gender.";
    if (!dob) {
      errors.dateOfBirth = "Date of Birth is required.";
    } else if (!parseDMY(dob)) {
      const parts = dob.split('/').map(Number);
      errors.dateOfBirth = parts.length === 3 && parts[0] <= 12 && parts[1] > 12
        ? `This looks like month/day/year. Enter the day first: ${String(parts[1]).padStart(2, '0')}/${String(parts[0]).padStart(2, '0')}/${parts[2]}.`
        : "Enter the date as day/month/year, e.g. 25/12/1980, or use the calendar.";
    }
    if (!isValidMobileNumber(form.mobileNumber)) errors.mobileNumber = "Mobile number must be 10 digits.";
    if (form.emailAddress && !isValidEmail(form.emailAddress)) errors.emailAddress = "Please enter a valid email address.";
    if (!form.idNumber.trim()) errors.idNumber = "ID Number is required.";
    if (!form.patientType) errors.patientType = "Select whether the patient is an inpatient, outpatient or other.";
    if (!form.condition) errors.condition = "Select the patient's condition.";
    if (!form.emergencyContactName.trim()) errors.emergencyContactName = "Emergency contact name is required.";
    if (!isValidMobileNumber(form.emergencyContactNumber)) errors.emergencyContactNumber = "Emergency contact mobile must be 10 digits.";
    // The admission section can be left empty; once started, the reason and the condition are needed.
    if ((reasonForVisit || admissionCondition || observations.trim()) && !reasonForVisit) errors.reasonForVisit = "Select the reason for visit.";
    if ((reasonForVisit || admissionCondition || observations.trim()) && !admissionCondition) errors.admissionCondition = "Select the patient's condition at admission.";
    if (editingId === null && !consentGiven) errors.consent = "Tick the box to record the patient's consent.";

    setFieldErrors(errors);
    const messages = Object.values(errors);
    if (messages.length > 0) {
      toast({
        title: messages.length === 1 ? "Please fix this field" : `Please fix ${messages.length} fields`,
        description: messages.join(" "),
        variant: "destructive",
      });
      // Bring the first problem into view (useful on phones where it may be off-screen).
      const first = document.getElementById(Object.keys(errors)[0]);
      first?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      first?.focus({ preventScroll: true });
      return null;
    }
    // Never keep a full Aadhaar number (UIDAI); only the last four digits.
    return { ...form, dateOfBirth: dob, idNumber: isAadhaarCard(form.idCardType) ? maskAadhaarNumber(form.idNumber) : form.idNumber };
  };

  // Uploads new images under the patient's folder. Aadhaar card images are never stored.
  const uploadPatientImages = async (patientId: number) => ({
    idCardImages: isAadhaarCard(form.idCardType) ? [] : await uploadNewImages(idCardImages, `patients/${patientId}/id-card`),
    patientPhotos: await uploadNewImages(patientPhotos, `patients/${patientId}/photo`),
    ...(insuranceScheme !== 'None' ? { insuranceDocuments: await uploadNewImages(insuranceDocuments, `patients/${patientId}/insurance`) } : {}),
  });

  useEffect(() => {
    if (!isValidMobileNumber(form.mobileNumber)) { setKnown({ exact: null, samePhone: [] }); return; }
    let cancelled = false;
    const timer = setTimeout(() => {
      patientsRepo.findByPersonKey({ mobileNumber: form.mobileNumber, idCardType: form.idCardType, idNumber: form.idNumber, firstName: form.firstName, lastName: form.lastName }, editingId ?? undefined)
        .then(found => { if (!cancelled) setKnown(found); })
        .catch(() => { if (!cancelled) setKnown({ exact: null, samePhone: [] }); });
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [form.mobileNumber, form.idCardType, form.idNumber, form.firstName, form.lastName, editingId]);

  // The mobile number identifies the person first; then the ID card, or the name. Someone with the
  // same mobile number and ID is the same person; anyone else found can be confirmed as different.
  const pendingMatches = useMemo<ExistingMatch[]>(() => [
    ...(known.exact ? [{ ...known.exact, basis: 'id' as const }] : []),
    ...known.samePhone.filter(x => !confirmedDifferent.includes(x.id)).map(x => ({ ...x, basis: x.nameMatch ? 'name' as const : 'phone' as const })),
  ], [known, confirmedDifferent]);
  const pendingKey = pendingMatches.map(x => x.id).sort((a, b) => a - b).join(',');
  useEffect(() => {
    if (pendingKey && pendingKey !== shownKey) { setShownKey(pendingKey); setAskOpen(true); }
    if (!pendingKey && shownKey) setShownKey('');
  }, [pendingKey, shownKey]);

  const savePatient = async (force = false) => {
    const patientData = validate();
    if (!patientData) return;
    if (known.exact) {
      toast({ title: t('This patient is already registered'), description: `${known.exact.firstName} ${known.exact.lastName} (ID ${patientDisplayId(known.exact.id)}). ${t('Open their profile instead of registering again.')}`, variant: 'destructive' });
      return;
    }
    const name = `${patientData.firstName} ${patientData.lastName}`;
    const hasAdmission = !!(reasonForVisit && admissionCondition);
    const insured = insuranceScheme !== 'None';
    if (insured && !insuranceNumber.trim()) {
      toast({ title: t('Check the insurance details'), description: t('Enter the policy, card or health card number, or choose "None".'), variant: 'destructive' });
      document.getElementById('insuranceNumber')?.focus();
      return;
    }
    // Choosing "None" clears the rest, so nothing stale is left on the record.
    const insurance = insured ? {
      insuranceScheme, insurerName: insurerName.trim(), insuranceNumber: insuranceNumber.trim(), insuranceMemberName: insuranceMemberName.trim(),
      insuranceValidTill: insuranceValidTill || null, insuranceNotes: insuranceNotes.trim(),
    } : { insuranceScheme: 'None' as InsuranceScheme, insurerName: '', insuranceNumber: '', insuranceMemberName: '', insuranceValidTill: null, insuranceNotes: '', insuranceDocuments: [] as string[] };

    setIsSaving(true);
    try {
      // A repeat registration is the commonest data error: ask before saving a likely duplicate.
      const similar = (await patientsRepo.findPossibleDuplicates(patientData, editingId ?? undefined).catch(() => [])).filter(x => !confirmedDifferent.includes(x.id));
      if (!force && similar.length > 0) {
        setSaveMatches(similar.map(x => ({ id: x.id, firstName: x.firstName, lastName: x.lastName, dateOfBirth: x.dateOfBirth, mobileNumber: x.mobileNumber, gender: x.gender, reason: 'name' as const, basis: 'details' as const })));
        setIsSaving(false);
        return;
      }
      const admission = hasAdmission ? {
        admissionDate: admissionDate || new Date().toISOString(),
        referredDoctorId: referredDoctorId ? parseInt(referredDoctorId, 10) : null,
        reasonForVisit,
        admissionCondition,
        initialObservationsText: observations.trim(),
      } : {};
      let id: number;
      if (editingId !== null) {
        id = editingId;
        await patientsRepo.update(id, {
          ...patientData, ...admission, ...insurance, ...(await uploadPatientImages(id)),
          ...(hasAdmission ? { initialObservationAttachments: await uploadNewImages(observationFiles, `patients/${id}/admission`) } : {}),
        }, { actionType: "Patient Details Updated", details: hasAdmission ? "Patient and admission details updated." : "Patient basic details updated." });
      } else {
        const newPatient = await patientsRepo.create({
          ...patientData,
          ...admission,
          ...insurance,
          assignedStaffIds: [],
          admissionCondition: hasAdmission ? admissionCondition : "",
          consentGivenAt: new Date().toISOString(),
          consentVersion: CONSENT_VERSION,
          consentRecordedByStaffId: currentUser.id,
        } as Parameters<typeof patientsRepo.create>[0], { actionType: "Patient Registered", details: `New patient ${name} registered${hasAdmission ? `. Admission reason: ${reasonForVisit}` : ''}.` });
        id = newPatient.id;
        if (quickVisitId) await quickVisitsRepo.update(quickVisitId, { convertedPatientId: id }).catch(() => {});
        // Images are filed under the patient's ID, which only exists after the insert.
        const images = await uploadPatientImages(id);
        const files = hasAdmission ? await uploadNewImages(observationFiles, `patients/${id}/admission`) : [];
        if (images.idCardImages.length > 0 || images.patientPhotos.length > 0 || files.length > 0 || (images.insuranceDocuments?.length ?? 0) > 0) {
          await patientsRepo.update(id, { ...images, ...(files.length ? { initialObservationAttachments: files } : {}) }, { actionType: "Images Added", details: "ID card, patient photos and/or admission attachments saved." });
        }
      }

      const displayId = patientDisplayId(id);
      toast({
        title: editingId !== null ? "Patient updated" : "Patient saved",
        description: `Patient ${name} (ID: ${displayId}) ${editingId !== null ? 'updated' : 'saved'}.`,
      });
      router.push(Number.isFinite(id) ? `/patients/${displayId}` : '/dashboard');
    } catch (e) {
      console.error("Failed to save patient", e);
      toast({ title: "Save error", description: e instanceof Error ? e.message : "Could not save patient data.", variant: "destructive" });
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <PageLoading />;

  const editing = editingId !== null;
  const aadhaar = isAadhaarCard(form.idCardType);
  const dob = parseDMY(form.dateOfBirth);
  const errorText = (field: string) => fieldErrors[field] && <p className="mt-1 text-sm text-destructive">{fieldErrors[field]}</p>;
  const textField = (field: 'firstName' | 'lastName' | 'emergencyContactName', label: string) => (
    <div>
      <Label htmlFor={field}>{label} *</Label>
      <Input id={field} value={form[field]} onChange={e => set(field, e.target.value)}
        aria-invalid={!!fieldErrors[field]} className={cn(fieldErrors[field] && 'border-destructive')} required />
      {errorText(field)}
    </div>
  );
  const mobileField = (field: 'mobileNumber' | 'emergencyContactNumber', label: string) => (
    <div>
      <Label htmlFor={field}>{label} *</Label>
      <Input type="tel" inputMode="numeric" id={field} value={form[field]} required
        aria-invalid={!!fieldErrors[field]} className={cn(fieldErrors[field] && 'border-destructive')}
        onChange={e => set(field, e.target.value, e.target.value && !isValidMobileNumber(e.target.value) ? "Please enter a valid 10-digit mobile number." : '')} />
      {errorText(field)}
    </div>
  );

  return (
    <PageBody width="narrow">
      <PageHeader icon={UserPlus} title={editing ? t('Edit Patient') : t('Register Patient')}
        description={editing ? `Patient ID ${patientDisplayId(editingId)}` : "The patient number is assigned when saved."}
        back={{ href: editing ? `/patients/${patientDisplayId(editingId)}` : '/dashboard' }} />

      <Card>
        <CardContent className="grid gap-4 pt-6">
          <div>
            <Label>{t('Patient Type')} *</Label>
            <RadioGroup value={form.patientType} onValueChange={value => set('patientType', value as PatientType, '')} className="mt-1 grid gap-2 sm:grid-cols-3">
              {PATIENT_TYPES.map(type => (
                <Label key={type.value} htmlFor={`patientType-${type.value}`}
                  className={cn('flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal', form.patientType === type.value && 'border-primary bg-primary/5', fieldErrors.patientType && 'border-destructive')}>
                  <RadioGroupItem value={type.value} id={`patientType-${type.value}`} className="mt-0.5 h-5 w-5" />
                  <span><span className="block font-medium">{t(type.label)}</span><span className="block text-xs text-muted-foreground">{t(type.hint)}</span></span>
                </Label>
              ))}
            </RadioGroup>
            {errorText('patientType')}
          </div>
          <div>
            <Label>Patient Photo(s)</Label>
            <div className="mt-1">
              <ImageAttachments images={patientPhotos} onChange={setPatientPhotos}
                itemLabel="Patient Photo" uploadedTitle="Patient photos added" />
            </div>
          </div>

          <h2 className="mt-4 font-semibold">{t('ID Card Details')}</h2>
          <ImageAttachments images={idCardImages} onChange={setIdCardImages}
            itemLabel="ID Card" uploadedTitle="ID card images added" large />

          {aadhaar && (
            <Alert>
              <AlertTitle>Aadhaar privacy</AlertTitle>
              <AlertDescription>
                The Aadhaar card image is used only to read the details and is not saved. Only the last 4 digits of the Aadhaar number are stored.
              </AlertDescription>
            </Alert>
          )}

          <Select onValueChange={v => set('idCardType', v)} value={form.idCardType} required>
            <SelectTrigger id="idCardType" className="w-full" aria-label="ID card type">
              <SelectValue placeholder="Select ID Card Type *" />
            </SelectTrigger>
            <SelectContent>
              {ID_CARD_TYPES.map(type => <SelectItem key={type} value={type}>{type}</SelectItem>)}
            </SelectContent>
          </Select>

          {aiOn && (idCardImages.length > 0 && form.idCardType
            ? <IdCardScan images={idCardImages} idCardType={form.idCardType} firstName={form.firstName} onExtracted={applyScan} />
            : <ExtractButton disabled />)}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {textField('firstName', 'First Name')}
            {textField('lastName', 'Last Name')}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <Label htmlFor="gender">Gender *</Label>
              <Select onValueChange={v => set('gender', v)} value={form.gender} required>
                <SelectTrigger id="gender" aria-invalid={!!fieldErrors.gender} className={cn('w-full', fieldErrors.gender && 'border-destructive')}>
                  <SelectValue placeholder="Select Gender" />
                </SelectTrigger>
                <SelectContent>
                  {GENDER_OPTIONS.map(option => <SelectItem key={option} value={option}>{option}</SelectItem>)}
                </SelectContent>
              </Select>
              {errorText('gender')}
            </div>
            <div>
              <Label htmlFor="dateOfBirth">Date of Birth (dd/mm/yyyy) *</Label>
              <DateField id="dateOfBirth" value={form.dateOfBirth} onChange={v => set('dateOfBirth', v)}
                defaultMonth={new Date(1980, 0, 1)} max={new Date()} required />
              {fieldErrors.dateOfBirth
                ? errorText('dateOfBirth')
                : dob && <p className="mt-1 text-xs text-muted-foreground">Reads as {formatDate(dob, 'd MMMM yyyy')}</p>}
            </div>
          </div>

          {mobileField('mobileNumber', 'Mobile Number')}

          <div>
            <Label htmlFor="emailAddress">Email Address</Label>
            <Input type="email" id="emailAddress" value={form.emailAddress ?? ''}
              onChange={e => set('emailAddress', e.target.value, e.target.value && !isValidEmail(e.target.value) ? "Please enter a valid email address." : '')} />
            {errorText('emailAddress')}
          </div>

          <div>
            <Label htmlFor="address">Address</Label>
            <Textarea id="address" value={form.address ?? ''} onChange={e => set('address', e.target.value)} />
          </div>

          <div>
            <Label htmlFor="idNumber">ID Number (from card) *</Label>
            <Input id="idNumber" value={form.idNumber} onChange={e => set('idNumber', e.target.value)} required
              onBlur={() => { if (aadhaar) set('idNumber', maskAadhaarNumber(form.idNumber)); }}
              aria-invalid={!!fieldErrors.idNumber} className={cn(fieldErrors.idNumber && 'border-destructive')} />
            {aadhaar && <p className="mt-1 text-xs text-muted-foreground">Saved masked as XXXX XXXX 1234.</p>}
            {errorText('idNumber')}
            {known.exact && (
              <div className="mt-2 rounded-md border border-destructive bg-destructive/10 p-3 text-sm" role="alert">
                <p className="font-semibold text-destructive">{t('This patient is already registered')}</p>
                <p className="mt-1">
                  <Link href={`/patients/${patientDisplayId(known.exact.id)}`} className="font-medium text-primary underline-offset-2 hover:underline">
                    {known.exact.firstName} {known.exact.lastName} · ID {patientDisplayId(known.exact.id)}
                  </Link>
                  {' '}{t('has this mobile number and ID number. Open their profile instead of registering again.')}
                </p>
              </div>
            )}
          </div>

          <div>
            <Label htmlFor="condition">Patient Condition *</Label>
            <Select onValueChange={v => set('condition', v as PatientCondition)} value={form.condition} required>
              <SelectTrigger id="condition" aria-invalid={!!fieldErrors.condition} className={cn('w-full', fieldErrors.condition && 'border-destructive')}>
                <SelectValue placeholder="Select Patient Condition" />
              </SelectTrigger>
              <SelectContent>
                {PATIENT_CONDITIONS.map(level => <SelectItem key={level} value={level}>{t(level)}</SelectItem>)}
              </SelectContent>
            </Select>
            {errorText('condition')}
          </div>

          <Card className="bg-muted p-4">
            <CardTitle className="mb-2 text-lg">{t('Emergency Contact')}</CardTitle>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {textField('emergencyContactName', 'Name')}
              {mobileField('emergencyContactNumber', 'Mobile')}
            </div>
          </Card>

          {!editing && (
            <div>
              <div className={cn('flex items-start gap-3 rounded-md border p-4', fieldErrors.consent && 'border-destructive')}>
                <Checkbox id="consent" checked={consentGiven} className="mt-0.5 h-5 w-5"
                  onCheckedChange={checked => { setConsentGiven(checked === true); setFieldErrors(prev => ({ ...prev, consent: '' })); }} />
                <Label htmlFor="consent" className="text-sm font-normal leading-snug">{CONSENT_TEXT} *</Label>
              </div>
              {errorText('consent')}
            </div>
          )}

          <Card className="bg-muted p-4">
            <CardTitle className="mb-1 text-lg">{t('Admission Details')}</CardTitle>
            <p className="mb-4 text-sm text-muted-foreground">{t('Optional: fill this in now, or add it later from the patient page.')}</p>
            <div className="grid gap-5">
              {referralsOn && (
                <div>
                  <Label htmlFor="referredDoctor">{t('Referring Doctor')}</Label>
                  <div className="flex items-center gap-2">
                    <Select onValueChange={setReferredDoctorId} value={referredDoctorId}>
                      <SelectTrigger id="referredDoctor" className="min-w-0 flex-1"><SelectValue placeholder="Select a referring doctor" /></SelectTrigger>
                      <SelectContent>
                        {referringDoctors.length > 0 ? referringDoctors.map(doc => (
                          <SelectItem key={doc.id} value={doc.id.toString()}>{doc.name} - {doc.location}</SelectItem>
                        )) : <div className="p-2 text-center text-sm text-muted-foreground">No referring doctors found. <Link href="/referring-doctors/form" className="text-primary underline">Add one?</Link></div>}
                      </SelectContent>
                    </Select>
                    <Button type="button" variant="outline" size="icon" asChild aria-label="Add new referring doctor"><Link href="/referring-doctors/form"><UserPlus className="h-4 w-4" /></Link></Button>
                  </div>
                </div>
              )}
              <div>
                <Label htmlFor="reasonForVisit">{t('Reason for Visit')}</Label>
                <Select onValueChange={v => { setReasonForVisit(v); setFieldErrors(prev => ({ ...prev, reasonForVisit: '' })); }} value={reasonForVisit}>
                  <SelectTrigger id="reasonForVisit" className={cn(fieldErrors.reasonForVisit && 'border-destructive')}><SelectValue placeholder="Select reason for visit" /></SelectTrigger>
                  <SelectContent>{REASONS_FOR_VISIT.map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                </Select>
                {errorText('reasonForVisit')}
              </div>
              <div>
                <Label htmlFor="admissionCondition">{t('Patient Condition at Admission')}</Label>
                <Select onValueChange={v => { setAdmissionCondition(v as PatientAdmissionCondition); setFieldErrors(prev => ({ ...prev, admissionCondition: '' })); }} value={admissionCondition}>
                  <SelectTrigger id="admissionCondition" className={cn(fieldErrors.admissionCondition && 'border-destructive')}><SelectValue placeholder="Select patient condition" /></SelectTrigger>
                  <SelectContent>{ADMISSION_CONDITIONS.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                </Select>
                {errorText('admissionCondition')}
              </div>
              <div>
                <Label htmlFor="initialObservationsText">{t('Initial Observations')}</Label>
                <Textarea id="initialObservationsText" value={observations} onChange={e => setObservations(e.target.value)} rows={3}
                  placeholder="Enter any initial observations, symptoms, or notes..." />
              </div>
              <AttachmentPicker id="initialObservationAttachment" label="Initial Observation Attachments (Optional, images are resized automatically)"
                value={observationFiles} onChange={setObservationFiles} />
            </div>
          </Card>

          {/* Insurance is for admitted patients: shown for inpatients, or when the patient already has a scheme on record. */}
          {insuranceOn && (form.patientType === 'Inpatient' || insuranceScheme !== 'None') && (
          <Card className="bg-muted p-4">
            <CardTitle className="mb-1 text-lg">{t('Insurance / Aarogyasri')}</CardTitle>
            <p className="mb-4 text-sm text-muted-foreground">{t('Optional: if part of the bills will be claimed from an insurer or a scheme, note it here. Claims are followed up later from Insurance Claims.')}</p>
            <div className="grid gap-4">
              <div>
                <Label htmlFor="insuranceScheme">{t('Scheme')}</Label>
                <Select value={insuranceScheme} onValueChange={v => setInsuranceScheme(v as InsuranceScheme)}>
                  <SelectTrigger id="insuranceScheme"><SelectValue /></SelectTrigger>
                  <SelectContent>{INSURANCE_SCHEMES.map(s => <SelectItem key={s} value={s}>{t(s === 'None' ? 'None (patient pays)' : s)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              {insuranceScheme !== 'None' && (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="insurerName">{insuranceScheme === 'Private insurance' ? t('Insurer or TPA') : t('Scheme office or TPA (optional)')}</Label>
                      <Input id="insurerName" value={insurerName} onChange={e => setInsurerName(e.target.value)} />
                    </div>
                    <div>
                      <Label htmlFor="insuranceNumber">{insuranceScheme === 'Aarogyasri' ? t('Aarogyasri health card number *') : t('Policy or card number *')}</Label>
                      <Input id="insuranceNumber" value={insuranceNumber} onChange={e => setInsuranceNumber(e.target.value)} autoComplete="off" />
                    </div>
                    <div>
                      <Label htmlFor="insuranceMemberName">{t('Card holder (if not the patient)')}</Label>
                      <Input id="insuranceMemberName" value={insuranceMemberName} onChange={e => setInsuranceMemberName(e.target.value)} />
                    </div>
                    <div>
                      <Label htmlFor="insuranceValidTill">{t('Valid till')}</Label>
                      <Input id="insuranceValidTill" type="date" value={insuranceValidTill} onChange={e => setInsuranceValidTill(e.target.value)} />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="insuranceNotes">{t('Notes')}</Label>
                    <Textarea id="insuranceNotes" value={insuranceNotes} onChange={e => setInsuranceNotes(e.target.value)} rows={2}
                      placeholder={t('Cover limit, room entitlement, anything the claim will need')} />
                  </div>
                  <div>
                    <Label>{t('Scanned card and documents')}</Label>
                    <div className="mt-1">
                      <ImageAttachments images={insuranceDocuments} onChange={setInsuranceDocuments}
                        itemLabel="Insurance document" uploadedTitle="Insurance documents added" />
                    </div>
                  </div>
                </>
              )}
            </div>
          </Card>
          )}

          <Button onClick={() => savePatient()} disabled={isSaving} className="h-auto w-full whitespace-normal py-3 text-lg">
            <Save className="mr-2 h-5 w-5" /> {isSaving ? t('Saving…') : editing ? t('Update Patient Record') : t('Save Patient Record')}
          </Button>
        </CardContent>
      </Card>

      {/* This patient already exists: found by mobile number, then ID card or name. */}
      <ExistingPatientDialog open={askOpen && pendingMatches.length > 0} matches={pendingMatches}
        onClose={() => setAskOpen(false)}
        onDifferent={() => { setConfirmedDifferent(prev => [...prev, ...pendingMatches.map(x => x.id)]); setAskOpen(false); }} />
      {/* Found by name and date of birth when saving. */}
      <ExistingPatientDialog open={!!saveMatches} matches={saveMatches ?? []} differentLabel={t('Save as a new patient')}
        onClose={() => setSaveMatches(null)}
        onDifferent={() => { setConfirmedDifferent(prev => [...prev, ...(saveMatches ?? []).map(x => x.id)]); setSaveMatches(null); savePatient(true); }} />
    </PageBody>
  );
}
