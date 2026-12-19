import type { Patient } from '@/types/patient';

// Whether a staff member is on the patient's care team: the attending doctor or nurse, or one of
// the staff assigned to the patient. The database's is_my_patient() decides the same.
export const isAssignedTo = (patient: Pick<Patient, 'attendingDoctorId' | 'attendingNurseId' | 'assignedStaffIds'>, staffId: number) =>
  patient.attendingDoctorId === staffId || patient.attendingNurseId === staffId || (patient.assignedStaffIds ?? []).includes(staffId);
