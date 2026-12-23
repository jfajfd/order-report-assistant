import type { DataIssue, GroupSummary, MetricSummary, MonthDataset, SalesRow } from "./types";
import { formatMoney } from "./format";

export const LOW_MARGIN_THRESHOLD = 0.1;

export function rowRevenueCents(row: SalesRow): number {
  return Math.round(row.listAmountCents * (1 - row.discountPercent / 100));
}

export function summarize(rows: SalesRow[]): MetricSummary {
  const revenueCents = rows.reduce((sum, row) => sum + rowRevenueCents(row), 0);
  const grossProfitCents = rows.reduce((sum, row) => sum + rowRevenueCents(row) - row.costAmountCents, 0);
  const quantity = rows.reduce((sum, row) => sum + row.quantity, 0);
  return {
    revenueCents,
    quantity,
    grossProfitCents,
    margin: revenueCents === 0 ? null : grossProfitCents / revenueCents,
    rowCount: rows.length,
  };
}

export function groupRows(rows: SalesRow[], getName: (row: SalesRow) => string): GroupSummary[] {
  const groups = new Map<string, SalesRow[]>();
  for (const row of rows) {
    const name = getName(row) || "未填写";
    const group = groups.get(name);
    if (group) group.push(row);
    else groups.set(name, [row]);
  }
  const totalRevenue = summarize(rows).revenueCents;
  return [...groups.entries()]
    .map(([name, group]) => {
      const metrics = summarize(group);
      return { ...metrics, name, revenueShare: totalRevenue === 0 ? null : metrics.revenueCents / totalRevenue };
    })
    .sort((a, b) => b.revenueCents - a.revenueCents);
}

export function dailyRevenue(
  rows: SalesRow[],
  month: string,
): { date: string; revenueCents: number; grossProfitCents: number }[] {
  const totals = new Map<string, { revenueCents: number; grossProfitCents: number }>();
  for (const row of rows) {
    const daily = totals.get(row.date) ?? { revenueCents: 0, grossProfitCents: 0 };
    const revenueCents = rowRevenueCents(row);
    daily.revenueCents += revenueCents;
    daily.grossProfitCents += revenueCents - row.costAmountCents;
    totals.set(row.date, daily);
  }
  const [year, monthNumber] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return Array.from({ length: daysInMonth }, (_, index) => {
    const date = `${month}-${String(index + 1).padStart(2, "0")}`;
    const daily = totals.get(date) ?? { revenueCents: 0, grossProfitCents: 0 };
    return { date, ...daily };
  });
}

export function previousMonth(month: string): string {
  const [year, currentMonth] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, currentMonth - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export type ComparisonResult =
  | { comparable: false; reason: string }
  | { comparable: true; current: MetricSummary; previous: MetricSummary };

export function compareWithPrevious(dataset: MonthDataset, all: MonthDataset[]): ComparisonResult {
  const priorMonth = previousMonth(dataset.month);
  const prior = all.find((item) => item.month === priorMonth && item.source === dataset.source);
  if (!prior) return { comparable: false, reason: `未保存相邻上月（${priorMonth}）的同类数据` };
  if (!dataset.isComplete || !prior.isComplete) return { comparable: false, reason: "本月或上月数据未确认完整，暂不计算完整月份环比" };
  if (dataset.currency !== prior.currency) return { comparable: false, reason: "本月与上月币种设置不一致，不能直接比较" };
  if (dataset.amountBasis.listPrice !== prior.amountBasis.listPrice || dataset.amountBasis.costPrice !== prior.amountBasis.costPrice) {
    return { comparable: false, reason: "本月与上月金额口径不一致，不能直接比较" };
  }
  const current = summarize(dataset.rows);
  const previous = summarize(prior.rows);
  if (previous.revenueCents === 0) return { comparable: false, reason: "上月销售额为零，增长率分母为零，不能计算环比" };
  return { comparable: true, current, previous };
}

export function makeFindings(dataset: MonthDataset, lowMarginThreshold = LOW_MARGIN_THRESHOLD): string[] {
  const categories = groupRows(dataset.rows, (row) => row.category);
  const regions = groupRows(dataset.rows, (row) => row.region);
  const products = groupRows(dataset.rows, (row) => row.productId);
  const findings: string[] = [];
  if (categories[0]) {
    const share = categories[0].revenueShare;
    findings.push(share === null
      ? `销售额最高的品类为「${categories[0].name}」；本月销售额为零，无法计算占比。`
      : `主要贡献品类为「${categories[0].name}」，销售额占比 ${(share * 100).toFixed(1)}%。`);
  }
  if (regions[0]) findings.push(`销售额最高的地区为「${regions[0].name}」，金额 ${formatMoney(regions[0].revenueCents, dataset.currency)}。`);
  const lowMarginProduct = products.find((item) => item.margin !== null && item.margin < lowMarginThreshold);
  if (lowMarginProduct) findings.push(`商品「${lowMarginProduct.name}」销售额较高且毛利率低于 ${lowMarginThreshold * 100}%（当前 ${(lowMarginProduct.margin! * 100).toFixed(1)}%）。`);
  const negativeRows = dataset.rows.filter((row) => rowRevenueCents(row) - row.costAmountCents < 0).length;
  if (negativeRows) findings.push(`共有 ${negativeRows} 条负毛利明细，已保留并计入毛利汇总。`);
  const zeroPriceRows = dataset.rows.filter((row) => row.listAmountCents === 0 || row.costAmountCents === 0).length;
  if (zeroPriceRows) findings.push(`共有 ${zeroPriceRows} 条折前金额或成本为零的明细，可在数据质量提示中核查。`);
  if (findings.length < 3 && categories[1]) findings.push(`「${categories[1].name}」是销售额第二高的品类，金额 ${formatMoney(categories[1].revenueCents, dataset.currency)}。`);
  if (findings.length < 3) {
    const total = summarize(dataset.rows);
    findings.push(`本月共 ${total.rowCount} 条明细，销量合计 ${total.quantity} 件。`);
  }
  return findings.slice(0, 5);
}

export function qualitySummary(issues: DataIssue[]): { errors: number; warnings: number } {
  return {
    errors: issues.filter((issue) => issue.severity === "error").length,
    warnings: issues.filter((issue) => issue.severity === "warning").length,
  };
}
