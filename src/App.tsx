import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { compareWithPrevious, dailyRevenue, groupRows, LOW_MARGIN_THRESHOLD, makeFindings, rowRevenueCents, summarize } from "./analysis";
import { DEMO_DATASETS } from "./demo-data";
import { exportIssues, exportReport, downloadTemplate } from "./export";
import { formatInteger, formatMoney, formatNumber, formatPercent, monthLabel } from "./format";
import { readImportFile } from "./importer";
import { deleteDataset, listDatasets, saveDataset } from "./storage";
import type { AmountBasis, DataIssue, GroupSummary, MonthDataset, RawTable, ValidationResult } from "./types";
import { SOURCE_FIELDS } from "./types";
import { hasBlockingIssues, validateTable } from "./validation";

type Page = "upload" | "report" | "history";
const PAGE_LABELS: Record<Page, string> = { upload: "上传数据", report: "查看月报", history: "历史记录" };
const CATEGORY_COLORS = ["#69A0F1", "#EC776C", "#FDD55F"];
const MARGIN_LINE_COLOR = "#334155";
const CHART_TICK_STYLE = { fontSize: 13, fill: "#111111" };
const CHART_TEXT_STYLE = { fontSize: 13, color: "#111111" };

function CategoryLegend({ categories }: { categories: { name: string }[] }) {
  return (
    <div className="chart-legend" aria-label="图例">
      {categories.map((category, index) => (
        <span key={category.name}><i className="legend-swatch" style={{ backgroundColor: CATEGORY_COLORS[index % CATEGORY_COLORS.length] }} />{category.name}</span>
      ))}
      <span><i className="legend-line" style={{ backgroundColor: MARGIN_LINE_COLOR }} />毛利率</span>
    </div>
  );
}

function labelUnits(text: string): number {
  return Array.from(text).reduce((total, char) => total + (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(char) ? 2 : 1), 0);
}

function wrapAxisLabel(value: string, maxUnits = 12): string[] {
  const words = value.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines: string[] = [];
  let line = "";
  const flush = () => {
    if (line) lines.push(line);
    line = "";
  };
  for (const word of words) {
    let piece = word;
    if (labelUnits(piece) > maxUnits) {
      flush();
      const chars = Array.from(piece);
      let head = "";
      while (chars.length && labelUnits(head + chars[0]) <= maxUnits) head += chars.shift();
      if (head) lines.push(head);
      piece = chars.join("");
    }
    if (!piece) continue;
    if (line && labelUnits(`${line} ${piece}`) > maxUnits) flush();
    line = line ? `${line} ${piece}` : piece;
  }
  flush();
  return lines.length > 2 ? [lines[0], lines.slice(1).join(" ")] : lines;
}

type AxisTickProps = { x?: number; y?: number; payload?: { value?: string | number } };

function WrappedAxisTick({ x = 0, y = 0, payload }: AxisTickProps) {
  const lines = wrapAxisLabel(String(payload?.value ?? ""));
  return (
    <g transform={`translate(${x},${y})`}>
      {lines.map((line, index) => (
        <text key={`${line}-${index}`} className="axis-tick-text" x={0} y={index * 12} dy={12} textAnchor="middle">{line}</text>
      ))}
    </g>
  );
}

function pageFromHash(): Page {
  const hash = window.location.hash.slice(1);
  return hash === "report" || hash === "history" ? hash : "upload";
}

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function nonEmptyRowCount(rows: unknown[][]): number {
  return rows.filter((row) => row.some((value) => String(value ?? "").trim() !== "")).length;
}

function firstYearInPage(year: number): number {
  return Math.floor((year - 1) / 12) * 12 + 1;
}

function MonthPicker({ value, onChange }: { value: string; onChange: (month: string) => void }) {
  const selectedYear = Number(value.slice(0, 4));
  const selectedMonth = Number(value.slice(5, 7));
  const [isOpen, setIsOpen] = useState(false);
  const [view, setView] = useState<"months" | "years">("months");
  const [displayYear, setDisplayYear] = useState(selectedYear);
  const [yearPage, setYearPage] = useState(firstYearInPage(selectedYear));
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !pickerRef.current?.contains(event.target)) setIsOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const openPicker = () => {
    setDisplayYear(selectedYear);
    setYearPage(firstYearInPage(selectedYear));
    setView("months");
    setIsOpen(true);
  };

  const chooseMonth = (month: number) => {
    onChange(`${String(displayYear).padStart(4, "0")}-${String(month).padStart(2, "0")}`);
    setIsOpen(false);
  };

  const years = Array.from({ length: 12 }, (_, index) => yearPage + index).filter((year) => year <= 9999);

  return (
    <div className="month-picker" ref={pickerRef}>
      <button
        className="month-picker-trigger"
        type="button"
        aria-label={`数据所属月份，${value.slice(0, 4)}年${selectedMonth}月`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => isOpen ? setIsOpen(false) : openPicker()}
      >
        <span>{value.slice(0, 4)}年{Number(value.slice(5, 7))}月</span>
        <svg aria-hidden="true" viewBox="0 0 20 20"><rect x="3" y="5" width="14" height="12" rx="2" /><path d="M6 3v4M14 3v4M3 9h14" /></svg>
      </button>
      {isOpen && (
        <div className="month-picker-panel" role="dialog" aria-label="选择数据所属月份">
          {view === "months" ? (
            <>
              <div className="month-picker-header">
                <button className="month-picker-nav" type="button" aria-label="上一年" disabled={displayYear <= 1} onClick={() => setDisplayYear(displayYear - 1)}>‹</button>
                <button className="month-picker-year" type="button" aria-label="切换选择年份" onClick={() => { setYearPage(firstYearInPage(displayYear)); setView("years"); }}>
                  {displayYear}年<span aria-hidden="true">⌄</span>
                </button>
                <button className="month-picker-nav" type="button" aria-label="下一年" disabled={displayYear >= 9999} onClick={() => setDisplayYear(displayYear + 1)}>›</button>
              </div>
              <div className="month-picker-grid" aria-label={`${displayYear}年月份`}>
                {Array.from({ length: 12 }, (_, index) => index + 1).map((month) => (
                  <button
                    className={`month-picker-option ${displayYear === selectedYear && month === selectedMonth ? "selected" : ""}`}
                    key={month}
                    type="button"
                    aria-pressed={displayYear === selectedYear && month === selectedMonth}
                    onClick={() => chooseMonth(month)}
                  >
                    {month}月
                  </button>
                ))}
              </div>
              <div className="month-picker-footer">选择数据所属月份</div>
            </>
          ) : (
            <>
              <div className="month-picker-header">
                <button className="month-picker-nav" type="button" aria-label="上一组年份" disabled={yearPage <= 1} onClick={() => setYearPage(Math.max(1, yearPage - 12))}>‹</button>
                <strong className="month-picker-range">{years[0]} — {years[years.length - 1]}</strong>
                <button className="month-picker-nav" type="button" aria-label="下一组年份" disabled={yearPage + 12 > 9999} onClick={() => setYearPage(yearPage + 12)}>›</button>
              </div>
              <div className="month-picker-grid year-grid" aria-label="选择年份">
                {years.map((year) => (
                  <button
                    className={`month-picker-option ${year === displayYear ? "selected" : ""}`}
                    key={year}
                    type="button"
                    aria-pressed={year === displayYear}
                    onClick={() => { setDisplayYear(year); setView("months"); }}
                  >
                    {year}
                  </button>
                ))}
              </div>
              <div className="month-picker-footer">点击年份后选择月份</div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function rememberedDatasetId(): string {
  try {
    return window.sessionStorage.getItem("order-report-selected-dataset") ?? "";
  } catch {
    return "";
  }
}

function NavIcon({ page }: { page: Page }) {
  if (page === "upload") return <span aria-hidden="true">↑</span>;
  if (page === "report") return <span aria-hidden="true">▥</span>;
  return <span aria-hidden="true">◷</span>;
}

function IssueTable({ issues }: { issues: DataIssue[] }) {
  if (!issues.length) return <p className="quiet">没有发现数据质量提示。</p>;
  return (
    <div className="table-scroll issue-scroll">
      <table>
        <thead><tr><th>源文件行号</th><th>级别</th><th>检查结果</th></tr></thead>
        <tbody>
          {issues.map((issue, index) => (
            <tr key={`${issue.row}-${issue.message}-${index}`}>
              <td>{issue.row === 1 ? "表头" : issue.row}</td>
              <td><span className={`badge ${issue.severity}`}>{issue.severity === "error" ? "错误" : "警告"}</span></td>
              <td>{issue.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type SortDirection = "asc" | "desc";
type SortState<Key extends string> = { key: Key; direction: SortDirection } | null;
type GroupSortKey = "name" | "revenueCents" | "quantity" | "grossProfitCents" | "margin" | "revenueShare";
type ProductSortKey = "rank" | "name" | "subCategory" | "quantity" | "revenueCents" | "grossProfitCents" | "margin";

function nextSortState<Key extends string>(current: SortState<Key>, key: Key): SortState<Key> {
  if (current?.key !== key) return { key, direction: "asc" };
  return current.direction === "asc" ? { key, direction: "desc" } : null;
}

function sortedRows<Row, Key extends string>(
  rows: Row[],
  sort: SortState<Key>,
  getValue: (row: Row, key: Key) => string | number | null,
): Row[] {
  if (!sort) return rows;
  return [...rows].sort((left, right) => {
    const leftValue = getValue(left, sort.key);
    const rightValue = getValue(right, sort.key);
    if (leftValue === null) return rightValue === null ? 0 : 1;
    if (rightValue === null) return -1;
    const comparison = typeof leftValue === "string" && typeof rightValue === "string"
      ? leftValue.localeCompare(rightValue, "zh-CN")
      : Number(leftValue) - Number(rightValue);
    return sort.direction === "asc" ? comparison : -comparison;
  });
}

function SortHeader<Key extends string>({
  label,
  sortKey,
  sort,
  onSort,
}: {
  label: string;
  sortKey: Key;
  sort: SortState<Key>;
  onSort: (key: Key) => void;
}) {
  const direction = sort?.key === sortKey ? sort.direction : null;
  return (
    <th aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : undefined}>
      <button className="sortable-header" type="button" onClick={() => onSort(sortKey)}>
        {label}<span aria-hidden="true">{direction === "asc" ? "↑" : direction === "desc" ? "↓" : "↕"}</span>
      </button>
    </th>
  );
}

function GroupTable({ rows, currency, showShare = true, sortable = false }: { rows: GroupSummary[]; currency: string; showShare?: boolean; sortable?: boolean }) {
  const [sort, setSort] = useState<SortState<GroupSortKey>>(null);
  const displayRows = sortable
    ? sortedRows(rows, sort, (row, key) => row[key])
    : rows;
  const changeSort = (key: GroupSortKey) => {
    setSort((current) => nextSortState(current, key));
  };
  const header = (label: string, key: GroupSortKey) => sortable
    ? <SortHeader key={key} label={label} sortKey={key} sort={sort} onSort={changeSort} />
    : <th key={key}>{label}</th>;
  return (
    <div className="table-scroll">
      <table>
        <thead><tr>
          {header("名称", "name")}
          {header("销售额", "revenueCents")}
          {header("销量", "quantity")}
          {header("毛利", "grossProfitCents")}
          {header("毛利率", "margin")}
          {showShare && header("销售额占比", "revenueShare")}
        </tr></thead>
        <tbody>
          {displayRows.map((row) => (
            <tr key={row.name}>
              <td>{row.name}</td><td>{formatMoney(row.revenueCents, currency)}</td><td>{formatInteger(row.quantity)}</td>
              <td>{formatMoney(row.grossProfitCents, currency)}</td><td>{formatPercent(row.margin)}</td>
              {showShare && <td>{formatPercent(row.revenueShare)}</td>}
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={showShare ? 6 : 5} className="empty-cell">没有可汇总的数据</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function App() {
  const [page, setPage] = useState<Page>(pageFromHash);
  const [datasets, setDatasets] = useState<MonthDataset[]>([]);
  const [selectedId, setSelectedId] = useState(rememberedDatasetId);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [amountBasis, setAmountBasis] = useState<{ listPrice: AmountBasis | ""; costPrice: AmountBasis | "" }>({ listPrice: "line", costPrice: "line" });
  const [currency, setCurrency] = useState("");
  const [isComplete, setIsComplete] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [table, setTable] = useState<RawTable | null>(null);
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [lowMarginPercent, setLowMarginPercent] = useState(LOW_MARGIN_THRESHOLD * 100);

  const activeDataset = datasets.find((dataset) => dataset.id === selectedId) ?? null;
  const reportDatasets = datasets.filter((dataset) => dataset.source === (activeDataset?.source ?? "user"));

  const refreshDatasets = useCallback(async () => {
    try {
      const saved = await listDatasets();
      setDatasets(saved.sort((a, b) => b.month.localeCompare(a.month) || b.importedAt.localeCompare(a.importedAt)));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    const handleHash = () => setPage(pageFromHash());
    window.addEventListener("hashchange", handleHash);
    void refreshDatasets();
    return () => window.removeEventListener("hashchange", handleHash);
  }, [refreshDatasets]);

  useEffect(() => {
    try {
      if (selectedId) window.sessionStorage.setItem("order-report-selected-dataset", selectedId);
      else window.sessionStorage.removeItem("order-report-selected-dataset");
    } catch (reason) {
      setError(`无法记住当前月报选择：${reason instanceof Error ? reason.message : String(reason)}`);
    }
  }, [selectedId]);

  const navigate = (next: Page) => {
    setPage(next);
    if (window.location.hash !== `#${next}`) window.location.hash = next;
  };

  const clearAlerts = () => {
    setError("");
    setNotice("");
  };

  const chooseFile = async (nextFile: File | null) => {
    clearAlerts();
    setFile(nextFile);
    setTable(null);
    setValidation(null);
    if (!nextFile) return;
    if (nextFile.name.startsWith("~$")) {
      setFile(null);
      setError("这是 Excel 临时文件，不能导入。请关闭 Excel 后选择原始 .xlsx 文件。");
      return;
    }
    setLoadingFile(true);
    try {
      const parsed = await readImportFile(nextFile);
      setTable(parsed);
      setNotice(`已读取 ${nonEmptyRowCount(parsed.rows)} 行数据，可开始检查。`);
    } catch (reason) {
      setFile(null);
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoadingFile(false);
    }
  };

  const runValidation = () => {
    clearAlerts();
    if (!table) {
      setError("请先选择一个 .xlsx 或 .csv 文件。");
      return;
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth)) {
      setError("请选择有效的自然月。");
      return;
    }
    if (!amountBasis.listPrice || !amountBasis.costPrice) {
      setError("请分别确认折前金额和成本是“单件金额”还是“该行总金额”。");
      return;
    }
    const selectedBasis: { listPrice: AmountBasis; costPrice: AmountBasis } = {
      listPrice: amountBasis.listPrice,
      costPrice: amountBasis.costPrice,
    };
    const result = validateTable(table, selectedMonth, selectedBasis);
    setValidation(result);
    if (hasBlockingIssues(result.issues)) setNotice(`检查完成：${result.issues.filter((issue) => issue.severity === "error").length} 项阻断错误，请修正原始文件后重新上传。`);
    else setNotice(`检查完成：${result.rows.length} 条明细可保存，${result.issues.filter((issue) => issue.severity === "warning").length} 项警告需核查。`);
  };

  const saveImport = async () => {
    if (!validation || !file || hasBlockingIssues(validation.issues)) return;
    if (!amountBasis.listPrice || !amountBasis.costPrice) {
      setError("请重新确认折前金额和成本的金额口径。");
      return;
    }
    const selectedBasis = { listPrice: amountBasis.listPrice, costPrice: amountBasis.costPrice };
    const id = `user:${selectedMonth}`;
    if (datasets.some((dataset) => dataset.id === id)) {
      const confirmed = window.confirm(`${selectedMonth} 已有历史数据。确定替换该月数据吗？原数据会被整份覆盖。`);
      if (!confirmed) return;
    }
    setBusy(true);
    clearAlerts();
    try {
      const dataset: MonthDataset = {
        id,
        month: selectedMonth,
        source: "user",
        importedAt: new Date().toISOString(),
        isComplete,
        currency: currency.trim().toUpperCase(),
        amountBasis: selectedBasis,
        rows: validation.rows,
        issues: validation.issues,
        ignoredFields: validation.ignoredFields,
      };
      await saveDataset(dataset);
      await refreshDatasets();
      setSelectedId(dataset.id);
      setNotice("数据已保存在当前浏览器中。");
      navigate("report");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const loadDemo = async () => {
    clearAlerts();
    const exists = datasets.some((dataset) => dataset.source === "demo");
    if (exists && !window.confirm("体验示例已存在。是否重新载入并替换演示月份？你上传的数据不会受到影响。")) return;
    setBusy(true);
    try {
      for (const dataset of DEMO_DATASETS) await saveDataset(dataset);
      await refreshDatasets();
      setSelectedId("demo:2025-02");
      setNotice("已载入 2025 年 1 月和 2 月的合成演示数据，与上传数据分开保存。");
      navigate("report");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const openDataset = (dataset: MonthDataset) => {
    setSelectedId(dataset.id);
    clearAlerts();
    navigate("report");
  };

  const startReplacement = (month: string) => {
    setSelectedMonth(month);
    setFile(null);
    setTable(null);
    setValidation(null);
    setIsComplete(false);
    setAmountBasis({ listPrice: "line", costPrice: "line" });
    clearAlerts();
    navigate("upload");
  };

  const removeDataset = async (dataset: MonthDataset) => {
    const label = dataset.source === "demo" ? "演示" : "已导入";
    if (!window.confirm(`确定删除 ${monthLabel(dataset.month)} 的${label}记录吗？此操作不可撤销。`)) return;
    clearAlerts();
    try {
      await deleteDataset(dataset.id);
      if (selectedId === dataset.id) setSelectedId("");
      await refreshDatasets();
      setNotice("该月记录已删除。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const onThresholdChange = (value: string) => {
    const parsed = Number(value);
    if (value !== "" && Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) setLowMarginPercent(parsed);
  };

  const handleTemplateDownload = (format: "xlsx" | "csv") => {
    void downloadTemplate(format)
      .then(() => setNotice("模板文件已生成，请在浏览器下载栏中查看。"))
      .catch((reason: unknown) => setError(`模板生成失败：${reason instanceof Error ? reason.message : String(reason)}`));
  };

  const handleReportExport = (dataset: MonthDataset) => {
    void exportReport(dataset, lowMarginPercent / 100)
      .then(() => setNotice("月报 Excel 已生成，请在浏览器下载栏中查看。"))
      .catch((reason: unknown) => setError(`月报导出失败：${reason instanceof Error ? reason.message : String(reason)}`));
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#upload" onClick={() => navigate("upload")}>
          <span className="brand-mark">订</span>
          <span><strong>订单月报分析助手</strong><small>本地处理 · 清晰口径 · 可追溯</small></span>
        </a>
        <div className="top-actions">
          <span className="privacy-chip"><span className="privacy-dot" />仅保存在当前浏览器</span>
          <button className="button button-outline" onClick={() => void loadDemo()} disabled={busy}>体验示例</button>
        </div>
      </header>

      <div className="layout">
        <aside className="sidebar">
          <div className="nav-caption">工作区</div>
          <nav aria-label="主要导航">
            {(Object.keys(PAGE_LABELS) as Page[]).map((item) => (
              <a key={item} href={`#${item}`} className={`nav-link ${page === item ? "active" : ""}`} onClick={() => navigate(item)}>
                <NavIcon page={item} /><span>{PAGE_LABELS[item]}</span>
                {item === "history" && datasets.length > 0 && <span className="nav-count">{datasets.length}</span>}
              </a>
            ))}
          </nav>
          <div className="sidebar-note">
            <span className="note-icon">i</span>
            <p>历史记录只保存在此浏览器。清理网站数据会丢失记录，不会跨设备同步。</p>
          </div>
          <div className="sidebar-footer">订单月报分析助手 <span>v0.1</span></div>
        </aside>

        <main className="main-content">
          <div className="mobile-tabs">
            {(Object.keys(PAGE_LABELS) as Page[]).map((item) => <button key={item} className={page === item ? "selected" : ""} onClick={() => navigate(item)}>{PAGE_LABELS[item]}</button>)}
          </div>
          {(error || notice) && (
            <div className={`alert ${error ? "alert-error" : "alert-success"}`} role={error ? "alert" : "status"}>
              <span>{error ? "!" : "✓"}</span><p>{error || notice}</p>
              <button aria-label="关闭提示" onClick={() => { setError(""); setNotice(""); }}>×</button>
            </div>
          )}

          {page === "upload" && (
            <section>
              <div className="page-heading">
                <div><p className="eyebrow">数据接入</p><h1>上传月度数据</h1><p className="heading-subtitle">选择一个自然月的销售明细，完成口径确认与质量检查后保存。</p></div>
                <button className="text-button" onClick={() => handleTemplateDownload("xlsx")}>下载 Excel 模板 <span aria-hidden="true">↓</span></button>
              </div>

              <div className="privacy-banner">
                <span className="privacy-lock">⌑</span>
                <div><strong>数据仅在你的浏览器本地处理</strong><p>不会上传到服务器。清理浏览器网站数据会删除历史记录。</p></div>
              </div>

              <div className="card upload-card">
                <div className="section-title"><span className="step-number">1</span><div><h2>选择月份与数据口径</h2></div></div>
                <div className="form-grid">
                  <div className="field"><span id="upload-month-label">数据所属月份</span><MonthPicker value={selectedMonth} onChange={(month) => { setSelectedMonth(month); setValidation(null); }} /></div>
                  <label className="field"><span>统一币种（可选）</span><input value={currency} onChange={(event) => setCurrency(event.target.value.slice(0, 10))} placeholder="如 CNY、USD；不确定可留空" /></label>
                  <label className="field"><span>折前金额口径</span><select value={amountBasis.listPrice} onChange={(event) => { setAmountBasis({ ...amountBasis, listPrice: event.target.value as AmountBasis | "" }); setValidation(null); }}><option value="">请选择金额口径</option><option value="unit">单件金额</option><option value="line">该行总金额</option></select></label>
                  <label className="field"><span>成本口径</span><select value={amountBasis.costPrice} onChange={(event) => { setAmountBasis({ ...amountBasis, costPrice: event.target.value as AmountBasis | "" }); setValidation(null); }}><option value="">请选择金额口径</option><option value="unit">单件金额</option><option value="line">该行总金额</option></select></label>
                </div>
                <label className="check-line"><input type="checkbox" checked={isComplete} onChange={(event) => setIsComplete(event.target.checked)} /><span><strong>我确认这是该月完整数据</strong><small>未勾选时将标注覆盖不完整，且不会与相邻月份计算完整月份环比。</small></span></label>
              </div>

              <div className="card upload-card">
                <div className="section-title"><span className="step-number">2</span><div><h2>选择订单文件</h2></div></div>
                <label className={`file-drop ${file ? "file-selected" : ""}`}>
                  <input type="file" accept=".xlsx,.csv" onChange={(event) => void chooseFile(event.target.files?.[0] ?? null)} />
                  <span className="upload-icon">↑</span>
                  <strong>{loadingFile ? "正在读取文件…" : file ? file.name : "点击选择文件，或拖放到此处"}</strong>
                  <span>{file ? `${(file.size / 1024).toFixed(1)} KB · ${table ? nonEmptyRowCount(table.rows) : 0} 行已读取` : "文件只在本机读取，不会上传"}</span>
                </label>
                <div className="field-guide">
                  <div className="field-guide-head">
                    <span className="field-format"><span>.xlsx</span><span>.csv</span></span>
                    <span>模板仅包含以下 11 个字段</span>
                  </div>
                  <div className="field-tags" aria-label="本版字段">
                    {SOURCE_FIELDS.map((field) => <span className="field-tag" key={field.key}>{field.label}</span>)}
                  </div>
                  <p className="field-guide-notes">其余字段会被忽略，不参与分析<i>·</i>记录编号不等同于订单数<i>·</i>折扣值 3 表示优惠 3%</p>
                </div>
                <div className="button-row">
                  <button className="button button-primary" onClick={runValidation} disabled={!table || loadingFile}>检查数据</button>
                  <button className="button button-quiet" onClick={() => handleTemplateDownload("csv")}>下载 CSV 模板</button>
                </div>
              </div>

              {table && (
                <div className="card">
                  <div className="section-title"><span className="step-number">3</span><div><h2>数据预览与检查</h2><p>预览前 5 行；显示的字段均为本次分析使用字段。</p></div></div>
                  {table.ignoredFields.length > 0 && <div className="inline-warning">检测到其他字段：{table.ignoredFields.join("、")}。这些字段将被忽略。</div>}
                  <div className="table-scroll preview-scroll">
                    <table><thead><tr>{SOURCE_FIELDS.map((field) => <th key={field.key}>{field.label}</th>)}</tr></thead>
                      <tbody>{table.rows.filter((row) => row.some((value) => String(value ?? "").trim() !== "")).slice(0, 5).map((row, rowIndex) => <tr key={rowIndex}>{SOURCE_FIELDS.map((field) => {
                        const column = table.headers.indexOf(field.key);
                        const value = column < 0 ? null : row[column];
                        return <td key={field.key}>{value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "—")}</td>;
                      })}</tr>)}</tbody>
                    </table>
                  </div>
                  {validation && (
                    <div className="check-results">
                      <div className="results-heading">
                        <div><strong>检查结果</strong><span className={`badge ${hasBlockingIssues(validation.issues) ? "error" : "success"}`}>{hasBlockingIssues(validation.issues) ? "存在阻断错误" : "可保存"}</span></div>
                        <span className="result-count">有效明细 {validation.rows.length} 条 · 错误 {validation.issues.filter((issue) => issue.severity === "error").length} 项 · 警告 {validation.issues.filter((issue) => issue.severity === "warning").length} 项</span>
                      </div>
                      <IssueTable issues={validation.issues} />
                      {hasBlockingIssues(validation.issues) && <button className="button button-quiet" onClick={() => exportIssues(validation.issues)}>导出问题清单 CSV</button>}
                      {!hasBlockingIssues(validation.issues) && <button className="button button-primary" onClick={() => void saveImport()} disabled={busy}>{busy ? "正在保存…" : datasets.some((dataset) => dataset.id === `user:${selectedMonth}`) ? "确认并替换该月数据" : "保存本月数据"}</button>}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {page === "report" && (
            <section className="report-page">
              <div className="page-heading report-heading">
                <div><p className="eyebrow">月度经营概览</p><h1>{activeDataset ? `查看${activeDataset.month.slice(0, 4)}年${Number(activeDataset.month.slice(5, 7))}月月报` : "查看月报"}</h1></div>
                <div className="report-actions">
                  <select aria-label="选择月报月份" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
                    <option value="">选择已保存月份</option>
                    {datasets.map((dataset) => <option key={dataset.id} value={dataset.id}>{dataset.month} · {dataset.source === "demo" ? "演示" : "导入"}</option>)}
                  </select>
                  {activeDataset && <button className="button button-outline" onClick={() => handleReportExport(activeDataset)}>导出 Excel</button>}
                </div>
              </div>
              {activeDataset ? (
                <ReportView
                  dataset={activeDataset}
                  allDatasets={reportDatasets}
                  threshold={lowMarginPercent}
                  onThresholdChange={onThresholdChange}
                  onReplace={() => startReplacement(activeDataset.month)}
                  onDelete={() => void removeDataset(activeDataset)}
                />
              ) : (
                <div className="empty-state card"><span className="empty-art">▤</span><h2>还没有可查看的月报</h2><p>先上传并保存一个月的数据，或载入合成体验示例。</p><div className="button-row centered"><button className="button button-primary" onClick={() => navigate("upload")}>上传数据</button><button className="button button-outline" onClick={() => void loadDemo()}>体验示例</button></div></div>
              )}
            </section>
          )}

          {page === "history" && (
            <section>
              <div className="page-heading"><div><p className="eyebrow">本机数据</p><h1>历史记录</h1><p className="heading-subtitle">只保存在当前浏览器；清理网站数据后无法恢复，不跨设备同步。</p></div><button className="button button-primary" onClick={() => navigate("upload")}>＋ 上传新月份</button></div>
              {datasets.length ? (
                <div className="card history-card">
                  <div className="table-scroll"><table>
                    <thead><tr><th>月份</th><th>数据类型</th><th>导入时间</th><th>明细条数</th><th>完整性</th><th>金额口径</th><th>操作</th></tr></thead>
                    <tbody>{datasets.map((dataset) => (
                      <tr key={dataset.id}>
                        <td><strong>{dataset.month}</strong></td>
                        <td><span className={`badge ${dataset.source === "demo" ? "demo" : "neutral"}`}>{dataset.source === "demo" ? "合成演示" : "本地导入"}</span></td>
                        <td>{new Date(dataset.importedAt).toLocaleString("zh-CN", { hour12: false })}</td>
                        <td>{formatInteger(dataset.rows.length)}</td>
                        <td><span className={`badge ${dataset.isComplete ? "success" : "warning"}`}>{dataset.isComplete ? "完整月份" : "不完整 / 未知"}</span></td>
                        <td className="basis-cell">折前：{dataset.amountBasis.listPrice === "unit" ? "单件" : "行总额"}<br />成本：{dataset.amountBasis.costPrice === "unit" ? "单件" : "行总额"}</td>
                        <td><div className="table-actions"><button className="link-button" onClick={() => openDataset(dataset)}>打开月报</button><button className="link-button" onClick={() => startReplacement(dataset.month)} disabled={dataset.source === "demo"}>替换</button><button className="link-button danger-text" onClick={() => void removeDataset(dataset)}>删除</button></div></td>
                      </tr>
                    ))}</tbody>
                  </table></div>
                </div>
              ) : (
                <div className="empty-state card"><span className="empty-art">◷</span><h2>暂无历史记录</h2><p>导入数据后，记录将保存在当前浏览器的 IndexedDB 中。</p><div className="button-row centered"><button className="button button-primary" onClick={() => navigate("upload")}>上传数据</button><button className="button button-outline" onClick={() => void loadDemo()}>体验示例</button></div></div>
              )}
            </section>
          )}

          <footer className="mobile-privacy">历史仅保存在当前浏览器 · 清理网站数据会丢失记录 · 不跨设备同步</footer>
        </main>
      </div>
    </div>
  );
}

function ReportView({
  dataset,
  allDatasets,
  threshold,
  onThresholdChange,
  onReplace,
  onDelete,
}: {
  dataset: MonthDataset;
  allDatasets: MonthDataset[];
  threshold: number;
  onThresholdChange: (value: string) => void;
  onReplace: () => void;
  onDelete: () => void;
}) {
  const [productSort, setProductSort] = useState<SortState<ProductSortKey>>(null);
  const metrics = useMemo(() => summarize(dataset.rows), [dataset]);
  const categories = useMemo(() => groupRows(dataset.rows, (row) => row.category), [dataset]);
  const subCategories = useMemo(() => groupRows(dataset.rows, (row) => row.subCategory), [dataset]);
  const regions = useMemo(() => groupRows(dataset.rows, (row) => row.region), [dataset]);
  const segments = useMemo(() => groupRows(dataset.rows, (row) => row.segment), [dataset]);
  const products = useMemo(() => groupRows(dataset.rows, (row) => row.productId).slice(0, 10), [dataset]);
  const productSubCategories = useMemo(() => {
    const subCategoriesByProduct = new Map<string, Set<string>>();
    for (const row of dataset.rows) {
      const productName = row.productId || "未填写";
      const subCategories = subCategoriesByProduct.get(productName) ?? new Set<string>();
      subCategories.add(row.subCategory || "未填写");
      subCategoriesByProduct.set(productName, subCategories);
    }
    return subCategoriesByProduct;
  }, [dataset.rows]);
  const rankedProducts = products.map((product, index) => ({
    ...product,
    rank: index + 1,
    subCategory: [...(productSubCategories.get(product.name) ?? [])].sort((a, b) => a.localeCompare(b, "zh-CN")).join("、"),
  }));
  const sortedProducts = sortedRows(rankedProducts, productSort, (product, key) => product[key]);
  const changeProductSort = (key: ProductSortKey) => {
    setProductSort((current) => nextSortState(current, key));
  };
  const daily = useMemo(() => dailyRevenue(dataset.rows, dataset.month).map((item) => ({
    ...item,
    amount: item.revenueCents / 100,
    profitAmount: item.grossProfitCents / 100,
    day: item.date.slice(-2),
  })), [dataset]);
  const categoryChart = useMemo(() => categories.map((category) => ({
    name: category.name,
    amount: category.revenueCents / 100,
    marginPercent: category.margin === null ? null : Number((category.margin * 100).toFixed(2)),
  })), [categories]);
  const regionChart = useMemo(() => {
    const categoryNames = categories.map((category) => category.name);
    const stackedNames = categoryNames.length > 5 ? [...categoryNames.slice(0, 5), "其他"] : categoryNames;
    const keys = stackedNames.map((_name, index) => `stack${index}`);
    const rows = regions.map((region) => {
      const entry: Record<string, string | number | null> = {
        name: region.name,
        marginPercent: region.margin === null ? null : Number((region.margin * 100).toFixed(2)),
      };
      for (const key of keys) entry[key] = 0;
      for (const row of dataset.rows) {
        if ((row.region || "未填写") !== region.name) continue;
        const index = categoryNames.indexOf(row.category || "未填写");
        const target = index >= 0 && index < 5 && keys.length > 0 ? keys[index] : keys[keys.length - 1];
        if (target) entry[target] = (entry[target] as number) + rowRevenueCents(row) / 100;
      }
      return entry;
    });
    const layers = stackedNames.map((name, index) => ({
      key: keys[index],
      name,
      color: index < CATEGORY_COLORS.length && index < categoryNames.length
        ? CATEGORY_COLORS[index]
        : "#a7b0c0",
    }));
    return { rows, layers };
  }, [categories, regions, dataset.rows]);
  const comparison = useMemo(() => compareWithPrevious(dataset, allDatasets), [dataset, allDatasets]);
  const findings = useMemo(() => {
    const calculated = makeFindings(dataset, threshold / 100);
    return calculated.slice(0, 5);
  }, [dataset, products, threshold]);
  const summaryIssues = useMemo(() => ({
    errors: dataset.issues.filter((issue) => issue.severity === "error").length,
    warnings: dataset.issues.filter((issue) => issue.severity === "warning").length,
  }), [dataset]);
  const metricCards = [
    {
      label: "折后销售额",
      value: formatMoney(metrics.revenueCents, dataset.currency),
      tone: "blue",
    },
    {
      label: "销量",
      value: formatInteger(metrics.quantity),
      tone: "green",
    },
    {
      label: "毛利",
      value: formatMoney(metrics.grossProfitCents, dataset.currency),
      tone: "orange",
    },
    {
      label: "毛利率",
      value: formatPercent(metrics.margin),
      tone: "purple",
    },
  ];

  return (
    <>
      <div className="report-meta">
        <div><strong>{monthLabel(dataset.month)}</strong><span className={`badge ${dataset.source === "demo" ? "demo" : "neutral"}`}>{dataset.source === "demo" ? "合成演示数据" : "本地导入"}</span><span className={`badge ${dataset.isComplete ? "success" : "warning"}`}>{dataset.isComplete ? "已确认完整月" : "覆盖不完整 / 未知"}</span></div>
        <div className="meta-details"><span>明细 {formatInteger(dataset.rows.length)} 条</span><span>折前金额：{dataset.amountBasis.listPrice === "unit" ? "单件金额" : "该行总金额"}</span><span>成本：{dataset.amountBasis.costPrice === "unit" ? "单件金额" : "该行总金额"}</span><span>币种：{dataset.currency || "未设置（金额）"}</span></div>
        {dataset.source === "user" && <div className="report-small-actions"><button className="link-button" onClick={onReplace}>替换该月数据</button><button className="link-button danger-text" onClick={onDelete}>删除记录</button></div>}
      </div>

      <div className="metric-grid">
        {metricCards.map((item) => <article className={`metric-card ${item.tone}`} key={item.label}><span className="metric-label">{item.label}</span><strong>{item.value}</strong></article>)}
      </div>

      <div className="comparison-card card">
        <div className="comparison-heading"><div><h2>相邻月份环比</h2></div></div>
        {comparison.comparable ? <ComparisonPanel current={comparison.current} previous={comparison.previous} currency={dataset.currency} /> : <div className="comparison-reason"><span>i</span>{comparison.reason}</div>}
      </div>

      <div className="chart-grid chart-grid-daily">
        <article className="card chart-card daily-chart">
          <div className="card-heading"><div><h2>每日销售额与每日盈利</h2></div>{dataset.currency && <span className="chart-unit">{dataset.currency}</span>}</div>
          {daily.length ? <div className="chart-wrap tall"><ResponsiveContainer width="100%" height="100%"><LineChart data={daily} margin={{ top: 10, right: 12, bottom: 4, left: 4 }}>
            <CartesianGrid stroke="#edf0f5" vertical={false} /><XAxis dataKey="day" tickFormatter={(value: string) => `${Number(value)}日`} tick={CHART_TICK_STYLE} tickLine={false} axisLine={false} minTickGap={18} /><YAxis yAxisId="revenue" tickFormatter={formatNumber} tick={CHART_TICK_STYLE} tickLine={false} axisLine={false} width={74} /><YAxis yAxisId="profit" orientation="right" tickFormatter={formatNumber} tick={CHART_TICK_STYLE} tickLine={false} axisLine={false} width={74} />
            <Tooltip labelFormatter={(label) => `${dataset.month}-${String(label).padStart(2, "0")}`} formatter={(value, name) => [formatMoney(Number(value) * 100, dataset.currency), name]} contentStyle={CHART_TEXT_STYLE} labelStyle={CHART_TEXT_STYLE} itemStyle={CHART_TEXT_STYLE} />
            <Legend wrapperStyle={CHART_TEXT_STYLE} />
            <Line yAxisId="revenue" type="monotone" dataKey="amount" name="实际销售额" stroke="#69A0F1" strokeWidth={2.5} dot={{ r: 3, fill: "#69A0F1", strokeWidth: 0 }} activeDot={{ r: 5 }} />
            <Line yAxisId="profit" type="monotone" dataKey="profitAmount" name="每日盈利" stroke="#EC776C" strokeWidth={2.5} dot={{ r: 3, fill: "#EC776C", strokeWidth: 0 }} activeDot={{ r: 5 }} />
          </LineChart></ResponsiveContainer></div> : <p className="empty-chart">暂无销售明细</p>}
        </article>
      </div>

      <div className="chart-grid chart-grid-secondary">
        <article className="card chart-card">
          <div className="card-heading"><div><h2>商品大类：销售额与毛利率</h2></div>{dataset.currency && <span className="chart-unit">{dataset.currency}</span>}</div>
          <CategoryLegend categories={categoryChart} />
          {categoryChart.length ? <div className="chart-wrap tall"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={categoryChart} margin={{ top: 10, right: 8, bottom: 16, left: 4 }}>
            <CartesianGrid stroke="#edf0f5" vertical={false} /><XAxis dataKey="name" tickLine={false} axisLine={false} interval={0} tick={<WrappedAxisTick />} /><YAxis yAxisId="amount" tickFormatter={formatNumber} tick={CHART_TICK_STYLE} tickLine={false} axisLine={false} width={74} /><YAxis yAxisId="margin" orientation="right" tickFormatter={(value: number) => `${value}%`} tick={CHART_TICK_STYLE} tickLine={false} axisLine={false} width={50} />
            <Tooltip formatter={(value, name) => name === "毛利率" ? [`${Number(value).toFixed(2)}%`, name] : [formatMoney(Number(value) * 100, dataset.currency), name]} contentStyle={CHART_TEXT_STYLE} labelStyle={CHART_TEXT_STYLE} itemStyle={CHART_TEXT_STYLE} />
            <Bar yAxisId="amount" dataKey="amount" name="折后销售额" fill={CATEGORY_COLORS[0]} radius={[5, 5, 0, 0]} maxBarSize={52}>
              {categoryChart.map((category, index) => <Cell key={category.name} fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]} />)}
            </Bar>
            <Line yAxisId="margin" type="monotone" dataKey="marginPercent" name="毛利率" stroke={MARGIN_LINE_COLOR} strokeWidth={2.5} dot={{ r: 4, fill: MARGIN_LINE_COLOR, strokeWidth: 0 }} activeDot={{ r: 6 }} connectNulls={false} />
          </ComposedChart></ResponsiveContainer></div> : <p className="empty-chart">暂无品类数据</p>}
        </article>
        <article className="card chart-card">
          <div className="card-heading"><div><h2>地区销售额构成与毛利率</h2></div>{dataset.currency && <span className="chart-unit">{dataset.currency}</span>}</div>
          <CategoryLegend categories={categoryChart} />
          {regionChart.rows.length ? <div className="chart-wrap tall"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={regionChart.rows} margin={{ top: 10, right: 8, bottom: 16, left: 4 }}>
            <CartesianGrid stroke="#edf0f5" vertical={false} /><XAxis dataKey="name" tickLine={false} axisLine={false} interval={0} tick={<WrappedAxisTick />} /><YAxis yAxisId="amount" tickFormatter={formatNumber} tick={CHART_TICK_STYLE} tickLine={false} axisLine={false} width={74} /><YAxis yAxisId="margin" orientation="right" tickFormatter={(value: number) => `${value}%`} tick={CHART_TICK_STYLE} tickLine={false} axisLine={false} width={50} />
            <Tooltip formatter={(value, name) => name === "毛利率" ? [`${Number(value).toFixed(2)}%`, name] : [formatMoney(Number(value) * 100, dataset.currency), name]} contentStyle={CHART_TEXT_STYLE} labelStyle={CHART_TEXT_STYLE} itemStyle={CHART_TEXT_STYLE} />
            {regionChart.layers.map((layer) => <Bar key={layer.key} yAxisId="amount" dataKey={layer.key} name={layer.name} stackId="region" fill={layer.color} maxBarSize={52} />)}
            <Line yAxisId="margin" type="monotone" dataKey="marginPercent" name="毛利率" stroke={MARGIN_LINE_COLOR} strokeWidth={2.5} dot={{ r: 4, fill: MARGIN_LINE_COLOR, strokeWidth: 0 }} activeDot={{ r: 6 }} connectNulls={false} />
          </ComposedChart></ResponsiveContainer></div> : <p className="empty-chart">暂无地区数据</p>}
        </article>
      </div>

      <div className="card table-card">
        <div className="card-heading"><div><h2>销售额前 10 商品</h2></div></div>
        <div className="table-scroll"><table><thead><tr>
          <SortHeader label="排名" sortKey="rank" sort={productSort} onSort={changeProductSort} />
          <SortHeader label="商品编号" sortKey="name" sort={productSort} onSort={changeProductSort} />
          <SortHeader label="商品子类" sortKey="subCategory" sort={productSort} onSort={changeProductSort} />
          <SortHeader label="销量" sortKey="quantity" sort={productSort} onSort={changeProductSort} />
          <SortHeader label="销售额" sortKey="revenueCents" sort={productSort} onSort={changeProductSort} />
          <SortHeader label="毛利" sortKey="grossProfitCents" sort={productSort} onSort={changeProductSort} />
          <SortHeader label="毛利率" sortKey="margin" sort={productSort} onSort={changeProductSort} />
        </tr></thead><tbody>
          {sortedProducts.map((product) => <tr key={product.name}><td><span className={`rank rank-${product.rank}`}>{product.rank}</span></td><td>{product.name}</td><td>{product.subCategory || "未填写"}</td><td>{formatInteger(product.quantity)}</td><td>{formatMoney(product.revenueCents, dataset.currency)}</td><td className={product.grossProfitCents < 0 ? "negative" : ""}>{formatMoney(product.grossProfitCents, dataset.currency)}</td><td>{formatPercent(product.margin)}</td></tr>)}
          {!products.length && <tr><td colSpan={7} className="empty-cell">没有可汇总的数据</td></tr>}
        </tbody></table></div>
      </div>

      <div className="card table-card">
        <div className="card-heading"><div><h2>商品子类汇总</h2></div></div>
        <GroupTable rows={subCategories} currency={dataset.currency} sortable />
      </div>

      <div className="card table-card segment-card">
        <div className="card-heading"><div><h2>客户类型汇总</h2></div></div>
        <GroupTable rows={segments} currency={dataset.currency} />
      </div>

      <div className="card findings-card">
        <div className="card-heading finding-heading"><div><h2>本月发现</h2></div><label className="threshold-control">低毛利阈值 <input type="number" min="0" max="100" step="1" value={threshold} onChange={(event) => onThresholdChange(event.target.value)} />%</label></div>
        <ul className="finding-list">{findings.map((finding, index) => <li key={`${finding}-${index}`}><span>{String(index + 1).padStart(2, "0")}</span><p>{finding}</p></li>)}</ul>
        {!findings.length && <p className="quiet">当前数据不足以生成 3 条不同的观察，请结合图表和汇总表查看。</p>}
      </div>

      <details className="card quality-card">
        <summary><span>数据质量与口径</span><span>{summaryIssues.errors} 项错误 · {summaryIssues.warnings} 项警告</span></summary>
        <p className="quality-note">导入成功的数据不会包含阻断错误。重复编号、重复明细、零金额/成本、负毛利均保留并提示核查。</p>
        {dataset.ignoredFields.length > 0 && <p className="quality-note">被忽略字段：{dataset.ignoredFields.join("、")}</p>}
        <IssueTable issues={dataset.issues} />
      </details>
    </>
  );
}

function ComparisonPanel({ current, previous, currency }: { current: ReturnType<typeof summarize>; previous: ReturnType<typeof summarize>; currency: string }) {
  const rows = [
    { label: "折后销售额", now: current.revenueCents, before: previous.revenueCents, money: true },
    { label: "销量", now: current.quantity, before: previous.quantity, money: false },
    { label: "毛利", now: current.grossProfitCents, before: previous.grossProfitCents, money: true },
    { label: "毛利率", now: current.margin, before: previous.margin, money: false, margin: true },
  ];
  return (
    <div className="comparison-table">
      <div className="comparison-row comparison-head"><span>指标</span><span>本月</span><span>上月</span><span>变化</span></div>
      {rows.map((row) => {
        if (row.now === null || row.before === null) return <div className="comparison-row" key={row.label}><span>{row.label}</span><span>{row.now === null ? "无法计算" : row.money ? formatMoney(row.now, currency) : formatPercent(row.now)}</span><span>{row.before === null ? "无法计算" : row.money ? formatMoney(row.before, currency) : formatPercent(row.before)}</span><span>毛利率分母为零</span></div>;
        const difference = row.now - row.before;
        const crossesProfitZero = row.label === "毛利" && row.before < 0 && row.now > 0;
        const zeroBase = row.before === 0;
        const unusableNegativeBase = row.label === "毛利" && row.before < 0;
        const rate = row.margin ? `${(difference * 100).toFixed(1)} 个百分点` : row.money ? formatMoney(difference, currency) : formatInteger(difference);
        const growth = row.margin || zeroBase || unusableNegativeBase ? "" : `（${difference >= 0 ? "+" : ""}${((difference / Math.abs(row.before)) * 100).toFixed(1)}%）`;
        const change = crossesProfitZero ? `扭亏，增加 ${formatMoney(difference, currency)}` : `${difference >= 0 ? "+" : ""}${rate}${growth}`;
        const currentValue = row.margin ? formatPercent(row.now) : row.money ? formatMoney(row.now, currency) : formatInteger(row.now);
        const previousValue = row.margin ? formatPercent(row.before) : row.money ? formatMoney(row.before, currency) : formatInteger(row.before);
        return <div className="comparison-row" key={row.label}><span>{row.label}</span><span>{currentValue}</span><span>{previousValue}</span><strong className={difference < 0 ? "negative" : ""}>{change}{zeroBase && !row.margin ? "（上月为零，不计算增长率）" : ""}{unusableNegativeBase && !crossesProfitZero ? "（上月为负，仅展示变化额）" : ""}</strong></div>;
      })}
    </div>
  );
}

export default App;
