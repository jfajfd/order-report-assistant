export const SOURCE_FIELDS = [
  { key: "Order Id", label: "记录编号" },
  { key: "Order Date", label: "下单日期" },
  { key: "Product Id", label: "商品编号" },
  { key: "Category", label: "商品大类" },
  { key: "Sub Category", label: "商品子类" },
  { key: "Region", label: "销售地区" },
  { key: "Segment", label: "客户类型" },
  { key: "Quantity", label: "销售数量" },
  { key: "List Price", label: "折前金额" },
  { key: "cost price", label: "成本" },
  { key: "Discount Percent", label: "折扣百分比" },
] as const;

export type SourceField = (typeof SOURCE_FIELDS)[number]["key"];
export type AmountBasis = "unit" | "line";
export type DatasetSource = "user" | "demo";
export type IssueSeverity = "error" | "warning";

export interface SalesRow {
  recordId: string;
  date: string;
  productId: string;
  category: string;
  subCategory: string;
  region: string;
  segment: string;
  quantity: number;
  listAmountCents: number;
  costAmountCents: number;
  discountPercent: number;
  sourceRow: number;
}

export interface DataIssue {
  row: number;
  severity: IssueSeverity;
  message: string;
}

export interface MonthDataset {
  id: string;
  month: string;
  source: DatasetSource;
  importedAt: string;
  isComplete: boolean;
  currency: string;
  amountBasis: { listPrice: AmountBasis; costPrice: AmountBasis };
  rows: SalesRow[];
  issues: DataIssue[];
  ignoredFields: string[];
}

export interface RawTable {
  headers: string[];
  rows: unknown[][];
  ignoredFields: string[];
  date1904?: boolean;
}

export interface ValidationResult {
  rows: SalesRow[];
  issues: DataIssue[];
  ignoredFields: string[];
}

export interface MetricSummary {
  revenueCents: number;
  quantity: number;
  grossProfitCents: number;
  margin: number | null;
  rowCount: number;
}

export interface GroupSummary extends MetricSummary {
  name: string;
  revenueShare: number | null;
}
