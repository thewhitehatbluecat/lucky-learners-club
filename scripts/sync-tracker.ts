import fs from "node:fs";
import path from "node:path";

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

const rootDir = process.cwd();
const csvPath = path.join(rootDir, "FEATURE_TRACKER.csv");
const htmlPath = path.join(rootDir, "FEATURE_TRACKER.html");

const csvLines = fs
  .readFileSync(csvPath, "utf8")
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter(Boolean);

const rows = csvLines.slice(1).map((line) => {
  const [id, milestone, category, feature, description, status, ac, notes] = parseCsvLine(line);
  return {
    id: id || "",
    milestone: milestone || "",
    category: category || "",
    feature: feature || "",
    description: description || "",
    status: status || "Completed",
    ac: ac || "N/A",
    notes: notes || "",
  };
});

let html = fs.readFileSync(htmlPath, "utf8");

if (!html.includes('<option value="M4">')) {
  html = html.replace(
    '<option value="M3">M3 — Useful Workflows</option>',
    '<option value="M3">M3 — Useful Workflows</option>\n      <option value="M4">M4 — Extended Studio & Integrations</option>'
  );
}

// Bump storage key so browsers load the newly synced canonical rows
html = html.replace(
  /const STORAGE_KEY = "lifelonglearner_feature_tracker_v\d+";/,
  'const STORAGE_KEY = "lifelonglearner_feature_tracker_v2";'
);

const dataLines = rows.map(
  (r) =>
    `      { id: ${JSON.stringify(r.id)}, milestone: ${JSON.stringify(r.milestone)}, category: ${JSON.stringify(
      r.category
    )}, feature: ${JSON.stringify(r.feature)}, description: ${JSON.stringify(
      r.description
    )}, status: ${JSON.stringify(r.status)}, ac: ${JSON.stringify(r.ac)}, notes: ${JSON.stringify(r.notes)} }`
);

const newScriptBlock = `<script id="initialDataScript">\n    const INITIAL_DATA = [\n${dataLines.join(
  ",\n"
)}\n    ];\n  </script>`;

html = html.replace(/<script id="initialDataScript">[\s\S]*?<\/script>/, newScriptBlock);

fs.writeFileSync(htmlPath, html, "utf8");
console.log(`Synced ${rows.length} features from FEATURE_TRACKER.csv into FEATURE_TRACKER.html.`);
