import { addDays, parseLocal } from './dates';
import type { Schedule, ScheduleItem } from './types';

export interface PlannedNotification {
  at: Date;
  title: string;
  body: string;
}

const describe = (i: ScheduleItem) => (i.detail ? `${i.title}: ${i.detail}` : i.title);
const clock = (at: string) =>
  parseLocal(at.slice(0, 10), at.slice(11)).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

function appointmentNotifications(item: ScheduleItem): PlannedNotification[] {
  const what = item.type === 'lab' ? 'Lab test' : 'Doctor visit';
  const date = item.at.slice(0, 10);
  const start = parseLocal(date, item.at.slice(11));
  const time = item.hasTime ? ` at ${clock(item.at)}` : '';
  // The evening before leaves time to prepare, for example to fast before a blood test.
  const eve = { at: parseLocal(addDays(date, -1), '18:00'), title: `${what} tomorrow${time}`, body: describe(item) };
  const sameDay = item.hasTime ? new Date(start.getTime() - 2 * 3_600_000) : start;
  return [eve, { at: sameDay, title: `${what} today${time}`, body: describe(item) }];
}

/**
 * Chooses the notifications to hand to the phone. A phone holds only a limited number (64 on iOS),
 * so medicines due at the same time share one, visits and tests come first, and if medicines go on
 * for longer than fits, the last one asks the user to open the app, which schedules the next batch.
 */
export function planNotifications(schedule: Schedule, now: Date, limit: number): PlannedNotification[] {
  const pending = schedule.items.filter((i) => i.status === 'pending');
  const future = (n: PlannedNotification) => n.at > now;
  const byTime = (a: PlannedNotification, b: PlannedNotification) => a.at.getTime() - b.at.getTime();

  const visits = pending
    .filter((i) => i.type !== 'medicine')
    .flatMap(appointmentNotifications)
    .filter(future)
    .sort(byTime)
    .slice(0, Math.floor(limit / 3));

  const doses = new Map<string, ScheduleItem[]>();
  for (const item of pending) {
    if (item.type === 'medicine') doses.set(item.at, [...(doses.get(item.at) ?? []), item]);
  }
  const medicines = [...doses.entries()]
    .map(([at, items]): PlannedNotification => ({
      at: parseLocal(at.slice(0, 10), at.slice(11)),
      title: items.length === 1 ? 'Time for your medicine' : `Time for ${items.length} medicines`,
      body: items.map(describe).join('\n'),
    }))
    .filter(future)
    .sort(byTime);

  const room = limit - visits.length;
  if (medicines.length <= room - 1 || (medicines.length === room && !schedule.continues)) {
    const last = medicines.at(-1);
    return [...visits, ...medicines, ...(schedule.continues && last ? [openApp(last)] : [])].sort(byTime);
  }
  const kept = medicines.slice(0, room - 1);
  return [...visits, ...kept, openApp(kept.at(-1)!)].sort(byTime);
}

const openApp = (last: PlannedNotification): PlannedNotification => ({
  at: new Date(last.at.getTime() + 60_000),
  title: 'Open the app to keep your reminders',
  body: 'Your next medicine reminders are set when you open NetMed Reminder.',
});
