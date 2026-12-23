import { describe, expect, it } from 'vitest';
import { addDays, parseLocal, toDateString, toTimeString } from '../src/lib/dates';
import { planNotifications } from '../src/lib/reminder-plan';
import type { ScheduleItem } from '../src/lib/types';

const NOW = parseLocal('2026-03-02', '10:00');
const item = (at: string, over: Partial<ScheduleItem> = {}): ScheduleItem => ({
  key: at + (over.title ?? ''), type: 'medicine', at, hasTime: true, refId: 'm', title: 'A', detail: '1 tablet', status: 'pending', ...over,
});
const plan = (items: ScheduleItem[], limit = 60, continues = false) =>
  planNotifications({ items, continues }, NOW, limit).map((n) => ({ ...n, at: `${toDateString(n.at)}T${toTimeString(n.at)}` }));
const daily = (n: number) => Array.from({ length: n }, (_, i) => item(`${addDays('2026-03-03', i)}T08:00`));

describe('planNotifications', () => {
  it('groups medicines due together and drops past, taken and skipped ones', () => {
    const result = plan([
      item('2026-03-02T08:00'),
      item('2026-03-02T20:30'),
      item('2026-03-02T20:30', { title: 'B', detail: '' }),
      item('2026-03-03T08:00', { status: 'taken' }),
      item('2026-03-03T20:30', { status: 'skipped' }),
    ]);
    expect(result).toEqual([{ at: '2026-03-02T20:30', title: 'Time for 2 medicines', body: 'A: 1 tablet\nB' }]);
  });

  it('reminds the evening before and on the day of a visit or test', () => {
    const at = (items: ScheduleItem[]) => plan(items).map((n) => n.at);
    expect(at([item('2026-03-05T09:00', { type: 'lab', hasTime: false })])).toEqual(['2026-03-04T18:00', '2026-03-05T09:00']);
    expect(at([item('2026-03-05T17:30', { type: 'doctor_visit' })])).toEqual(['2026-03-04T18:00', '2026-03-05T15:30']);
    expect(at([item('2026-03-05T09:00', { type: 'lab', status: 'done' })])).toEqual([]);
  });

  it('never goes over the limit, keeps visits, and ends by asking to open the app', () => {
    const result = plan([...daily(100), item('2026-08-05T09:00', { type: 'doctor_visit' })], 20);
    expect(result).toHaveLength(20);
    expect(result.filter((n) => n.title.startsWith('Doctor visit'))).toHaveLength(2);
    const nudge = result.findIndex((n) => n.title.startsWith('Open the app'));
    expect(result[nudge]!.at).toBe('2026-03-19T08:01');
    expect(result[nudge - 1]!.at).toBe('2026-03-19T08:00');
  });

  it('asks to open the app only when medicines go on', () => {
    expect(plan(daily(3))).toHaveLength(3);
    expect(plan(daily(3), 60, true).at(-1)!.title).toContain('Open the app');
    expect(plan(daily(5), 5)).toHaveLength(5);
    expect(plan(daily(5), 5, true)).toHaveLength(5);
    expect(plan(daily(5), 5, true).at(-1)!.title).toContain('Open the app');
  });
});
