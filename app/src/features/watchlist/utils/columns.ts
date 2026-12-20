// Purpose: Own how each metric column is labelled, sized, formatted, and coloured.
import type { FormulaFormat, FormulaValue } from "../components/context";
import type { Quote } from "../hooks/use-quote";
import type { Column, Metric } from "./tree";

/** Header label and fixed track width per metric. */
export const COLUMNS: Readonly<
  Record<Metric | "semantic", { label: string; title: string; width: string }>
> = {
  semantic: { label: "AI research", title: "AI research", width: "17rem" },
  price: { label: "Last", title: "Last price", width: "5.25rem" },
  change: { label: "Chg", title: "Change", width: "5rem" },
  changePercent: { label: "Chg%", title: "Change %", width: "5.25rem" },
  volume: { label: "Vol", title: "Volume", width: "5.5rem" },
  priceHistory: {
    label: "Price History",
    title: "Price history",
    width: "7.75rem",
  },
};

/** Metrics shown as one formatted number; Price History draws a sparkline. */
export type ScalarMetric = Exclude<Metric, "priceHistory">;

/** Shared tracks reserve full symbol text, logos and indentation; quote and Formula columns keep their widths. */
export function gridTemplate(columns: readonly Column[]): string {
  return ["minmax(max-content, 1fr)", ...columns.map<string>(columnWidth)].join(
    " ",
  );
}

/** Fixed quote or Formula track width, with no I/O or cleanup. @example columnWidth({ metric: { kind: "price" } }) */
export function columnWidth(column: Pick<Column, "metric">): string {
  return column.metric.kind === "formula"
    ? "7rem"
    : COLUMNS[column.metric.kind].width;
}

/** Minimum shared width for the header and rows; narrow widgets scroll both together. Pure CSS projection with no lifecycle or failures. @example minimumGridWidth(columns) */
export function minimumGridWidth(columns: readonly Column[]): string {
  return `calc(${["6rem", ...columns.map<string>(columnWidth)].join(" + ")})`;
}

/** User titles take precedence; formula labels fall back to the script filename and chosen output. @example columnTitle(column) */
export function columnTitle(column: Column): string {
  if (column.title) return column.title;
  if (column.metric.kind !== "formula")
    return COLUMNS[column.metric.kind].title;
  const name =
    column.metric.source.path
      .split("/")
      .at(-1)
      ?.replace(/\.tea$/, "") ?? "Formula";
  return `${name} · ${column.metric.output}`;
}

/** Compact headers retain built-in abbreviations; formulas show their full user-defined label. @example columnLabel(column) */
export function columnLabel(column: Column): string {
  return (
    column.title ??
    (column.metric.kind === "formula" || column.metric.kind === "semantic"
      ? columnTitle(column)
      : COLUMNS[column.metric.kind].label)
  );
}

/** Optional display format and fixed decimal precision carried from a Tea plot output. */
export type FormulaDisplayOptions = {
  readonly format?: FormulaFormat;
  readonly precision?: number;
};

const formulaFormatters = new Map<string, Intl.NumberFormat>();

function normalizePrecision(precision: number | undefined): number | undefined {
  if (precision === undefined || !Number.isInteger(precision)) return undefined;
  return Math.min(20, Math.max(0, precision));
}

function cachedFormatter(
  key: string,
  options: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  let formatter = formulaFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(undefined, options);
    formulaFormatters.set(key, formatter);
  }
  return formatter;
}

function percentFormatter(decimals: number): Intl.NumberFormat {
  // Format percentage-point values with `style: "unit", unit: "percent"` rather
  // than dividing by 100 for `style: "percent"`, avoiding binary division error
  // on rounding midpoints (e.g. `1.005 / 100 === 0.010049999999999998`).
  return cachedFormatter(`percent:${decimals}`, {
    style: "unit",
    unit: "percent",
    signDisplay: "exceptZero",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * Format a finite formula result without treating missing data as zero.
 * Honors optional Tea plot `format` (`"percent"`, `"volume"`, `"price"`) and
 * `precision` metadata using the application's locale. Percent values are
 * already expressed in percentage points (e.g. `2.8` formats as `+2.80%`).
 * Pure formatting with no I/O, cleanup, or failures.
 * @example formatFormula(2.797711, { format: "percent", precision: 2 }) // "+2.80%"
 */
export function formatFormula(
  value: number | undefined,
  options?: FormulaDisplayOptions,
): string {
  if (value === undefined || !Number.isFinite(value)) return "—";
  const digits = normalizePrecision(options?.precision);
  if (options?.format === "percent") {
    const decimals = digits ?? 2;
    return percentFormatter(decimals).format(value);
  }
  if (options?.format === "volume") {
    return digits === undefined
      ? compact.format(value)
      : cachedFormatter(`volume:${digits}`, {
          notation: "compact",
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
        }).format(value);
  }
  if (digits !== undefined) {
    const threshold = 0.5 * 10 ** -digits;
    const normalized = Math.abs(value) < threshold ? 0 : value;
    return cachedFormatter(`decimal:${digits}`, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(normalized);
  }
  return smallPrice.format(value);
}

/**
 * Persistent sign-based colour for percentage-formatted formula cells,
 * matching built-in Change % (`text-up` positive, `text-down` negative,
 * `text-muted-foreground` when zero or rounded to zero). Other formula formats
 * remain neutral. Pure projection with no I/O or cleanup.
 * @example formulaTone({ status: "ready", value: -12.75, format: "percent", precision: 2 })
 */
export function formulaTone(
  cell:
    Pick<FormulaValue, "status" | "value" | "format" | "precision"> | undefined,
): string {
  if (cell?.status !== "ready" || cell.format !== "percent") return "";
  const value = cell.value;
  if (value === undefined || !Number.isFinite(value))
    return "text-muted-foreground";
  const decimals = normalizePrecision(cell.precision) ?? 2;
  const parts = percentFormatter(decimals).formatToParts(value);
  if (parts.some((part) => part.type === "plusSign")) return "text-up";
  if (parts.some((part) => part.type === "minusSign")) return "text-down";
  return "text-muted-foreground";
}

const compact = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumFractionDigits: 2,
});

const price = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const smallPrice = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});
const change = new Intl.NumberFormat(undefined, {
  signDisplay: "exceptZero",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const percent = new Intl.NumberFormat(undefined, {
  style: "percent",
  signDisplay: "exceptZero",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Display text for one metric; missing or non-finite values show a dash. */
export function formatMetric(
  metric: ScalarMetric,
  quote: Quote | undefined,
): string {
  const value = quote?.[metric];
  if (value === undefined || !Number.isFinite(value)) return "—";
  switch (metric) {
    case "price":
      return (Math.abs(value) < 1 ? smallPrice : price).format(value);
    case "change":
      return change.format(value);
    case "changePercent":
      return percent.format(value / 100);
    case "volume":
      return compact.format(value);
  }
}

/** Change columns are coloured by sign; price and volume stay neutral. */
export function metricTone(
  metric: ScalarMetric,
  quote: Quote | undefined,
): string {
  if (metric !== "change" && metric !== "changePercent") return "";
  const value = quote?.[metric];
  if (value === undefined || !Number.isFinite(value) || Math.abs(value) < 0.005)
    return "text-muted-foreground";
  return value > 0 ? "text-up" : "text-down";
}
