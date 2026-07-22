#!/usr/bin/env node
/**
 * pipe-sandbox.js — creates/deletes DISPOSABLE pipes in Pipefy to test risky
 * operations (phase duplication, bulk conditionals, bulk actions) without touching
 * production. Sibling of discovery.js (read-only); THIS one writes/deletes.
 *
 * Usage:
 *   node pipe-sandbox.js --env <.env> --clone <TEMPLATE_PIPE_ID>  # clone → rename [SANDBOX] → DISABLE automations
 *   node pipe-sandbox.js --env <.env> --inspect <PIPE_ID>         # connectors / automations / webhooks (safety check)
 *   node pipe-sandbox.js --env <.env> --list                      # sandbox pipes created by this helper (local ledger)
 *   node pipe-sandbox.js --env <.env> --delete <PIPE_ID> --yes    # delete (ONLY [SANDBOX] pipes in the ledger; DESTRUCTIVE)
 *
 * SAFETY:
 *   - --clone makes the pipe safe up front: renames to "[SANDBOX] …", DISABLES all automations
 *     (otherwise a field_updated could fire a real email/webhook) and WARNS about connector
 *     fields (which point to other pipes — don't use them in tests, or delete them).
 *   - --delete refuses any pipe whose name does NOT start with "[SANDBOX]" or that isn't in
 *     the ledger (.sandbox_pipes.json), and requires --yes. Protected pipes are never deleted.
 *   - Always clones into the SAME organization as the template (no hardcoded org).
 *
 * PERMISSIONS: --clone/--delete use `clonePipes`/`deletePipe`, which require a token with
 *   pipe ADMIN permission in the org. A regular personal token gets PERMISSION_DENIED
 *   ("Access denied") on those — while field/phase/conditional/card operations work.
 *   Without an admin token: duplicate the training pipe via the Pipefy UI and use --inspect on it.
 */
const fs = require('fs');
const { execSync } = require('child_process');

function arg(name) { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : null; }
function has(name) { return process.argv.includes('--' + name); }

function loadToken(envPath) {
  if (!envPath) throw new Error('--env <path/.env> is required');
  let b = fs.readFileSync(envPath);
  let t = (b[0] === 0xFF && b[1] === 0xFE) ? b.toString('utf16le') : b.toString('utf8');
  t = t.replace(/^﻿/, '');
  const e = {};
  t.split(/\r?\n/).forEach(l => { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m) e[m[1]] = m[2].replace(/^Bearer\s+/i, '').trim(); });
  if (!e.PIPEFY_TOKEN) throw new Error('PIPEFY_TOKEN not found in ' + envPath);
  return e.PIPEFY_TOKEN;
}

const TOKEN = loadToken(arg('env'));
function gql(query) {
  fs.writeFileSync('.sbx.json', JSON.stringify({ query }));
  const out = execSync('curl -s -X POST https://api.pipefy.com/graphql -H "Authorization: Bearer ' + TOKEN + '" -H "Content-Type: application/json" --data-binary @.sbx.json', { encoding: 'utf8', maxBuffer: 1e8 });
  fs.rmSync('.sbx.json', { force: true });
  return JSON.parse(out);
}

const LEDGER = '.sandbox_pipes.json';
const SANDBOX_PREFIX = '[SANDBOX]';
const PROTECTED = new Set([]); // add your own protected pipe IDs here (never deletable)
const readLedger = () => { try { return JSON.parse(fs.readFileSync(LEDGER, 'utf8')); } catch { return []; } };
const writeLedger = l => fs.writeFileSync(LEDGER, JSON.stringify(l, null, 2));

function fieldsAndConnectors(pipeId) {
  const r = gql('{ pipe(id:' + pipeId + '){ name cards_count start_form_fields{ id type } phases{ id name fields{ id type } } webhooks{ id url } } }');
  const p = r.data && r.data.pipe; if (!p) return null;
  const all = [...(p.start_form_fields || []).map(f => ({ ...f, phase: '[form]' })), ...(p.phases || []).flatMap(ph => (ph.fields || []).map(f => ({ ...f, phase: ph.name })))];
  p._connectors = all.filter(f => f.type === 'connector');
  return p;
}
function automations(pipeId, org) {
  const r = gql('{ automations(organizationId:' + org + ', repoId:' + pipeId + ', first:100){ edges{ node{ id name active } } } }');
  return ((r.data && r.data.automations && r.data.automations.edges) || []).map(e => e.node);
}

// ---------- inspect ----------
if (arg('inspect')) {
  const id = arg('inspect');
  const o = gql('{ pipe(id:' + id + '){ organizationId } }');
  const org = o.data && o.data.pipe && o.data.pipe.organizationId;
  const p = fieldsAndConnectors(id);
  if (!p) { console.log('pipe not found'); process.exit(1); }
  console.log('\n=== Inspect ' + id + ' — ' + p.name + ' | cards: ' + p.cards_count + ' ===');
  console.log('connectors (point to other pipes — careful):', p._connectors.length);
  p._connectors.forEach(f => console.log('   ⚠ ' + f.id + '  in ' + f.phase));
  console.log('webhooks:', (p.webhooks || []).length);
  const au = automations(id, org);
  const on = au.filter(a => a.active);
  console.log('automations:', au.length, '| ACTIVE:', on.length);
  on.forEach(a => console.log('   ⚠ ON  ' + a.name));
}

// ---------- clone ----------
if (arg('clone')) {
  const tpl = arg('clone');
  const meta = gql('{ pipe(id:' + tpl + '){ name organizationId } }').data.pipe;
  if (!meta) { console.log('template not found:', tpl); process.exit(1); }
  const org = meta.organizationId;
  console.log('cloning "' + meta.name + '" (org ' + org + ')…');
  const c = gql('mutation { clonePipes(input:{ organization_id:' + org + ', pipe_template_ids:[' + tpl + '] }){ pipes{ id name } } }');
  if (c.errors) { console.log('clonePipes ERROR:', JSON.stringify(c.errors).slice(0, 300)); process.exit(1); }
  const np = c.data.clonePipes.pipes && c.data.clonePipes.pipes[0];
  if (!np) { console.log('clone returned no pipe:', JSON.stringify(c.data).slice(0, 200)); process.exit(1); }
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const newName = SANDBOX_PREFIX + ' ' + meta.name + ' — ' + stamp;
  gql('mutation { updatePipe(input:{ id:' + np.id + ', name:' + JSON.stringify(newName) + ' }){ pipe{ id } } }');
  console.log('✅ pipe cloned: ' + np.id + '  → renamed to ' + JSON.stringify(newName));
  // SAFETY: disable all automations on the clone
  const au = automations(np.id, org);
  let off = 0;
  au.forEach(a => { if (a.active) { gql('mutation { updateAutomation(input:{ id:' + a.id + ', active:false }){ clientMutationId } }'); off++; } });
  console.log('🔒 automations disabled: ' + off + ' of ' + au.length + ' (prevents an email/webhook fired by a test)');
  // warn about connectors
  const p = fieldsAndConnectors(np.id);
  console.log('⚠ connector fields (do NOT use in tests — they leak into another pipe, or delete them): ' + (p._connectors.length ? p._connectors.map(f => f.id).join(', ') : 'none'));
  console.log('   webhooks on the clone: ' + ((p.webhooks || []).length) + ' | cards: ' + p.cards_count);
  // ledger
  const l = readLedger(); l.push({ id: np.id, name: newName, org, createdAt: stamp }); writeLedger(l);
  console.log('\nready for risky tests. When done: node pipe-sandbox.js --env <.env> --delete ' + np.id + ' --yes');
}

// ---------- list ----------
if (has('list')) {
  const l = readLedger();
  console.log('\n=== sandbox pipes created by this helper (' + l.length + ') ===');
  l.forEach(x => console.log('  ' + x.id + '  ' + x.name + '  (' + x.createdAt + ')'));
  if (!l.length) console.log('  (none)');
}

// ---------- delete ----------
if (arg('delete')) {
  const id = String(arg('delete'));
  if (PROTECTED.has(id)) { console.log('⛔ REFUSED: ' + id + ' is a protected pipe.'); process.exit(1); }
  const p = gql('{ pipe(id:' + id + '){ name } }').data.pipe;
  if (!p) { console.log('pipe not found:', id); process.exit(1); }
  const inLedger = readLedger().some(x => String(x.id) === id);
  if (!p.name.startsWith(SANDBOX_PREFIX)) { console.log('⛔ REFUSED: "' + p.name + '" does not start with "' + SANDBOX_PREFIX + '". This helper only deletes pipes it created.'); process.exit(1); }
  if (!inLedger) { console.log('⛔ REFUSED: ' + id + ' is not in the local ledger (' + LEDGER + ').'); process.exit(1); }
  if (!has('yes')) { console.log('⚠ this will DELETE pipe ' + id + ' ("' + p.name + '"). Confirm with --yes.'); process.exit(1); }
  const r = gql('mutation { deletePipe(input:{ id:' + id + ' }){ success } }');
  if (r.errors || !(r.data && r.data.deletePipe && r.data.deletePipe.success)) { console.log('deletePipe ERROR:', JSON.stringify(r.errors || r.data).slice(0, 200)); process.exit(1); }
  writeLedger(readLedger().filter(x => String(x.id) !== id));
  console.log('🗑️  deleted: ' + id + ' ("' + p.name + '")');
}
