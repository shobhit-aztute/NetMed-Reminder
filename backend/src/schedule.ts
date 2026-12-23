import { addDays, daysBetween, weekday } from './dates.js';

export interface MedicineRow {
  id: string;
  name: string;
  strength: string;
  dose: string;
  instructions: string;
  schedule: 'daily' | 'every_n_days' | 'weekly' | 'as_needed';
  times: string[];
  everyNDays: number;
  weekdays: number[];
  startDate: string;
  endDate: string | null;
}

export interface AppointmentRow {
  id: string;
  kind: 'lab' | 'doctor_visit';
  title: string;
  instructions: string;
  dueDate: string | null;
  dueTime: string | null;
  done: boolean;
}

export interface ScheduleItem {
  key: string;
  type: 'medicine' | 'lab' | 'doctor_visit';
  /** Local date and time, "YYYY-MM-DDTHH:MM". */
  at: string;
  /** False for a visit or test that has a date but no time. */
  hasTime: boolean;
  refId: string;
  title: string;
  detail: string;
  status: 'pending' | 'taken' | 'skipped' | 'done';
}

export function isDoseDay(m: MedicineRow, date: string): boolean {
  if (m.schedule === 'as_needed' || date < m.startDate || (m.endDate && date > m.endDate)) return false;
  if (m.schedule === 'weekly') return m.weekdays.includes(weekday(date));
  if (m.schedule === 'every_n_days') return daysBetween(m.startDate, date) % m.everyNDays === 0;
  return true;
}

const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');

/** True if any medicine still has doses after the last day covered, so the app must fetch again later. */
export function continuesAfter(medicines: MedicineRow[], lastDate: string): boolean {
  return medicines.some((m) => m.schedule !== 'as_needed' && (m.endDate === null || m.endDate > lastDate));
}

/** Doses for the given number of days, plus every visit and test from the first day on, however far ahead. */
export function buildSchedule(
  medicines: MedicineRow[],
  appointments: AppointmentRow[],
  logs: Map<string, 'taken' | 'skipped'>,
  from: string,
  days: number,
): ScheduleItem[] {
  const items: ScheduleItem[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    for (const m of medicines) {
      if (!isDoseDay(m, date)) continue;
      for (const time of m.times) {
        const at = `${date}T${time}`;
        const key = `${m.id}@${at}`;
        items.push({
          key,
          type: 'medicine',
          at,
          hasTime: true,
          refId: m.id,
          title: [m.name, m.strength].filter(Boolean).join(' '),
          detail: join(m.dose, m.instructions),
          status: logs.get(key) ?? 'pending',
        });
      }
    }
  }
  for (const a of appointments) {
    if (!a.dueDate || a.dueDate < from) continue;
    items.push({
      key: `${a.id}@${a.dueDate}`,
      type: a.kind,
      at: `${a.dueDate}T${a.dueTime ?? '09:00'}`,
      hasTime: a.dueTime !== null,
      refId: a.id,
      title: a.title,
      detail: a.instructions,
      status: a.done ? 'done' : 'pending',
    });
  }
  return items.sort((a, b) => a.at.localeCompare(b.at) || a.title.localeCompare(b.title));
}
