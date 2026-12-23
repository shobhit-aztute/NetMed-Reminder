import type { Extraction } from '../src/extract.js';

type Medicine = Extraction['medicines'][number];

export const medicine = (over: Partial<Medicine> = {}): Medicine => ({
  name: 'Amoxicillin', strength: '500 mg', form: 'capsule', dose: '1 capsule', written_as: 'Cap Amoxicillin 500 1-0-1 x 5/7 PC',
  instructions: 'after food', slots: ['morning', 'night'], exact_times: [], every_n_hours: null, schedule: 'daily',
  every_n_days: null, weekdays: [], duration_days: 5, unclear: '', ...over,
});

export const extraction = (over: Partial<Extraction> = {}): Extraction => ({
  is_prescription: true, patient_name: 'Test Patient', patient_age: '42 years', patient_sex: 'F', weight_kg: 61.5, height_cm: null,
  prescribed_on: '2026-03-02', doctor_name: 'Dr Example', doctor_details: 'MD', clinic: 'Example Clinic',
  symptoms: ['fever', 'sore throat'], diagnoses: ['tonsillitis'], treatment: ['rest'], vitals: [{ name: 'BP', value: '120/80' }],
  medicines: [medicine()],
  lab_tests: [{ name: 'CBC', instructions: 'fasting', due_date: '', due_in_days: 3, unclear: '' }],
  follow_ups: [{ title: 'Visit Dr Example', instructions: '', due_date: '', due_time: '', due_in_days: 7, unclear: '' }],
  other_notes: '', ...over,
});
