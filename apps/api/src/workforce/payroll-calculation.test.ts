import { expect, it } from "vitest";
import { calculatePayroll } from "./payroll-calculation.ts";
import type { PayrollCalculationInput } from "./payroll-calculation.ts";

const input: PayrollCalculationInput = {
  period: "2026-12",
  method: "calendar_days",
  weekOffDays: [0, 6],
  holidays: [],
  earningCatalog: [
    { code: "basic", label: "Basic", active: true },
    { code: "overtime", label: "Overtime", active: true },
  ],
  deductionCatalog: [],
  overtimeRatePaisePerHour: 1200,
  earnings: [{ code: "basic", amountPaise: 100_000, prorate: false }],
  fixedDeductions: {},
  attendanceDates: [],
  approvedLeaves: [],
  pendingLeaveDays: 0,
  approvedOvertimeMinutes: 60,
};

it("blocks approved overtime when no overtime earning component is configured", () => {
  const result = calculatePayroll(input);

  expect(result.blockers).toContain("Approved overtime exists but no overtime earning component is configured.");
});

it("adds approved overtime to the configured earning component", () => {
  const result = calculatePayroll({ ...input, overtimeCode: "overtime" });

  expect(result.earnings).toContainEqual({ code: "overtime", label: "Overtime", amountPaise: 1200 });
  expect(result.blockers).not.toContain("Approved overtime exists but no overtime earning component is configured.");
});
