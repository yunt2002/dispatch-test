import ExcelJS from "exceljs";

const PATH =
  "C:/Users/sesok/Desktop/납품예상 일정표 및 납품관리(개정안) 20261016 (1).xlsx";

function cellText(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v == null) return "";
  if (typeof v === "object" && v !== null && "text" in v) return String((v as { text: string }).text);
  if (typeof v === "object" && v !== null && "result" in v) return String((v as { result: unknown }).result ?? "");
  if (typeof v === "object" && v !== null && "richText" in v) {
    return ((v as { richText: { text: string }[] }).richText ?? []).map((r) => r.text).join("");
  }
  return String(v);
}

async function dumpSheet(wb: ExcelJS.Workbook, name: string, maxRows = 80, maxCols = 20) {
  const sheet = wb.getWorksheet(name);
  if (!sheet) {
    console.log(`\n[missing] ${name}`);
    return;
  }
  console.log(`\n==== ${name} rows=${sheet.rowCount} cols=${sheet.columnCount}`);
  const rows = Math.min(sheet.rowCount, maxRows);
  const cols = Math.min(sheet.columnCount || maxCols, maxCols);
  for (let r = 1; r <= rows; r++) {
    const row = sheet.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= cols; c++) {
      const t = cellText(row.getCell(c)).trim();
      if (t) cells.push(`${c}:${t.slice(0, 60)}`);
    }
    if (cells.length) console.log(`R${r}`, cells.join(" | "));
  }
}

async function main() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(PATH);
  console.log(
    "sheets:",
    wb.worksheets.map((s) => `${s.name}(${s.rowCount}x${s.columnCount})`),
  );
  await dumpSheet(wb, "제품정리", 120, 15);
  // name variants
  for (const name of wb.worksheets.map((s) => s.name)) {
    if (/root|루트|route|경로|제품/i.test(name) && name !== "제품정리") {
      await dumpSheet(wb, name, 150, 15);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
