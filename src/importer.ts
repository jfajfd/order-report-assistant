import Papa from "papaparse";
import { SOURCE_FIELDS, type RawTable } from "./types";

export async function readImportFile(file: File): Promise<RawTable> {
  const extension = file.name.split(".").pop()?.toLowerCase();
  let matrix: unknown[][];
  let date1904 = false;
  if (extension === "csv") {
    const result = await new Promise<Papa.ParseResult<string[]>>((resolve, reject) => {
      Papa.parse<string[]>(file, {
        header: false,
        skipEmptyLines: false,
        complete: resolve,
        error: reject,
      });
    });
    if (result.errors.length) {
      const firstError = result.errors[0];
      throw new Error(`CSV 解析失败（第 ${(firstError.row ?? 0) + 1} 行）：${firstError.message}`);
    }
    matrix = result.data;
  } else if (extension === "xlsx") {
    const XLSX = await import("xlsx");
    const workbook = XLSX.read(await file.arrayBuffer(), { cellDates: false });
    date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
    const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
    if (!firstSheet) throw new Error("Excel 文件中没有可读取的工作表。");
    matrix = XLSX.utils.sheet_to_json<unknown[]>(firstSheet, { header: 1, raw: true, defval: "" });
  } else {
    throw new Error("仅支持 .xlsx 或 .csv 文件。");
  }
  if (matrix.length === 0) throw new Error("文件内容为空。");
  const headers = matrix[0].map((value) => String(value ?? "").trim());
  const known = new Set(SOURCE_FIELDS.map((field) => field.key));
  const ignoredFields = headers.filter((header) => header && !known.has(header as (typeof SOURCE_FIELDS)[number]["key"]));
  return { headers, rows: matrix.slice(1), ignoredFields: [...new Set(ignoredFields)], date1904 };
}
