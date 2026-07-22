#!/usr/bin/env node
/**
 * timing.js — measures the AUTOMATED RUN TIME of an n8n workflow from real
 * executions (n8n public API) and generates ready-to-paste text for the card
 * field "manual run time vs. after automation ⏰".
 *
 * Finalization pattern (see README → Definition of Done): run this when the flow
 * is "done" / "done, approval pending".
 *
 * Usage:
 *   node timing.js --env <path/.env> --workflow <ID> [--limit 5]
 *                  [--per-card-node "Normalize cards"] [--manual-min-per-card 3]
 *
 * The .env must have N8N_BASE_URL and N8N_API_KEY.
 * Picks the most recent successful execution (status=success) among the --limit.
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
const WF = arg('workflow');
if (!WF) throw new Error('--workflow <ID> is required');
const LIMIT = parseInt(arg('limit', '5'), 10);
const MANUAL = parseFloat(arg('manual-min-per-card', '3')); // estimate, minutes/card

function api(path) {
  const out = execSync(`curl -s -H "X-N8N-API-KEY: ${KEY}" "${BASE}/api/v1/${path}"`, { encoding: 'utf8', maxBuffer: 1e9 });
  return JSON.parse(out);
}

const list = api(`executions?workflowId=${WF}&limit=${LIMIT}&includeData=true`);
if (!list.data || !list.data.length) { console.log('no executions found for workflow', WF); process.exit(1); }

// best candidate: the most recent successful execution; otherwise the most recent one
const ex = list.data.find(e => e.status === 'success') || list.data[0];
const rd = (ex.data && ex.data.resultData && ex.data.resultData.runData) || {};
const totalS = (new Date(ex.stoppedAt) - new Date(ex.startedAt)) / 1000;

// number of "cards"/items: output of the named node, else the largest first-run output across nodes
function firstOut(node) { const r = rd[node]; if (!r || !r[0]) return 0; const m = r[0].data && r[0].data.main && r[0].data.main[0]; return m ? m.length : 0; }
let cards = 0, cardsNode = arg('per-card-node');
if (cardsNode) cards = firstOut(cardsNode);
if (!cards) { for (const n of Object.keys(rd)) { const c = firstOut(n); if (c > cards) { cards = c; cardsNode = n; } } }

// bottleneck node: largest sum of executionTime
const byNode = {};
for (const n of Object.keys(rd)) { byNode[n] = rd[n].reduce((s, r) => s + (r.executionTime || 0), 0); }
const slow = Object.entries(byNode).sort((a, b) => b[1] - a[1]).slice(0, 3);

const perCardS = cards ? totalS / cards : 0;
const manualTotalMin = cards * MANUAL;

console.log(`\n=== Automated time — workflow ${WF} (execution ${ex.id}, ${ex.status}) ===`);
console.log(`total: ${totalS.toFixed(1)}s  |  cards/items: ${cards} (node "${cardsNode}")  |  ~${perCardS.toFixed(2)}s/card`);
console.log('slowest nodes (sum):');
slow.forEach(([n, ms]) => console.log(`  ${(ms / 1000).toFixed(1)}s  ${n}`));

console.log('\n=== Suggested text for the card (⏰) ===');
console.log(`Manual run time: ~${MANUAL} min/card (≈ ${Math.round(manualTotalMin)} min for ${cards} cards per round) — ESTIMATE, confirm with whoever runs it today.`);
console.log(`After automation: ~${totalS.toFixed(0)}s for ${cards} cards (~${perCardS.toFixed(1)}s/card), unattended. Rule of thumb: ~${perCardS.toFixed(1)}s × number of cards.`);
console.log('\n(tune --manual-min-per-card <n> for the real per-card time)');
