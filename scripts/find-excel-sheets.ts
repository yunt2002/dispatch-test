import ExcelJS from "exceljs";
import fs from "node:fs";
import path from "node:path";

const roots = [
  "C:/Users/sesok/Desktop",
  "C:/Users/sesok/Desktop/프로젝트/Dispatch System",
  "C:/Users/sesok/Desktop/전후파일",
];

async function sheetNames(file: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  return wb.worksheets.map((s) => s.name);
}

function walk(dir: string, out: string[] = [], depth = 0): string[] {
  if (depth > 4) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      walk(full, out, depth + 1);
    } else if (/\.xlsx$/i.test(e.name) && /납품|제품|root|루트/i.test(e.name)) {
      out.push(full);
    } else if (/\.xlsx$/i.test(e.name) && /20261016|개정안/i.test(e.name)) {
      out.push(full);
    }
  }
  return out;
}

async function main() {
  const files = [...new Set(roots.flatMap((r) => walk(r)))];
  console.log("candidate files", files.length);
  for (const file of files) {
    try {
      const names = await sheetNames(file);
      const hit = names.some((n) => /제품정리|납품\s*root|납품\s*루트|root/i.test(n));
      console.log(hit ? "HIT" : "---", path.basename(file));
      console.log("   ", names.join(" | "));
      console.log("   ", file);
    } catch (e) {
      console.log("ERR", file, e instanceof Error ? e.message : e);
    }
  }
}

main();
