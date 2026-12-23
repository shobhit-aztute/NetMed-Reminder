import { describe, expect, it } from 'vitest';
import { buildPlan } from '../src/plan.js';
import { buildSchedule, continuesAfter, isDoseDay, type MedicineRow } from '../src/schedule.js';
import { extraction, medicine } from './sample.js';

const DAY = '2026-03-02'; // a Monday
const one = (over: Parameters<typeof medicine>[0]) => buildPlan(extraction({ medicines: [medicine(over)] }), DAY).medicines[0]!;

describe('buildPlan', () => {
  it('turns a prescription into dates and times', () => {
    const plan = buildPlan(extraction(), DAY);
    expect(plan.medicines[0]).toMatchObject({ times: ['08:00', '20:30'], startDate: DAY, endDate: '2026-03-06', checkNote: '' });
    expect(plan.appointments).toMatchObject([
      { kind: 'lab', title: 'CBC', dueDate: '2026-03-05', dueTime: null },
      { kind: 'doctor_visit', dueDate: '2026-03-09' },
    ]);
    expect(plan.warnings).toEqual([]);
  });

  it('spreads "every 8 hours" round the clock', () => {
    expect(one({ slots: [], every_n_hours: 8 }).times).toEqual(['00:00', '08:00', '16:00']);
  });

  it('prefers clock times written by the doctor', () => {
    expect(one({ exact_times: ['21:15', '07:00', '25:00'] }).times).toEqual(['07:00', '21:15']);
  });

  it('never invents a time, and says what is missing', () => {
    const m = one({ slots: [], duration_days: null, unclear: 'Strength is smudged' });
    expect(m.times).toEqual([]);
    expect(m.endDate).toBeNull();
    expect(m.checkNote).toBe(
      'Strength is smudged. No time of day was found, so add the times to take it. No duration was found, so reminders continue until you set an end date.',
    );
  });

  it('sets no times for medicine taken as needed', () => {
    expect(one({ schedule: 'as_needed', duration_days: null })).toMatchObject({ times: [], checkNote: '' });
  });

  it('flags old and impossible dates, and counts follow-ups from the visit', () => {
    const old = buildPlan(extraction(), '2026-03-20');
    expect(old.warnings[0]).toContain('2026-03-02');
    expect(old.appointments[1]).toMatchObject({ dueDate: '2026-03-09', checkNote: 'This date has already passed.' });
    expect(buildPlan(extraction({ prescribed_on: '2026-02-31' }), DAY).prescribedOn).toBeNull();
    expect(buildPlan(extraction({ prescribed_on: '2027-01-01' }), DAY).warnings[0]).toContain('future');
  });
});

describe('schedule', () => {
  const row = (over: Partial<MedicineRow>): MedicineRow => ({
    id: 'm', name: 'A', strength: '', dose: '1 tablet', instructions: 'after food', schedule: 'daily', times: ['08:00'],
    everyNDays: 1, weekdays: [], startDate: DAY, endDate: null, ...over,
  });
  const days = (m: MedicineRow, count = 8) => buildSchedule([m], [], new Map(), DAY, count).map((i) => i.at.slice(8, 10));

  it('covers daily, alternate-day, weekly and as-needed medicines', () => {
    expect(days(row({ endDate: '2026-03-04' }))).toEqual(['02', '03', '04']);
    expect(days(row({ schedule: 'every_n_days', everyNDays: 2 }))).toEqual(['02', '04', '06', '08']);
    expect(days(row({ schedule: 'weekly', weekdays: [1, 4] }))).toEqual(['02', '05', '09']);
    expect(days(row({ schedule: 'as_needed' }))).toEqual([]);
  });

  it('does not start early and counts across a month end', () => {
    const m = row({ schedule: 'every_n_days', everyNDays: 3, startDate: '2026-02-27' });
    expect(isDoseDay(m, '2026-02-24')).toBe(false);
    expect(days(m, 7)).toEqual(['02', '05', '08']);
  });

  it('sorts items and applies what was logged', () => {
    const items = buildSchedule(
      [row({ times: ['20:30', '08:00'] })],
      [{ id: 'a', kind: 'lab', title: 'CBC', instructions: 'fasting', dueDate: DAY, dueTime: null, done: false }],
      new Map([[`m@${DAY}T08:00`, 'taken' as const]]),
      DAY,
      1,
    );
    expect(items.map((i) => [i.at.slice(11), i.type, i.hasTime, i.status])).toEqual([
      ['08:00', 'medicine', true, 'taken'],
      ['09:00', 'lab', false, 'pending'],
      ['20:30', 'medicine', true, 'pending'],
    ]);
  });

  it('includes visits beyond the dose window, and says when doses continue', () => {
    const visit = { id: 'a', kind: 'doctor_visit' as const, title: 'Visit', instructions: '', dueDate: '2026-06-02', dueTime: null, done: false };
    expect(buildSchedule([], [visit], new Map(), DAY, 7)).toHaveLength(1);
    expect(continuesAfter([row({})], DAY)).toBe(true);
    expect(continuesAfter([row({ endDate: DAY }), row({ schedule: 'as_needed' })], DAY)).toBe(false);
  });
});
