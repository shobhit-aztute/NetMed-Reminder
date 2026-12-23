import { addDays, daysBetween, isRealDate, TIME_RE, weekday } from './dates.js';
import type { Extraction, SLOTS } from './extract.js';

/** Default clock time for each time of day. The user can change every time on the review screen. */
export const SLOT_TIMES: Record<(typeof SLOTS)[number], string> = {
  early_morning: '06:30',
  morning: '08:00',
  midday: '13:00',
  afternoon: '16:00',
  evening: '18:00',
  night: '20:30',
  bedtime: '22:00',
};

export interface MedicineDraft {
  name: string;
  strength: string;
  form: string;
  dose: string;
  writtenAs: string;
  instructions: string;
  schedule: 'daily' | 'every_n_days' | 'weekly' | 'as_needed';
  times: string[];
  everyNDays: number;
  weekdays: number[];
  startDate: string;
  endDate: string | null;
  checkNote: string;
}

export interface AppointmentDraft {
  kind: 'lab' | 'doctor_visit';
  title: string;
  instructions: string;
  dueDate: string | null;
  dueTime: string | null;
  checkNote: string;
}

const sentences = (...parts: (string | false | null | undefined)[]) =>
  parts
    .filter((p): p is string => Boolean(p && p.trim()))
    .map((p) => (/[.!?]$/.test(p.trim()) ? p.trim() : `${p.trim()}.`))
    .join(' ');

const wholeNumber = (n: number | null, min: number, max: number) =>
  n !== null && Number.isInteger(n) && n >= min && n <= max ? n : null;

function doseTimes(m: Extraction['medicines'][number]): string[] {
  const exact = m.exact_times.filter((t) => TIME_RE.test(t));
  if (exact.length > 0) return [...new Set(exact)].sort();
  const hours = wholeNumber(m.every_n_hours, 1, 24);
  if (hours) {
    // Start at 08:00 and go round the clock.
    const count = Math.floor(24 / hours);
    return Array.from({ length: count }, (_, i) => `${String((8 + i * hours) % 24).padStart(2, '0')}:00`).sort();
  }
  return [...new Set(m.slots.map((s) => SLOT_TIMES[s]))].sort();
}

/** Turns what Claude read into concrete dates and times, and notes everything the user must check. */
export function buildPlan(x: Extraction, scannedOn: string) {
  const prescribedOn = isRealDate(x.prescribed_on) ? x.prescribed_on : null;
  const visitDate = prescribedOn ?? scannedOn;
  const warnings: string[] = [];
  if (prescribedOn && prescribedOn > scannedOn) {
    warnings.push('The date on the prescription is in the future. Check it.');
  } else if (prescribedOn && daysBetween(prescribedOn, scannedOn) > 0) {
    warnings.push(`This prescription is dated ${prescribedOn}. If you have already started a medicine, change its start date.`);
  }
  if (x.medicines.length === 0) warnings.push('No medicines were found on this prescription.');

  const medicines = x.medicines.map((m): MedicineDraft => {
    const asNeeded = m.schedule === 'as_needed';
    const times = asNeeded ? [] : doseTimes(m);
    const duration = wholeNumber(m.duration_days, 1, 3650);
    const everyNDays = wholeNumber(m.every_n_days, 1, 365);
    const weekdays = [...new Set(m.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
    const weekly = m.schedule === 'weekly';
    return {
      name: m.name.trim() || 'Unreadable medicine',
      strength: m.strength,
      form: m.form,
      dose: m.dose,
      writtenAs: m.written_as,
      instructions: m.instructions,
      schedule: m.schedule,
      times,
      everyNDays: m.schedule === 'every_n_days' ? (everyNDays ?? 2) : 1,
      weekdays: weekly ? (weekdays.length > 0 ? weekdays : [weekday(scannedOn)]) : [],
      startDate: scannedOn,
      endDate: duration ? addDays(scannedOn, duration - 1) : null,
      checkNote: sentences(
        m.unclear,
        !asNeeded && times.length === 0 && 'No time of day was found, so add the times to take it',
        !asNeeded && !duration && 'No duration was found, so reminders continue until you set an end date',
        m.schedule === 'every_n_days' && !everyNDays && 'Check how many days apart the doses are',
        weekly && weekdays.length === 0 && 'No day of the week was found, so check the day',
      ),
    };
  });

  const due = (date: string, inDays: number | null) => {
    if (isRealDate(date)) return date;
    const days = wholeNumber(inDays, 0, 3650);
    return days === null ? null : addDays(visitDate, days);
  };
  const dateNote = (date: string | null) =>
    date === null ? 'No date was found, so add one to get a reminder' : date < scannedOn && 'This date has already passed';

  const appointments: AppointmentDraft[] = [
    ...x.lab_tests.map((t): AppointmentDraft => {
      const dueDate = due(t.due_date, t.due_in_days);
      return { kind: 'lab', title: t.name, instructions: t.instructions, dueDate, dueTime: null, checkNote: sentences(t.unclear, dateNote(dueDate)) };
    }),
    ...x.follow_ups.map((f): AppointmentDraft => {
      const dueDate = due(f.due_date, f.due_in_days);
      return {
        kind: 'doctor_visit',
        title: f.title,
        instructions: f.instructions,
        dueDate,
        dueTime: TIME_RE.test(f.due_time) ? f.due_time : null,
        checkNote: sentences(f.unclear, dateNote(dueDate)),
      };
    }),
  ];

  return { prescribedOn, warnings, medicines, appointments };
}
