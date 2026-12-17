import { expect, it } from "vitest";
import { PaymentRecord, payrollModels } from "./payroll.ts";

it("uses distinct MongoDB index names within each payroll collection", () => {
  for (const model of payrollModels) {
    const names = model.schema.indexes().map(([keys, options]) =>
      options.name ?? Object.entries(keys).flat().join("_"));
    expect(new Set(names).size, model.modelName).toBe(names.length);
  }
});

it("enforces one payment per record alongside the legacy non-unique record_1 index", () => {
  const indexes = PaymentRecord.schema.indexes().filter(([keys]) => "record" in keys);
  expect(indexes).toEqual([[{ record: 1 }, { name: "unique_payment_per_record", unique: true }]]);
});
