// These mirror the JSON returned by the API in ../backend/src/prescriptions.ts and schedule.ts.
export type Status = 'processing' | 'needs_review' | 'confirmed' | 'failed';
export type Repeat = 'daily' | 'every_n_days' | 'weekly' | 'as_needed';

export interface Medicine {
  id?: string;
  name: string;
  strength: string;
  form: string;
  dose: string;
  writtenAs: string;
  instructions: string;
  schedule: Repeat;
  times: string[];
  everyNDays: number;
  weekdays: number[];
  startDate: string;
  endDate: string | null;
  remindersOn: boolean;
  checkNote: string;
}

export interface Appointment {
  id?: string;
  kind: 'lab' | 'doctor_visit';
  title: string;
  instructions: string;
  dueDate: string | null;
  dueTime: string | null;
  remindersOn: boolean;
  done: boolean;
  checkNote: string;
}

export interface PrescriptionSummary {
  id: string;
  status: Status;
  error: string | null;
  scannedOn: string;
  patientName: string;
  patientAge: string;
  patientSex: string;
  weightKg: number | null;
  heightCm: number | null;
  prescribedOn: string | null;
  doctorName: string;
  doctorDetails: string;
  clinic: string;
  symptoms: string[];
  diagnoses: string[];
  treatment: string[];
  vitals: { name: string; value: string }[];
  otherNotes: string;
  warnings: string[];
}

export interface Prescription extends PrescriptionSummary {
  medicines: Medicine[];
  appointments: Appointment[];
  pages: { pageNo: number; contentType: string }[];
}

export interface ScheduleItem {
  key: string;
  type: 'medicine' | 'lab' | 'doctor_visit';
  at: string;
  hasTime: boolean;
  refId: string;
  title: string;
  detail: string;
  status: 'pending' | 'taken' | 'skipped' | 'done';
}

export interface Schedule {
  items: ScheduleItem[];
  /** True if medicines continue after the days covered here. */
  continues: boolean;
}
