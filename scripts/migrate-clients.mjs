// Idempotent migration script: builds Clients database from existing invoices and links tasks cleanly.
// Usage: node --use-system-ca scripts/migrate-clients.mjs [--dry-run]
// Safe to run repeatedly — NEVER creates duplicates and NEVER modifies task amounts, dates, statuses, or notes.

import { createClient } from '@supabase/supabase-js';
import { CLIENTS_KEY, runClientsMigration } from '../api/_lib/clients.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://uaqmfuvqqmlkhjyufvyq.supabase.co';
const SUPABASE_KEY =
  process.env.VITE_SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVhcW1mdXZxcW1sa2hqeXVmdnlxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5OTUzNTcsImV4cCI6MjEwOTU3MTM1N30.3DnRobGK1NRZE7MCOnONRlnL-Zp0qlCgMe_ZcEV-WqA';

const dryRun = process.argv.includes('--dry-run');
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const { data: rows, error } = await supabase
  .from('taskhub_state')
  .select('key, data')
  .in('key', [CLIENTS_KEY, 'invoices', 'tasks']);

if (error) {
  console.error('Supabase read error:', error.message);
  process.exit(1);
}

const byKey = new Map((rows || []).map((r) => [r.key, r.data]));
const clients = Array.isArray(byKey.get(CLIENTS_KEY)) ? byKey.get(CLIENTS_KEY) : [];
const invoices = Array.isArray(byKey.get('invoices')) ? byKey.get('invoices') : [];
const tasks = Array.isArray(byKey.get('tasks')) ? byKey.get('tasks') : [];

const nowIso = new Date().toISOString();
const { nextClients, nextInvoices, nextTasks, report } = runClientsMigration(clients, invoices, tasks, nowIso);

if (!dryRun) {
  const upserts = [{ key: CLIENTS_KEY, data: nextClients, updated_at: nowIso }];
  if (report.invoicesLinked > 0 || report.ambiguousInvoices.length > 0) {
    upserts.push({ key: 'invoices', data: nextInvoices, updated_at: nowIso });
  }
  if (report.tasksLinked > 0) {
    upserts.push({ key: 'tasks', data: nextTasks, updated_at: nowIso });
  }
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(upserts, { onConflict: 'key' });
  if (saveErr) {
    console.error('Supabase save error:', saveErr.message);
    process.exit(1);
  }
}

console.log(
  JSON.stringify(
    {
      dryRun,
      before: { clients: clients.length, invoices: invoices.length, tasks: tasks.length },
      after: { clients: nextClients.length, invoices: nextInvoices.length, tasks: nextTasks.length },
      report,
    },
    null,
    2
  )
);
