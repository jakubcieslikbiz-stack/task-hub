// Vercel Serverless Function: MCP (Model Context Protocol) Endpoint for TaskHub
// Transport: Streamable HTTP (JSON-RPC 2.0 over HTTPS POST)
// Auth:
//   - MCP_API_KEY       -> Read-only scope (5 read-only tools; write tools rejected with HTTP 403)
//   - MCP_WRITE_API_KEY -> Write scope (must be distinct from MCP_API_KEY; enables Stage 2 create_task_from_email)
//   Both support comma-separated keys for zero-downtime rotation. Zero secrets or email bodies ever logged.

import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const FALLBACK_SUPABASE_URL = 'https://uaqmfuvqqmlkhjyufvyq.supabase.co';
const FALLBACK_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVhcW1mdXZxcW1sa2hqeXVmdnlxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5OTUzNTcsImV4cCI6MjEwOTU3MTM1N30.3DnRobGK1NRZE7MCOnONRlnL-Zp0qlCgMe_ZcEV-WqA';

const SERVER_INFO = {
  name: 'taskhub-mcp',
  version: '2.0.0',
};

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

// In-memory sliding-window rate limiter per serverless instance
const RATE_WINDOW_MS = 60_000;
const rateBuckets = new Map();

function checkRateLimit(clientKey) {
  const limit = Math.max(5, parseInt(process.env.MCP_RATE_LIMIT_PER_MIN || '30', 10) || 30);
  const now = Date.now();
  const windowStart = now - RATE_WINDOW_MS;
  const timestamps = (rateBuckets.get(clientKey) || []).filter((ts) => ts > windowStart);

  if (timestamps.length >= limit) {
    const oldest = timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000));
    rateBuckets.set(clientKey, timestamps);
    return { allowed: false, limit, remaining: 0, retryAfterSec };
  }

  timestamps.push(now);
  rateBuckets.set(clientKey, timestamps);

  // Prevent unbounded map growth across many IPs
  if (rateBuckets.size > 500) {
    for (const [k, arr] of rateBuckets.entries()) {
      if (arr.length === 0 || arr[arr.length - 1] <= windowStart) {
        rateBuckets.delete(k);
      }
    }
  }

  return { allowed: true, limit, remaining: Math.max(0, limit - timestamps.length), retryAfterSec: 0 };
}

function sha256Buf(str) {
  return crypto.createHash('sha256').update(String(str), 'utf8').digest();
}

function sha256Hex(str) {
  return crypto.createHash('sha256').update(String(str), 'utf8').digest('hex');
}

function constantTimeEquals(a, b) {
  const bufA = sha256Buf(a);
  const bufB = sha256Buf(b);
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseKeyList(raw) {
  return String(raw || '')
    .trim()
    .split(',')
    .map((k) => k.trim())
    .filter((k) => k.length >= 16);
}

function matchesAnyKey(presented, keyList) {
  let matched = false;
  for (const expected of keyList) {
    if (constantTimeEquals(presented, expected)) {
      matched = true;
    }
  }
  return matched;
}

function verifyBearerAuth(req) {
  if (String(process.env.MCP_DISABLED || '').toLowerCase() === 'true') {
    return { ok: false, status: 503, message: 'MCP endpoint is currently disabled' };
  }

  const readKeys = parseKeyList(process.env.MCP_API_KEY);
  const writeKeys = parseKeyList(process.env.MCP_WRITE_API_KEY);

  if (readKeys.length === 0 && writeKeys.length === 0) {
    return {
      ok: false,
      status: 503,
      message: 'Server auth is not configured (set MCP_API_KEY environment variable in Vercel)',
    };
  }

  const authHeader = String(req.headers.authorization || '').trim();
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    return { ok: false, status: 401, message: 'Missing Authorization: Bearer <token> header' };
  }

  const presented = match[1].trim();
  const isReadKey = matchesAnyKey(presented, readKeys);
  const isWriteKey = matchesAnyKey(presented, writeKeys);

  if (!isReadKey && !isWriteKey) {
    return { ok: false, status: 401, message: 'Invalid Bearer token' };
  }

  // Enforce strict separation: MCP_WRITE_API_KEY must be distinct from MCP_API_KEY
  if (isWriteKey && isReadKey) {
    return {
      ok: true,
      scope: 'read',
      writeConfigured: writeKeys.length > 0,
      writeMisconfiguredSameAsRead: true,
    };
  }

  if (isWriteKey) {
    return { ok: true, scope: 'write', writeConfigured: true, writeMisconfiguredSameAsRead: false };
  }

  return { ok: true, scope: 'read', writeConfigured: writeKeys.length > 0, writeMisconfiguredSameAsRead: false };
}

class McpValidationError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'McpValidationError';
    this.details = details;
  }
}

function auditLog(entry) {
  // Never log secrets, auth headers, or raw user PII
  console.log(
    JSON.stringify({
      service: 'taskhub-mcp',
      ts: new Date().toISOString(),
      ...entry,
    })
  );
}

function getWarsawToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Warsaw',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = Number(parts.find((p) => p.type === 'year')?.value);
  const m = Number(parts.find((p) => p.type === 'month')?.value);
  const d = Number(parts.find((p) => p.type === 'day')?.value);
  return {
    year: y,
    month: m,
    day: d,
    dateStr: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    ym: `${y}-${String(m).padStart(2, '0')}`,
  };
}

function diffDays(dateA, dateB) {
  const [y1, m1, d1] = String(dateA).split('-').map(Number);
  const [y2, m2, d2] = String(dateB).split('-').map(Number);
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return null;
  const a = Date.UTC(y1, m1 - 1, d1);
  const b = Date.UTC(y2, m2 - 1, d2);
  return Math.round((a - b) / 86_400_000);
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function getSupabaseClient() {
  const supabaseUrl =
    process.env.VITE_SUPABASE_URL ||
    process.env.VITE_SUPABASE_PROJECT_URL ||
    process.env.SUPABASE_URL ||
    FALLBACK_SUPABASE_URL;
  const supabaseKey =
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    FALLBACK_SUPABASE_ANON_KEY;

  return createClient(supabaseUrl, supabaseKey);
}

async function fetchTaskHubState(keys) {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('taskhub_state')
    .select('key, data')
    .in('key', keys);

  if (error) {
    throw new Error(`Supabase read error: ${error.message}`);
  }
  return new Map((data || []).map((row) => [row.key, row.data]));
}

function isValidMonth(ym) {
  return typeof ym === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(ym.trim());
}

// Mirror of src/data/fixedBills.ts DEFAULT_FIXED_BILLS so MCP matches FinancesView even when
// custom fixed_bills array has not been overridden in Supabase taskhub_state.
const DEFAULT_FIXED_BILLS = [
  {
    id: 'rent',
    title: 'Czynsz',
    dueDayDescription: 'Zawsze do 10. każdego miesiąca',
    dueDay: 10,
    reminderDay: 8,
    category: 'home',
    defaultAmount: 750,
  },
  {
    id: 'electricity',
    title: 'Prąd',
    dueDayDescription: 'Do końca każdego miesiąca',
    dueDay: -1,
    reminderDay: 25,
    category: 'utilities',
  },
  {
    id: 'accounting',
    title: 'Księgowość',
    dueDayDescription: 'Zawsze do 10. każdego miesiąca',
    dueDay: 10,
    reminderDay: 9,
    category: 'business',
    defaultAmount: 343.17,
  },
  {
    id: 'mortgage_installment',
    title: 'Rata kredytu',
    dueDayDescription: 'Ostatni dzień roboczy każdego miesiąca',
    dueDay: -1,
    reminderDay: -1,
    category: 'finance',
    defaultAmount: 3759.64,
  },
  {
    id: 'mortgage_overpayment',
    title: 'Dyspozycja',
    dueDayDescription: 'W ostatni dzień każdego miesiąca',
    dueDay: -1,
    reminderDay: -1,
    category: 'finance',
  },
  {
    id: 'taxes_zus',
    title: 'Podatki i ZUS',
    dueDayDescription: 'Zazwyczaj do 20. każdego miesiąca',
    dueDay: 20,
    reminderDay: 18,
    category: 'business',
  },
];

function resolveFixedBills(rawFixedBills, mortgageConfig, monthEntries) {
  const base =
    Array.isArray(rawFixedBills) && rawFixedBills.length > 0
      ? rawFixedBills.map((bill) => {
          const def = DEFAULT_FIXED_BILLS.find((d) => d.id === bill.id);
          return def && bill.defaultAmount === undefined && def.defaultAmount !== undefined
            ? { ...bill, defaultAmount: def.defaultAmount }
            : { ...bill };
        })
      : DEFAULT_FIXED_BILLS.map((b) => ({ ...b }));

  const regularInstallment = Number(mortgageConfig?.regularInstallment);
  if (regularInstallment > 0) {
    const inst = base.find((b) => b.id === 'mortgage_installment');
    if (inst) inst.defaultAmount = round2(regularInstallment);
  }

  const seen = new Set(base.map((b) => b.id));
  for (const [id, entry] of Object.entries(monthEntries || {})) {
    if (!seen.has(id) && entry && Number(entry.amount) > 0) {
      base.push({
        id,
        title: id,
        dueDayDescription: null,
        dueDay: -1,
        reminderDay: -1,
        category: 'other',
      });
    }
  }
  return base;
}

function getEffectiveBillAmount(bill, entry) {
  if (entry && typeof entry.amount === 'number' && !Number.isNaN(entry.amount)) {
    return round2(entry.amount);
  }
  return round2(bill.defaultAmount || 0);
}

// --- Tool Definitions (strictly read-only Stage 1) ---

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const WRITE_IDEMPOTENT_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const WRITE_TOOLS = new Set(['create_task_from_email']);

const MCP_TOOLS = [
  {
    name: 'get_financial_summary',
    description:
      'Returns the monthly financial summary from TaskHub internal records (orders value, paid revenue, completed-but-unpaid pending payments, business costs ZUS/tax, recurring fixed bills totals, net balance, and archived monthly report if querying a past closed month). Does not connect to any bank account.',
    inputSchema: {
      type: 'object',
      properties: {
        month: {
          type: 'string',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])$',
          description: 'Optional billing month in YYYY-MM format (defaults to current Europe/Warsaw month).',
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'list_tasks_and_deadlines',
    description:
      'Lists TaskHub work orders and/or personal errands with their statuses, prices, deadlines, days remaining, waiting-for-feedback state, and needs-details flags, sorted by closest deadline.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['active', 'upcoming', 'overdue', 'done', 'personal', 'all'],
          default: 'active',
          description:
            'Filter scope: active (work orders not done/paid), upcoming (active due within daysAhead), overdue (active past deadline), done (completed work orders), personal (open personal errands), or all.',
        },
        daysAhead: {
          type: 'integer',
          minimum: 1,
          maximum: 90,
          default: 7,
          description: 'Number of days ahead to include when scope is "upcoming" (default: 7).',
        },
        includeSubtasks: {
          type: 'boolean',
          default: false,
          description: 'Whether to include individual subtasks for each task.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          default: 30,
          description: 'Maximum number of tasks to return (1-100, default: 30).',
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_costs_and_bills_summary',
    description:
      'Returns TaskHub internal monthly costs (ZUS, tax) and personal recurring monthly bills (rent, electricity, mortgage installment/overpayment, accounting, taxes/ZUS) with paid/unpaid status and due days.',
    inputSchema: {
      type: 'object',
      properties: {
        month: {
          type: 'string',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])$',
          description: 'Optional month in YYYY-MM format (defaults to current Europe/Warsaw month).',
        },
        onlyUnpaid: {
          type: 'boolean',
          default: false,
          description: 'If true, returns only bills that are not yet marked as paid.',
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_client_reviews_status',
    description:
      'Returns the status of active Client Review pages (number of shots, approved count, open client comments, current round, and revision/approval state).',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['all', 'waiting_client', 'changes_requested', 'approved', 'draft'],
          default: 'all',
          description: 'Optional filter by Client Review status (default: all).',
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_mortgage_and_goals_summary',
    description:
      'Returns TaskHub internal mortgage tracker stats (remaining capital, interest rate, regular installment, overpayment pacing) and 2027 goals summary (IKE ETFSP500 units/value, cushion tracker, custom goals completion).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'create_task_from_email',
    description:
      'Creates a single TaskHub work order from confirmed Gmail thread details. Requires MCP_WRITE_API_KEY (read-only key is rejected with 403). Strictly create-only and idempotent by sourceKey (system:accountEmail:threadId) with database-level unique index enforcement, duplicate/conflict detection, and dryRun preview. Do not pass full email bodies — only thread metadata and a concise scope description.',
    inputSchema: {
      type: 'object',
      properties: {
        source: {
          type: 'object',
          properties: {
            system: { type: 'string', enum: ['gmail'] },
            accountEmail: { type: 'string', format: 'email' },
            threadId: { type: 'string', minLength: 1, maxLength: 200 },
            messageId: { type: 'string', minLength: 1, maxLength: 200 },
            subject: { type: 'string', maxLength: 300 },
          },
          required: ['system', 'threadId', 'messageId'],
          additionalProperties: false,
        },
        clientName: { type: 'string', minLength: 1, maxLength: 200 },
        title: { type: 'string', minLength: 1, maxLength: 300 },
        description: { type: 'string', maxLength: 5000 },
        amountPln: { type: 'number', minimum: 0 },
        deadline: {
          type: 'string',
          format: 'date',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$',
          description: 'Optional deadline date in YYYY-MM-DD format (Europe/Warsaw).',
        },
        priority: { type: 'string', enum: ['low', 'normal', 'high'], default: 'normal' },
        needsDetails: {
          type: 'boolean',
          default: false,
          description: 'Set true when amountPln and/or deadline were not specified in the email.',
        },
        dryRun: {
          type: 'boolean',
          default: false,
          description: 'When true, validates and checks for duplicates/conflicts without writing anything.',
        },
      },
      required: ['source', 'clientName', 'title'],
      additionalProperties: false,
    },
    annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
  },
];

// --- Tool Implementations (100% read-only) ---

async function runGetFinancialSummary(args = {}) {
  const today = getWarsawToday();
  const targetYm = args.month ? String(args.month).trim() : today.ym;
  if (!isValidMonth(targetYm)) {
    throw new Error('Invalid "month" parameter. Expected YYYY-MM (e.g. "2026-12").');
  }

  const state = await fetchTaskHubState([
    'tasks',
    'costs',
    'fixed_bills',
    'monthly_bills',
    'monthly_reports',
    'mortgage_config',
  ]);

  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks') : [];
  const costs = state.get('costs') && typeof state.get('costs') === 'object' ? state.get('costs') : { zus: 0, tax: 0 };
  const monthlyBills = state.get('monthly_bills') || {};
  const monthEntries = monthlyBills[targetYm] || {};
  const fixedBills = resolveFixedBills(state.get('fixed_bills'), state.get('mortgage_config'), monthEntries);
  const monthlyReports = Array.isArray(state.get('monthly_reports')) ? state.get('monthly_reports') : [];

  const [targetYear, targetMonth] = targetYm.split('-').map(Number);
  const archivedReport = monthlyReports.find(
    (r) => r && Number(r.year) === targetYear && Number(r.month) === targetMonth
  );

  // Match TaskHub's exact monthly task filtering (including rollover for active current-month view)
  const monthWorkTasks = tasks.filter((t) => {
    if (!t || t.category === 'personal') return false;
    const createdYm = (t.createdAt || '').slice(0, 7);
    const dueYm = (t.dueDate || '').slice(0, 7);
    const startYm = (t.startDate || '').slice(0, 7);
    const paidYm = (t.paidAt || '').slice(0, 7);
    if (createdYm === targetYm || dueYm === targetYm || startYm === targetYm || paidYm === targetYm) {
      return true;
    }
    if (targetYm === today.ym && t.status !== 'done' && !t.isPaid && t.status !== 'paid') {
      const originYm = dueYm || createdYm || startYm;
      if (originYm && originYm < targetYm) return true;
    }
    return false;
  });

  const isPaidTask = (t) => Boolean(t.isPaid || t.status === 'paid');
  const totalOrdersValue = round2(monthWorkTasks.reduce((s, t) => s + (Number(t.price) || 0), 0));
  const paidRevenue = round2(
    monthWorkTasks.filter(isPaidTask).reduce((s, t) => s + (Number(t.price) || 0), 0)
  );
  const unpaidCompleted = tasks
    .filter((t) => t && t.category !== 'personal' && t.status === 'done' && !isPaidTask(t))
    .map((t) => {
      const refDate = (t.completedAt || t.dueDate || t.createdAt || today.dateStr).slice(0, 10);
      return {
        id: t.id,
        title: t.title,
        price: round2(t.price),
        dueDate: t.dueDate || null,
        completedAt: t.completedAt || null,
        daysWaiting: Math.max(0, diffDays(today.dateStr, refDate) || 0),
      };
    })
    .sort((a, b) => b.daysWaiting - a.daysWaiting);

  const pendingCompletedPayments = round2(unpaidCompleted.reduce((s, t) => s + t.price, 0));
  const inProgressValue = round2(
    monthWorkTasks
      .filter((t) => t.status !== 'done' && !isPaidTask(t))
      .reduce((s, t) => s + (Number(t.price) || 0), 0)
  );

  // Personal & business recurring bills for target month (matches FinancesView.tsx)
  let billsDeclared = 0;
  let billsPaid = 0;
  let billsPaidCount = 0;
  let taxesZusFromBills = 0;
  for (const bill of fixedBills) {
    const entry = monthEntries[bill.id];
    const amt = getEffectiveBillAmount(bill, entry);
    billsDeclared += amt;
    if (bill.id === 'taxes_zus') {
      taxesZusFromBills = amt;
    }
    if (entry?.paid) {
      billsPaid += amt;
      billsPaidCount++;
    }
  }
  billsDeclared = round2(billsDeclared);
  billsPaid = round2(billsPaid);

  // Business costs (ZUS + tax — prefer taxes_zus bill entry when legacy costs.zus/tax are 0)
  const legacyZus = targetYm === today.ym ? round2(costs.zus) : round2(archivedReport?.financials?.zus || 0);
  const legacyTax = targetYm === today.ym ? round2(costs.tax) : round2(archivedReport?.financials?.tax || 0);
  const totalBusinessCosts = round2(
    legacyZus + legacyTax > 0 ? legacyZus + legacyTax : taxesZusFromBills
  );

  // Total monthly costs matching FinancesView.tsx
  const totalMonthlyCosts =
    billsDeclared > 0
      ? billsDeclared
      : archivedReport?.financials?.totalCosts > 0
      ? round2(archivedReport.financials.totalCosts)
      : totalBusinessCosts;

  return {
    source: 'taskhub_internal_records',
    bankConnected: false,
    today: today.dateStr,
    month: targetYm,
    currency: 'PLN',
    orders: {
      count: monthWorkTasks.length,
      totalOrdersValue,
      paidRevenue,
      inProgressValue,
      pendingCompletedPayments,
      unpaidCompletedCount: unpaidCompleted.length,
      unpaidCompletedOrders: unpaidCompleted,
    },
    businessCosts: {
      zus: legacyZus,
      tax: legacyTax,
      taxesAndZusCombinedBill: taxesZusFromBills,
      totalBusinessCosts,
    },
    monthlyFixedBills: {
      totalDeclared: billsDeclared,
      totalPaid: billsPaid,
      totalUnpaid: round2(Math.max(0, billsDeclared - billsPaid)),
      paidCount: billsPaidCount,
      totalCount: fixedBills.length,
    },
    totalMonthlyCosts,
    netAfterAllMonthlyCosts: round2(paidRevenue - totalMonthlyCosts),
    netAfterBusinessCosts: round2(paidRevenue - totalBusinessCosts),
    archivedMonthlyReport: archivedReport
      ? {
          monthName: archivedReport.monthName,
          financials: archivedReport.financials,
          metrics: archivedReport.metrics,
        }
      : null,
  };
}

async function runListTasksAndDeadlines(args = {}) {
  const today = getWarsawToday();
  const scope = args.scope || 'active';
  const daysAhead = Number.isInteger(args.daysAhead) ? Math.min(90, Math.max(1, args.daysAhead)) : 7;
  const includeSubtasks = Boolean(args.includeSubtasks);
  const limit = Number.isInteger(args.limit) ? Math.min(100, Math.max(1, args.limit)) : 30;

  const validScopes = ['active', 'upcoming', 'overdue', 'done', 'personal', 'all'];
  if (!validScopes.includes(scope)) {
    throw new Error(`Invalid "scope". Allowed values: ${validScopes.join(', ')}`);
  }

  const state = await fetchTaskHubState(['tasks']);
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks') : [];
  const isPaidTask = (t) => Boolean(t.isPaid || t.status === 'paid');

  let filtered = tasks.filter(Boolean);

  if (scope === 'active') {
    filtered = filtered.filter((t) => t.category !== 'personal' && t.status !== 'done' && t.status !== 'paid');
  } else if (scope === 'upcoming') {
    filtered = filtered.filter((t) => {
      if (t.category === 'personal' || t.status === 'done' || t.status === 'paid' || !t.dueDate) return false;
      const d = diffDays(t.dueDate, today.dateStr);
      return d !== null && d <= daysAhead;
    });
  } else if (scope === 'overdue') {
    filtered = filtered.filter((t) => {
      if (t.category === 'personal' || t.status === 'done' || t.status === 'paid' || !t.dueDate) return false;
      const d = diffDays(t.dueDate, today.dateStr);
      return d !== null && d < 0;
    });
  } else if (scope === 'done') {
    filtered = filtered.filter((t) => t.category !== 'personal' && (t.status === 'done' || t.status === 'paid'));
  } else if (scope === 'personal') {
    filtered = filtered.filter((t) => t.category === 'personal' && t.status !== 'done');
  }

  filtered.sort((a, b) => {
    const aWait = a.isWaitingForFeedback ? 1 : 0;
    const bWait = b.isWaitingForFeedback ? 1 : 0;
    if (scope === 'active' && aWait !== bWait) return aWait - bWait;
    return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31');
  });

  const mapped = filtered.slice(0, limit).map((t) => {
    const subtasks = Array.isArray(t.subtasks) ? t.subtasks : [];
    const daysToDeadline = t.dueDate ? diffDays(t.dueDate, today.dateStr) : null;
    const item = {
      id: t.id,
      title: t.title,
      category: t.category || 'work',
      status: t.status,
      priority: t.priority || 'medium',
      price: t.price !== undefined && t.price !== null ? round2(t.price) : null,
      isPaid: isPaidTask(t),
      startDate: t.startDate || null,
      dueDate: t.dueDate || null,
      dueTime: t.dueTime || null,
      daysToDeadline,
      isWaitingForFeedback: Boolean(t.isWaitingForFeedback),
      needsDetails: Boolean(t.needsDetails),
      hasDriveFolder: Boolean(t.driveFolderUrl),
      completedSubtasks: subtasks.filter((s) => s.completed).length,
      totalSubtasks: subtasks.length,
      notes: t.notes ? String(t.notes).slice(0, 300) : null,
    };
    if (includeSubtasks) {
      item.subtasks = subtasks.map((s) => ({ title: s.title, completed: Boolean(s.completed) }));
    }
    return item;
  });

  return {
    today: today.dateStr,
    scope,
    totalMatched: filtered.length,
    returnedCount: mapped.length,
    overdueCount: filtered.filter((t) => t.dueDate && (diffDays(t.dueDate, today.dateStr) ?? 0) < 0 && t.status !== 'done').length,
    needsDetailsCount: filtered.filter((t) => Boolean(t.needsDetails)).length,
    waitingForFeedbackCount: filtered.filter((t) => Boolean(t.isWaitingForFeedback) && t.status !== 'done').length,
    tasks: mapped,
  };
}

async function runGetCostsAndBillsSummary(args = {}) {
  const today = getWarsawToday();
  const targetYm = args.month ? String(args.month).trim() : today.ym;
  const onlyUnpaid = Boolean(args.onlyUnpaid);
  if (!isValidMonth(targetYm)) {
    throw new Error('Invalid "month" parameter. Expected YYYY-MM (e.g. "2026-12").');
  }

  const state = await fetchTaskHubState(['costs', 'fixed_bills', 'monthly_bills', 'mortgage_config']);
  const costs = state.get('costs') && typeof state.get('costs') === 'object' ? state.get('costs') : { zus: 0, tax: 0 };
  const monthlyBills = state.get('monthly_bills') || {};
  const monthEntries = monthlyBills[targetYm] || {};
  const fixedBills = resolveFixedBills(state.get('fixed_bills'), state.get('mortgage_config'), monthEntries);

  const [y, m] = targetYm.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();

  const allBills = fixedBills.map((bill) => {
    const entry = monthEntries[bill.id];
    const amount = getEffectiveBillAmount(bill, entry);
    const paid = Boolean(entry?.paid);
    const dueDay = bill.dueDay === -1 ? daysInMonth : Math.min(bill.dueDay || daysInMonth, daysInMonth);
    let status = paid ? 'paid' : 'upcoming';
    if (!paid && targetYm === today.ym) {
      if (today.day > dueDay) status = 'overdue';
      else if (today.day >= (bill.reminderDay === -1 ? daysInMonth : bill.reminderDay || dueDay)) {
        status = 'due_soon';
      }
    }
    return {
      id: bill.id,
      title: bill.title,
      category: bill.category || 'other',
      amount,
      paid,
      paidAt: entry?.paidAt || null,
      dueDay,
      dueDayDescription: bill.dueDayDescription || null,
      status,
    };
  });

  const totalDeclared = round2(allBills.reduce((s, b) => s + b.amount, 0));
  const totalPaid = round2(allBills.filter((b) => b.paid).reduce((s, b) => s + b.amount, 0));
  const bills = onlyUnpaid ? allBills.filter((b) => !b.paid) : allBills;
  const taxesZusBill = allBills.find((b) => b.id === 'taxes_zus')?.amount || 0;
  const legacyBusinessTotal = round2((Number(costs.zus) || 0) + (Number(costs.tax) || 0));

  return {
    today: today.dateStr,
    month: targetYm,
    currency: 'PLN',
    businessCosts: {
      zus: round2(costs.zus),
      tax: round2(costs.tax),
      taxesAndZusCombinedBill: taxesZusBill,
      total: legacyBusinessTotal > 0 ? legacyBusinessTotal : taxesZusBill,
    },
    totals: {
      totalDeclared,
      totalPaid,
      totalUnpaid: round2(Math.max(0, totalDeclared - totalPaid)),
      paidCount: allBills.filter((b) => b.paid).length,
      unpaidCount: allBills.filter((b) => !b.paid).length,
    },
    bills,
  };
}

async function runGetClientReviewsStatus(args = {}) {
  const statusFilter = args.status || 'all';
  const validStatuses = ['all', 'waiting_client', 'changes_requested', 'approved', 'draft'];
  if (!validStatuses.includes(statusFilter)) {
    throw new Error(`Invalid "status". Allowed values: ${validStatuses.join(', ')}`);
  }

  const state = await fetchTaskHubState(['client_reviews_index']);
  const index = Array.isArray(state.get('client_reviews_index')) ? state.get('client_reviews_index') : [];
  const filtered =
    statusFilter === 'all' ? index : index.filter((r) => r && r.status === statusFilter);

  return {
    filter: statusFilter,
    totalCount: index.length,
    returnedCount: filtered.length,
    changesRequestedCount: index.filter((r) => r?.status === 'changes_requested').length,
    approvedCount: index.filter((r) => r?.status === 'approved').length,
    waitingClientCount: index.filter((r) => r?.status === 'waiting_client').length,
    reviews: filtered.map((r) => ({
      projectTitle: r.projectTitle,
      clientName: r.clientName || null,
      currentRound: r.currentRound || 1,
      status: r.status,
      shotsCount: r.shotsCount || 0,
      approvedShotsCount: r.approvedShotsCount || 0,
      openCommentsCount: r.openCommentsCount || 0,
      updatedAt: r.updatedAt || null,
      lastClientActivityAt: r.lastClientActivityAt || null,
    })),
  };
}

async function runGetMortgageAndGoalsSummary() {
  const state = await fetchTaskHubState([
    'mortgage_config',
    'mortgage_payments',
    'goals_2027',
    'goals_2027_tracker',
  ]);

  const mortgageConfig = state.get('mortgage_config') || {};
  const mortgagePayments = Array.isArray(state.get('mortgage_payments')) ? state.get('mortgage_payments') : [];
  const goals2027 = Array.isArray(state.get('goals_2027')) ? state.get('goals_2027') : [];
  const tracker = state.get('goals_2027_tracker') || {};

  const totalOverpaid = round2(
    mortgagePayments.reduce((sum, p) => sum + (Number(p?.overpayment) || 0), 0)
  );
  const sortedPayments = [...mortgagePayments].sort((a, b) =>
    String(b?.date || '').localeCompare(String(a?.date || ''))
  );
  const lastPayment = sortedPayments[0]
    ? {
        date: sortedPayments[0].date,
        regularInstallment: round2(sortedPayments[0].regularInstallment),
        overpayment: round2(sortedPayments[0].overpayment),
      }
    : null;

  const ikeUnits = typeof tracker.ikeUnits === 'number' ? tracker.ikeUnits : 2;
  const ikeInvestedCost = typeof tracker.ikeInvestedCost === 'number' ? round2(tracker.ikeInvestedCost) : 590;
  const ikeLastPrice = typeof tracker.ikeLastPrice === 'number' ? round2(tracker.ikeLastPrice) : null;

  return {
    currency: 'PLN',
    mortgage: {
      loanName: mortgageConfig.loanName || 'Kredyt hipoteczny',
      originalAmount: round2(mortgageConfig.originalAmount),
      currentRemainingCapital: round2(mortgageConfig.currentRemainingCapital),
      interestRatePercent: Number(mortgageConfig.interestRate) || null,
      regularInstallment: round2(mortgageConfig.regularInstallment),
      targetMonthlyOverpayment: round2(mortgageConfig.targetMonthlyOverpayment),
      totalOverpaid,
      paymentsCount: mortgagePayments.length,
      lastPayment,
    },
    goals2027: {
      ikeEtfSp500: {
        units: ikeUnits,
        investedCost: ikeInvestedCost,
        lastUnitPrice: ikeLastPrice,
        estimatedValue: ikeLastPrice ? round2(ikeUnits * ikeLastPrice) : null,
        checkedMonthsCount: Array.isArray(tracker.ikeCheckedMonths) ? tracker.ikeCheckedMonths.length : 0,
      },
      financialCushion: {
        checkedMonthsCount: Array.isArray(tracker.cushionCheckedMonths) ? tracker.cushionCheckedMonths.length : 0,
      },
      customGoals: {
        completed: goals2027.filter((g) => Boolean(g?.completed)).length,
        total: goals2027.length,
      },
    },
  };
}

// --- Stage 2 Write Tool: create_task_from_email (Create-Only, Strictly Idempotent) ---

const ALLOWED_CREATE_TOP_KEYS = new Set([
  'source',
  'clientName',
  'title',
  'description',
  'amountPln',
  'deadline',
  'priority',
  'needsDetails',
  'dryRun',
]);
const ALLOWED_SOURCE_KEYS = new Set(['system', 'accountEmail', 'threadId', 'messageId', 'subject']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ISO_DATE_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function isValidCalendarDate(dateStr) {
  const m = ISO_DATE_RE.exec(dateStr);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function mapExternalPriorityToInternal(p) {
  if (p === 'low') return 'low';
  if (p === 'high') return 'high';
  return 'medium'; // 'normal' -> TaskHub 'medium'
}

function mapInternalPriorityToExternal(p) {
  if (p === 'low') return 'low';
  if (p === 'high' || p === 'urgent') return 'high';
  return 'normal';
}

function validateCreateTaskFromEmailArgs(rawArgs) {
  const errors = [];
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    throw new McpValidationError('Arguments must be a JSON object.');
  }

  for (const key of Object.keys(rawArgs)) {
    if (!ALLOWED_CREATE_TOP_KEYS.has(key)) {
      errors.push(`Unknown property "${key}" is not allowed.`);
    }
  }

  const src = rawArgs.source;
  if (!src || typeof src !== 'object' || Array.isArray(src)) {
    errors.push('"source" is required and must be an object.');
  } else {
    for (const key of Object.keys(src)) {
      if (!ALLOWED_SOURCE_KEYS.has(key)) {
        errors.push(`Unknown property "source.${key}" is not allowed.`);
      }
    }
    if (src.system !== 'gmail') {
      errors.push('"source.system" must be "gmail".');
    }
    if (typeof src.threadId !== 'string' || src.threadId.trim().length < 1 || src.threadId.trim().length > 200) {
      errors.push('"source.threadId" must be a non-empty string (1-200 chars).');
    }
    if (typeof src.messageId !== 'string' || src.messageId.trim().length < 1 || src.messageId.trim().length > 200) {
      errors.push('"source.messageId" must be a non-empty string (1-200 chars).');
    }
    if (src.accountEmail !== undefined) {
      if (
        typeof src.accountEmail !== 'string' ||
        src.accountEmail.trim().length > 254 ||
        !EMAIL_RE.test(src.accountEmail.trim())
      ) {
        errors.push('"source.accountEmail" must be a valid email address.');
      }
    }
    if (src.subject !== undefined) {
      if (typeof src.subject !== 'string' || src.subject.length > 300) {
        errors.push('"source.subject" must be a string up to 300 characters.');
      }
    }
  }

  if (
    typeof rawArgs.clientName !== 'string' ||
    rawArgs.clientName.trim().length < 1 ||
    rawArgs.clientName.trim().length > 200
  ) {
    errors.push('"clientName" is required and must be a non-empty string (1-200 chars).');
  }

  if (
    typeof rawArgs.title !== 'string' ||
    rawArgs.title.trim().length < 1 ||
    rawArgs.title.trim().length > 300
  ) {
    errors.push('"title" is required and must be a non-empty string (1-300 chars).');
  }

  if (rawArgs.description !== undefined) {
    if (typeof rawArgs.description !== 'string' || rawArgs.description.length > 5000) {
      errors.push('"description" must be a string up to 5000 characters.');
    }
  }

  if (rawArgs.amountPln !== undefined) {
    if (typeof rawArgs.amountPln !== 'number' || !Number.isFinite(rawArgs.amountPln) || rawArgs.amountPln < 0) {
      errors.push('"amountPln" must be a finite number >= 0.');
    }
  }

  if (rawArgs.deadline !== undefined) {
    if (typeof rawArgs.deadline !== 'string' || !isValidCalendarDate(rawArgs.deadline.trim())) {
      errors.push('"deadline" must be a valid calendar date in YYYY-MM-DD format (Europe/Warsaw).');
    }
  }

  if (rawArgs.priority !== undefined) {
    if (!['low', 'normal', 'high'].includes(rawArgs.priority)) {
      errors.push('"priority" must be one of: "low", "normal", "high".');
    }
  }

  if (rawArgs.needsDetails !== undefined && typeof rawArgs.needsDetails !== 'boolean') {
    errors.push('"needsDetails" must be a boolean.');
  }

  if (rawArgs.dryRun !== undefined && typeof rawArgs.dryRun !== 'boolean') {
    errors.push('"dryRun" must be a boolean.');
  }

  if (errors.length > 0) {
    throw new McpValidationError(`Invalid create_task_from_email arguments: ${errors.join(' ')}`, errors);
  }

  const system = src.system;
  const accountEmail = src.accountEmail ? src.accountEmail.trim().toLowerCase() : '';
  const threadId = src.threadId.trim();
  const messageId = src.messageId.trim();
  const subject = src.subject !== undefined ? src.subject.trim() : undefined;

  return {
    source: {
      system,
      accountEmail: accountEmail || undefined,
      threadId,
      messageId,
      subject,
    },
    sourceKey: `${system}:${accountEmail}:${threadId}`,
    clientName: rawArgs.clientName.trim(),
    title: rawArgs.title.trim(),
    description: rawArgs.description !== undefined ? rawArgs.description.trim() : undefined,
    amountPln: rawArgs.amountPln !== undefined ? round2(rawArgs.amountPln) : undefined,
    deadline: rawArgs.deadline !== undefined ? rawArgs.deadline.trim() : undefined,
    priority: rawArgs.priority || 'normal',
    needsDetails: rawArgs.needsDetails ?? false,
    dryRun: rawArgs.dryRun ?? false,
  };
}

function getDbSourceRowKey(sourceKey) {
  if (sourceKey.length <= 180) {
    return `mcp_task_source:${sourceKey}`;
  }
  return `mcp_task_source:sha256:${sha256Hex(sourceKey)}`;
}

function formatTaskForMcpResponse(task, fallbackRecord = null) {
  const src = task || fallbackRecord?.snapshot || {};
  return {
    id: task?.id || fallbackRecord?.taskId || null,
    clientName: task?.clientName || fallbackRecord?.clientName || src.clientName || null,
    title: task?.title || src.title || null,
    description: task?.description ?? src.description ?? null,
    amountPln:
      typeof task?.price === 'number'
        ? round2(task.price)
        : typeof src.amountPln === 'number'
        ? round2(src.amountPln)
        : null,
    deadline: task?.dueDate || src.deadline || null,
    priority: task?.priority
      ? mapInternalPriorityToExternal(task.priority)
      : src.priority || 'normal',
    status: task?.status || src.status || 'in_progress',
    needsDetails: Boolean(task ? task.needsDetails : src.needsDetails),
    sourceKey: task?.sourceKey || fallbackRecord?.sourceKey || null,
  };
}

function detectTaskConflicts(existingTask, incoming, sourceRecord) {
  const current = formatTaskForMcpResponse(existingTask, sourceRecord);
  const differences = [];

  const compareField = (field, existingVal, incomingVal) => {
    if (existingVal !== incomingVal) {
      differences.push({ field, existing: existingVal, incoming: incomingVal });
    }
  };

  compareField('clientName', current.clientName || '', incoming.clientName);
  compareField('title', current.title || '', incoming.title);
  compareField('description', current.description || '', incoming.description || '');
  compareField('amountPln', current.amountPln, incoming.amountPln ?? null);
  compareField('deadline', current.deadline, incoming.deadline ?? null);
  compareField('priority', current.priority, incoming.priority);
  compareField('needsDetails', Boolean(current.needsDetails), Boolean(incoming.needsDetails));

  return differences;
}

function buildDuplicateOrConflictResponse(existingTask, sourceRecord, validated, startedAt) {
  const differences = detectTaskConflicts(existingTask, validated, sourceRecord);
  const formattedTask = formatTaskForMcpResponse(existingTask, sourceRecord);
  const taskId = formattedTask.id;

  if (differences.length > 0) {
    const conflictingFields = differences.map((d) => d.field);
    auditLog({
      event: 'mcp_write_task',
      tool: 'create_task_from_email',
      sourceKey: validated.sourceKey,
      taskId,
      outcome: 'conflict',
      conflictingFields,
      dryRun: validated.dryRun,
      durationMs: Date.now() - startedAt,
    });
    return {
      created: false,
      duplicate: true,
      conflict: true,
      dryRun: validated.dryRun,
      sourceKey: validated.sourceKey,
      conflictingFields,
      differences,
      task: formattedTask,
      ...(existingTask ? {} : { deletedFromTaskList: true }),
    };
  }

  auditLog({
    event: 'mcp_write_task',
    tool: 'create_task_from_email',
    sourceKey: validated.sourceKey,
    taskId,
    outcome: 'duplicate',
    dryRun: validated.dryRun,
    durationMs: Date.now() - startedAt,
  });
  return {
    created: false,
    duplicate: true,
    conflict: false,
    dryRun: validated.dryRun,
    sourceKey: validated.sourceKey,
    task: formattedTask,
    ...(existingTask ? {} : { deletedFromTaskList: true }),
  };
}

async function runCreateTaskFromEmail(rawArgs, startedAt) {
  const validated = validateCreateTaskFromEmailArgs(rawArgs);
  const dbSourceRowKey = getDbSourceRowKey(validated.sourceKey);
  const today = getWarsawToday();
  const nowIso = new Date().toISOString();

  // 1. Check existing sourceKey (both unique DB index row and tasks list)
  const initialState = await fetchTaskHubState([dbSourceRowKey, 'tasks']);
  const existingSourceRecord = initialState.get(dbSourceRowKey) || null;
  const currentTasks = Array.isArray(initialState.get('tasks')) ? initialState.get('tasks') : [];
  const existingTask =
    (existingSourceRecord?.taskId
      ? currentTasks.find((t) => t && t.id === existingSourceRecord.taskId)
      : null) || currentTasks.find((t) => t && t.sourceKey === validated.sourceKey) || null;

  if (existingSourceRecord || existingTask) {
    return buildDuplicateOrConflictResponse(existingTask, existingSourceRecord, validated, startedAt);
  }

  const newTaskId = `mcp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const internalPriority = mapExternalPriorityToInternal(validated.priority);
  const sourceNote = validated.source.subject
    ? `Dodano przez MCP z Gmaila (${validated.source.subject})`
    : 'Dodano przez MCP z Gmaila';

  const newTask = {
    id: newTaskId,
    title: validated.title,
    clientName: validated.clientName,
    ...(validated.description ? { description: validated.description } : {}),
    ...(validated.amountPln !== undefined ? { price: validated.amountPln } : {}),
    startDate: today.dateStr,
    ...(validated.deadline ? { dueDate: validated.deadline } : {}),
    category: 'work',
    priority: internalPriority,
    status: 'in_progress',
    ...(validated.needsDetails ? { needsDetails: true } : {}),
    notes: sourceNote,
    subtasks: [],
    createdAt: nowIso,
    remindByEmail: false,
    isWaitingForFeedback: false,
    sourceKey: validated.sourceKey,
    sourceMeta: {
      system: validated.source.system,
      accountEmail: validated.source.accountEmail || null,
      threadId: validated.source.threadId,
      messageId: validated.source.messageId,
      subject: validated.source.subject || null,
    },
  };

  // 2. dryRun: zero writes to Supabase
  if (validated.dryRun) {
    auditLog({
      event: 'mcp_write_task',
      tool: 'create_task_from_email',
      sourceKey: validated.sourceKey,
      taskId: null,
      outcome: 'dry_run',
      dryRun: true,
      durationMs: Date.now() - startedAt,
    });
    return {
      created: false,
      duplicate: false,
      conflict: false,
      dryRun: true,
      wouldCreate: true,
      sourceKey: validated.sourceKey,
      task: {
        ...formatTaskForMcpResponse(newTask),
        id: null,
      },
    };
  }

  // 3. Atomic DB-level uniqueness lock via PostgreSQL PRIMARY KEY (taskhub_state_pkey)
  const supabase = getSupabaseClient();
  const sourceIndexData = {
    sourceKey: validated.sourceKey,
    taskId: newTaskId,
    system: validated.source.system,
    accountEmail: validated.source.accountEmail || null,
    threadId: validated.source.threadId,
    messageId: validated.source.messageId,
    subject: validated.source.subject || null,
    clientName: validated.clientName,
    createdAt: nowIso,
    snapshot: {
      clientName: validated.clientName,
      title: validated.title,
      description: validated.description || null,
      amountPln: validated.amountPln ?? null,
      deadline: validated.deadline || null,
      priority: validated.priority,
      status: 'in_progress',
      needsDetails: Boolean(validated.needsDetails),
    },
  };

  const { error: lockErr } = await supabase.from('taskhub_state').insert({
    key: dbSourceRowKey,
    data: sourceIndexData,
    updated_at: nowIso,
  });

  if (lockErr) {
    // 23505 = PostgreSQL unique_violation on taskhub_state_pkey (concurrent duplicate call)
    if (lockErr.code === '23505') {
      const freshState = await fetchTaskHubState([dbSourceRowKey, 'tasks']);
      const freshSource = freshState.get(dbSourceRowKey) || null;
      const freshTasks = Array.isArray(freshState.get('tasks')) ? freshState.get('tasks') : [];
      const freshTask =
        (freshSource?.taskId ? freshTasks.find((t) => t && t.id === freshSource.taskId) : null) ||
        freshTasks.find((t) => t && t.sourceKey === validated.sourceKey) ||
        null;
      return buildDuplicateOrConflictResponse(freshTask, freshSource, validated, startedAt);
    }
    throw new Error(`Database sourceKey lock failed: ${lockErr.message}`);
  }

  // 4. Re-read latest tasks and append safely (rollback DB unique lock if write fails)
  try {
    const latestState = await fetchTaskHubState(['tasks']);
    const latestTasks = Array.isArray(latestState.get('tasks')) ? latestState.get('tasks') : [];

    const existingInLatest = latestTasks.find((t) => t && t.sourceKey === validated.sourceKey);
    if (existingInLatest) {
      return buildDuplicateOrConflictResponse(existingInLatest, sourceIndexData, validated, startedAt);
    }

    const updatedTasks = [newTask, ...latestTasks];
    const { error: saveErr } = await supabase.from('taskhub_state').upsert(
      {
        key: 'tasks',
        data: updatedTasks,
        updated_at: nowIso,
      },
      { onConflict: 'key' }
    );

    if (saveErr) {
      throw new Error(`Failed to save task to TaskHub: ${saveErr.message}`);
    }
  } catch (err) {
    await supabase.from('taskhub_state').delete().eq('key', dbSourceRowKey);
    throw err;
  }

  auditLog({
    event: 'mcp_write_task',
    tool: 'create_task_from_email',
    sourceKey: validated.sourceKey,
    taskId: newTaskId,
    outcome: 'created',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    created: true,
    duplicate: false,
    conflict: false,
    dryRun: false,
    sourceKey: validated.sourceKey,
    task: formatTaskForMcpResponse(newTask),
  };
}

async function executeTool(name, args, startedAt) {
  switch (name) {
    case 'get_financial_summary':
      return runGetFinancialSummary(args);
    case 'list_tasks_and_deadlines':
      return runListTasksAndDeadlines(args);
    case 'get_costs_and_bills_summary':
      return runGetCostsAndBillsSummary(args);
    case 'get_client_reviews_status':
      return runGetClientReviewsStatus(args);
    case 'get_mortgage_and_goals_summary':
      return runGetMortgageAndGoalsSummary();
    case 'create_task_from_email':
      return runCreateTaskFromEmail(args, startedAt);
    default:
      return null;
  }
}

async function handleJsonRpcMessage(msg, auth) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return {
      httpStatus: 200,
      payload: {
        jsonrpc: '2.0',
        id: msg?.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' },
      },
    };
  }

  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;
  const startedAt = Date.now();

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    auditLog({ event: 'mcp_notification', method, status: 'ok', durationMs: Date.now() - startedAt });
    return null;
  }

  if (method === 'initialize') {
    const requestedVersion = params?.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
      ? requestedVersion
      : DEFAULT_PROTOCOL_VERSION;

    auditLog({
      event: 'mcp_initialize',
      protocolVersion,
      scope: auth?.scope || 'read',
      status: 'ok',
      durationMs: Date.now() - startedAt,
    });
    return {
      httpStatus: 200,
      payload: {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
          instructions:
            'TaskHub MCP server (Stage 2). Provides 5 read-only internal summary tools (MCP_API_KEY) and 1 idempotent create-only tool create_task_from_email (requires separate MCP_WRITE_API_KEY). Does not connect to any bank account.',
        },
      },
    };
  }

  if (method === 'ping') {
    return { httpStatus: 200, payload: { jsonrpc: '2.0', id, result: {} } };
  }

  if (method === 'tools/list') {
    auditLog({
      event: 'mcp_tools_list',
      toolCount: MCP_TOOLS.length,
      scope: auth?.scope || 'read',
      status: 'ok',
      durationMs: Date.now() - startedAt,
    });
    return {
      httpStatus: 200,
      payload: {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      },
    };
  }

  if (method === 'resources/list') {
    return { httpStatus: 200, payload: { jsonrpc: '2.0', id, result: { resources: [] } } };
  }

  if (method === 'prompts/list') {
    return { httpStatus: 200, payload: { jsonrpc: '2.0', id, result: { prompts: [] } } };
  }

  if (method === 'tools/call') {
    const toolName = typeof params?.name === 'string' ? params.name.trim() : '';
    const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};

    const knownTool = MCP_TOOLS.find((t) => t.name === toolName);
    if (!knownTool) {
      auditLog({ event: 'mcp_tool_call', tool: toolName || 'unknown', status: 'not_found', durationMs: Date.now() - startedAt });
      return {
        httpStatus: 200,
        payload: {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: "${toolName}"` },
        },
      };
    }

    // Strict write-key enforcement: read-only MCP_API_KEY MUST receive HTTP 403 on write tools
    if (WRITE_TOOLS.has(toolName) && auth?.scope !== 'write') {
      const reason = auth?.writeMisconfiguredSameAsRead
        ? 'write_key_equals_read_key'
        : 'read_only_key_forbidden';
      const safeSourceKey =
        toolArgs?.source && typeof toolArgs.source === 'object' && toolArgs.source.threadId
          ? `${String(toolArgs.source.system || 'unknown')}:${String(toolArgs.source.accountEmail || '').toLowerCase()}:${String(toolArgs.source.threadId).trim()}`
          : null;
      auditLog({
        event: 'mcp_write_task',
        tool: toolName,
        sourceKey: safeSourceKey,
        taskId: null,
        outcome: 'rejected',
        reason,
        status: 403,
        durationMs: Date.now() - startedAt,
      });
      return {
        httpStatus: 403,
        payload: {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32003,
            message: auth?.writeMisconfiguredSameAsRead
              ? 'Forbidden: MCP_WRITE_API_KEY must be distinct from MCP_API_KEY.'
              : 'Forbidden: write tool requires MCP_WRITE_API_KEY (read-only MCP_API_KEY is rejected).',
          },
        },
      };
    }

    try {
      const result = await executeTool(toolName, toolArgs, startedAt);
      if (!WRITE_TOOLS.has(toolName)) {
        auditLog({ event: 'mcp_tool_call', tool: toolName, status: 'ok', durationMs: Date.now() - startedAt });
      }
      return {
        httpStatus: 200,
        payload: {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            structuredContent: result,
            isError: false,
          },
        },
      };
    } catch (err) {
      if (err instanceof McpValidationError) {
        auditLog({
          event: WRITE_TOOLS.has(toolName) ? 'mcp_write_task' : 'mcp_tool_call',
          tool: toolName,
          sourceKey: null,
          taskId: null,
          outcome: 'rejected',
          reason: 'validation_error',
          durationMs: Date.now() - startedAt,
        });
        return {
          httpStatus: 200,
          payload: {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32602,
              message: err.message,
              data: { validationErrors: err.details },
            },
          },
        };
      }

      const errMessage = err?.message || 'Tool execution failed';
      auditLog({
        event: WRITE_TOOLS.has(toolName) ? 'mcp_write_task' : 'mcp_tool_call',
        tool: toolName,
        outcome: 'error',
        status: 'error',
        durationMs: Date.now() - startedAt,
      });
      return {
        httpStatus: 200,
        payload: {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ error: errMessage }) }],
            isError: true,
          },
        },
      };
    }
  }

  if (isNotification) return null;

  auditLog({ event: 'mcp_unknown_method', method, status: 'method_not_found', durationMs: Date.now() - startedAt });
  return {
    httpStatus: 200,
    payload: {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: "${method}"` },
    },
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version'
  );
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Protocol-Version, X-RateLimit-Limit, X-RateLimit-Remaining');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Mcp-Protocol-Version', DEFAULT_PROTOCOL_VERSION);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(405).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32000, message: 'Method Not Allowed. Use HTTPS POST with JSON-RPC 2.0.' },
    });
  }

  // 1. Rate limiting (before auth check to protect against brute force)
  const forwarded = String(req.headers['x-forwarded-for'] || '');
  const clientIp = forwarded.split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
  const rate = checkRateLimit(clientIp);
  res.setHeader('X-RateLimit-Limit', String(rate.limit));
  res.setHeader('X-RateLimit-Remaining', String(rate.remaining));

  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    auditLog({ event: 'mcp_rate_limited', status: 429 });
    return res.status(429).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32029, message: `Rate limit exceeded. Retry after ${rate.retryAfterSec}s.` },
    });
  }

  // 2. Bearer API Key Authentication (MCP_API_KEY read-only / MCP_WRITE_API_KEY write)
  const auth = verifyBearerAuth(req);
  if (!auth.ok) {
    if (auth.status === 401) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="taskhub-mcp"');
    }
    auditLog({ event: 'mcp_auth_failed', status: auth.status });
    return res.status(auth.status).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: auth.status === 401 ? -32001 : -32003, message: auth.message },
    });
  }

  // 3. Parse JSON-RPC 2.0 body (single or batch)
  const body = req.body;
  if (!body || (typeof body !== 'object' && !Array.isArray(body))) {
    return res.status(400).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error: expected JSON-RPC 2.0 object or batch array' },
    });
  }

  try {
    if (Array.isArray(body)) {
      if (body.length === 0 || body.length > 20) {
        return res.status(400).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Batch size must be between 1 and 20 requests' },
        });
      }
      const handled = (await Promise.all(body.map((item) => handleJsonRpcMessage(item, auth)))).filter(Boolean);
      if (handled.length === 0) return res.status(202).end();
      const hasForbidden = handled.some((h) => h.httpStatus === 403);
      return res.status(hasForbidden ? 403 : 200).json(handled.map((h) => h.payload));
    }

    const handled = await handleJsonRpcMessage(body, auth);
    if (!handled) {
      return res.status(202).end();
    }
    return res.status(handled.httpStatus || 200).json(handled.payload);
  } catch (err) {
    auditLog({ event: 'mcp_unhandled_error', status: 500 });
    return res.status(500).json({
      jsonrpc: '2.0',
      id: body?.id ?? null,
      error: { code: -32603, message: 'Internal MCP server error' },
    });
  }
}
