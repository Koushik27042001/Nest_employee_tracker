const indiaTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function businessDate(now: Date, shift: { start: string; end: string }) {
  const parts = Object.fromEntries(indiaTime.formatToParts(now).map(({ type, value }) => [type, value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  if (shift.end > shift.start || `${parts.hour}:${parts.minute}` >= shift.end) return today;
  const yesterday = new Date(`${today}T00:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  return yesterday.toISOString().slice(0, 10);
}

export function attendanceTotals(record: {
  checkedInAt: Date;
  checkedOutAt?: Date | null;
  breaks: { startedAt: Date; endedAt?: Date | null }[];
}, now: Date) {
  const elapsed = Math.max(0, (record.checkedOutAt ?? now).getTime() - record.checkedInAt.getTime());
  const breaks = record.breaks.reduce((sum, entry) =>
    sum + Math.max(0, (entry.endedAt ?? now).getTime() - entry.startedAt.getTime()), 0);
  return { elapsed, breaks, net: Math.max(0, elapsed - breaks) };
}
