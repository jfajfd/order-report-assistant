import type { MonthDataset, SalesRow } from "./types";

const categories = [
  { category: "办公用品", subCategory: "纸品", productId: "DEMO-PAPER-01", unitPrice: 18, cost: 9 },
  { category: "家具", subCategory: "办公椅", productId: "DEMO-CHAIR-02", unitPrice: 240, cost: 175 },
  { category: "电子产品", subCategory: "配件", productId: "DEMO-TECH-03", unitPrice: 88, cost: 72 },
  { category: "办公用品", subCategory: "收纳", productId: "DEMO-STORE-04", unitPrice: 46, cost: 28 },
];

function makeRows(month: string, multiplier: number): SalesRow[] {
  const [year, monthNumber] = month.split("-").map(Number);
  return Array.from({ length: 16 }, (_, index) => {
    const item = categories[index % categories.length];
    const day = (index % 26) + 1;
    const quantity = Math.round((((index + 2) % 5) + 1) * multiplier);
    const discountPercent = index % 4 === 0 ? 8 : 3;
    return {
      recordId: `DEMO-${month.replace("-", "")}-${String(index + 1).padStart(3, "0")}`,
      date: `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      productId: item.productId,
      category: item.category,
      subCategory: item.subCategory,
      region: ["华东", "华南", "华北", "西南"][(index % 4 + Math.floor(index / 4)) % 4],
      segment: ["个人客户", "企业客户"][index % 2],
      quantity,
      listAmountCents: Math.round(item.unitPrice * quantity * 100),
      costAmountCents: Math.round(item.cost * quantity * (index % 7 === 0 ? 1.05 : 1) * 100),
      discountPercent,
      sourceRow: index + 2,
    };
  });
}

export const DEMO_DATASETS: MonthDataset[] = [
  {
    id: "demo:2025-01",
    month: "2025-01",
    source: "demo",
    importedAt: "2025-02-01T08:00:00.000Z",
    isComplete: true,
    currency: "演示金额",
    amountBasis: { listPrice: "unit", costPrice: "unit" },
    rows: makeRows("2025-01", 1),
    issues: [],
    ignoredFields: [],
  },
  {
    id: "demo:2025-02",
    month: "2025-02",
    source: "demo",
    importedAt: "2025-03-01T08:00:00.000Z",
    isComplete: true,
    currency: "演示金额",
    amountBasis: { listPrice: "unit", costPrice: "unit" },
    rows: makeRows("2025-02", 1.3),
    issues: [],
    ignoredFields: [],
  },
];
