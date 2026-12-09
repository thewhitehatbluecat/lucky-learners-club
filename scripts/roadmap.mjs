import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const STATUSES = ['Planned', 'In progress', 'Partial', 'In review', 'Blocked', 'Complete', 'Deferred'];
export const CHECKS = ['implementation', 'acceptanceTests', 'regressionTests', 'build', 'uiReview', 'dataAndIsolation'];
const nonempty = (v) => typeof v === 'string' && v.trim().length > 0;
export function validate(data) {
  if (data.schemaVersion !== 1 || !Array.isArray(data.features)) throw new Error('Expected schemaVersion 1 and features array.');
  const ids = new Set();
  for (const f of data.features) {
    if (!/^R\d{2}$/.test(f.id) || ids.has(f.id)) throw new Error(`Invalid or duplicate ID: ${f.id}`);
    ids.add(f.id);
    if (!nonempty(f.title) || !STATUSES.includes(f.status)) throw new Error(`${f.id}: invalid title/status.`);
    if (typeof f.owner !== 'string' || typeof f.nextAction !== 'string') throw new Error(`${f.id}: owner and nextAction must be strings.`);
    for (const name of ['blockers', 'remainingWork', 'evidence']) {
      if (!Array.isArray(f[name]) || f[name].some((v) => !nonempty(v))) throw new Error(`${f.id}: ${name} must contain nonempty strings.`);
    }
    if (!Array.isArray(f.slices) || !Array.isArray(f.history)) throw new Error(`${f.id}: slices/history must be arrays.`);
    const sliceIds = new Set();
    for (const slice of f.slices) {
      if (!nonempty(slice.id) || sliceIds.has(slice.id) || !nonempty(slice.title) || !STATUSES.includes(slice.status) || !Array.isArray(slice.evidence) || slice.evidence.some((v) => !nonempty(v))) throw new Error(`${f.id}: invalid/duplicate slice.`);
      sliceIds.add(slice.id);
      if (slice.status === 'Complete' && !slice.evidence.length) throw new Error(`${f.id}: completed slice needs evidence.`);
    }
    for (const key of CHECKS) {
      const c = f.checks?.[key];
      if (!c || !['Pending', 'Pass', 'Not applicable'].includes(c.result) || typeof c.details !== 'string') throw new Error(`${f.id}: invalid check ${key}.`);
      if (c.result !== 'Pending' && !nonempty(c.details)) throw new Error(`${f.id}: ${key} needs evidence or an explanation.`);
    }
    if (f.status === 'Planned' && f.slices.some((s) => s.status !== 'Planned')) throw new Error(`${f.id}: started slices require a feature status beyond Planned.`);
    if (f.status === 'Blocked' && !f.blockers.length) throw new Error(`${f.id}: blocked status needs a blocker.`);
    if (!['Planned', 'Complete'].includes(f.status) && !nonempty(f.nextAction)) throw new Error(`${f.id}: unfinished work needs a next action.`);
    if (f.status === 'Complete') {
      if (!f.evidence.length || f.remainingWork.length || f.blockers.length || !f.completedAt) throw new Error(`${f.id}: complete requires evidence, completion date, and no remaining work/blockers.`);
      if (CHECKS.some((key) => f.checks[key].result === 'Pending')) throw new Error(`${f.id}: all completion checks must be resolved.`);
      if (f.checks.implementation.result !== 'Pass' || f.checks.acceptanceTests.result !== 'Pass') throw new Error(`${f.id}: implementation and acceptance tests must pass.`);
      if (f.slices.some((s) => s.status !== 'Complete')) throw new Error(`${f.id}: unfinished slices prevent completion.`);
    } else if (f.completedAt !== null) throw new Error(`${f.id}: unfinished feature cannot have completedAt.`);
  }
  return data;
}

export function applyUpdate(data, id, patch, now = new Date().toISOString()) {
  const next = structuredClone(data);
  const f = next.features.find((row) => row.id === id);
  if (!f) throw new Error(`Unknown feature ${id}.`);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !nonempty(patch.note)) throw new Error('Patch needs a nonempty note explaining the update.');
  const allowed = ['status', 'owner', 'nextAction', 'blockers', 'remainingWork', 'evidence', 'slices', 'checks', 'note'];
  for (const key of Object.keys(patch)) if (!allowed.includes(key)) throw new Error(`Unsupported patch field: ${key}`);
  const before = structuredClone(f);
  for (const key of allowed.filter((k) => k !== 'note')) if (key in patch) f[key] = key === 'checks' ? { ...f.checks, ...patch.checks } : patch[key];
  f.updatedAt = now;
  f.completedAt = f.status === 'Complete' ? before.completedAt || now : null;
  f.history.push({ at: now, note: patch.note, from: before.status, to: f.status, previous: { ...before, history: undefined } });
  validate(next);
  return next;
}

const cell = (value) => String(value).replaceAll('|', '\\|').replaceAll('\n', '<br>');
export function renderStatus(data) {
  const count = (status) => data.features.filter((f) => f.status === status).length;
  let md = '# Feature roadmap status\n\nGenerated from [ROADMAP_STATUS.json](ROADMAP_STATUS.json). Do not edit this report directly. Use the [management guide](ROADMAP_MANAGEMENT.md) to update it.\n\n';
  md += `**${count('Complete')} of ${data.features.length} features complete.** Partial slices do not count as completed features. Status is recorded by the implementing agent/user; evidence must be reviewed, not assumed verified by this script.\n\n`;
  md += STATUSES.map((s) => `${s}: **${count(s)}**`).join(' · ') + '\n\n';
  md += '| ID | Feature | Status | Owner | Completed slices | Next action | Updated |\n|---|---|---|---|---|---|---|\n';
  for (const f of data.features) md += `| ${f.id} | ${cell(f.title)} | **${f.status}** | ${cell(f.owner || 'Unassigned')} | ${f.slices.length ? `${f.slices.filter((s) => s.status === 'Complete').length}/${f.slices.length}` : 'Not defined'} | ${cell(f.nextAction || '—')} | ${f.updatedAt || 'Not started'} |\n`;
  md += '\n## Feature records\n\n';
  for (const f of data.features) {
    md += `<a id="${f.id.toLowerCase()}"></a>\n\n### ${f.id} — ${f.title}\n\n**Status:** ${f.status} · **Owner:** ${f.owner || 'Unassigned'} · **Updated:** ${f.updatedAt || 'Not started'}\n\n`;
    md += `**Next action:** ${f.nextAction || 'None recorded.'}\n\n`;
    for (const [key, label] of [['remainingWork','Remaining work'],['blockers','Blockers'],['evidence','Evidence']]) md += `**${label}:**\n\n${f[key].length ? f[key].map((v) => `- ${v}`).join('\n') : '- None recorded.'}\n\n`;
    md += '**Completion checks:**\n\n' + CHECKS.map((key) => `- ${key}: ${f.checks[key].result}${f.checks[key].details ? ` — ${f.checks[key].details}` : ''}`).join('\n') + '\n\n';
    if (f.slices.length) md += '**Slices:**\n\n' + f.slices.map((s) => `- ${s.id} — ${s.title}: **${s.status}**${s.evidence.length ? `; ${s.evidence.join('; ')}` : ''}`).join('\n') + '\n\n';
    if (f.history.length) md += '**Update history:**\n\n' + f.history.map((h) => `- ${h.at}: ${h.from} → ${h.to}. ${h.note}`).join('\n') + '\n\n';
  }
  return md;
}
export function renderRoadmap(text, data) {
  const found = [...text.matchAll(/^### (R\d{2}) — (.+)$/gm)];
  if (found.length !== data.features.length) throw new Error('Roadmap and status feature counts differ.');
  for (const match of found) {
    const f = data.features.find((row) => row.id === match[1]);
    if (!f || f.title !== match[2]) throw new Error(`Roadmap title/ID mismatch: ${match[1]}`);
  }
  text = text.replace(/^\| ID \| Feature \| Priority \/ size \| Dependencies \|(?: Status \|)?$/m, '| ID | Feature | Priority / size | Dependencies | Status |');
  text = text.replace(/(\| ID \| Feature \| Priority \/ size \| Dependencies \| Status \|\n)\|(?:---\|){4,5}/, '$1|---|---|---|---|---|');
  for (const f of data.features) {
    const pattern = new RegExp(`^(\\| ${f.id} \\| [^\\n]+)$`, 'm');
    text = text.replace(pattern, (row) => row.split('|').slice(0, 5).join('|') + `| ${f.status} |`);
    const heading = new RegExp(`(^### ${f.id} — [^\\n]+\\n)(?:\\n\\*\\*Tracked status:\\*\\*[^\\n]+\\n)?`, 'm');
    text = text.replace(heading, `$1\n**Tracked status:** ${f.status}. [Progress, evidence, and remaining work](ROADMAP_STATUS.md#${f.id.toLowerCase()}).\n`);
  }
  return text;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const canonical = path.join(root, 'docs/ROADMAP_STATUS.json');
  const roadmap = path.join(root, 'docs/FEATURE_ROADMAP.md');
  const report = path.join(root, 'docs/ROADMAP_STATUS.md');
  const [command = 'status', id, flag, patchPath] = process.argv.slice(2);
  let data = validate(JSON.parse(fs.readFileSync(canonical, 'utf8')));
  if (!['status', 'check', 'sync', 'update'].includes(command)) throw new Error('Use status, check, sync, or update Rxx --patch path.json');
  if (command === 'update') {
    if (flag !== '--patch' || !patchPath) throw new Error('Usage: npm run roadmap:update -- R01 --patch /path/update.json');
    data = applyUpdate(data, id, JSON.parse(fs.readFileSync(patchPath, 'utf8')));
  }
  const outputs = [[report, renderStatus(data)], [roadmap, renderRoadmap(fs.readFileSync(roadmap, 'utf8'), data)]];
  if (command === 'check') {
    for (const [file, content] of outputs) if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content) throw new Error(`Out of sync: ${path.relative(root,file)}. Run npm run roadmap:sync.`);
    console.log(`Validated ${data.features.length} features and synchronized reports.`);
  } else if (command === 'sync' || command === 'update') {
    // Validate/render everything before touching canonical data; each replacement is atomic.
    const writes = command === 'update' ? [[canonical, JSON.stringify(data, null, 2) + '\n'], ...outputs] : outputs;
    for (const [file, content] of writes) { fs.writeFileSync(file + '.tmp', content); fs.renameSync(file + '.tmp', file); }
    console.log(`${command === 'update' ? `Updated ${id}; ` : ''}synchronized roadmap and status report.`);
  } else {
    for (const s of STATUSES) console.log(`${s}: ${data.features.filter((f) => f.status === s).length}`);
    if (id) { const f = data.features.find((row) => row.id === id); if (!f) throw new Error(`Unknown feature ${id}`); console.log(JSON.stringify(f, null, 2)); }
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
