import { SOURCE_FIELDS, type AmountBasis, type DataIssue, type RawTable, type SalesRow, type ValidationResult } from "./types";

const REQUIRED_KEYS = SOURCE_FIELDS.map((field) => field.key);

function parseDate(value: unknown, date1904 = false): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
    const serial = Math.floor(value);
    const latestSerial = Math.floor((Date.UTC(9999, 11, 31) - epoch) / 86400000) + (date1904 ? 0 : 1);
    const invalidLeapDay = !date1904 && serial === 60;
    if (serial >= (date1904 ? 0 : 1) && serial <= latestSerial && !invalidLeapDay) {
      const adjustedSerial = !date1904 && serial > 60 ? serial - 1 : serial;
      const date = new Date(epoch + adjustedSerial * 86400000);
      if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 10);
    }
  }
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (/^\d{4,7}(?:\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial >= (date1904 ? 0 : 1)) return parseDate(serial, date1904);
  }
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const parts = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : us ? [Number(us[3]), Number(us[1]), Number(us[2])] : null;
  if (!parts) return null;
  const [year, month, day] = parts;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Number(value.trim().replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function toCents(amount: number): number | null {
  const cents = Math.round((amount + Number.EPSILON) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

export function validateTable(
  table: RawTable,
  month: string,
  basis: { listPrice: AmountBasis; costPrice: AmountBasis },
): ValidationResult {
  const issues: DataIssue[] = [];
  const headerIndexes = new Map(table.headers.map((header, index) => [header.trim(), index]));
  const missing = REQUIRED_KEYS.filter((key) => !headerIndexes.has(key));
  for (const field of missing) issues.push({ row: 1, severity: "error", message: `缺少必需字段：${field}` });
  for (const field of REQUIRED_KEYS) {
    if (table.headers.filter((header) => header.trim() === field).length > 1) {
      issues.push({ row: 1, severity: "error", message: `字段重复：${field}，请保留一列后重新上传` });
    }
  }
  const rows: SalesRow[] = [];
  const seenIds = new Map<string, number>();
  const seenDetails = new Map<string, number>();
  let totalRevenueCents = 0;
  let totalCostCents = 0;
  let totalQuantity = 0;

  table.rows.forEach((values, index) => {
    const sourceRow = index + 2;
    if (values.every((value) => String(value ?? "").trim() === "")) return;
    const get = (key: string) => values[headerIndexes.get(key) ?? -1];
    const label = (key: string) => SOURCE_FIELDS.find((field) => field.key === key)?.label ?? key;
    const cell = (key: string): string => String(get(key) ?? "").trim();
    const rowErrors: string[] = [];
    for (const key of REQUIRED_KEYS) {
      if (!cell(key)) rowErrors.push(`${label(key)}为空`);
    }
    const date = parseDate(get("Order Date"), table.date1904);
    if (cell("Order Date") && !date) rowErrors.push("下单日期无效");
    else if (date && date.slice(0, 7) !== month) rowErrors.push(`下单日期 ${date} 不属于所选月份 ${month}`);
    const quantity = parseNumber(get("Quantity"));
    if (cell("Quantity") && (quantity === null || !Number.isSafeInteger(quantity) || quantity <= 0)) rowErrors.push("销售数量必须是正整数");
    const listPrice = parseNumber(get("List Price"));
    const costPrice = parseNumber(get("cost price"));
    const discount = parseNumber(get("Discount Percent"));
    if (cell("List Price") && (listPrice === null || listPrice < 0)) rowErrors.push("折前金额必须是有效的非负数字");
    if (cell("cost price") && (costPrice === null || costPrice < 0)) rowErrors.push("成本必须是有效的非负数字");
    if (cell("Discount Percent") && (discount === null || discount < 0 || discount > 100)) rowErrors.push("折扣百分比必须在 0 至 100 之间");

    let listAmountCents: number | null = null;
    let costAmountCents: number | null = null;
    if (listPrice !== null && quantity !== null && quantity > 0) {
      const cents = toCents(listPrice);
      listAmountCents = cents === null ? null : cents * (basis.listPrice === "unit" ? quantity : 1);
      if (listAmountCents === null || !Number.isSafeInteger(listAmountCents)) rowErrors.push("折前金额超出可安全计算范围");
    }
    if (costPrice !== null && quantity !== null && quantity > 0) {
      const cents = toCents(costPrice);
      costAmountCents = cents === null ? null : cents * (basis.costPrice === "unit" ? quantity : 1);
      if (costAmountCents === null || !Number.isSafeInteger(costAmountCents)) rowErrors.push("成本超出可安全计算范围");
    }
    if (listAmountCents !== null && costAmountCents !== null && quantity !== null && discount !== null) {
      const revenueCents = Math.round(listAmountCents * (1 - discount / 100));
      if (!Number.isSafeInteger(totalRevenueCents + revenueCents)) rowErrors.push("累计销售额超出可安全计算范围");
      if (!Number.isSafeInteger(totalCostCents + costAmountCents)) rowErrors.push("累计成本超出可安全计算范围");
      if (!Number.isSafeInteger(totalQuantity + quantity)) rowErrors.push("累计销量超出可安全计算范围");
    }
    if (rowErrors.length) {
      for (const message of rowErrors) issues.push({ row: sourceRow, severity: "error", message });
      return;
    }

    totalRevenueCents += Math.round(listAmountCents! * (1 - discount! / 100));
    totalCostCents += costAmountCents!;
    totalQuantity += quantity!;
    const recordId = cell("Order Id");
    const detailSignature = REQUIRED_KEYS.map((key) => cell(key)).join("\u001f");
    const previousIdRow = seenIds.get(recordId);
    if (previousIdRow !== undefined) issues.push({ row: sourceRow, severity: "warning", message: `记录编号与第 ${previousIdRow} 行重复，请核查；系统不会自动去重` });
    else seenIds.set(recordId, sourceRow);
    const previousDetailRow = seenDetails.get(detailSignature);
    if (previousDetailRow !== undefined) issues.push({ row: sourceRow, severity: "warning", message: `明细与第 ${previousDetailRow} 行完全重复，请核查；系统仍会累计` });
    else seenDetails.set(detailSignature, sourceRow);
    if (listAmountCents === 0) issues.push({ row: sourceRow, severity: "warning", message: "折前金额为零，请核查后决定是否保留" });
    if (costAmountCents === 0) issues.push({ row: sourceRow, severity: "warning", message: "成本为零，请核查后决定是否保留" });
    const discounted = Math.round(listAmountCents! * (1 - discount! / 100));
    if (discounted - costAmountCents! < 0) issues.push({ row: sourceRow, severity: "warning", message: "该行毛利为负，记录会保留并计入汇总" });
    rows.push({
      recordId,
      date: date!,
      productId: cell("Product Id"),
      category: cell("Category"),
      subCategory: cell("Sub Category"),
      region: cell("Region"),
      segment: cell("Segment"),
      quantity: quantity!,
      listAmountCents: listAmountCents!,
      costAmountCents: costAmountCents!,
      discountPercent: discount!,
      sourceRow,
    });
  });
  if (rows.length === 0 && !issues.some((issue) => issue.severity === "error")) {
    issues.push({ row: 1, severity: "error", message: "文件中没有可检查的有效数据行" });
  }
  return { rows, issues, ignoredFields: table.ignoredFields };
}

export function hasBlockingIssues(issues: DataIssue[]): boolean {
  return issues.some((issue) => issue.severity === "error");
}
