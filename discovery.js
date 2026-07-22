#!/usr/bin/env node
/**
 * discovery.js — inspects Pipefy BEFORE building an n8n flow.
 * Shows a phase's field types/options, introspects mutations, and
 * downloads/parses a report (columns + sample).
 *
 * Usage:
 *   node discovery.js --env <path/.env> [--pipe ID] [--phase ID]
 *                     [--mutations a,b,c] [--report ID]
 *                     [--card ID] [--report-config ID --pipe ID] [--automations --pipe ID [--search term]]
 *
 * Examples:
 *   node discovery.js --env .env --pipe <PIPE_ID>
 *   node discovery.js --env .env --phase <PHASE_ID>
 *   node discovery.js --env .env --mutations updateFieldsValues,moveCardToPhase,updateCard
 *   node discovery.js --env .env --report <REPORT_ID> --pipe <PIPE_ID>
 *   node discovery.js --env .env --card <CARD_ID>            # a card's fields/phase/labels
 *   node discovery.js --env .env --report-config <REPORT_ID> --pipe <PIPE_ID>   # filter+columns without exporting
 *   node discovery.js --env .env --automations --pipe <PIPE_ID> --search invoice # native automations
 *   node discovery.js --env .env --labels --pipe <PIPE_ID>   # pipe labels (id+name)
 *   node discovery.js --env .env --dump --pipe <PIPE_ID>     # EVERYTHING in one query: form fields (options+description+internal_id) + ALL phases + labels
 *   node discovery.js --env .env --check-cond --pipe <PIPE_ID> [--fields a,b]   # GATE for conditionals: only allows a test pipe (PIPEFY_TEST_PIPES) and validates ids
 *
 * The .env must have PIPEFY_TOKEN (for --check-cond, optional PIPEFY_TEST_PIPES=<test ids>).
 */
const fs = require('fs');
const { execSync } = require('child_process');
// cross-platform synchronous wait (without relying on the shell's `sleep`)
function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function arg(name) { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : null; }

let ENV = {}; // parsed .env (to read PIPEFY_TEST_PIPES etc.)
function loadToken(envPath) {
  if (!envPath) throw new Error('--env <path/.env> is required');
  let b = fs.readFileSync(envPath);
  let t = (b[0] === 0xFF && b[1] === 0xFE) ? b.toString('utf16le') : b.toString('utf8');
  t = t.replace(/^﻿/, '');
  const e = {};
  t.split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m) e[m[1]] = m[2].replace(/^Bearer\s+/i, '').trim(); });
  if (!e.PIPEFY_TOKEN) throw new Error('PIPEFY_TOKEN not found in ' + envPath);
  ENV = e;
  return e.PIPEFY_TOKEN;
}

const TOKEN = loadToken(arg('env'));
function gql(query) {
  fs.writeFileSync('.disc.json', JSON.stringify({ query }));
  const out = execSync('curl -s -X POST https://api.pipefy.com/graphql -H "Authorization: Bearer ' + TOKEN + '" -H "Content-Type: application/json" --data-binary @.disc.json', { encoding: 'utf8', maxBuffer: 1e8 });
  fs.rmSync('.disc.json', { force: true });
  return JSON.parse(out);
}

// --- phase: field types/options ---
if (arg('phase')) {
  const r = gql('{ phase(id:' + arg('phase') + '){ name fields{ id label type options } } }');
  const p = r.data && r.data.phase;
  console.log('\n=== Phase ' + arg('phase') + (p ? ' — ' + p.name : '') + ' ===');
  (p ? p.fields : []).forEach(f => console.log('  ' + f.id + '  | ' + f.type + '  | opts=' + JSON.stringify(f.options) + '  | ' + f.label));
}

// --- pipe: start form + phase list (only when --pipe is the focus) ---
if (arg('pipe') && !arg('phase') && !arg('report') && !arg('card') && !arg('report-config') && !process.argv.includes('--automations') && !process.argv.includes('--labels') && !process.argv.includes('--dump') && !process.argv.includes('--check-cond')) {
  const r = gql('{ pipe(id:' + arg('pipe') + '){ name start_form_fields{ id label type required options } phases{ id name } } }');
  const p = r.data.pipe;
  console.log('\n=== Pipe ' + arg('pipe') + ' — ' + p.name + ' ===\nstart_form_fields:');
  p.start_form_fields.forEach(f => console.log('  ' + f.id + ' | ' + f.type + (f.required ? ' (required)' : '') + ' | ' + JSON.stringify(f.options) + ' | ' + f.label));
  console.log('phases:'); p.phases.forEach(ph => console.log('  ' + ph.id + '  ' + ph.name));
}

// --- mutations: input introspection ---
if (arg('mutations')) {
  const want = arg('mutations').split(',').map(s => s.trim());
  const m = gql('{ __type(name:"Mutation"){ fields{ name args{ name type{ kind name ofType{ kind name } } } } } }');
  for (const name of want) {
    const f = m.data.__type.fields.find(x => x.name === name);
    if (!f) { console.log('\n=== ' + name + ' -> DOES NOT EXIST in the schema ==='); continue; }
    const a = f.args[0]; const tn = a.type.name || (a.type.ofType && a.type.ofType.name);
    console.log('\n=== ' + name + '(' + a.name + ': ' + tn + ') ===');
    if (tn) {
      const t = gql('{ __type(name:"' + tn + '"){ inputFields{ name type{ kind name ofType{ kind name ofType{ kind name } } } } } }');
      (t.data.__type ? t.data.__type.inputFields : []).forEach(fld => {
        const req = fld.type.kind === 'NON_NULL' ? '!' : '';
        const base = fld.type.name || (fld.type.ofType && (fld.type.ofType.name || (fld.type.ofType.ofType && fld.type.ofType.ofType.name)));
        console.log('   ' + fld.name + ': ' + base + req);
      });
    }
  }
}

// --- report: export, download, and parse (columns + sample) ---
if (arg('report')) {
  const pipe = arg('pipe'); if (!pipe) throw new Error('--report also requires --pipe');
  const ex = gql('mutation { exportPipeReport(input:{ pipeId:' + pipe + ', pipeReportId:' + arg('report') + ' }){ pipeReportExport{ id } } }');
  if (ex.errors) { console.log('export ERROR:', JSON.stringify(ex.errors).slice(0, 300)); process.exit(1); }
  const id = ex.data.exportPipeReport.pipeReportExport.id; let url = null;
  for (let i = 0; i < 15; i++) { const r = gql('{ pipeReportExport(id:' + id + '){ fileURL finishedAt } }'); const e = r.data.pipeReportExport; if (e && e.finishedAt && e.fileURL) { url = e.fileURL; break; } sleep(4000); }
  if (!url) { console.log('report did not finish'); process.exit(1); }
  let ok = false; for (let i = 0; i < 4; i++) { execSync('curl -s "' + url + '" -o .disc.xlsx'); const h = fs.readFileSync('.disc.xlsx').slice(0, 2); if (h[0] === 0x50 && h[1] === 0x4b) { ok = true; break; } sleep(3000); }
  if (!ok) { console.log('invalid download'); process.exit(1); }
  fs.rmSync('.disc_rx', { recursive: true, force: true }); fs.mkdirSync('.disc_rx'); execSync('unzip -o -q .disc.xlsx -d .disc_rx');
  const sheet = fs.readFileSync('.disc_rx/xl/worksheets/sheet1.xml', 'utf8');
  const rows = [...sheet.matchAll(/<row r="\d+"[^>]*>([\s\S]*?)<\/row>/g)];
  const cells = xml => { const o = {}; [...xml.matchAll(/<c r="([A-Z]+)\d+"[^>]*>([\s\S]*?)<\/c>/g)].forEach(c => { const t = (c[2].match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1]; const v = (c[2].match(/<v>([\s\S]*?)<\/v>/) || [])[1]; o[c[1]] = t !== undefined ? t : (v !== undefined ? v : ''); }); return o; };
  console.log('\n=== Report ' + arg('report') + ' ===');
  console.log('columns:', JSON.stringify(cells(rows[0][1])));
  console.log('data rows:', rows.length - 1);
  for (let i = 1; i < Math.min(rows.length, 4); i++) console.log('  sample', i, JSON.stringify(cells(rows[i][1])));
  fs.rmSync('.disc_rx', { recursive: true, force: true }); fs.rmSync('.disc.xlsx', { force: true });
}

// --- card: FILLED fields + phase + labels (e.g. --card <CARD_ID>) ---
if (arg('card')) {
  const r = gql('{ card(id:' + arg('card') + '){ id title current_phase{ id name } labels{ id name } assignees{ name email } fields{ field{ id } value filled_at } } }');
  const c = r.data && r.data.card;
  if (!c) { console.log('card not found:', JSON.stringify(r.errors || r).slice(0, 300)); }
  else {
    console.log('\n=== Card ' + c.id + ' — ' + c.title + ' ===');
    console.log('phase:', c.current_phase.id, c.current_phase.name);
    console.log('labels:', c.labels.map(l => l.id + ':' + l.name).join(', ') || '(none)');
    console.log('assignees:', (c.assignees || []).map(a => a.name + (a.email ? ' <' + a.email + '>' : '')).join(', ') || '(none)');
    console.log('filled fields (empty ones are omitted by the API):');
    c.fields.forEach(f => console.log('  ' + f.field.id + ' = ' + JSON.stringify(f.value) + (f.filled_at ? '  (filled_at: ' + f.filled_at + ')' : '')));
  }
}

// --- report-config: a report's filter + columns, WITHOUT exporting (--report-config <id> --pipe <id>) ---
if (arg('report-config')) {
  const pipe = arg('pipe'); if (!pipe) throw new Error('--report-config also requires --pipe');
  const r = gql('{ pipe(id:' + pipe + '){ reports{ id name filter fields } } }');
  const rep = (r.data.pipe.reports || []).find(x => String(x.id) === String(arg('report-config')));
  if (!rep) { console.log('report not found in the pipe'); }
  else {
    console.log('\n=== Report ' + rep.id + ' — ' + rep.name + ' ===');
    console.log('fields (columns):', JSON.stringify(rep.fields));
    console.log('filter (Json):', rep.filter);
  }
}

// --- labels: list the pipe's labels (--labels --pipe <id>) ---
if (process.argv.includes('--labels')) {
  const pipe = arg('pipe'); if (!pipe) throw new Error('--labels also requires --pipe');
  const r = gql('{ pipe(id:' + pipe + '){ labels{ id name } } }');
  const labels = (r.data && r.data.pipe && r.data.pipe.labels) || [];
  console.log('\n=== Labels pipe ' + pipe + ' — ' + labels.length + ' ===');
  labels.forEach(l => console.log('  ' + l.id + '  ' + l.name));
}

// --- automations: list the pipe's automations (--automations --pipe <id> [--search term]) ---
if (process.argv.includes('--automations')) {
  const pipe = arg('pipe'); if (!pipe) throw new Error('--automations also requires --pipe');
  const o = gql('{ pipe(id:' + pipe + '){ organizationId } }');
  const org = o.data.pipe.organizationId;
  const r = gql('{ automations(organizationId:' + org + ', repoId:' + pipe + ', first:100){ edges{ node{ id name active event_id action_id } } } }');
  if (r.errors) { console.log('ERROR:', JSON.stringify(r.errors).slice(0, 300)); }
  else {
    let nodes = (r.data.automations.edges || []).map(e => e.node);
    const s = arg('search'); if (s) nodes = nodes.filter(a => new RegExp(s, 'i').test(a.name));
    console.log('\n=== Automations pipe ' + pipe + ' (org ' + org + ') — ' + nodes.length + (s ? ' (filter: ' + s + ')' : '') + ' ===');
    nodes.forEach(a => console.log('  ' + a.id + ' | ' + (a.active ? 'ON ' : 'OFF') + ' | ' + a.event_id + ' -> ' + a.action_id + ' | ' + a.name));
    console.log('(detail one: query automation(id){ action_params{ field_map{ fieldId value } } event_params{ inPhaseId } })');
  }
}

// --- check-cond: VALIDATION GATE for conditionals (createFieldCondition) ---
// Only returns "GO" if (a) the pipe is in the test allowlist (PIPEFY_TEST_PIPES) and
// (b) the given field ids (--fields) actually exist. Root cause of the bugs:
// a bulk conditional on the production parent with a nonexistent field id (see GOTCHAS).
if (process.argv.includes('--check-cond')) {
  const pipe = arg('pipe'); if (!pipe) throw new Error('--check-cond also requires --pipe');
  const allow = (ENV.PIPEFY_TEST_PIPES || '').split(',').map(s => s.trim()).filter(Boolean);
  console.log('\n=== Conditional check — pipe ' + pipe + ' ===');
  if (!allow.length) {
    console.log('⛔ BLOCKED: no authorized test pipe. Set PIPEFY_TEST_PIPES in .env (e.g. PIPEFY_TEST_PIPES=123456789).');
    process.exit(1);
  }
  if (!allow.includes(String(pipe))) {
    console.log('⛔ BLOCKED: pipe ' + pipe + ' is NOT in the test allowlist (' + allow.join(', ') + ').');
    console.log('   Conditionals (createFieldCondition) only in an authorized TEST pipe — never on the production parent (see GOTCHAS/CLAUDE.md).');
    process.exit(1);
  }
  console.log('✅ environment: pipe ' + pipe + ' is in the test allowlist.');
  const fsel = 'id internal_id label type';
  const r = gql('{ pipe(id:' + pipe + '){ start_form_fields{ ' + fsel + ' } phases{ id name fields{ ' + fsel + ' } } } }');
  const p = r.data && r.data.pipe;
  if (!p) { console.log('error reading pipe:', JSON.stringify(r.errors || r).slice(0, 200)); process.exit(1); }
  const valid = new Set();
  (p.start_form_fields || []).forEach(f => valid.add(f.id));
  (p.phases || []).forEach(ph => (ph.fields || []).forEach(f => valid.add(f.id)));
  const want = (arg('fields') || '').split(',').map(s => s.trim()).filter(Boolean);
  let go = true;
  if (want.length) {
    console.log('\nfield id validation (--fields):');
    want.forEach(id => { const ok = valid.has(id); if (!ok) go = false; console.log('  ' + (ok ? '✅' : '❌ NONEXISTENT') + '  ' + id); });
  } else {
    console.log('\n(tip: pass --fields id1,id2 to validate the ids the conditional will use)');
  }
  console.log('\nREAL fields of the pipe (use these ids — do not invent):');
  console.log('  [form] ' + (p.start_form_fields || []).map(f => f.id).join(', '));
  (p.phases || []).forEach(ph => { if (ph.fields && ph.fields.length) console.log('  [' + ph.name + '] ' + ph.fields.map(f => f.id).join(', ')); });
  console.log('\n' + (go ? '✅ GO — test environment + ids ok. Create ONE conditional at a time and validate it on the pipe.' : '⛔ NO-GO — fix the nonexistent ids before creating.'));
  if (!go) process.exit(1);
}

// --- dump: EVERYTHING about the pipe in one query (fields w/ options+description+internal_id, form + all phases, labels) ---
if (process.argv.includes('--dump')) {
  const pipe = arg('pipe'); if (!pipe) throw new Error('--dump also requires --pipe');
  const fieldSel = 'label id internal_id type required options description';
  const r = gql('{ pipe(id:' + pipe + '){ id name startFormPhaseId start_form_fields{ ' + fieldSel + ' } labels{ name id } phases{ name id fields{ ' + fieldSel + ' } } } }');
  const p = r.data && r.data.pipe;
  if (!p) { console.log('pipe not found:', JSON.stringify(r.errors || r).slice(0, 300)); }
  else {
    const fmt = f => '    ' + f.id + '  | ' + f.type + (f.required ? ' (req.)' : '') + ' | internal_id=' + f.internal_id +
      ' | opts=' + JSON.stringify(f.options) + ' | ' + f.label + (f.description ? '  // ' + String(f.description).replace(/\s+/g, ' ').slice(0, 80) : '');
    console.log('\n=== DUMP pipe ' + p.id + ' — ' + p.name + ' (startFormPhaseId: ' + p.startFormPhaseId + ') ===');
    console.log('\n  start_form_fields:');
    (p.start_form_fields || []).forEach(f => console.log(fmt(f)));
    console.log('\n  labels:');
    (p.labels || []).forEach(l => console.log('    ' + l.id + '  ' + l.name));
    console.log('\n  phases (' + (p.phases || []).length + '):');
    (p.phases || []).forEach(ph => {
      console.log('  • ' + ph.id + '  ' + ph.name + (ph.fields && ph.fields.length ? '' : '  (no own fields)'));
      (ph.fields || []).forEach(f => console.log(fmt(f)));
    });
  }
}
