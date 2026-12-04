// Sprint 5: the same due-date rule as backend/app/helpers/maintenance.js (occurrenceDate), so the
// schedule form can preview the next dates before saving. Dates are 'YYYY-MM-DD'.
const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

export function occurrenceDate(startDate, every, unit, n) {
  const [y, m, d] = startDate.split('-').map(Number);
  if (unit === 'days') return new Date(Date.UTC(y, m - 1, d + every * n)).toISOString().slice(0, 10);
  const index = (m - 1) + (unit === 'years' ? 12 : 1) * every * n;
  const year = y + Math.floor(index / 12);
  const month = (index % 12) + 1;
  const day = Math.min(d, daysInMonth(year, month));
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// Today's date in Austin
export const centralToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());

// The next `count` due dates from today on (a start date in the past doesn't file a backlog)
export function previewDates(startDate, every, unit, count = 4) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate || '') || !(every >= 1)) return [];
  const today = centralToday();
  let n = 0;
  while (occurrenceDate(startDate, every, unit, n) < today && n < 100000) n++;
  return Array.from({ length: count }, (_, i) => occurrenceDate(startDate, every, unit, n + i));
}

// "Mon, Jan 15, 2027"
export const longDate = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
};

export const everyText = (every, unit) => `Every ${every === 1 ? '' : `${every} `}${every === 1 ? unit.replace(/s$/, '') : unit}`;
