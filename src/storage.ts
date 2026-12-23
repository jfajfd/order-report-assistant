import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { MonthDataset } from "./types";

interface OrderReportDB extends DBSchema {
  datasets: {
    key: string;
    value: MonthDataset;
    indexes: { "by-month": string; "by-source": string };
  };
}

let databasePromise: Promise<IDBPDatabase<OrderReportDB>> | undefined;

function database(): Promise<IDBPDatabase<OrderReportDB>> {
  if (!databasePromise) {
    databasePromise = openDB<OrderReportDB>("order-report-assistant", 1, {
      upgrade(db) {
        const store = db.createObjectStore("datasets", { keyPath: "id" });
        store.createIndex("by-month", "month");
        store.createIndex("by-source", "source");
      },
    }).catch((error: unknown) => {
      databasePromise = undefined;
      throw new Error(`无法打开本地历史记录：${error instanceof Error ? error.message : String(error)}`);
    });
  }
  return databasePromise;
}

export async function listDatasets(): Promise<MonthDataset[]> {
  return (await database()).getAll("datasets");
}

export async function saveDataset(dataset: MonthDataset): Promise<void> {
  try {
    await (await database()).put("datasets", dataset);
  } catch (error) {
    throw new Error(`保存失败，浏览器可能已禁用本地存储或空间不足。请导出问题清单并重试。(${error instanceof Error ? error.message : String(error)})`);
  }
}

export async function deleteDataset(id: string): Promise<void> {
  try {
    await (await database()).delete("datasets", id);
  } catch (error) {
    throw new Error(`删除失败，历史记录未更改。(${error instanceof Error ? error.message : String(error)})`);
  }
}
