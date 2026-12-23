export function formatMoney(cents: number, currency: string): string {
  const amount = new Intl.NumberFormat("zh-CN", {
    useGrouping: false,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
  return currency ? `${currency} ${amount}` : `金额 ${amount}`;
}

export function formatPercent(value: number | null): string {
  return value === null ? "无法计算" : `${(value * 100).toFixed(1)}%`;
}

export function formatInteger(value: number): string {
  return formatNumber(value);
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat("zh-CN", { useGrouping: false }).format(value);
}

export function monthLabel(month: string): string {
  return month.replace("-", " 年 ") + " 月";
}
