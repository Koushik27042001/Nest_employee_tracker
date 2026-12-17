import { expect, it } from "vitest";
import { upcomingBirthdays } from "./birthdays.ts";

function person(dateOfBirth?: string, active = true) {
  return { employeeId: "EMP1", name: "Sample", department: "Sales", dateOfBirth, active };
}

it("includes today through day ten in order across New Year without exposing birth years", () => {
  const result = upcomingBirthdays([
    person("1992-01-05"), person("2000-12-26"), person("1991-01-06"),
    person("1999-12-27", false), person(), person("1993-12-25"),
  ], "2026-12-26");
  expect(result.map(row => [row.date, row.daysUntil])).toEqual([["2026-12-26", 0], ["2027-01-05", 10]]);
  expect(result[0]).not.toHaveProperty("dateOfBirth");
});

it("uses February 28 for leap-day birthdays only in non-leap years", () => {
  const list = [person("2000-02-29")];
  expect(upcomingBirthdays(list, "2027-02-28")[0].daysUntil).toBe(0);
  expect(upcomingBirthdays(list, "2028-02-28")[0].daysUntil).toBe(1);
});
