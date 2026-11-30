export function searchInterval(date: string | null, time: string | null, hoursValue: string | null, startValue?: string | null, endValue?: string | null) {
  const suppliedStart = startValue ? new Date(startValue) : null;
  const suppliedEnd = endValue ? new Date(endValue) : null;
  if (suppliedStart && suppliedEnd && !Number.isNaN(suppliedStart.getTime()) && suppliedEnd > suppliedStart) return { start: suppliedStart, end: suppliedEnd };
  const hours = Math.max(1, Number(hoursValue || 3));
  const local = date && time ? new Date(`${date}T${time}:00`) : new Date(Date.now() + 3_600_000);
  const start = Number.isNaN(local.getTime()) ? new Date(Date.now() + 3_600_000) : local;
  return { start, end: new Date(start.getTime() + hours * 3_600_000) };
}

export function intervalHours(start: Date, end: Date) { return Math.max(1, (end.getTime() - start.getTime()) / 3_600_000) }

