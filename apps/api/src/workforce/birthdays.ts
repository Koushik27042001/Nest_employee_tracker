import { z } from "zod";
import { businessDate } from "./time.ts";

export const birthDate = z.iso.date().refine(value =>
  value >= "0001-01-01" && value <= businessDate(new Date(), { start: "00:00", end: "23:59" }));

type BirthdayPerson = {
  employeeId: string; name: string; department: string; active: boolean; dateOfBirth?: string | null;
};

export function upcomingBirthdays(staff: BirthdayPerson[], today: string) {
  const dates = new Map<string, { date: string; daysUntil: number }>();
  for (let daysUntil = 0; daysUntil <= 10; daysUntil++) {
    const date = new Date(Date.parse(today) + daysUntil * 86400000).toISOString().slice(0, 10);
    dates.set(date.slice(5), { date, daysUntil });
    // Observe leap-day birthdays on February 28 in non-leap years.
    if (date.endsWith("-02-28") && new Date(Date.parse(date) + 86400000).getUTCDate() === 1) {
      dates.set("02-29", { date, daysUntil });
    }
  }
  return staff.flatMap(({ employeeId, name, department, active, dateOfBirth }) => {
    const next = active && dateOfBirth && dates.get(dateOfBirth.slice(5));
    return next ? [{ employeeId, name, department, ...next }] : [];
  }).sort((a, b) => a.daysUntil - b.daysUntil || a.name.localeCompare(b.name));
}
