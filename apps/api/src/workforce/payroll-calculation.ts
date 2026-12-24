export type PayrollCalculationMethod = "calendar_days" | "working_days";

export type PayrollEarningInput = {
  code: string;
  amountPaise: number;
  prorate: boolean;
};

export type PayrollDeductionRule = {
  code: string;
  label: string;
  active: boolean;
  calculation: "fixed" | "percentage" | "loss_of_pay";
  rateBasisPoints?: number;
  baseCodes: string[];
  thresholdPaise?: number;
  maximumBasePaise?: number;
  capPaise?: number;
  prorate: boolean;
  statutory: boolean;
};

export type DayOverrides = Record<string, "FD" | "HD" | "WO" | "A">;

export type PayrollCalculationInput = {
  overrides?: DayOverrides;
  period: string;
  method: PayrollCalculationMethod;
  weekOffDays: number[];
  holidays: string[];
  earningCatalog: { code: string; label: string; active: boolean }[];
  deductionCatalog: PayrollDeductionRule[];
  lossOfPayCode?: string;
  overtimeCode?: string;
  overtimeRatePaisePerHour: number;
  earnings: PayrollEarningInput[];
  fixedDeductions: Record<string, number>;
  attendanceDates: string[];
  approvedLeaves: { startDate: string; endDate: string; leaveType: string; paid: boolean | null }[];
  pendingLeaveDays: number;
  approvedOvertimeMinutes: number;
};

export type PayrollCalculation = {
  periodDays: number;
  workingDays: number;
  weeklyOffDays: number;
  publicHolidays: number;
  presentDays: number;
  fullDays: number;
  halfDays: number;
  overrides: DayOverrides;
  dailyCodes: Record<string, string>;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  pendingLeaveDays: number;
  absentDays: number;
  payableDays: number;
  denominatorDays: number;
  overtimeMinutes: number;
  earnings: { code: string; label: string; amountPaise: number }[];
  deductions: { code: string; label: string; amountPaise: number; statutory: boolean }[];
  grossPaise: number;
  deductionsPaise: number;
  netPaise: number;
  blockers: string[];
  warnings: string[];
};

function daysInPeriod(period: string) {
  const [year, month] = period.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function dateAt(period: string, day: number) {
  return `${period}-${String(day).padStart(2, "0")}`;
}

function roundRatio(amount: number, numerator: number, denominator: number) {
  return denominator > 0 ? Math.round((amount * numerator) / denominator) : 0;
}

export function calculatePayroll(input: PayrollCalculationInput): PayrollCalculation {
  const periodDays = daysInPeriod(input.period);
  const weekOffs = new Set(input.weekOffDays);
  const holidays = new Set(input.holidays.filter((date) => date.startsWith(input.period)));
  const attendance = new Set(input.attendanceDates.filter((date) => date.startsWith(input.period)));
  const policyByDate = new Map<string, boolean | null>();
  const blockers: string[] = [];
  const warnings: string[] = [];
  const firstDate = `${input.period}-01`;
  const lastDate = `${input.period}-${String(periodDays).padStart(2, "0")}`;
  let weeklyOffDays = 0;
  let publicHolidays = 0;
  let workingDays = 0;
  const overrides = input.overrides ?? {};
  const dailyCodes: Record<string, string> = {};
  let fullDays = 0;
  let halfDays = 0;
  let paidLeaveDays = 0;
  let unpaidLeaveDays = 0;
  let absentDays = 0;
  let uncoveredDays = 0;

  for (const leave of input.approvedLeaves) {
    const startDate = leave.startDate < firstDate ? firstDate : leave.startDate;
    const endDate = leave.endDate > lastDate ? lastDate : leave.endDate;
    const start = Number(startDate.slice(-2));
    const end = Number(endDate.slice(-2));
    for (let day = start; day <= end; day++) {
      const date = dateAt(input.period, day);
      if (policyByDate.has(date)) {
        blockers.push(`Overlapping approved leave on ${date}.`);
        continue;
      }
      policyByDate.set(date, leave.paid);
    }
  }
  if (!input.overtimeCode && input.approvedOvertimeMinutes > 0) {
    blockers.push("Approved overtime exists but no overtime earning component is configured.");
  }

  for (let day = 1; day <= periodDays; day++) {
    const date = dateAt(input.period, day);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    const override = overrides[date];
    const isWeeklyOff = override ? override === "WO" : weekOffs.has(weekday);
    const isHoliday = !override && !isWeeklyOff && holidays.has(date);
    if (isWeeklyOff) weeklyOffDays++;
    else if (isHoliday) publicHolidays++;
    else workingDays++;

    if (isWeeklyOff || isHoliday) {
      dailyCodes[date] = isWeeklyOff ? "WO" : "PH";
      continue;
    }
    if (override || attendance.has(date)) {
      dailyCodes[date] = override ?? "FD";
      if (override === "HD") halfDays++;
      else if (override === "A") absentDays++;
      else fullDays++;
      if (policyByDate.has(date)) warnings.push(`Attendance takes precedence over leave on ${date}.`);
      continue;
    }
    if (policyByDate.has(date)) {
      const paid = policyByDate.get(date);
      dailyCodes[date] = paid ? "PL" : "UL";
      if (paid === null) {
        blockers.push(`Leave policy is missing for ${date}.`);
        unpaidLeaveDays++;
      } else if (paid) paidLeaveDays++;
      else unpaidLeaveDays++;
      continue;
    }
    absentDays++;
    dailyCodes[date] = "Missing";
    uncoveredDays++;
  }

  if (uncoveredDays) blockers.push(`${uncoveredDays} scheduled workday(s) have no attendance or approved leave.`);

  const lostDays = absentDays + unpaidLeaveDays + halfDays / 2;
  const denominatorDays = input.method === "calendar_days" ? periodDays : workingDays;
  const payableDays = Math.max(0, denominatorDays - lostDays);
  const earningLabels = new Map(input.earningCatalog.filter((item) => item.active).map((item) => [item.code, item.label]));
  const earnings = input.earnings.map((item) => {
    const label = earningLabels.get(item.code);
    if (!label) blockers.push(`Earning component "${item.code}" is not configured.`);
    return {
      code: item.code,
      label: label ?? item.code,
      amountPaise: item.prorate
        ? roundRatio(item.amountPaise, payableDays, denominatorDays)
        : item.amountPaise,
    };
  });

  if (input.overtimeCode) {
    const overtimeLabel = earningLabels.get(input.overtimeCode);
    if (!overtimeLabel) blockers.push(`Overtime earning component "${input.overtimeCode}" is not configured.`);
    if (input.approvedOvertimeMinutes > 0 && input.overtimeRatePaisePerHour <= 0) {
      blockers.push("Approved overtime exists but the employee's overtime rate is not configured.");
    }
    const overtimePaise = Math.round(input.approvedOvertimeMinutes * input.overtimeRatePaisePerHour / 60);
    if (overtimePaise > 0) {
      const existing = earnings.find((item) => item.code === input.overtimeCode);
      if (existing) existing.amountPaise += overtimePaise;
      else earnings.push({ code: input.overtimeCode, label: overtimeLabel ?? input.overtimeCode, amountPaise: overtimePaise });
    }
  }

  const earningTotals = new Map<string, number>();
  for (const item of earnings) earningTotals.set(item.code, (earningTotals.get(item.code) ?? 0) + item.amountPaise);
  const deductions: PayrollCalculation["deductions"] = [];
  for (const rule of input.deductionCatalog.filter((item) => item.active !== false)) {
    let amountPaise = 0;
    if (rule.calculation === "fixed") {
      amountPaise = input.fixedDeductions[rule.code] ?? 0;
      if (rule.prorate) amountPaise = roundRatio(amountPaise, payableDays, denominatorDays);
    } else if (rule.calculation === "percentage") {
      const base = rule.baseCodes.reduce((sum, code) => sum + (earningTotals.get(code) ?? 0), 0);
      if ((rule.thresholdPaise === undefined || base >= rule.thresholdPaise) &&
          (rule.maximumBasePaise === undefined || base <= rule.maximumBasePaise)) {
        amountPaise = Math.round(base * (rule.rateBasisPoints ?? 0) / 10_000);
      }
    } else if (rule.calculation === "loss_of_pay") {
      const base = rule.baseCodes.reduce((sum, code) => {
        const structureItem = input.earnings.find((earning) => earning.code === code);
        // Prorated earnings already reflect unpaid time.
        return sum + (structureItem && !structureItem.prorate ? structureItem.amountPaise : 0);
      }, 0);
      amountPaise = roundRatio(base, lostDays, denominatorDays);
    }
    if (rule.capPaise !== undefined) amountPaise = Math.min(amountPaise, rule.capPaise);
    if (!Number.isSafeInteger(amountPaise) || amountPaise < 0) {
      blockers.push(`Deduction "${rule.code}" produced an invalid amount.`);
      amountPaise = 0;
    }
    if (amountPaise > 0) deductions.push({
      code: rule.code, label: rule.label, amountPaise, statutory: rule.statutory,
    });
  }

  const configuredDeductionCodes = new Set(input.deductionCatalog.map((item) => item.code));
  for (const [code, amountPaise] of Object.entries(input.fixedDeductions)) {
    if (!configuredDeductionCodes.has(code)) blockers.push(`Deduction component "${code}" is not configured.`);
    if (!Number.isSafeInteger(amountPaise) || amountPaise < 0) blockers.push(`Deduction "${code}" has an invalid amount.`);
  }
  if (input.lossOfPayCode && !input.deductionCatalog.some((item) =>
    item.code === input.lossOfPayCode && item.calculation === "loss_of_pay")) {
    blockers.push("Loss-of-pay deduction is not configured.");
  }

  const grossPaise = earnings.reduce((sum, item) => sum + item.amountPaise, 0);
  const deductionsPaise = deductions.reduce((sum, item) => sum + item.amountPaise, 0);
  if (!Number.isSafeInteger(grossPaise) || !Number.isSafeInteger(deductionsPaise)) {
    blockers.push("Payroll totals exceed the supported monetary range.");
  }
  if (grossPaise <= 0) blockers.push("Gross earnings must be greater than zero.");
  if (deductionsPaise > grossPaise) blockers.push("Deductions exceed gross earnings.");

  return {
    periodDays,
    workingDays,
    weeklyOffDays,
    publicHolidays,
    presentDays: fullDays + halfDays / 2,
    fullDays,
    halfDays,
    overrides,
    dailyCodes,
    paidLeaveDays,
    unpaidLeaveDays,
    pendingLeaveDays: input.pendingLeaveDays,
    absentDays,
    payableDays,
    denominatorDays,
    overtimeMinutes: input.approvedOvertimeMinutes,
    earnings,
    deductions,
    grossPaise,
    deductionsPaise,
    netPaise: grossPaise - deductionsPaise,
    blockers: [...new Set(blockers)],
    warnings: [...new Set(warnings)],
  };
}
