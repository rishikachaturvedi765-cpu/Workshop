import fs from "node:fs";
import path from "node:path";
import { TRUSTED_SOURCES } from "../config/sources";
import { fetchTinyFishUrls } from "../lib/tinyfish";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

async function main() {
  loadEnvLocal();

  if (!process.env.TINYFISH_API_KEY) {
    console.error(
      "Missing TINYFISH_API_KEY. Add it to .env.local or your environment before running test:sources."
    );
    process.exit(1);
  }

  console.log(
    `Fetching all ${TRUSTED_SOURCES.length} trusted source URLs via TinyFish Fetch...\n`
  );

  const urls = TRUSTED_SOURCES.map((s) => s.url);
  const results = await fetchTinyFishUrls(urls, {
    useCache: false,
    purpose: "Check listing page availability and text extraction quality",
  });

  const rows = TRUSTED_SOURCES.map((source) => {
    const page = results.get(source.url);
    const status = page?.status ?? "failed";
    const chars = page?.text.length ?? 0;
    const preview = (page?.text ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);

    return {
      Name: source.name,
      Category: source.category,
      jsHeavy: source.jsHeavy ? "yes" : "no",
      Status: status,
      Characters: chars,
      Preview: preview || "(empty)",
    };
  });

  console.table(rows);

  const okCount = rows.filter((r) => r.Status === "ok").length;
  const thinCount = rows.filter((r) => r.Status === "thin").length;
  const failedCount = rows.filter((r) => r.Status === "failed").length;
  console.log(
    `\nSummary: ${okCount} ok (>=500 chars), ${thinCount} thin (<500 chars), ${failedCount} failed.`
  );
}

main().catch((err) => {
  console.error("test:sources failed:", err);
  process.exit(1);
});
