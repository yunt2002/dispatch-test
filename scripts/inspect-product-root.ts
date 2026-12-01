import ExcelJS from "exceljs";

const PATH = "C:/Users/sesok/Desktop/당사 제품 출고 기준.xlsx";

function cellText(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v == null) return "";
  if (typeof v === "object" && v !== null && "text" in v) return String((v as { text: string }).text);
  if (typeof v === "object" && v !== null && "result" in v)
    return String((v as { result: unknown }).result ?? "");
  if (typeof v === "object" && v !== null && "richText" in v) {
    return ((v as { richText: { text: string }[] }).richText ?? []).map((r) => r.text).join("");
  }
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

async function dumpSheet(name: string, maxRows = 200, maxCols = 20) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(PATH);
  const sheet = wb.getWorksheet(name);
  if (!sheet) {
    console.log("missing", name, "have", wb.worksheets.map((s) => s.name));
    return;
  }
  console.log(`\n==== ${name} dim=${sheet.dimensions} rows=${sheet.rowCount} cols=${sheet.columnCount}`);
  const rows = Math.min(sheet.rowCount || maxRows, maxRows);
  const cols = Math.min(Math.max(sheet.columnCount || 0, maxCols), maxCols);
  for (let r = 1; r <= rows; r++) {
    const row = sheet.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= cols; c++) {
      const t = cellText(row.getCell(c)).replace(/\s+/g, " ").trim();
      if (t) cells.push(`${c}:${t.slice(0, 80)}`);
    }
    if (cells.length) console.log(`R${r}`, cells.join(" | "));
  }
}

async function main() {
  await dumpSheet("제품 정리", 250, 18);
  await dumpSheet("납품 root", 250, 18);
}

main();
