#!/usr/bin/env node
/**
 * n8n.js — inspects the n8n side (public API). Sibling of discovery.js (Pipefy).
 *
 * Usage:
 *   node n8n.js --env <path/.env> --creds                      # credentials in use (type|name => id)
 *   node n8n.js --env <path/.env> --workflows [--project ID]   # list workflows (filter by project)
 *   node n8n.js --env <path/.env> --exec <WF_ID> [--limit 3]   # inspect the last execution, node by node
 *   node n8n.js --env <path/.env> --get <WF_ID>                # workflow structure (nodes + types)
 *   node n8n.js --env <path/.env> --lint <WF_ID>               # flag sequential updateCardField (candidates for 1 updateFieldsValues)
 *   node n8n.js --env <path/.env> --snapshot <WF_ID> --node "<name>" [--raw] > file.js   # export a Code node's jsCode to version it (reference snapshot)
 *
 * The .env must have N8N_BASE_URL and N8N_API_KEY.
 * Tip: --creds gives the credential IDs to paste into a scaffold (REPLACE_PIPE_CRED_ID etc.).
 */
const fs = require('fs');
const { execSync } = require('child_process');

function arg(name, def) { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : def; }

function loadEnv(p) {
  if (!p) throw new Error('--env <path/.env> is required');
  let b = fs.readFileSync(p);
  let t = (b[0] === 0xFF && b[1] === 0xFE) ? b.toString('utf16le') : b.toString('utf8');
  t = t.replace(/^﻿/, '');
  const e = {};
  t.split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m) e[m[1]] = m[2].trim(); });
  return e;
}

const env = loadEnv(arg('env'));
const BASE = (env.N8N_BASE_URL || '').replace(/\/$/, '');
const KEY = env.N8N_API_KEY;
if (!BASE || !KEY) throw new Error('N8N_BASE_URL and N8N_API_KEY are required in .env');

function api(path) {
  const out = execSync('curl -s -H "X-N8N-API-KEY: ' + KEY + '" "' + BASE + '/api/v1/' + path + '"', { encoding: 'utf8', maxBuffer: 1e9 });
  return JSON.parse(out);
}

// --- credentials used across all workflows (type|name => id) ---
if (process.argv.includes('--creds')) {
  const j = api('workflows?limit=250');
  if (!j.data) { console.log('resp:', JSON.stringify(j).slice(0, 400)); }
  else {
    const creds = {};
    for (const wf of j.data) for (const n of (wf.nodes || [])) {
      if (n.credentials) for (const t in n.credentials) { const c = n.credentials[t]; creds[t + '|' + c.name] = c.id; }
    }
    console.log('\n=== Credentials in use (' + j.data.length + ' workflows) — type|name => id ===');
    Object.keys(creds).sort().forEach(k => console.log('  ' + k + '  =>  ' + creds[k]));
  }
}

// --- list workflows (optional: --project ID) ---
if (process.argv.includes('--workflows')) {
  const proj = arg('project');
  const j = api('workflows?limit=250' + (proj ? '&projectId=' + proj : ''));
  if (!j.data) { console.log('resp:', JSON.stringify(j).slice(0, 400)); }
  else {
    console.log('\n=== Workflows' + (proj ? ' (project ' + proj + ')' : '') + ' — ' + j.data.length + ' ===');
    j.data.forEach(w => console.log('  ' + w.id + '  | ' + (w.active ? 'ON ' : 'off') + ' | ' + w.name));
  }
}

// --- inspect the last execution, node by node ---
if (arg('exec')) {
  const wf = arg('exec'), limit = arg('limit', '3');
  const list = api('executions?workflowId=' + wf + '&limit=' + limit + '&includeData=true');
  if (!list.data || !list.data.length) { console.log('no executions for workflow', wf); }
  else {
    console.log('\n=== Recent executions ===');
    list.data.forEach(e => console.log('  ' + e.id + ' | ' + e.status + ' | ' + e.mode + ' | ' + e.startedAt));
    const ex = list.data[0];
    const rd = (ex.data && ex.data.resultData && ex.data.resultData.runData) || {};
    console.log('\n=== Latest: exec ' + ex.id + ' | ' + ex.status + ' | ' + ex.mode + ' ===');
    if (ex.data && ex.data.resultData && ex.data.resultData.error) {
      const er = ex.data.resultData.error;
      console.log('GENERAL ERROR:', String(er.message || JSON.stringify(er)).slice(0, 240), '| node:', er.node && er.node.name);
    }
    for (const node of Object.keys(rd)) {
      const runs = rd[node]; let count = 0, sample = null, err = null;
      for (const r of runs) {
        if (r.error) err = r.error.message || JSON.stringify(r.error).slice(0, 160);
        const items = (r.data && r.data.main && r.data.main[0]) || [];
        count += items.length; if (!sample && items[0]) sample = items[0].json;
      }
      console.log('\n• ' + node + '  (runs:' + runs.length + ', out:' + count + ')');
      if (err) console.log('   ERROR:', String(err).slice(0, 200));
      if (sample) console.log('   sample:', JSON.stringify(sample).slice(0, 300));
    }
  }
}

// --- workflow structure (nodes + types) ---
if (arg('get')) {
  const w = api('workflows/' + arg('get'));
  if (!w.nodes) { console.log('resp:', JSON.stringify(w).slice(0, 400)); }
  else {
    console.log('\n=== Workflow ' + w.id + ' — ' + w.name + ' | active:' + w.active + ' ===');
    // n8n 2.0: publish/draft state — versionId != activeVersionId => unpublished draft
    const draft = w.versionId && w.activeVersionId && w.versionId !== w.activeVersionId;
    console.log('publish: ' + (w.active ? 'PUBLISHED' : 'NOT published') + (w.versionCounter ? ' | v' + w.versionCounter : '') + (draft ? '  ⚠ UNPUBLISHED DRAFT (versionId != activeVersionId — Publish before running via production/parent)' : ''));
    w.nodes.forEach(n => console.log('  ' + (n.disabled ? '[off] ' : '      ') + n.name + '  (' + n.type.replace('n8n-nodes-base.', '') + ')'));
  }
}

// --- lint: sequential updateCardField on the same path (candidates to merge into one updateFieldsValues) ---
if (arg('lint')) {
  const w = api('workflows/' + arg('lint'));
  if (!w.nodes) { console.log('resp:', JSON.stringify(w).slice(0, 400)); }
  else {
    const bodyOf = n => { const p = n.parameters || {}; return [p.jsonBody, p.body, JSON.stringify(p.bodyParameters || '')].map(x => typeof x === 'string' ? x : '').join(' '); };
    const isUCF = n => /httpRequest/.test(n.type) && bodyOf(n).includes('updateCardField');
    const nodes = w.nodes, conns = w.connections || {};
    const ucf = new Set(nodes.filter(isUCF).map(n => n.name));
    const inLoop = nodes.some(n => /splitInBatches/.test(n.type));
    console.log('\n=== Lint ' + w.id + ' — ' + w.name + ' | loop:' + inLoop + ' ===');
    console.log('updateCardField nodes:', ucf.size);
    // pairs UCF -> ... -> UCF reachable within 6 hops over main connections (same path)
    const pairs = [];
    for (const start of ucf) {
      const frontier = [[start, 0]]; const seen = new Set([start]);
      while (frontier.length) {
        const [cur, d] = frontier.shift(); if (d > 6) continue;
        const outs = ((conns[cur] || {}).main || []).flat().filter(Boolean);
        for (const o of outs) {
          if (seen.has(o.node)) continue; seen.add(o.node);
          if (ucf.has(o.node)) pairs.push([start, o.node]);
          frontier.push([o.node, d + 1]);
        }
      }
    }
    if (!ucf.size) console.log('(no updateCardField in this workflow)');
    else if (!pairs.length) console.log('OK: no sequential updateCardField on the same path.');
    else {
      console.log('⚠ ' + pairs.length + ' updateCardField→updateCardField pair(s) on the same path — candidates for one updateFieldsValues (CONFIRM same card_id, same path — switch/if branches are legit):');
      pairs.forEach(([a, b]) => console.log('   ' + a + '  →  ' + b));
      if (inLoop) console.log('   (inside a loop: each extra call multiplies the ~1-call-per-card bottleneck — see GOTCHAS/README)');
    }
  }
}

// --- snapshot: export a Code node's jsCode to version it as a reference copy ---
// (prints ONLY the code to stdout for redirecting to a file; messages go to stderr)
if (arg('snapshot')) {
  const wfId = arg('snapshot');
  const nodeName = arg('node');
  if (!nodeName) { console.error('usage: --snapshot <WF_ID> --node "<Code node name>" [--raw]  (redirect to the file)'); process.exit(1); }
  const w = api('workflows/' + wfId);
  if (!w.nodes) { console.error('resp:', JSON.stringify(w).slice(0, 400)); process.exit(1); }
  const n = w.nodes.find(x => x.name === nodeName);
  if (!n) {
    const codes = w.nodes.filter(x => /\.code$/.test(x.type)).map(x => x.name);
    console.error('node "' + nodeName + '" not found in ' + wfId + '. Code nodes: ' + (codes.join(', ') || '(none)'));
    process.exit(1);
  }
  const code = n.parameters && n.parameters.jsCode;
  if (typeof code !== 'string') { console.error('node "' + nodeName + '" is not a Code node (no jsCode).'); process.exit(1); }
  const body = code.replace(/\r\n/g, '\n');
  const out = process.argv.includes('--raw') ? body : ([
    '// ===========================================================================',
    '// SNAPSHOT of node "' + nodeName + '" from n8n workflow ' + wfId + '.',
    '// REFERENCE copy versioned in Git — NOT executed here; the source of truth is',
    '// the node in n8n. When you change the node, regenerate and commit it in the PR:',
    '//   node n8n.js --env <.env> --snapshot ' + wfId + ' --node "' + nodeName + '" > <file>',
    '// ===========================================================================',
    '', body,
  ].join('\n'));
  process.stdout.write(out.endsWith('\n') ? out : out + '\n');
  console.error('✓ snapshot of node "' + nodeName + '" (' + body.split('\n').length + ' lines) — redirect stdout to the versioned file.');
}
