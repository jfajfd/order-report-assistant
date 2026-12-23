import { groupRows, LOW_MARGIN_THRESHOLD, summarize } from "./analysis";
import { SOURCE_FIELDS, type DataIssue, type MonthDataset } from "./types";
import { formatMoney, formatPercent } from "./format";

async function saveWorkbook(sheets: { name: string; rows: unknown[][] }[], fileName: string): Promise<void> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const worksheet = XLSX.utils.aoa_to_sheet(sheet.rows);
    worksheet["!cols"] = sheet.rows[0]?.map(() => ({ wch: 20 }));
    XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name);
  }
  XLSX.writeFileXLSX(workbook, fileName);
}

export async function downloadTemplate(format: "xlsx" | "csv"): Promise<void> {
  const headers = SOURCE_FIELDS.map((field) => field.key);
  if (format === "xlsx") {
    await saveWorkbook([{ name: "订单明细模板", rows: [headers] }], "订单月报导入模板.xlsx");
    return;
  }
  const csv = `\uFEFF${headers.map((value) => `"${value.replace(/"/g, '""')}"`).join(",")}\r\n`;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  link.download = "订单月报导入模板.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 0);
}

function groupedRows(dataset: MonthDataset, field: "category" | "subCategory" | "region" | "segment") {
  return groupRows(dataset.rows, (row) => row[field]).map((group) => [
    group.name,
    formatMoney(group.revenueCents, dataset.currency),
    group.quantity,
    formatMoney(group.grossProfitCents, dataset.currency),
    formatPercent(group.margin),
    formatPercent(group.revenueShare),
  ]);
}

export function createReportSheets(dataset: MonthDataset, lowMarginThreshold = LOW_MARGIN_THRESHOLD): { name: string; rows: unknown[][] }[] {
  const total = summarize(dataset.rows);
  const products = groupRows(dataset.rows, (row) => row.productId).slice(0, 10);
  const issueRows = dataset.issues.map((issue) => [issue.row, issue.severity === "error" ? "错误" : "警告", issue.message]);
  const summary = [
    ["项目", "本月结果"],
    ["月份", dataset.month],
    ["明细条数", total.rowCount],
    ["数据覆盖", dataset.isComplete ? "已确认完整自然月" : "不完整 / 覆盖情况未知"],
    ["折前金额口径", dataset.amountBasis.listPrice === "unit" ? "单件金额" : "该行总金额"],
    ["成本口径", dataset.amountBasis.costPrice === "unit" ? "单件金额" : "该行总金额"],
    ["统一币种 / 单位", dataset.currency || "未设置（金额）"],
    ["折后销售额", formatMoney(total.revenueCents, dataset.currency)],
    ["销量", total.quantity],
    ["毛利（非净利润）", formatMoney(total.grossProfitCents, dataset.currency)],
    ["毛利率", formatPercent(total.margin)],
    ["毛利率低值阈值", `${lowMarginThreshold * 100}%（可在月报页面调整）`],
  ];
  const productRows = products.map((product) => [
    product.name,
    product.quantity,
    formatMoney(product.revenueCents, dataset.currency),
    formatMoney(product.grossProfitCents, dataset.currency),
    formatPercent(product.margin),
  ]);
  const methodology = [
    ["指标口径", "说明"],
    ["折后销售额", "行折后销售额 = 行折前总金额 × (1－折扣百分比÷100)；每行按分四舍五入。"],
    ["毛利", "行毛利 = 行折后销售额－行总成本；不代表净利润。"],
    ["毛利率", "总毛利 ÷ 总销售额；不对明细毛利率求简单平均。销售额为零时无法计算。"],
    ["数量", "正向销售明细的销售数量总和。"],
    ["订单数", "不计算订单数或客单价；记录编号不推定为真实订单编号。"],
    ["币种", dataset.currency || "未设置，金额按无币种金额展示。"],
    ["金额精度", "统一保留两位小数；计算与导出使用相同的分值口径。"],
    ["低毛利规则", `商品毛利率低于 ${lowMarginThreshold * 100}% 时列入关注；阈值可以在月报页面调整。`],
  ];
  return [
    { name: "月度概况", rows: summary },
    { name: "品类汇总", rows: [["品类", "销售额", "销量", "毛利", "毛利率", "销售额占比"], ...groupedRows(dataset, "category")] },
    { name: "子类汇总", rows: [["子类", "销售额", "销量", "毛利", "毛利率", "销售额占比"], ...groupedRows(dataset, "subCategory")] },
    { name: "地区汇总", rows: [["地区", "销售额", "销量", "毛利", "毛利率", "销售额占比"], ...groupedRows(dataset, "region")] },
    { name: "客户类型汇总", rows: [["客户类型", "销售额", "销量", "毛利", "毛利率", "销售额占比"], ...groupedRows(dataset, "segment")] },
    { name: "商品排名", rows: [["商品编号", "销量", "销售额", "毛利", "毛利率"], ...productRows] },
    { name: "数据质量", rows: [["源文件行号", "级别", "提示"], ...(issueRows.length ? issueRows : [["-", "-", "无导入质量提示"]])] },
    { name: "指标口径", rows: methodology },
  ];
}

export async function exportReport(dataset: MonthDataset, lowMarginThreshold = LOW_MARGIN_THRESHOLD): Promise<void> {
  await saveWorkbook(createReportSheets(dataset, lowMarginThreshold), `${dataset.month}-订单月报.xlsx`);
}

export function exportIssues(issues: DataIssue[]): void {
  const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const csv = [
    ["源文件行号", "级别", "检查结果"].map(quote).join(","),
    ...issues.map((issue) => [String(issue.row), issue.severity === "error" ? "错误" : "警告", issue.message].map(quote).join(",")),
  ].join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
  link.download = "导入问题清单.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 0);
}
