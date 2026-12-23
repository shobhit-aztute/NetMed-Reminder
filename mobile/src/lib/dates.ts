const pad = (n: number) => String(n).padStart(2, '0');

/** Dates are "YYYY-MM-DD" and times "HH:MM", always in the phone's own time zone. */
export const toDateString = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toTimeString = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const today = () => toDateString(new Date());

export function parseLocal(date: string, time = '00:00'): Date {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  const [hh = 0, mm = 0] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm);
}

export function addDays(date: string, days: number): string {
  const d = parseLocal(date);
  d.setDate(d.getDate() + days);
  return toDateString(d);
}

export const formatDate = (date: string) =>
  parseLocal(date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export const formatTime = (time: string) =>
  parseLocal('2000-01-01', time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function dayLabel(date: string): string {
  const now = today();
  if (date === now) return 'Today';
  if (date === addDays(now, 1)) return 'Tomorrow';
  return formatDate(date);
}
