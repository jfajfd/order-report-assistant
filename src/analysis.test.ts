import { describe, expect, it } from "vitest";
import { compareWithPrevious, dailyRevenue, previousMonth, summarize } from "./analysis";
import { createReportSheets } from "./export";
import { validateTable } from "./validation";
import type { MonthDataset, RawTable, SalesRow } from "./types";

const basis = { listPrice: "unit" as const, costPrice: "unit" as const };

function rawRow(overrides: Record<string, unknown> = {}): unknown[] {
  const values: Record<string, unknown> = {
    "Order Id": "A-1",
    "Order Date": "2024-02-29",
    "Product Id": "P-1",
    Category: "家居",
    "Sub Category": "椅子",
    Region: "华东",
    Segment: "企业",
    Quantity: "2",
    "List Price": "100",
    "cost price": "70",
    "Discount Percent": "10",
    ...overrides,
  };
  return Object.keys(values).map((key) => values[key]);
}

const headers = ["Order Id", "Order Date", "Product Id", "Category", "Sub Category", "Region", "Segment", "Quantity", "List Price", "cost price", "Discount Percent"];

function dataset(month: string, rows: SalesRow[], overrides: Partial<MonthDataset> = {}): MonthDataset {
  return {
    id: `user:${month}`,
    month,
    source: "user",
    importedAt: new Date(0).toISOString(),
    isComplete: true,
    currency: "USD",
    amountBasis: basis,
    rows,
    issues: [],
    ignoredFields: [],
    ...overrides,
  };
}

describe("订单数据口径", () => {
  it("单件金额乘数量一次，行总金额不重复乘数量", () => {
    const table: RawTable = { headers, rows: [rawRow()], ignoredFields: [] };
    const unit = validateTable(table, "2024-02", basis).rows[0];
    const line = validateTable(table, "2024-02", { listPrice: "line", costPrice: "line" }).rows[0];
    expect(unit.listAmountCents).toBe(20000);
    expect(unit.costAmountCents).toBe(14000);
    expect(line.listAmountCents).toBe(10000);
    expect(line.costAmountCents).toBe(7000);
    expect(summarize([unit]).revenueCents).toBe(18000);
  });

  it("汇总毛利率采用总毛利除以总销售额", () => {
    const rows: SalesRow[] = [
      { recordId: "a", date: "2024-01-01", productId: "p", category: "c", subCategory: "s", region: "r", segment: "x", quantity: 1, listAmountCents: 10000, costAmountCents: 9000, discountPercent: 0, sourceRow: 2 },
      { recordId: "b", date: "2024-01-02", productId: "q", category: "c", subCategory: "s", region: "r", segment: "x", quantity: 1, listAmountCents: 100000, costAmountCents: 50000, discountPercent: 0, sourceRow: 3 },
    ];
    expect(summarize(rows).margin).toBeCloseTo(51 / 110);
  });

  it("每日趋势同时汇总折后销售额和扣除成本后的盈利", () => {
    const rows: SalesRow[] = [
      { recordId: "a", date: "2024-02-01", productId: "p", category: "c", subCategory: "s", region: "r", segment: "x", quantity: 2, listAmountCents: 10000, costAmountCents: 6000, discountPercent: 10, sourceRow: 2 },
      { recordId: "b", date: "2024-02-01", productId: "q", category: "c", subCategory: "s", region: "r", segment: "x", quantity: 1, listAmountCents: 5000, costAmountCents: 5500, discountPercent: 0, sourceRow: 3 },
    ];
    const daily = dailyRevenue(rows, "2024-02");
    expect(daily).toHaveLength(29);
    expect(daily[0]).toEqual({
      date: "2024-02-01",
      revenueCents: 14000,
      grossProfitCents: 2500,
    });
    expect(daily[1]).toEqual({
      date: "2024-02-02",
      revenueCents: 0,
      grossProfitCents: 0,
    });
  });

  it("重复编号和明细只提示，不删除或重复转化", () => {
    const duplicated = rawRow();
    const table: RawTable = { headers, rows: [duplicated, duplicated], ignoredFields: [] };
    const result = validateTable(table, "2024-02", basis);
    expect(result.rows).toHaveLength(2);
    expect(result.issues.filter((issue) => issue.severity === "warning")).toHaveLength(2);
  });

  it("累计金额超过安全整数范围时阻止保存", () => {
    const first = rawRow({ "Order Id": "A", Quantity: "1", "List Price": "60000000000000", "cost price": "0", "Discount Percent": "0" });
    const second = rawRow({ "Order Id": "B", Quantity: "1", "List Price": "60000000000000", "cost price": "0", "Discount Percent": "0" });
    const result = validateTable({ headers, rows: [first, second], ignoredFields: [] }, "2024-02", { listPrice: "line", costPrice: "line" });
    expect(result.rows).toHaveLength(1);
    expect(result.issues.some((issue) => issue.message.includes("累计销售额超出"))).toBe(true);
  });

  it("日期校验包含闰日与相邻月份边界", () => {
    const leap = validateTable({ headers, rows: [rawRow()], ignoredFields: [] }, "2024-02", basis);
    const outside = validateTable({ headers, rows: [rawRow({ "Order Date": "2024-03-01" })], ignoredFields: [] }, "2024-02", basis);
    const excelSerial = validateTable({ headers, rows: [rawRow({ "Order Date": 44923 })], ignoredFields: [] }, "2022-12", basis);
    const earlyExcelSerial = validateTable({ headers, rows: [rawRow({ "Order Date": 1 })], ignoredFields: [] }, "1900-01", basis);
    const fakeLeapDay = validateTable({ headers, rows: [rawRow({ "Order Date": 60 })], ignoredFields: [] }, "1900-02", basis);
    const excel1904Serial = validateTable({ headers, rows: [rawRow({ "Order Date": 0 })], ignoredFields: [], date1904: true }, "1904-01", basis);
    const invalid = validateTable({ headers, rows: [rawRow({ "Order Date": "2024-02-30" })], ignoredFields: [] }, "2024-02", basis);
    expect(leap.issues.some((issue) => issue.severity === "error")).toBe(false);
    expect(outside.issues.some((issue) => issue.message.includes("不属于所选月份"))).toBe(true);
    expect(excelSerial.rows[0].date).toBe("2022-12-28");
    expect(earlyExcelSerial.rows[0].date).toBe("1900-01-01");
    expect(fakeLeapDay.issues.some((issue) => issue.message.includes("日期无效"))).toBe(true);
    expect(excel1904Serial.rows[0].date).toBe("1904-01-01");
    expect(invalid.issues.some((issue) => issue.message.includes("日期无效"))).toBe(true);
    expect(previousMonth("2024-01")).toBe("2023-12");
  });

  it("上月销售额为零时不给出环比", () => {
    const currentRow: SalesRow = { recordId: "a", date: "2024-02-01", productId: "p", category: "c", subCategory: "s", region: "r", segment: "x", quantity: 1, listAmountCents: 1000, costAmountCents: 500, discountPercent: 0, sourceRow: 2 };
    const priorRow = { ...currentRow, listAmountCents: 0, costAmountCents: 0 };
    const result = compareWithPrevious(dataset("2024-02", [currentRow]), [dataset("2024-01", [priorRow])]);
    expect(result.comparable).toBe(false);
    if (!result.comparable) expect(result.reason).toContain("分母为零");
  });

  it("导出工作簿包含要求的汇总页、质量问题和指标口径", () => {
    const row: SalesRow = { recordId: "a", date: "2024-02-01", productId: "p", category: "品类", subCategory: "子类", region: "地区", segment: "客户", quantity: 2, listAmountCents: 10000, costAmountCents: 6000, discountPercent: 3, sourceRow: 2 };
    const report = dataset("2024-02", [row], {
      issues: [{ row: 2, severity: "warning", message: "重复编号，请核查" }],
      isComplete: false,
    });
    const sheets = createReportSheets(report);
    expect(sheets.map((sheet) => sheet.name)).toEqual([
      "月度概况", "品类汇总", "子类汇总", "地区汇总", "客户类型汇总", "商品排名", "数据质量", "指标口径",
    ]);
    expect(sheets[0].rows.find((cells) => cells[0] === "折后销售额")?.[1]).toBe("USD 97.00");
    expect(sheets.find((sheet) => sheet.name === "数据质量")?.rows[1]).toEqual([2, "警告", "重复编号，请核查"]);
    expect(sheets.find((sheet) => sheet.name === "月度概况")?.rows.some((cells) => String(cells[0]).includes("阈值"))).toBe(false);
  });
});
