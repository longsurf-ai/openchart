// Purpose: Verify formula display formatting, decimal precision, and sign-based colours.
import { formatFormula, formulaTone } from "../utils/columns";

test("formats percentage formula values without remultiplying by 100 and keeps trailing zeros", () => {
  expect(formatFormula(2.797711, { format: "percent", precision: 2 })).toBe(
    "+2.80%",
  );
  expect(formatFormula(-12.74646, { format: "percent", precision: 2 })).toBe(
    "-12.75%",
  );
  expect(formatFormula(0, { format: "percent", precision: 2 })).toBe("0.00%");
  expect(formatFormula(-0.001, { format: "percent", precision: 2 })).toBe(
    "0.00%",
  );
  expect(formatFormula(3.456, { format: "percent", precision: 0 })).toBe("+3%");
  expect(formatFormula(1.5, { format: "percent" })).toBe("+1.50%");
  expect(formatFormula(1.005, { format: "percent", precision: 2 })).toBe(
    "+1.01%",
  );
  expect(formatFormula(-1.005, { format: "percent", precision: 2 })).toBe(
    "-1.01%",
  );
  expect(formatFormula(0.00000005, { format: "percent", precision: 7 })).toBe(
    "+0.0000001%",
  );
  expect(formatFormula(0.00000004, { format: "percent", precision: 7 })).toBe(
    "0.0000000%",
  );
});

test("honors explicit decimal precision and volume formatting while preserving default formatting", () => {
  expect(formatFormula(12.3456, { precision: 2 })).toBe("12.35");
  expect(formatFormula(12, { format: "price", precision: 3 })).toBe("12.000");
  expect(formatFormula(-0.001, { precision: 2 })).toBe("0.00");
  expect(formatFormula(1_250_000, { format: "volume" })).toBe("1.25M");
  expect(formatFormula(1.234567)).toBe("1.234567");
});

test("preserves missing and non-finite values as unavailable dashes", () => {
  expect(formatFormula(undefined, { format: "percent", precision: 2 })).toBe(
    "—",
  );
  expect(formatFormula(Number.NaN, { format: "percent", precision: 2 })).toBe(
    "—",
  );
  expect(
    formatFormula(Number.POSITIVE_INFINITY, {
      format: "percent",
      precision: 2,
    }),
  ).toBe("—");
});

test("applies persistent sign-based colours to percentage formula cells only", () => {
  expect(
    formulaTone({
      status: "ready",
      value: 2.797711,
      format: "percent",
      precision: 2,
    }),
  ).toBe("text-up");
  expect(
    formulaTone({
      status: "ready",
      value: -12.74646,
      format: "percent",
      precision: 2,
    }),
  ).toBe("text-down");
  expect(
    formulaTone({
      status: "ready",
      value: 0,
      format: "percent",
      precision: 2,
    }),
  ).toBe("text-muted-foreground");
  expect(
    formulaTone({
      status: "ready",
      value: -0.001,
      format: "percent",
      precision: 2,
    }),
  ).toBe("text-muted-foreground");
  expect(
    formulaTone({
      status: "ready",
      value: -12.75,
      format: "price",
      precision: 2,
    }),
  ).toBe("");
  expect(
    formulaTone({
      status: "ready",
      value: 0.00000005,
      format: "percent",
      precision: 7,
    }),
  ).toBe("text-up");
  expect(
    formulaTone({
      status: "ready",
      value: 0.00000004,
      format: "percent",
      precision: 7,
    }),
  ).toBe("text-muted-foreground");
  expect(formulaTone({ status: "empty", format: "percent" })).toBe("");
});
