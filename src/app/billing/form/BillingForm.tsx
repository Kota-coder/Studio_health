'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from '@/components/app-link';
import { BedDouble, CreditCard, History, Microscope, Pill, PlusCircle, Printer, Save, ScanLine, Stethoscope, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { PageBody, PageHeader, PageLoading } from '@/components/page';
import { DateField, parseDMY } from '@/components/date-field';
import { ProcessedByField } from '@/components/processed-by-field';
import { StoredImage } from '@/components/stored-image';
import { ImageSourceButtons } from '@/components/image-source-buttons';
import { useT } from '@/components/language-provider';
import { useStaff } from '@/context/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { useFeatures } from '@/hooks/use-features';
import { useWorkflow } from '@/hooks/use-workflow';
import { usePaymentMethods } from '@/hooks/use-payment-methods';
import { compressImageFiles } from '@/lib/images';
import { uploadNewImages } from '@/lib/storage';
import { formatQty } from '@/lib/inventory';
import { bills as billsRepo, insuranceClaims as claimsRepo, inventory as inventoryRepo, medications as medicationsRepo, patients as patientsRepo, staff as staffRepo, testCatalog, type BillFields } from '@/lib/data';
import { formatDate, formatINR, parseStoredDate, patientDisplayId, toDMY } from '@/lib/format';
import { applyDiscount, discountFor, needsApproval, type DiscountMode } from '@/lib/discount';
import { DEFAULT_DISCOUNT_LIMITS } from '@/lib/branding';
import { useBranding } from '@/components/branding-provider';
import { DiscountDecision } from '@/components/billing/discount-decision';
import { billCategoryLabel, categoryForService, ROOM_CHARGES, sellingPriceOf } from '@/lib/pricing';
import { methodChoices } from '@/types/paymentMethod';
import type { Patient } from '@/types/patient';
import type { AuditLogEntry, Bill, BillCategory, BillItem, BillType, PaymentMethod, PaymentStatus } from '@/types/billing';
import type { MedicalTestCatalogItem } from '@/types/medicalTestCatalogItem';
import type { Medication } from '@/types/medication';
import type { StaffMember } from '@/types/staff';
import { isOpenClaim, type InsuranceClaim, type InsuranceScheme } from '@/types/insurance';

const PAYMENT_STATUSES: PaymentStatus[] = ['Paid', 'Unpaid', 'Partially Paid', 'Cancelled'];
// The kinds of bill to choose from. Each has its own billing code (PHA, LAB, RAD, TRT); all but
// the pharmacy's are "Treatment" bills underneath.
const BILL_KINDS: { value: BillCategory; label: string; icon: React.ElementType }[] = [
  { value: 'Pharmacy', label: 'Pharmacy Bill', icon: Pill },
  { value: 'Treatment', label: 'Treatment / Consultation Bill', icon: Stethoscope },
  { value: 'Lab', label: 'Lab Test Bill', icon: Microscope },
  { value: 'Radiology', label: 'Radiology Bill', icon: ScanLine },
  { value: 'Room', label: 'Bed / ICU Bill', icon: BedDouble },
];

// A bill item as edited; priceFor is the pharmacy or price-list item its price was filled from.
type FormItem = BillItem & { priceFor?: string };
const newItem = (): FormItem => ({ id: `${Date.now()}${Math.random()}`, description: '', quantity: 1, unitPrice: 0, originalUnitPrice: 0, total: 0 });

// New bill (?patientId= preselects the patient) or edit an existing one (?billId=).
export default function BillingForm() {
  const t = useT();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const currentUser = useStaff();
  const { isOn } = useFeatures();
  const { canProcessPharmacy, canCollect, pharmacyOn } = useWorkflow();
  const methodOptions = usePaymentMethods();

  const billIdToEdit = searchParams.get('billId');
  const patientIdFromQuery = searchParams.get('patientId');
  const isEditMode = Boolean(billIdToEdit);
  const canAssignProcessor = currentUser.role === 'Super Admin';

  const [billType, setBillType] = useState<BillType>('');
  const [billCategory, setBillCategory] = useState<BillCategory>('Treatment'); // Pharmacy bills are always Pharmacy
  const [billingCode, setBillingCode] = useState('');
  const [isBillTypeSelected, setIsBillTypeSelected] = useState(false);
  // Treatment, lab and radiology bills: the tests and procedures with their selling prices.
  const [priceList, setPriceList] = useState<MedicalTestCatalogItem[]>([]);
  // Pharmacy bills: the items the pharmacy sells, and their stock (Inventory).
  const [pharmacyItems, setPharmacyItems] = useState<Medication[]>([]);
  const [stockById, setStockById] = useState<Record<string, number>>({});

  const [patients, setPatients] = useState<Patient[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState(patientIdFromQuery && !isEditMode ? String(parseInt(patientIdFromQuery, 10)) : '');
  const [billDate, setBillDate] = useState(toDMY(new Date()));
  const [paymentDate, setPaymentDate] = useState('');
  const [billItems, setBillItems] = useState<FormItem[]>([newItem()]);
  // A discount on the whole bill: shown to the patient as one amount, kept as a share on each line.
  const [discountMode, setDiscountMode] = useState<DiscountMode>('none');
  const [discountValue, setDiscountValue] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  // Where the bill's discount stands with the Super Admin (read from the saved bill).
  const [saved, setSaved] = useState<Pick<Bill, 'discountStatus' | 'discountDecisionNote' | 'discountAmount' | 'patientName' | 'billingCode' | 'id'> | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | ''>('');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus | ''>('');
  // Who processed the bill: the person creating it, unless the Super Admin picks someone else.
  const [processedById, setProcessedById] = useState(isEditMode ? '' : String(currentUser.id));
  const [processedByName, setProcessedByName] = useState<string | null>(isEditMode ? null : currentUser.name);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [notes, setNotes] = useState('');
  const [auditLog, setAuditLog] = useState<AuditLogEntry[]>([]);
  const [attachments, setAttachments] = useState<string[]>([]);
  // Insurance: the part of the bill claimed from the insurer, and the claim it goes into.
  const [insurerAmount, setInsurerAmount] = useState('');
  const [claimChoice, setClaimChoice] = useState(''); // '' = start a new claim when saved
  const [patientClaims, setPatientClaims] = useState<InsuranceClaim[]>([]);
  const [patientInsurance, setPatientInsurance] = useState<{ scheme: InsuranceScheme; insurerName: string } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [reloadKey, setReloadKey] = useState(0); // bumped after saving, to show the saved bill again

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (canAssignProcessor) setStaffList(await staffRepo.list());
        if (!billIdToEdit) {
          // From a patient's page the patient is fixed; otherwise offer the patients in care.
          setPatients(await patientsRepo.listNames(patientIdFromQuery ? [parseInt(patientIdFromQuery, 10)] : undefined));
          return;
        }
        const bill = await billsRepo.get(billIdToEdit);
        if (bill?.quickVisitId) {
          // Its fee and payment belong to the quick visit; the Billing list opens it in a small panel instead.
          toast({ title: t('This bill is from a quick visit'), description: t('Change its fee on the visit. Take the payment from the Billing list.') });
          router.replace('/billing');
          return;
        }
        if (bill?.patientId != null) setPatients(await patientsRepo.listNames([bill.patientId]));
        if (cancelled) return;
        if (!bill) {
          toast({ title: 'Bill not found', variant: 'destructive' });
          router.push('/billing');
          return;
        }
        setBillType(bill.billType || 'Treatment');
        setBillCategory(bill.billCategory && bill.billCategory !== 'Pharmacy' ? bill.billCategory : 'Treatment');
        setBillingCode(bill.billingCode ?? '');
        setIsBillTypeSelected(true);
        setSelectedPatientId(bill.patientId != null ? String(bill.patientId) : '');
        setPaymentMethod(bill.paymentMethod);
        setProcessedById(bill.processedByStaffId ? String(bill.processedByStaffId) : '');
        setProcessedByName(bill.processedByStaffName ?? null);
        setPaymentStatus(bill.paymentStatus);
        setNotes(bill.notes || '');
        // Lines are edited at their full price; each line's share of the bill discount is
        // worked out again from the discount below.
        setBillItems(bill.items.map(item => ({
          ...item,
          id: item.id || `${Date.now()}${Math.random()}`,
          originalUnitPrice: item.originalUnitPrice ?? item.unitPrice,
          total: item.quantity * item.unitPrice,
        })));
        if (bill.discountPercent != null && bill.discountPercent > 0) { setDiscountMode('percent'); setDiscountValue(String(bill.discountPercent)); }
        else if ((bill.discountAmount ?? 0) > 0) { setDiscountMode('amount'); setDiscountValue(String(bill.discountAmount)); }
        setDiscountReason(bill.discountReason ?? '');
        setSaved({ id: bill.id, billingCode: bill.billingCode, patientName: bill.patientName, discountAmount: bill.discountAmount, discountStatus: bill.discountStatus, discountDecisionNote: bill.discountDecisionNote });
        setAuditLog(bill.auditLog || []);
        setAttachments(bill.attachments || []);
        setInsurerAmount(bill.insurerAmount ? String(bill.insurerAmount) : '');
        setClaimChoice(bill.insuranceClaimId ?? '');
        const parsedBillDate = parseStoredDate(bill.billDate);
        setBillDate(parsedBillDate ? toDMY(parsedBillDate) : bill.billDate);
        setPaymentDate(bill.paymentStatus === 'Paid' && bill.paymentDate ? bill.paymentDate : '');
      } catch (error) {
        console.error('Error loading bill form data:', error);
        toast({ title: t('Error'), description: 'Could not load bill details.', variant: 'destructive' });
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [billIdToEdit, canAssignProcessor, router, toast, t, reloadKey]);

  useEffect(() => {
    if (billType !== 'Treatment' || !isOn('medicalTests')) return;
    testCatalog.list().then(setPriceList).catch(error => console.error('Could not load the price list', error));
  }, [billType, isOn]);

  useEffect(() => {
    if (billType !== 'Pharmacy' || !isOn('medications')) return;
    medicationsRepo.list().then(setPharmacyItems).catch(error => console.error('Could not load pharmacy items', error));
    if (isOn('inventory')) {
      inventoryRepo.summary()
        .then(list => setStockById(Object.fromEntries(list.filter(i => i.kind === 'pharmacy').map(i => [i.id, i.onHand]))))
        .catch(error => console.error('Could not load stock', error));
    }
  }, [billType, isOn]);

  // The chosen patient's insurance and claims, for splitting the bill with the insurer.
  useEffect(() => {
    if (!selectedPatientId || !isOn('billing')) { setPatientInsurance(null); setPatientClaims([]); return; }
    const id = parseInt(selectedPatientId, 10);
    let stale = false;
    Promise.all([patientsRepo.insuranceOf(id), claimsRepo.forPatient(id)])
      .then(([insurance, claims]) => { if (!stale) { setPatientInsurance(insurance); setPatientClaims(claims); } })
      .catch(error => console.error('Could not load the patient\'s insurance', error));
    return () => { stale = true; };
  }, [selectedPatientId, isOn]);

  const handlePaymentStatusChange = (status: PaymentStatus) => {
    setPaymentStatus(status);
    if (status !== 'Paid') setPaymentDate('');
    else if (!paymentDate) setPaymentDate(toDMY(new Date()));
  };

  const pharmacyItemNamed = (name: string) => {
    const key = name.trim().toLowerCase();
    return key ? pharmacyItems.find(m => m.name.trim().toLowerCase() === key) : undefined;
  };

  // Bed / ICU bills offer the hospital's room charges; the other kinds offer everything else on the price list.
  const isRoomBill = billCategory === 'Room';
  const offeredPrices = priceList.filter(test => (test.serviceType === 'Room') === isRoomBill);
  const priceItemNamed = (name: string) => {
    const key = name.trim().toLowerCase();
    return key ? offeredPrices.find(test => test.name.trim().toLowerCase() === key) : undefined;
  };

  const handleItemChange = (index: number, field: 'description' | 'quantity' | 'unitPrice', value: string) => {
    const item = { ...billItems[index] };
    if (field === 'description') {
      item.description = value;
      if (billType === 'Pharmacy') {
        // Picking a pharmacy item links it (for stock) and charges its selling price, keeping
        // the list price so the discount shows.
        const match = pharmacyItemNamed(value);
        item.medicationId = match?.id;
        item.drugSchedule = match?.drugSchedule ?? undefined;
        if (match && item.priceFor !== match.id) {
          item.priceFor = match.id;
          item.unitPrice = sellingPriceOf(match);
          item.originalUnitPrice = match.listPrice ?? undefined;
        }
      } else {
        // Picking a test or procedure from the price list fills in its prices and, for lab and
        // radiology, suggests the matching billing code kind.
        const match = priceItemNamed(value);
        if (match && item.priceFor !== match.id) {
          item.priceFor = match.id;
          item.unitPrice = sellingPriceOf(match);
          item.originalUnitPrice = match.defaultPrice ?? item.unitPrice;
          if (billCategory === 'Treatment' && billItems.length === 1) setBillCategory(categoryForService(match.serviceType));
        }
      }
    } else {
      item[field] = Math.max(0, Number(value));
    }
    item.total = item.quantity * item.unitPrice;
    setBillItems(billItems.map((old, i) => (i === index ? item : old)));
  };

  const removeItem = (index: number) => {
    if (billItems.length > 1) setBillItems(billItems.filter((_, i) => i !== index));
    else toast({ title: 'A bill needs at least one item' });
  };

  // The discount on the whole bill, shared out over the lines in proportion to their amounts.
  const subtotal = billItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  const discount = discountFor(subtotal, discountMode, Number(discountValue));
  const priced = applyDiscount(billItems, discount);
  const grandTotal = Math.round((subtotal - discount) * 100) / 100;
  // A discount over the limits needs the Super Admin's approval; the Super Admin's own is approved on saving.
  const { profile } = useBranding();
  const limits = { amount: profile.discountLimitAmount ?? DEFAULT_DISCOUNT_LIMITS.amount, percent: profile.discountLimitPercent ?? DEFAULT_DISCOUNT_LIMITS.percent };
  const isSuperAdmin = currentUser.role === 'Super Admin';
  const approvalNeeded = needsApproval(discount, subtotal, limits);
  const holdsForApproval = approvalNeeded && !isSuperAdmin;

  // The insurer's share of the bill; the patient pays the rest. Only bills of insured patients (or
  // bills that already have a share) offer it.
  const insurerShare = Math.min(Math.max(Number(insurerAmount) || 0, 0), grandTotal);
  const claimOfBill = patientClaims.find(c => c.id === claimChoice);
  const claimSettled = claimOfBill?.status === 'Settled';
  const offersInsurance = isOn('insurance') && ((patientInsurance?.scheme ?? 'None') !== 'None' || Number(insurerAmount) > 0);

  const addAttachments = (files: File[]) => {
    compressImageFiles(files).then(results => setAttachments(prev => [...prev, ...results]));
  };

  const invalid = (title: string, description?: string) => toast({ title, description, variant: 'destructive' });

  const handleSubmit = async () => {
    if (!billType) return invalid('Choose the bill type');
    if (!selectedPatientId) return invalid('Choose a patient');
    if (!parseDMY(billDate)) return invalid('Check the bill date', 'Use the form dd/mm/yyyy.');
    if (billItems.some(item => !item.description.trim() || item.quantity <= 0 || item.unitPrice < 0)) {
      return invalid('Check the items', 'Every item needs a description, a quantity above 0 and a price of 0 or more.');
    }
    if (discountMode !== 'none' && discountValue.trim() !== '' && !(Number(discountValue) >= 0)) return invalid('Check the discount', 'Enter 0 or more.');
    if (discountMode === 'amount' && Number(discountValue) > subtotal) return invalid('Check the discount', 'The discount cannot be more than the bill.');
    if (holdsForApproval && (paymentStatus === 'Paid' || paymentStatus === 'Partially Paid')) {
      return invalid('This discount needs approval', 'Save the bill as Unpaid. It can be paid once the Super Admin approves the discount.');
    }
    if (insurerAmount.trim() !== '' && !(Number(insurerAmount) >= 0)) return invalid(t('Check the insurer share'), t('Enter 0 or more.'));
    if (Number(insurerAmount) > grandTotal) return invalid(t('Check the insurer share'), t('The insurer share cannot be more than the bill.'));
    if (!paymentStatus) return invalid('Choose the payment status');
    if (!paymentMethod && paymentStatus !== 'Unpaid') return invalid('Choose the payment method');
    let finalPaymentDate: string | undefined;
    if (paymentStatus === 'Paid') {
      if (paymentDate && !parseDMY(paymentDate)) return invalid('Check the payment date', 'Use the form dd/mm/yyyy.');
      finalPaymentDate = paymentDate || toDMY(new Date());
    }
    const patient = patients.find(p => String(p.id) === selectedPatientId);
    if (!patient) return invalid('Choose a patient', 'The selected patient was not found.');

    setIsSaving(true);
    let startedClaim: InsuranceClaim | null = null;
    try {
      // A bill with an insurer share goes into a claim: the chosen one, or a new one started now.
      let insuranceClaimId: string | null = null;
      if (insurerShare > 0) {
        if (claimChoice) insuranceClaimId = claimChoice;
        else {
          startedClaim = await claimsRepo.create({
            patientId: parseInt(selectedPatientId, 10),
            scheme: patientInsurance?.scheme && patientInsurance.scheme !== 'None' ? patientInsurance.scheme : 'Other government scheme',
            insurerName: patientInsurance?.insurerName ?? '', status: 'Preparing', receivedAmount: 0, documents: [],
          });
          insuranceClaimId = startedClaim.id;
        }
      }
      const billData: BillFields = {
        insurerAmount: insurerShare,
        insuranceClaimId,
        patientId: parseInt(selectedPatientId, 10),
        patientName: `${patient.firstName} ${patient.lastName}`,
        billDate,
        billType,
        billCategory: billType === 'Pharmacy' ? 'Pharmacy' : billCategory,
        // Each line keeps its share of the discount and its total after it.
        items: priced.map(({ id, description, quantity, unitPrice, originalUnitPrice, total, discountAmount, medicationId, drugSchedule, batches }) => ({
          id, description, quantity, unitPrice, originalUnitPrice, total,
          ...(discountAmount > 0 ? { discountAmount } : {}),
          ...(billType === 'Pharmacy' && medicationId ? { medicationId } : {}),
          ...(billType === 'Pharmacy' && drugSchedule ? { drugSchedule } : {}),
          // The database trims the batches to the quantity, so a changed quantity stays consistent.
          ...(billType === 'Pharmacy' && batches?.length ? { batches } : {}),
        })),
        totalAmount: grandTotal,
        discountAmount: discount,
        discountPercent: discount > 0 && discountMode === 'percent' ? Number(discountValue) : null,
        discountReason: discount > 0 ? discountReason.trim() || null : null,
        paymentMethod,
        paymentStatus,
        paymentDate: finalPaymentDate,
        notes: notes.trim(),
        attachments: await uploadNewImages(attachments, `patients/${selectedPatientId}/bills`),
        processedByStaffId: processedById ? Number(processedById) : null,
      };

      if (billIdToEdit) {
        const previousStatus = (await billsRepo.get(billIdToEdit))?.paymentStatus;
        // An insured bill is not Paid until the insurer pays too, so there is no receipt yet.
        const justPaid = paymentStatus === 'Paid' && previousStatus !== 'Paid' && insurerShare === 0;
        await billsRepo.update(billIdToEdit, billData, {
          actionType: 'Bill Updated',
          details: `Bill ${billIdToEdit} details updated. Status: ${paymentStatus}.${discount > 0 ? ` Discount ${formatINR(discount)}.` : ''}${justPaid ? ` Marked as Paid on ${finalPaymentDate}.` : ''}`,
        });
        toast({ title: 'Bill saved', description: billIdToEdit });
        // Just paid: straight to the receipt, ready to print. Otherwise stay on this bill,
        // shown again as saved (with its discount status), so it need not be searched for.
        if (justPaid) router.push(`/billing/print?billId=${billIdToEdit}`);
        else setReloadKey(k => k + 1);
      } else {
        const created = await billsRepo.create(billData, `Bill created with status ${paymentStatus}.${discount > 0 ? ` Discount ${formatINR(discount)}.` : ''}${paymentStatus === 'Paid' ? ` Marked as Paid on ${finalPaymentDate}.` : ''}`);
        toast({ title: 'Bill saved', description: created.billingCode ? `${created.billingCode} (${created.id})` : created.id });
        router.replace(paymentStatus === 'Paid' && insurerShare === 0 ? `/billing/print?billId=${created.id}` : `/billing/form?billId=${created.id}`);
      }
    } catch (e) {
      if (startedClaim) claimsRepo.remove(startedClaim.id).catch(() => {}); // do not leave an empty claim behind
      console.error('Failed to save bill', e);
      invalid('Could not save the bill', e instanceof Error ? e.message : undefined);
    } finally {
      setIsSaving(false);
    }
  };

  // Only the department responsible takes payment (src/config/responsibilities.ts); others
  // make the bill Unpaid for them.
  const canTakePayment = canCollect(billType || 'Treatment') && !holdsForApproval;
  useEffect(() => {
    if (!isEditMode && !canTakePayment && paymentStatus !== 'Unpaid') setPaymentStatus('Unpaid');
  }, [isEditMode, canTakePayment, paymentStatus]);

  if (isLoading) return <PageLoading />;

  if (!isEditMode && !isBillTypeSelected) {
    const pharmacyNote = !canProcessPharmacy;
    return (
      <PageBody width="narrow">
        <PageHeader icon={CreditCard} title={t('New Bill')} description={t('Choose the bill type')} back={{ href: '/billing' }} />
        <Card>
          <CardContent className="pt-6">
            <RadioGroup value={billType === 'Pharmacy' ? 'Pharmacy' : billType ? billCategory : ''}
              onValueChange={(value: BillCategory) => { setBillType(value === 'Pharmacy' ? 'Pharmacy' : 'Treatment'); setBillCategory(value === 'Pharmacy' ? 'Treatment' : value); }}>
              {/* With Pharmacy Orders on, pharmacy bills are the pharmacy's (the database enforces it too). */}
              {BILL_KINDS.filter(kind => kind.value !== 'Pharmacy' || canProcessPharmacy).map(({ value, label, icon: Icon }) => (
                <Label key={value} htmlFor={`billType-${value}`}
                  className="flex cursor-pointer items-center space-x-3 rounded-md border p-4 hover:bg-muted/50 has-[:checked]:border-primary has-[:checked]:bg-primary/10">
                  <RadioGroupItem value={value} id={`billType-${value}`} className="h-5 w-5" />
                  <Icon className="h-6 w-6 text-primary" />
                  <span className="font-medium">{t(label)}</span>
                </Label>
              ))}
            </RadioGroup>
            {pharmacyNote && <p className="mt-3 text-xs text-muted-foreground">{t('Medicines are billed by the pharmacy: send them from the patient page.')}</p>}
          </CardContent>
          <CardFooter className="justify-end">
            <Button onClick={() => setIsBillTypeSelected(true)} disabled={!billType}>{t('Continue')}</Button>
          </CardFooter>
        </Card>
      </PageBody>
    );
  }

  const isPharmacy = billType === 'Pharmacy';
  const typeLabel = BILL_KINDS.find(b => b.value === (isPharmacy ? 'Pharmacy' : billCategory))?.label;

  return (
    <PageBody width="narrow">
      <PageHeader icon={CreditCard} back={{ href: '/billing' }}
        title={isEditMode ? `${t('Edit Bill')} ${billIdToEdit}` : t('New Bill')}
        description={[typeLabel && t(typeLabel), billingCode && `${t('Billing code')}: ${billingCode}`].filter(Boolean).join(' · ') || undefined}
        actions={isEditMode && (
          <Button variant="outline" size="sm" asChild>
            <Link href={`/billing/print?billId=${billIdToEdit}`}><Printer className="mr-2 h-4 w-4" /> {paymentStatus === 'Paid' ? t('Print Receipt') : t('Print Bill')}</Link>
          </Button>
        )} />

      {isEditMode && saved && saved.discountStatus && saved.discountStatus !== 'None' && (
        <div className={`flex flex-col gap-3 rounded-md border p-3 text-sm sm:flex-row sm:items-center sm:justify-between ${
          saved.discountStatus === 'Pending' ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200'
            : saved.discountStatus === 'Rejected' ? 'border-destructive/50 bg-destructive/10' : 'border-green-300 bg-green-50 text-green-900 dark:border-green-900 dark:bg-green-950 dark:text-green-200'}`}>
          <p>
            {saved.discountStatus === 'Pending' && t('The discount of {amount} is waiting for the Super Admin\'s approval. The bill cannot be paid until it is approved.', { amount: formatINR(saved.discountAmount ?? 0) })}
            {saved.discountStatus === 'Approved' && t('The discount of {amount} was approved by the Super Admin.', { amount: formatINR(saved.discountAmount ?? 0) })}
            {saved.discountStatus === 'Rejected' && t('The discount was rejected, so the bill is at its full price.')}
            {saved.discountDecisionNote ? ` ${saved.discountDecisionNote}` : ''}
          </p>
          {saved.discountStatus === 'Pending' && isSuperAdmin && <DiscountDecision bill={saved} onDecided={() => window.location.reload()} />}
        </div>
      )}

      <Card>
        <CardContent className="grid gap-6 pt-6">
          {!isPharmacy && (
            <div>
              <Label htmlFor="billCategory">{t('Kind of bill')}</Label>
              <Select value={billCategory} onValueChange={value => setBillCategory(value as BillCategory)}>
                <SelectTrigger id="billCategory"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {BILL_KINDS.filter(k => k.value !== 'Pharmacy').map(k => <SelectItem key={k.value} value={k.value}>{t(billCategoryLabel(k.value))}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="mt-1 text-xs text-muted-foreground">{isEditMode ? t('The billing code of an existing bill does not change.') : t('Sets the bill\'s billing code: LAB for lab tests, RAD for radiology, BED for bed and ICU charges, TRT for treatment and consultation.')}</p>
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <Label htmlFor="patient">Patient *</Label>
              <Select onValueChange={setSelectedPatientId} value={selectedPatientId} disabled={isEditMode || Boolean(patientIdFromQuery)}>
                <SelectTrigger id="patient"><SelectValue placeholder="Select patient" /></SelectTrigger>
                <SelectContent>
                  {patients.length > 0 ? patients.map(p => (
                    <SelectItem key={p.id} value={String(p.id)}>{p.firstName} {p.lastName} (ID: {patientDisplayId(p.id)})</SelectItem>
                  )) : (
                    <div className="p-2 text-center text-sm text-muted-foreground">No patients found. <Link href="/patients/new" className="text-primary underline">Add a patient first</Link>.</div>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="billDate">Bill date *</Label>
              <DateField id="billDate" value={billDate} onChange={setBillDate} required />
            </div>
          </div>

          <Card className="bg-muted/50 p-4">
            <CardTitle className="mb-3 text-lg">{isPharmacy ? t('Pharmacy Items') : billCategory === 'Room' ? t('Bed / ICU charges') : t('Services / Treatments')}</CardTitle>
            {isPharmacy ? (
              <datalist id="pharmacyItemNames">
                {pharmacyItems.map(m => <option key={m.id} value={m.name}>{`${formatINR(sellingPriceOf(m))}${m.unitOfMeasure ? ` / ${m.unitOfMeasure}` : ''}${m.drugSchedule ? ` · ${m.drugSchedule}` : ''}`}</option>)}
              </datalist>
            ) : (
              <datalist id="priceListNames">
                {isRoomBill && offeredPrices.length === 0 && ROOM_CHARGES.map(name => <option key={name} value={name} />)}
                {offeredPrices.map(test => <option key={test.id} value={test.name}>{formatINR(sellingPriceOf(test))}</option>)}
              </datalist>
            )}
            {billItems.map((item, index) => {
              const linked = isPharmacy && item.description.trim() && pharmacyItems.length > 0
                ? (item.medicationId ? pharmacyItems.find(m => m.id === item.medicationId) : pharmacyItemNamed(item.description)) ?? null
                : undefined;
              const onHand = linked ? stockById[linked.id] : undefined;
              return (
                <div key={item.id} className="mb-3 grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2 border-b pb-3 last:mb-0 last:border-b-0 last:pb-0 sm:grid-cols-[1fr_auto_auto_auto_auto]">
                  <div className="col-span-4 sm:col-span-1">
                    <Label htmlFor={`itemDesc-${index}`}>Description *</Label>
                    <Input id={`itemDesc-${index}`} value={item.description} onChange={e => handleItemChange(index, 'description', e.target.value)}
                      placeholder={isPharmacy ? 'Start typing a pharmacy item' : isRoomBill ? t('Bed, room or ICU charge (pick from the price list)') : offeredPrices.length > 0 ? t('Service name (pick from the price list)') : 'Service / item name'}
                      list={isPharmacy ? (pharmacyItems.length > 0 ? 'pharmacyItemNames' : undefined) : (isRoomBill || offeredPrices.length > 0 ? 'priceListNames' : undefined)} autoComplete="off" />
                    {linked === null && <p className="mt-1 text-xs text-muted-foreground">Not a pharmacy item, so stock won&apos;t change.</p>}
                    {isPharmacy && item.drugSchedule && item.drugSchedule !== 'OTC' && (
                      <p className="mt-1 text-xs text-muted-foreground">{t('Schedule {s}', { s: item.drugSchedule })}</p>
                    )}
                    {linked && onHand !== undefined && (
                      <p className={`mt-1 text-xs ${onHand < item.quantity ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
                        In stock: {formatQty(onHand)}{linked.unitOfMeasure ? ` ${linked.unitOfMeasure}` : ''}{onHand < item.quantity ? ' (not enough)' : ''}
                      </p>
                    )}
                  </div>
                  <div>
                    <Label htmlFor={`itemQty-${index}`}>{billCategory === 'Room' && !isPharmacy ? t('Days *') : 'Qty *'}</Label>
                    <Input id={`itemQty-${index}`} type="number" min="1" value={item.quantity}
                      onChange={e => handleItemChange(index, 'quantity', e.target.value)} className="w-full px-2 text-center sm:w-16" />
                  </div>
                  <div>
                    <Label htmlFor={`itemPrice-${index}`} className="block">
                      Unit price *
                      {!!item.originalUnitPrice && (
                        <span className="ml-1 text-xs text-muted-foreground">
                          {item.originalUnitPrice !== item.unitPrice ? `(${t('list')} ${formatINR(item.originalUnitPrice)})` : `(${t('list')})`}
                        </span>
                      )}
                    </Label>
                    <Input id={`itemPrice-${index}`} type="number" min="0" step="0.01" value={item.unitPrice}
                      onChange={e => handleItemChange(index, 'unitPrice', e.target.value)} className="w-full px-2 text-right sm:w-32" />
                  </div>
                  <div className="text-right">
                    <Label>Amount</Label>
                    <Input value={formatINR(item.quantity * item.unitPrice)} readOnly className="w-full bg-muted px-2 text-right sm:w-28" />
                    {priced[index]?.discountAmount > 0 && (
                      <p className="mt-1 text-xs text-muted-foreground">{t('after discount')} {formatINR(priced[index].total)} (−{formatINR(priced[index].discountAmount)})</p>
                    )}
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => removeItem(index)} className="mb-1 self-end text-destructive hover:bg-destructive/10" title="Remove item">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              );
            })}
            <Button variant="outline" onClick={() => setBillItems([...billItems, newItem()])} className="mt-2 w-full md:w-auto">
              <PlusCircle className="mr-2 h-4 w-4" /> {t('Add Item')}
            </Button>
          </Card>

          <div className="rounded-md border bg-muted/30 p-4">
            <p className="mb-3 text-sm font-medium">{t('Discount on the whole bill')}</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[10rem_8rem_1fr]">
              <div>
                <Label htmlFor="discountMode">{t('Discount')}</Label>
                <Select value={discountMode} onValueChange={value => { setDiscountMode(value as DiscountMode); if (value === 'none') setDiscountValue(''); }}>
                  <SelectTrigger id="discountMode"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t('None')}</SelectItem>
                    <SelectItem value="percent">{t('Percent (%)')}</SelectItem>
                    <SelectItem value="amount">{t('Amount (₹)')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {discountMode !== 'none' && (
                <div>
                  <Label htmlFor="discountValue">{discountMode === 'percent' ? t('Percent (%)') : t('Amount (₹)')}</Label>
                  <Input id="discountValue" type="number" inputMode="decimal" min="0" max={discountMode === 'percent' ? 100 : undefined} step="0.01"
                    value={discountValue} onChange={e => setDiscountValue(e.target.value)} />
                </div>
              )}
              {discountMode !== 'none' && (
                <div>
                  <Label htmlFor="discountReason">{t('Reason (optional)')}</Label>
                  <Input id="discountReason" value={discountReason} onChange={e => setDiscountReason(e.target.value)} placeholder="e.g., Senior citizen, staff, package" />
                </div>
              )}
            </div>
            {discount > 0 && <p className="mt-2 text-xs text-muted-foreground">{t('The patient sees one discount of {amount}. Behind it, each line carries its share in proportion to its amount.', { amount: formatINR(discount) })}</p>}
            {approvalNeeded && (
              <p className={`mt-2 rounded-md border p-2 text-sm ${isSuperAdmin ? 'border-border bg-muted/40 text-muted-foreground' : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200'}`}>
                {isSuperAdmin
                  ? t('This discount is over the limit ({amount} or {percent}%). As Super Admin, it is approved when you save.', { amount: formatINR(limits.amount), percent: limits.percent })
                  : t('This discount is over the limit ({amount} or {percent}%), so the Super Admin has to approve it. The bill is saved and the Super Admin is told, but it cannot be paid until it is approved.', { amount: formatINR(limits.amount), percent: limits.percent })}
              </p>
            )}
          </div>

          <div className="space-y-1 text-right">
            {discount > 0 && (
              <>
                <p className="text-sm text-muted-foreground">{t('Subtotal')}: {formatINR(subtotal)}</p>
                <p className="text-sm text-muted-foreground">
                  {t('Discount')}{discountMode === 'percent' && Number(discountValue) > 0 ? ` (${Number(discountValue)}%)` : ''}: −{formatINR(discount)}
                </p>
              </>
            )}
            <p>
              <span className="text-lg font-semibold">{t('Total')}:</span>
              <span className="ml-2 text-xl font-bold">{formatINR(grandTotal)}</span>
            </p>
          </div>

          {offersInsurance && (
            <div className="space-y-3 rounded-md border bg-muted/30 p-3">
              <p className="text-sm font-medium">
                {t('Insurance / Aarogyasri')}{patientInsurance && patientInsurance.scheme !== 'None' ? ` · ${patientInsurance.scheme}${patientInsurance.insurerName ? ` · ${patientInsurance.insurerName}` : ''}` : ''}
              </p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <Label htmlFor="insurerAmount">{t('Insurer pays (₹)')}</Label>
                  <Input id="insurerAmount" type="number" inputMode="decimal" min={0} value={insurerAmount} disabled={claimSettled}
                    onChange={e => setInsurerAmount(e.target.value)} placeholder="0" />
                </div>
                {insurerShare > 0 && (
                  <div>
                    <Label htmlFor="claimChoice">{t('Claim')}</Label>
                    <Select value={claimChoice || 'new'} onValueChange={v => setClaimChoice(v === 'new' ? '' : v)} disabled={claimSettled}>
                      <SelectTrigger id="claimChoice"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="new">{t('Start a new claim')}</SelectItem>
                        {patientClaims.filter(c => isOpenClaim(c.status) || c.id === claimChoice).map(c => (
                          <SelectItem key={c.id} value={c.id}>{c.claimNumber || c.id} · {t(c.status)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              {insurerShare > 0 && (
                <p className="text-sm text-muted-foreground">
                  {t('Patient pays {patient}; insurer pays {insurer}.', { patient: formatINR(grandTotal - insurerShare), insurer: formatINR(insurerShare) })}{' '}
                  {t('Mark the bill Paid when the patient has paid their share. It shows Paid once the insurer\'s claim is settled too.')}
                </p>
              )}
              {claimSettled && <p className="text-sm text-muted-foreground">{t('The insurer has settled this claim, so its share can no longer be changed here.')}</p>}
            </div>
          )}

          {!canTakePayment && (
            <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
              {billType === 'Pharmacy' && pharmacyOn
                ? t('Payment for pharmacy bills is taken by the Pharmacy department.')
                : t('Payment is taken by the Billing & Payments department. Save the bill as Unpaid.')}
            </p>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <Label htmlFor="paymentMethod">Payment method{paymentStatus !== 'Unpaid' ? ' *' : ''}</Label>
              <Select onValueChange={setPaymentMethod} value={paymentMethod} disabled={!canTakePayment}>
                <SelectTrigger id="paymentMethod"><SelectValue placeholder="Select payment method" /></SelectTrigger>
                <SelectContent>
                  {methodChoices(methodOptions, 'Bills', paymentMethod).map(method => <SelectItem key={method} value={method}>{method}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="paymentStatus">Payment status *</Label>
              <Select onValueChange={value => handlePaymentStatusChange(value as PaymentStatus)} value={paymentStatus} disabled={!canTakePayment}>
                <SelectTrigger id="paymentStatus"><SelectValue placeholder="Select payment status" /></SelectTrigger>
                <SelectContent>
                  {PAYMENT_STATUSES.map(status => <SelectItem key={status} value={status}>{t(status)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <ProcessedByField id="processedBy" value={processedById} onChange={setProcessedById}
              staff={staffList} canAssign={canAssignProcessor} displayName={processedByName} />
            {paymentStatus === 'Paid' && (
              <div>
                <Label htmlFor="paymentDate">Payment date *</Label>
                <DateField id="paymentDate" value={paymentDate} onChange={setPaymentDate} required />
              </div>
            )}
          </div>

          <div>
            <Label htmlFor="notes">Notes / remarks</Label>
            <Textarea id="notes" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Any additional notes for this bill..." />
          </div>

          <div>
            <Label>Attachments (optional, images are resized automatically){attachments.length > 0 ? ` — ${attachments.length} added` : ''}</Label>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <ImageSourceButtons onFiles={addAttachments} className="flex-1" />
              {attachments.length > 0 && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setAttachments([])} className="text-xs text-destructive">Clear all</Button>
              )}
            </div>
            {attachments.length > 0 && (
              <div className="mt-2 grid grid-cols-3 gap-2">
                {attachments.map((attachment, index) => (
                  <div key={index} className="relative rounded-md border p-1">
                    <StoredImage path={attachment} alt={`Bill attachment ${index + 1}`} className="h-20 w-full rounded-md object-cover" />
                    <Button variant="destructive" size="icon" className="absolute -right-2 -top-2 h-5 w-5 rounded-full"
                      onClick={() => setAttachments(prev => prev.filter((_, i) => i !== index))} aria-label="Remove attachment">
                      <X className="h-3 w-3" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {isEditMode && auditLog.length > 0 && (
            <Accordion type="single" collapsible className="w-full">
              <AccordionItem value="bill-audit-log">
                <AccordionTrigger className="flex items-center text-sm hover:no-underline">
                  <span className="flex items-center"><History className="mr-2 h-4 w-4 text-muted-foreground" /> {t('Bill History')} ({auditLog.length})</span>
                </AccordionTrigger>
                <AccordionContent className="pt-2">
                  <div className="max-h-60 space-y-3 overflow-y-auto pr-2">
                    {[...auditLog].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).map(log => (
                      <Card key={log.id} className="bg-muted/30 p-3 text-sm shadow-sm">
                        <p className="mb-1 text-xs text-muted-foreground">
                          {formatDate(log.timestamp, 'dd/MM/yyyy, HH:mm:ss')}
                          {log.staffName && <> by <span className="font-semibold text-foreground">{log.staffName}</span></>}
                        </p>
                        <p><span className="font-medium">{log.actionType}:</span> {log.changeDetails}</p>
                      </Card>
                    ))}
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          )}
        </CardContent>
        <CardFooter className="flex justify-between gap-2">
          <Button variant="outline" asChild><Link href="/billing">{t('Cancel')}</Link></Button>
          <Button onClick={handleSubmit} disabled={isSaving}>
            <Save className="mr-2 h-4 w-4" /> {isSaving ? t('Saving…') : t('Save Bill')}
          </Button>
        </CardFooter>
      </Card>
    </PageBody>
  );
}
