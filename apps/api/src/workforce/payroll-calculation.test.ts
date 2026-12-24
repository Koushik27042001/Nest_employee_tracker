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

const month: PayrollCalculationInput = {
  ...input,
  approvedOvertimeMinutes: 0,
  attendanceDates: Array.from({ length: 31 }, (_, i) => "2026-12-" + String(i + 1).padStart(2, "0")),
  overrides: { "2026-12-01": "HD", "2026-12-02": "A", "2026-12-03": "WO", "2026-12-05": "FD" },
  earnings: [{ code: "basic", amountPaise: 310000, prorate: true }],
  deductionCatalog: [{
    code: "lop", label: "Loss of pay", calculation: "loss_of_pay", active: true,
    baseCodes: ["basic"], prorate: false, statutory: false,
  }],
};

it("applies daily overrides and avoids deducting prorated earnings twice", () => {
  expect(calculatePayroll(month)).toMatchObject({
    fullDays: 21, halfDays: 1, weeklyOffDays: 8, absentDays: 1, presentDays: 21.5,
    payableDays: 29.5, grossPaise: 295000, deductionsPaise: 0, netPaise: 295000, blockers: [],
  });
});

it("uses working days for configured loss of pay and keeps approved leave separate", () => {
  const result = calculatePayroll({
    ...month, method: "working_days",
    earnings: [{ code: "basic", amountPaise: 230000, prorate: false }],
    attendanceDates: month.attendanceDates.filter(date => !["2026-12-07", "2026-12-08"].includes(date)),
    approvedLeaves: [
      { startDate: "2026-12-07", endDate: "2026-12-07", leaveType: "Annual", paid: true },
      { startDate: "2026-12-08", endDate: "2026-12-08", leaveType: "Unpaid", paid: false },
    ],
  });
  expect(result).toMatchObject({
    payableDays: 20.5, paidLeaveDays: 1, unpaidLeaveDays: 1, deductionsPaise: 25000,
    netPaise: 205000, blockers: [], dailyCodes: { "2026-12-07": "PL", "2026-12-08": "UL" },
  });
});

it("adds approved overtime to the configured earning component", () => {
  const result = calculatePayroll({ ...input, overtimeCode: "overtime" });

  expect(result.earnings).toContainEqual({ code: "overtime", label: "Overtime", amountPaise: 1200 });
  expect(result.blockers).not.toContain("Approved overtime exists but no overtime earning component is configured.");
});
