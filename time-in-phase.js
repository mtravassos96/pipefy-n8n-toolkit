#!/usr/bin/env node
/**
 * time-in-phase.js — computes the TIME SPENT by a card in a phase, counting only
 * working hours (weekdays, within business hours). Complements timing.js (which
 * measures flow execution); this measures human time a card spent in a phase, for
 * a "Time spent ⏰" field on a projects pipe.
 *
 * Usage:
 *   node time-in-phase.js --env <.env> --card <ID> [--phase <PHASE_ID>]
 *                      [--start HH:MM] [--end HH:MM] [--now ISO]
 *
 * - Phase entry = lastTimeIn from phases_history (current phase, or the --phase asked).
 * - Default window: 08:30–17:00 (= 8h30), Mon–Fri, timezone America/Sao_Paulo (UTC-3, no DST).
 * - "now" = --now (ISO) or the current clock.
 * Output: entry, now, per-day breakdown, and the total hours (to fill in time_spent).
 */
const fs = require('fs');
const { execSync } = require('child_process');
function arg(n, d){ const i = process.argv.indexOf('--'+n); return i>-1 ? process.argv[i+1] : d; }
function loadToken(p){ let b=fs.readFileSync(p); let t=(b[0]===0xFF&&b[1]===0xFE)?b.toString('utf16le'):b.toString('utf8'); t=t.replace(/^﻿/,''); const m=t.split(/\r?\n/).map(l=>l.match(/^\s*PIPEFY_TOKEN\s*=\s*(.*?)\s*$/)).find(Boolean); if(!m) throw new Error('PIPEFY_TOKEN not found'); return m[1].replace(/^Bearer\s+/i,'').trim(); }

const TOKEN = loadToken(arg('env'));
const CARD = arg('card'); if(!CARD) throw new Error('--card <ID> is required');
const PHASE = arg('phase');
const OFFSET_MIN = -180;              // America/Sao_Paulo = UTC-3 (Brazil, no daylight saving)
const [sh, sm] = (arg('start','08:30')).split(':').map(Number);
const [eh, em] = (arg('end','17:00')).split(':').map(Number);

function gql(q){ fs.writeFileSync('.tf.json', JSON.stringify({query:q})); const o=execSync('curl -s -X POST https://api.pipefy.com/graphql -H "Authorization: Bearer '+TOKEN+'" -H "Content-Type: application/json" --data-binary @.tf.json',{encoding:'utf8',maxBuffer:1e8}); fs.rmSync('.tf.json',{force:true}); return JSON.parse(o); }

const r = gql('{ card(id:'+CARD+'){ current_phase{ id name } phases_history{ phase{ id name } lastTimeIn } } }');
if(r.errors) throw new Error('GraphQL: '+JSON.stringify(r.errors).slice(0,300));
const card = r.data.card;
const phaseId = PHASE || card.current_phase.id;
const hist = (card.phases_history||[]).filter(h=>h.phase.id===String(phaseId));
if(!hist.length) throw new Error('card never went through phase '+phaseId);
const entryISO = hist[hist.length-1].lastTimeIn;      // most recent entry into the phase
const entry = new Date(entryISO).getTime();
const now = arg('now') ? new Date(arg('now')).getTime() : Date.now();

// fixed-offset (UTC-3) helpers: SP "wall clock" <-> UTC instant
const shift = OFFSET_MIN*60*1000;                     // -3h in ms
function spParts(ms){ const d=new Date(ms+shift); return { y:d.getUTCFullYear(), m:d.getUTCMonth(), d:d.getUTCDate(), dow:d.getUTCDay() }; } // dow 0=Sun..6=Sat
function spWall(y,m,d,H,M){ return Date.UTC(y,m,d,H,M,0) - shift; }  // UTC instant of an SP wall-clock time

const dayMs = 24*3600*1000;
let total = 0; const rows = [];
// iterate day by day (SP wall clock) from entry to now
let cur = entry;
const guard = 400;
for(let i=0;i<guard && cur<=now;i++){
  const p = spParts(cur);
  const wStart = spWall(p.y,p.m,p.d,sh,sm);
  const wEnd   = spWall(p.y,p.m,p.d,eh,em);
  const isWeekday = (p.dow>=1 && p.dow<=5);           // Mon–Fri
  const segStart = Math.max(entry, wStart, cur);
  const segEnd   = Math.min(now, wEnd);
  let hours = 0;
  if(isWeekday && segEnd>segStart) hours = (segEnd-segStart)/3600000;
  if(hours>0){ total+=hours; rows.push({ day:`${String(p.d).padStart(2,'0')}/${String(p.m+1).padStart(2,'0')}`, dow:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][p.dow], hours: hours.toFixed(2) }); }
  // advance to 00:00 SP of the next day
  const next = spWall(p.y,p.m,p.d,0,0) + dayMs;
  cur = next;
}
function fmtDate(ms){ const d=new Date(ms+shift); const p=n=>String(n).padStart(2,'0'); return `${p(d.getUTCDate())}/${p(d.getUTCMonth()+1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`; }

console.log('card:', CARD, '| phase:', phaseId, (card.current_phase.id===String(phaseId)?'(current: '+card.current_phase.name+')':''));
console.log('entered phase:', fmtDate(entry), 'SP  ('+entryISO+')');
console.log('now:           ', fmtDate(now), 'SP');
console.log('window/day:', arg('start','08:30')+'–'+arg('end','17:00'), '| Mon–Fri | UTC-3');
console.log('--- per day ---');
rows.forEach(l=>console.log('  '+l.day+' ('+l.dow+'): '+l.hours+' h'));
console.log('TOTAL:', total.toFixed(2), 'h  (rounded: '+Math.round(total)+' h)');
