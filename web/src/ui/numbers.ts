import { getLocale } from "../paraglide/runtime";

function format(value: number, options: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(getLocale(), options).format(value);
}

export function formatCount(value: number): string {
  return format(value, { maximumFractionDigits: 0 });
}

export function formatDecimal(value: number, digits: number): string {
  return format(value, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatNumber(value: number): string {
  return format(value, { maximumFractionDigits: 20 });
}

export function formatPercent(ratio: number): string {
  return format(ratio, { style: "percent", maximumFractionDigits: 0 });
}

export function formatRate(ratio: number): string {
  return format(ratio, {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

export function formatDecimalChange(value: number, digits: number): string {
  return format(value, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: "exceptZero",
  });
}

export function formatCountChange(value: number): string {
  return format(value, {
    maximumFractionDigits: 0,
    signDisplay: "exceptZero",
  });
}
