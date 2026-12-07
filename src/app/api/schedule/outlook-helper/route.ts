import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildZipStore } from "@/lib/zip-store";
import { windowsBatchBytes } from "@/lib/outlook-helper-assets";

export const runtime = "nodejs";

export function GET() {
  const root = join(process.cwd(), "tools", "outlook-period-mail");
  const files = ["도우미설치.bat", "desktop_helper.py", "Open-OutlookDraft.ps1", "Install-Helper.ps1"];
  const zip = buildZipStore(files.map((name) => ({
    name,
    data: name.endsWith(".bat")
      ? windowsBatchBytes(readFileSync(join(root, name), "utf8"))
      : readFileSync(join(root, name)),
  })));
  return new Response(Buffer.from(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="dispatch-outlook-helper-setup.zip"',
      "Cache-Control": "no-store",
    },
  });
}
