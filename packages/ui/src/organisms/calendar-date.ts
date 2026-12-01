export function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function parseDateKey(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return undefined;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isFinite(date.getTime()) && dateKey(date) === value) return date;
}

export function isSupportedYear(date: Date) {
  const year = date.getUTCFullYear();
  return year >= 1 && year <= 9999;
}
