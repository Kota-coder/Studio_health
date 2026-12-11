import { redirect } from 'next/navigation';

// Admission details are now part of the patient form; old links land there.
export default async function AdmissionRedirect({ params }: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await params;
  redirect(`/patients/new?editPatientId=${parseInt(patientId, 10) || ''}`);
}
