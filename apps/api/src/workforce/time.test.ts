import { expect, it } from "vitest";
import { attendanceTotals, businessDate } from "./time.ts";

it("uses the shift's start date after midnight during an overnight shift", () => {
  const shift = { start: "22:00", end: "06:00" };
  expect(businessDate(new Date("2026-12-31T20:30:00Z"), shift)).toBe("2026-12-31");
  expect(businessDate(new Date("2027-01-01T00:30:00Z"), shift)).toBe("2027-01-01");
});

it("computes net attendance from server timestamps and excludes breaks", () => {
  const date = (time: string) => new Date(`2026-12-09T${time}Z`);
  expect(attendanceTotals({
    checkedInAt: date("05:00:00"),
    checkedOutAt: date("06:00:00"),
    breaks: [{ startedAt: date("05:15:00"), endedAt: date("05:30:00") }],
  }, date("07:00:00"))).toEqual({ elapsed: 3_600_000, breaks: 900_000, net: 2_700_000 });
});
