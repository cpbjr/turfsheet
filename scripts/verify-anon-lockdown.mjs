#!/usr/bin/env node
/**
 * Verify that the anon key cannot read any turfsheet table, and that the pin-handout
 * RPC still works. This is the test that matters for the site-auth lockdown: the anon
 * key ships inside the client bundle, so anyone can query PostgREST directly and never
 * touch the React app. Clicking around in a browser proves nothing here.
 *
 * Run BEFORE the lockdown migration to capture a baseline (everything OPEN), and again
 * AFTER to confirm every table is LOCKED.
 *
 *   env -u SUPABASE_URL -u SUPABASE_ANON_KEY node scripts/verify-anon-lockdown.mjs
 *   env -u SUPABASE_URL -u SUPABASE_ANON_KEY node scripts/verify-anon-lockdown.mjs --token <pinToken>
 *
 * Always loads turfsheet-app/.env.local. Inherited shell SUPABASE_URL is ignored
 * because Hermes points that at Command Center. Refuses cfwaefobqjouyglocuyh.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const FORBIDDEN_REF = 'cfwaefobqjouyglocuyh';
const REQUIRED_REF = 'klyzdnocgrvassppripi';

const TABLES = [
  'banbury_pin_sets', 'calendar_events', 'chemical_products', 'course_features',
  'daily_assignments', 'daily_board', 'default_schedule', 'equipment', 'jobs',
  'maintenance_issues', 'maintenance_reporters', 'memory_chunks', 'memory_documents',
  'memory_events', 'pesticide_application_products', 'pesticide_applications',
  'pesticide_applications_pre_split_20260810', 'project_sections', 'projects',
  'scheduled_job_queue', 'second_job_board', 'spray_mix_templates', 'staff',
  'staff_schedules', 'staff_skills', 'staff_time_off',
];

function loadEnv() {
  const envPath = resolve(HERE, '..', 'turfsheet-app', '.env.local');
  let url;
  let key;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const [k, ...rest] = line.split('=');
    const v = rest.join('=').trim();
    if (k.trim() === 'VITE_SUPABASE_URL') url = v;
    if (k.trim() === 'VITE_SUPABASE_ANON_KEY') key = v;
  }
  if (!url || !key) throw new Error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY in turfsheet-app/.env.local');
  if (url.includes(FORBIDDEN_REF)) {
    throw new Error('Refusing Command Center project. Use TurfSheet klyzdnocgrvassppripi.');
  }
  if (!url.includes(REQUIRED_REF)) {
    throw new Error('Refusing non-TurfSheet project. Expected klyzdnocgrvassppripi.');
  }
  return { url: url.replace(/\/$/, ''), key };
}

const { url, key } = loadEnv();
const headers = {
  apikey: key,
  Authorization: `Bearer ${key}`,
  'Accept-Profile': 'turfsheet',
  'Content-Profile': 'turfsheet',
};

let open = 0;
console.log(`anon read check against ${url}\n`);

for (const table of TABLES) {
  const res = await fetch(`${url}/rest/v1/${table}?select=*&limit=1`, { headers });
  const body = await res.text();
  let rows = null;
  try { rows = JSON.parse(body); } catch { /* error payload, not an array */ }

  if (res.ok && Array.isArray(rows) && rows.length > 0) {
    open++;
    console.log(`  OPEN    ${table}  (${res.status}, returned a row)`);
  } else if (res.ok && Array.isArray(rows)) {
    // Empty set: either RLS is blocking, or the table is genuinely empty. Both are safe
    // reads, but an empty table cannot distinguish the two - flagged so it is not
    // mistaken for proof.
    console.log(`  empty   ${table}  (${res.status}, no rows - locked or table is empty)`);
  } else {
    console.log(`  LOCKED  ${table}  (${res.status})`);
  }
}

console.log(`\n${open} of ${TABLES.length} tables returned data to anon.`);

/**
 * The pin handout RPC is the one privilege anon deliberately keeps. What matters is whether
 * anon can still EXECUTE it -- that is what survives the lockdown. Whether a given token
 * resolves to a row is a separate question, and conflating the two is how a working RPC gets
 * misread as broken. So: distinguish a permission failure (the thing that would break the
 * clubhouse handout) from a token that simply does not exist.
 *
 * As of 2026-08-08 no pin set has a public_token, so the reachable-but-unknown-token case is
 * the expected result until a handout is published from /pins.
 */
const tokenArg = process.argv.indexOf('--token');
const token = tokenArg !== -1 ? process.argv[tokenArg + 1] : null;

const res = await fetch(`${url}/rest/v1/rpc/banbury_pin_set_by_token`, {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/json' },
  body: JSON.stringify({ p_token: token || 'probe-token-that-should-not-exist' }),
});
const body = await res.text();
let payload = null;
try { payload = JSON.parse(body); } catch { /* not JSON */ }

const empty = payload === null || (Array.isArray(payload) && payload.length === 0);
const pgCode = payload && !Array.isArray(payload) ? payload.code : undefined;

console.log();
if (res.ok && !empty) {
  console.log(`pin handout RPC: WORKS (${res.status}) - anon can execute it and the token resolved`);
} else if (res.ok && empty) {
  console.log(`pin handout RPC: REACHABLE (${res.status}) - anon can execute it; this token matched no pin set`);
  if (!token) console.log('                 (no --token given, so a probe value was used)');
} else if (res.status === 401 || res.status === 403 || pgCode === '42501') {
  console.log(`pin handout RPC: DENIED (${res.status}) - anon lost EXECUTE. The clubhouse handout is broken.`);
  process.exitCode = 1;
} else if (res.status === 404 || pgCode === 'PGRST202') {
  console.log(`pin handout RPC: MISSING (${res.status}) - function not found or not exposed.`);
  process.exitCode = 1;
} else {
  console.log(`pin handout RPC: UNEXPECTED (${res.status}) ${body.slice(0, 200)}`);
  process.exitCode = 1;
}

if (open > 0) process.exitCode = 1;
