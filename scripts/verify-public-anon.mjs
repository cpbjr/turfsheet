#!/usr/bin/env node
/**
 * Verify leftover public tables are closed to the TurfSheet anon key.
 *
 * Counts and HTTP status only. Never prints row payloads.
 *
 *   env -u SUPABASE_URL -u SUPABASE_ANON_KEY node scripts/verify-public-anon.mjs
 *
 * Exit non-zero while any named table is OPEN (2xx). Locked is 401/403.
 * Gone from the PostgREST cache is 404. Those pass.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const FORBIDDEN_REF = 'cfwaefobqjouyglocuyh';
const REQUIRED_REF = 'klyzdnocgrvassppripi';

const TABLES = ['staff', 'jobs', 'daily_costs'];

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

function contentRangeTotal(header) {
  if (!header) return null;
  const m = String(header).match(/\/(\d+|\*)\s*$/);
  if (!m) return null;
  if (m[1] === '*') return null;
  return Number(m[1]);
}

const { url, key } = loadEnv();
const headers = {
  apikey: key,
  Authorization: `Bearer ${key}`,
  Prefer: 'count=exact',
  Range: '0-0',
};

let open = 0;
let host;
try {
  host = new URL(url).host;
} catch {
  host = '(unparseable)';
}
console.log(`public anon check against ${host}\n`);

for (const table of TABLES) {
  const res = await fetch(`${url}/rest/v1/${table}?select=id`, { headers });
  await res.text();
  const total = contentRangeTotal(res.headers.get('content-range'));
  const countLabel = total == null ? 'count=?' : `count=${total}`;

  if (res.status === 401 || res.status === 403) {
    console.log(`  LOCKED  public.${table}  (${res.status}, ${countLabel})`);
  } else if (res.status === 404) {
    console.log(`  GONE    public.${table}  (${res.status}, ${countLabel})`);
  } else if (res.ok) {
    open++;
    console.log(`  OPEN    public.${table}  (${res.status}, ${countLabel})`);
  } else {
    open++;
    console.log(`  UNEXPECTED  public.${table}  (${res.status}, ${countLabel})`);
  }
}

console.log(`\n${open} of ${TABLES.length} public tables readable by anon.`);
if (open > 0) process.exit(1);
process.exit(0);
