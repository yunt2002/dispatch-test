import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";

async function main() {
  const path = "C:/Users/sesok/Desktop/영업/납품예상 일정표 및 납품관리(개정안) 20261126.xlsx";
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await readFile(path));
  console.log(
    "sheets",
    wb.worksheets.map((s) => ({ name: s.name, rows: s.rowCount, cols: s.columnCount })),
  );

  for (const sheet of wb.worksheets.slice(0, 4)) {
    console.log("\n===", sheet.name, "===");
    for (let r = 1; r <= Math.min(8, sheet.rowCount); r++) {
      const row = sheet.getRow(r);
      const cells: string[] = [];
      for (let c = 1; c <= Math.min(20, sheet.columnCount || 20); c++) {
        const v = row.getCell(c).value;
        let t = "";
        if (v == null) t = "";
        else if (v instanceof Date) t = `D:${v.toISOString().slice(0, 10)}`;
        else if (typeof v === "object" && v && "text" in v) t = String((v as { text?: string }).text ?? "");
        else if (typeof v === "object" && v && "richText" in v) {
          t = (v as ExcelJS.CellRichTextValue).richText.map((p) => p.text).join("");
        } else if (typeof v === "object" && v && "result" in v) t = String((v as { result?: unknown }).result ?? "");
        else t = String(v);
        t = t.replace(/\s+/g, " ").trim().slice(0, 40);
        if (t) cells.push(`${c}:${t}`);
      }
      if (cells.length) console.log(`R${r}`, cells.join(" | "));
    }
    const widths = [];
    for (let c = 1; c <= Math.min(17, sheet.columnCount || 17); c++) {
      widths.push(sheet.getColumn(c).width ?? null);
    }
    console.log("widths", widths);
  }
}

main();
