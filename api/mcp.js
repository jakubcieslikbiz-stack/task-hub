// Vercel Serverless Function: MCP (Model Context Protocol) Endpoint for TaskHub
// Transport: Streamable HTTP (JSON-RPC 2.0 over HTTPS POST)
// Auth:
//   - MCP_API_KEY       -> Read-only scope (5 read-only tools; write tools rejected with HTTP 403)
//   - MCP_WRITE_API_KEY -> Write scope (must be distinct from MCP_API_KEY; enables Stage 2 create_task_from_email)
//   Both support comma-separated keys for zero-downtime rotation. Zero secrets or email bodies ever logged.

import crypto from 'node:crypto';
import { emitTaskHubEvent, MCP_EVENTS_KEY, VALID_EVENT_TYPES } from './_lib/events.js';
import {
  applySecurityHeaders,
  hashForAudit,
  isSafeAppsScriptUrl,
  sanitizeErrorMessage,
} from './_lib/security.js';
import { getSupabaseServerClient } from './_lib/supabaseServer.js';
import {
  CLIENT_REVIEW_KEY_PREFIX,
  CLIENT_REVIEWS_INDEX_KEY,
  CLIENT_UPLOADS_INDEX_KEY,
  DEFAULT_ROOT_FOLDER,
  DRIVE_SETTINGS_KEY,
  PUBLIC_BASE_URL,
  UNIVERSAL_UPLOAD_URL,
  callAppsScriptJson,
  computeReviewStatusServer,
  extractEmailPrefix,
  extractFolderIdFromUrl,
  getClientReviewPublicUrl,
  getClientUploadPublicUrl,
  syncShotsIntoClientReview,
} from './_lib/driveReviewSync.js';
import { buildTaskEmailContent, sendClientGmailEmail } from './_lib/clientGmailSender.js';
import {
  CLIENTS_KEY,
  VALID_CLIENT_SOURCES,
  computeClientStats,
  matchClientRecord,
  mergeClientRecords,
  normalizeClientName,
  normalizeEmail,
  normalizeTaxId,
  planClientUpsert,
  summarizeClientBrief,
} from './_lib/clients.js';

const SERVER_INFO = {
  name: 'taskhub-mcp',
  version: '6.5.0',
};

// Sliding-window bulk client read monitor (protects 250+ CRM records from scraping/mass export)
const CLIENT_EXPORT_WINDOW_MS = 5 * 60_000;
const CLIENT_LIST_MIN_WINDOW_MS = 60_000;
const clientExportBuckets = new Map();
const lastExportAlertAt = new Map();

function checkAndRecordClientsRead(actorKey, requestedLimit) {
  const now = Date.now();
  const minStart = now - CLIENT_LIST_MIN_WINDOW_MS;
  const winStart = now - CLIENT_EXPORT_WINDOW_MS;
  const entries = (clientExportBuckets.get(actorKey) || []).filter((e) => e.ts > winStart);

  const callsLastMin = entries.filter((e) => e.ts > minStart).length;
  const recordsLast5Min = entries.reduce((sum, e) => sum + e.count, 0);

  const maxCallsPerMin = Math.max(5, parseInt(process.env.MCP_CLIENTS_LIST_MAX_PER_MIN || '12', 10) || 12);
  const maxRecordsPer5Min = Math.max(100, parseInt(process.env.MCP_CLIENTS_EXPORT_MAX_5MIN || '350', 10) || 350);
  const alertThreshold5Min = Math.max(50, parseInt(process.env.MCP_CLIENTS_EXPORT_ALERT_5MIN || '200', 10) || 200);

  if (callsLastMin >= maxCallsPerMin || recordsLast5Min + requestedLimit > maxRecordsPer5Min) {
    clientExportBuckets.set(actorKey, entries);
    return {
      allowed: false,
      shouldAlert: true,
      recordsLast5Min,
      callsLastMin,
      retryAfterSec: 60,
    };
  }

  return {
    allowed: true,
    shouldAlert: recordsLast5Min + requestedLimit > alertThreshold5Min,
    recordsLast5Min,
    callsLastMin,
    entries,
    commit(actualCount) {
      entries.push({ ts: Date.now(), count: actualCount });
      clientExportBuckets.set(actorKey, entries);
      if (clientExportBuckets.size > 200) {
        for (const [k, arr] of clientExportBuckets.entries()) {
          if (arr.length === 0 || arr[arr.length - 1].ts <= winStart) clientExportBuckets.delete(k);
        }
      }
    },
  };
}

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

  // Supports zero-downtime key rotation via comma-separated lists OR dedicated *_NEXT env vars
  const readKeys = [
    ...parseKeyList(process.env.MCP_API_KEY),
    ...parseKeyList(process.env.MCP_API_KEY_NEXT),
  ];
  const writeKeys = [
    ...parseKeyList(process.env.MCP_WRITE_API_KEY),
    ...parseKeyList(process.env.MCP_WRITE_API_KEY_NEXT),
  ];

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
  return getSupabaseServerClient();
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
    dueDayDescription: 'Zawsze do 25. każdego miesiąca',
    dueDay: 25,
    reminderDay: 23,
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
          let next =
            def && bill.defaultAmount === undefined && def.defaultAmount !== undefined
              ? { ...bill, defaultAmount: def.defaultAmount }
              : { ...bill };
          if (next.id === 'electricity' && next.dueDay === -1 && def) {
            next = {
              ...next,
              dueDay: def.dueDay,
              dueDayDescription: def.dueDayDescription,
              reminderDay: def.reminderDay,
            };
          }
          return next;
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

const WRITE_NON_DESTRUCTIVE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

const WRITE_DESTRUCTIVE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

const WRITE_TOOLS = new Set([
  'create_task_from_email',
  'create_task',
  'update_task',
  'delete_task',
  'update_monthly_bill',
  'add_mortgage_payment',
  'update_mortgage_payment',
  'delete_mortgage_payment',
  'manage_note',
  'update_goal_2027',
  'ensure_task_drive_folder',
  'create_or_refresh_client_review',
  'send_task_email',
  'upsert_invoice',
  'update_invoice_payment',
  'delete_invoice',
  'upsert_client',
  'update_client',
  'merge_clients',
  'delete_client',
]);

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
      'Read-only. Returns TaskHub internal mortgage tracker stats (remaining capital, interest rate, regular installment, overpayment pacing) plus FULL 2027 goals details: IKE ETF S&P 500 and Financial Cushion monthly/annual targets and checked months, 2027 annual revenue (300k PLN) and mortgage average overpayment (5k PLN/mo) targets, custom goals list (id, title, category, targetQuarter, deadline, status, notes), and a unified goals2027.goals array.',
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
        clientId: { type: 'string', minLength: 1, maxLength: 120, description: 'Optional existing TaskHub client ID.' },
        clientName: { type: 'string', minLength: 1, maxLength: 200 },
        clientEmail: {
          type: 'string',
          format: 'email',
          maxLength: 254,
          description: 'Optional client email address saved directly to task.clientEmail.',
        },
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
  {
    name: 'list_notes',
    description:
      'Read-only. Lists all TaskHub panel notes and custom 2027 goals (with IDs, titles, content, and completion status) so they can be referenced before editing.',
    inputSchema: {
      type: 'object',
      properties: {
        includeGoals: {
          type: 'boolean',
          default: true,
          description: 'Whether to also return the list of custom 2027 goals with IDs.',
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'create_task',
    description:
      'Creates a new TaskHub work order or personal errand directly from chat (no Gmail thread required). Requires MCP_WRITE_API_KEY (read-only key rejected with 403). Supports dryRun preview.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 300 },
        category: { type: 'string', enum: ['work', 'personal'], default: 'work' },
        clientId: { type: 'string', minLength: 1, maxLength: 120, description: 'Optional existing TaskHub client ID.' },
        clientName: { type: 'string', minLength: 1, maxLength: 200 },
        clientEmail: { type: 'string', format: 'email' },
        description: { type: 'string', maxLength: 5000 },
        notes: { type: 'string', maxLength: 5000 },
        price: { type: 'number', minimum: 0, description: 'Order price in PLN (alias: amountPln).' },
        amountPln: { type: 'number', minimum: 0, description: 'Alias for price in PLN.' },
        startDate: {
          type: 'string',
          format: 'date',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$',
        },
        dueDate: {
          type: 'string',
          format: 'date',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$',
          description: 'Deadline date in YYYY-MM-DD format (alias: deadline).',
        },
        deadline: {
          type: 'string',
          format: 'date',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$',
          description: 'Alias for dueDate in YYYY-MM-DD format.',
        },
        dueTime: {
          type: 'string',
          pattern: '^([01]\\d|2[0-3]):[0-5]\\d$',
          description: 'Optional time in HH:MM format.',
        },
        priority: {
          type: 'string',
          enum: ['low', 'normal', 'medium', 'high', 'urgent'],
          default: 'normal',
        },
        status: {
          type: 'string',
          enum: ['todo', 'in_progress', 'done', 'paid'],
          description: 'Defaults to "in_progress" for work and "todo" for personal.',
        },
        isPaid: { type: 'boolean', default: false },
        isWaitingForFeedback: { type: 'boolean', default: false },
        needsDetails: { type: 'boolean', default: false },
        driveFolderUrl: { type: 'string', maxLength: 1000 },
        recurrence: { type: 'string', enum: ['daily', 'weekly', 'monthly'] },
        subtasks: {
          type: 'array',
          items: { type: 'string', minLength: 1, maxLength: 300 },
          maxItems: 50,
        },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['title'],
      additionalProperties: false,
    },
    annotations: WRITE_NON_DESTRUCTIVE_ANNOTATIONS,
  },
  {
    name: 'update_task',
    description:
      'Updates any field of an existing TaskHub task (work order or personal errand) — including clientEmail, clientName, title, price, dates, priority, status, isPaid, isWaitingForFeedback, needsDetails, notes/appendNote, driveFolderUrl, and subtasks. Match by taskId (preferred) or unambiguous taskTitle. Requires MCP_WRITE_API_KEY. Supports dryRun preview.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', minLength: 1, maxLength: 120, description: 'Exact ID of the task to update.' },
        taskTitle: {
          type: 'string',
          minLength: 1,
          maxLength: 300,
          description: 'Alternative lookup by task title when taskId is unknown (fails if ambiguous).',
        },
        title: { type: 'string', minLength: 1, maxLength: 300 },
        category: { type: 'string', enum: ['work', 'personal'] },
        clientId: { type: ['string', 'null'], maxLength: 120, description: 'Link to an existing client ID (or null to unlink).' },
        clientName: { type: ['string', 'null'], maxLength: 200 },
        clientEmail: { type: ['string', 'null'], maxLength: 254, description: 'Client email address (or null to clear).' },
        description: { type: ['string', 'null'], maxLength: 5000 },
        notes: { type: ['string', 'null'], maxLength: 5000, description: 'Replaces notes (or null to clear).' },
        appendNote: { type: 'string', minLength: 1, maxLength: 2000, description: 'Appends a new line to existing notes without overwriting.' },
        price: { type: ['number', 'null'], minimum: 0, description: 'Order price in PLN (or null to clear).' },
        amountPln: { type: ['number', 'null'], minimum: 0, description: 'Alias for price.' },
        startDate: { type: ['string', 'null'], description: 'YYYY-MM-DD or null to clear.' },
        dueDate: { type: ['string', 'null'], description: 'YYYY-MM-DD or null to clear (alias: deadline).' },
        deadline: { type: ['string', 'null'], description: 'Alias for dueDate (YYYY-MM-DD or null).' },
        dueTime: { type: ['string', 'null'], description: 'HH:MM or null to clear.' },
        priority: { type: 'string', enum: ['low', 'normal', 'medium', 'high', 'urgent'] },
        status: { type: 'string', enum: ['todo', 'in_progress', 'done', 'paid'] },
        isPaid: { type: 'boolean' },
        isWaitingForFeedback: { type: 'boolean' },
        needsDetails: { type: 'boolean' },
        driveFolderUrl: { type: ['string', 'null'], maxLength: 1000 },
        recurrence: { type: ['string', 'null'], enum: ['daily', 'weekly', 'monthly', null] },
        addSubtasks: {
          type: 'array',
          items: { type: 'string', minLength: 1, maxLength: 300 },
          maxItems: 30,
        },
        toggleSubtasks: {
          type: 'array',
          maxItems: 30,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', minLength: 1, maxLength: 120 },
              title: { type: 'string', minLength: 1, maxLength: 300 },
              completed: { type: 'boolean' },
            },
            required: ['completed'],
            additionalProperties: false,
          },
        },
        removeSubtasks: {
          type: 'array',
          items: { type: 'string', minLength: 1, maxLength: 300 },
          maxItems: 30,
          description: 'Subtask IDs or exact titles to remove.',
        },
        dryRun: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
    annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
  },
  {
    name: 'delete_task',
    description:
      'Permanently deletes a TaskHub task by taskId. Requires MCP_WRITE_API_KEY and explicit confirm: true. Supports dryRun preview.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', minLength: 1, maxLength: 120 },
        confirm: { type: 'boolean', description: 'Must be true to execute deletion (unless dryRun is true).' },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['taskId', 'confirm'],
      additionalProperties: false,
    },
    annotations: WRITE_DESTRUCTIVE_ANNOTATIONS,
  },
  {
    name: 'update_monthly_bill',
    description:
      'Updates a monthly recurring bill in TaskHub (mark paid/unpaid, update amount in PLN, or add notes) using atomic read-merge-write with updatedAt timestamp. Requires MCP_WRITE_API_KEY. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        billId: {
          type: 'string',
          minLength: 1,
          maxLength: 80,
          description: 'Bill ID: rent, electricity, accounting, mortgage_installment, mortgage_overpayment, taxes_zus, or custom bill ID.',
        },
        month: {
          type: 'string',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])$',
          description: 'Optional YYYY-MM month (defaults to current Europe/Warsaw month).',
        },
        amount: { type: 'number', minimum: 0, description: 'Optional bill amount in PLN.' },
        paid: { type: 'boolean', description: 'Optional paid/unpaid flag.' },
        notes: { type: ['string', 'null'], maxLength: 500 },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['billId'],
      additionalProperties: false,
    },
    annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
  },
  {
    name: 'add_mortgage_payment',
    description:
      'Logs a mortgage regular installment and/or capital overpayment in TaskHub, optionally reducing currentRemainingCapital and syncing monthly_bills.mortgage_overpayment. Requires MCP_WRITE_API_KEY. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          format: 'date',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$',
          description: 'Payment date YYYY-MM-DD (defaults to today Europe/Warsaw).',
        },
        regularInstallment: { type: 'number', minimum: 0, default: 0 },
        overpayment: { type: 'number', minimum: 0, default: 0 },
        notes: { type: 'string', maxLength: 500 },
        updateRemainingCapital: {
          type: 'boolean',
          default: true,
          description: 'If true and overpayment > 0, subtracts overpayment from mortgage_config.currentRemainingCapital.',
        },
        syncMonthlyBill: {
          type: 'boolean',
          default: true,
          description: 'If true and overpayment > 0, syncs monthly_bills[YYYY-MM].mortgage_overpayment.',
        },
        dryRun: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
    annotations: WRITE_NON_DESTRUCTIVE_ANNOTATIONS,
  },
  {
    name: 'update_mortgage_payment',
    description:
      'Updates an existing mortgage payment/overpayment entry by exact payment ID (e.g. removing a duplicate overpayment while keeping the regular installment, or correcting date/notes). Adjusts mortgage_config.currentRemainingCapital by the overpayment delta and resyncs monthly_bills.mortgage_overpayment. Requires MCP_WRITE_API_KEY. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', minLength: 1, maxLength: 120, description: 'Exact mortgage payment ID from get_mortgage_and_goals_summary.' },
        date: {
          type: 'string',
          format: 'date',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$',
          description: 'Updated payment date YYYY-MM-DD.',
        },
        regularInstallment: { type: 'number', minimum: 0 },
        overpayment: { type: 'number', minimum: 0 },
        notes: { type: ['string', 'null'], maxLength: 500 },
        updateRemainingCapital: {
          type: 'boolean',
          default: true,
          description: 'If true, adjusts mortgage_config.currentRemainingCapital by (oldOverpayment - newOverpayment).',
        },
        syncMonthlyBill: {
          type: 'boolean',
          default: true,
          description: 'If true, recalculates monthly_bills[billingMonth].mortgage_overpayment for affected billing month(s).',
        },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
  },
  {
    name: 'delete_mortgage_payment',
    description:
      'Deletes a mortgage payment/overpayment entry by exact payment ID, restoring overpayment to mortgage_config.currentRemainingCapital and resyncing monthly_bills.mortgage_overpayment. Strictly requires confirm: true for real deletion (dryRun: true previews changes without writing). Requires MCP_WRITE_API_KEY.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', minLength: 1, maxLength: 120, description: 'Exact mortgage payment ID from get_mortgage_and_goals_summary.' },
        revertRemainingCapital: {
          type: 'boolean',
          default: true,
          description: 'If true, adds deleted overpayment back to mortgage_config.currentRemainingCapital.',
        },
        revertRegularPrincipal: {
          type: 'boolean',
          default: false,
          description: 'If true and deleted entry had regularInstallment > 0, also restores estimated regular principal part (keep false for entries added via MCP add_mortgage_payment).',
        },
        syncMonthlyBill: {
          type: 'boolean',
          default: true,
          description: 'If true, recalculates monthly_bills[billingMonth].mortgage_overpayment from remaining payments.',
        },
        confirm: {
          type: 'boolean',
          default: false,
          description: 'MUST be true for real deletion when dryRun is false.',
        },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: WRITE_DESTRUCTIVE_ANNOTATIONS,
  },
  {
    name: 'manage_note',
    description:
      'Creates, updates, appends to, or deletes a TaskHub panel note. Requires MCP_WRITE_API_KEY (delete requires confirm: true). Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'update', 'delete'] },
        noteId: { type: 'string', minLength: 1, maxLength: 120, description: 'Required for update/delete.' },
        title: { type: 'string', minLength: 1, maxLength: 200 },
        content: { type: 'string', maxLength: 10000 },
        appendContent: { type: 'string', minLength: 1, maxLength: 5000 },
        confirm: { type: 'boolean', description: 'Must be true when action is "delete".' },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: WRITE_NON_DESTRUCTIVE_ANNOTATIONS,
  },
  {
    name: 'update_goal_2027',
    description:
      'Manages 2027 goals and monthly IKE ETFSP500 / financial cushion tracker in TaskHub. Requires MCP_WRITE_API_KEY. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'add_goal',
            'toggle_goal',
            'delete_goal',
            'set_ike_month',
            'set_cushion_month',
            'update_ike_stats',
          ],
        },
        goalId: { type: 'string', minLength: 1, maxLength: 120 },
        title: { type: 'string', minLength: 1, maxLength: 300 },
        category: { type: 'string', enum: ['business', 'finance', 'health', 'personal', 'travel'] },
        targetQuarter: { type: 'string', enum: ['Q1', 'Q2', 'Q3', 'Q4'] },
        notes: { type: 'string', maxLength: 1000 },
        completed: { type: 'boolean' },
        month: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' },
        checked: { type: 'boolean' },
        ikeUnits: { type: 'number', minimum: 0 },
        ikeInvestedCost: { type: 'number', minimum: 0 },
        ikeLastPrice: { type: 'number', minimum: 0 },
        confirm: { type: 'boolean', description: 'Must be true when action is "delete_goal".' },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['action'],
      additionalProperties: false,
    },
    annotations: WRITE_NON_DESTRUCTIVE_ANNOTATIONS,
  },
  {
    name: 'get_client_review',
    description:
      'Read-only. Returns the active Client Review page details for a specific task (by taskId, taskTitle, or reviewToken), including clientReviewUrl, status, currentRound, shotsCount, approvedShotsCount, openCommentsCount, lastClientActivityAt, and per-shot open client comments.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', minLength: 1, maxLength: 120 },
        taskTitle: { type: 'string', minLength: 1, maxLength: 300 },
        reviewToken: { type: 'string', minLength: 1, maxLength: 80 },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'ensure_task_drive_folder',
    description:
      'Idempotently ensures the standard JC Studio Google Drive folder structure exists for an existing TaskHub task (client folder named from email prefix + 4 subfolders: Dokumentacja [private], Ujęcia wstępne, Korekty, Ujęcia finalne [shared by link]). If the task already has a linked Drive folder and subfolders, returns existing links without creating duplicates. Saves driveFolderUrl and driveSubfolders (including finalsUrl) on the task and emits a drive_folder_ensured event. Requires MCP_WRITE_API_KEY. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: {
          type: 'string',
          minLength: 1,
          maxLength: 120,
          description: 'Exact TaskHub task ID.',
        },
        dryRun: {
          type: 'boolean',
          default: false,
          description: 'If true, reports whether the Drive folder already exists or would be created without creating folders or modifying Supabase.',
        },
      },
      required: ['taskId'],
      additionalProperties: false,
    },
    annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
  },
  {
    name: 'create_or_refresh_client_review',
    description:
      'Creates or idempotently refreshes the Client Review page for an existing TaskHub task by importing renders from its linked Google Drive folder ("Ujęcia wstępne" = Round 1, "Korekty" = Round 2+). Never duplicates an existing review or shot. Also captures finalsUrl ("Ujęcia finalne"). Requires MCP_WRITE_API_KEY. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', minLength: 1, maxLength: 120 },
        taskTitle: { type: 'string', minLength: 1, maxLength: 300 },
        roundType: {
          type: 'string',
          enum: ['auto', 'initial', 'revision'],
          default: 'auto',
          description: 'auto (import both initial & revision), initial (Ujęcia wstępne -> Round 1), revision (Korekty -> Round 2+).',
        },
        dryRun: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
    annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
  },
  {
    name: 'send_task_email',
    description:
      'Sends a polished client email directly from jc.visualization.studio@gmail.com with hidden clickable link and official JC Studio HTML signature. Types: materials_upload (universal/project upload link), client_review (active Client Review link), finals (Google Drive Ujęcia finalne 4K link). Protected against duplicate sends per (taskId, type, round) unless forceResend: true or testTo is set. Requires MCP_WRITE_API_KEY. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', minLength: 1, maxLength: 120 },
        taskTitle: { type: 'string', minLength: 1, maxLength: 300 },
        type: { type: 'string', enum: ['materials_upload', 'client_review', 'finals'] },
        testTo: {
          type: 'string',
          format: 'email',
          maxLength: 254,
          description: 'Optional override recipient for safe test delivery (does not mark production send as alreadySent).',
        },
        customSubject: { type: 'string', minLength: 1, maxLength: 200 },
        customIntro: { type: 'string', minLength: 1, maxLength: 2000 },
        forceResend: { type: 'boolean', default: false },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['type'],
      additionalProperties: false,
    },
    annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
  },
  {
    name: 'list_events',
    description:
      'Read-only. Returns recent TaskHub workflow events (materials_uploaded, drive_folder_ensured, renders_imported, client_review_feedback, client_review_approved, finals_ready, task_email_sent, invoice_upserted, invoice_paid, client_created, client_updated, client_merged, month_closed, security_alert) with cursor support (afterEventId or since) so the assistant does not need to poll Gmail/Drive/Tasks separately.',
    inputSchema: {
      type: 'object',
      properties: {
        afterEventId: { type: 'string', minLength: 1, maxLength: 80, description: 'Return only events newer than this event ID.' },
        since: { type: 'string', description: 'Optional ISO-8601 timestamp lower bound.' },
        types: {
          type: 'array',
          items: {
            type: 'string',
            enum: VALID_EVENT_TYPES,
          },
          maxItems: 15,
        },
        taskId: { type: 'string', minLength: 1, maxLength: 120 },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'list_invoices',
    description:
      'Read-only. Lists TaskHub sales invoices (e.g. from inFakt emails) with linked task, client, gross/net/VAT amounts, separate paymentDueDate, status, effectiveStatus, daysToPaymentDue (negative when overdue), and unpaid/overdue totals.',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['all', 'issued', 'partially_paid', 'paid', 'overdue', 'cancelled'],
          default: 'all',
        },
        taskId: { type: 'string', minLength: 1, maxLength: 120 },
        clientId: { type: 'string', minLength: 1, maxLength: 120 },
        clientEmail: { type: 'string', format: 'email', maxLength: 254 },
        dueBefore: {
          type: 'string',
          format: 'date',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$',
        },
        dueAfter: {
          type: 'string',
          format: 'date',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$',
        },
        onlyUnpaid: { type: 'boolean', default: false },
        limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'upsert_invoice',
    description:
      'Creates or updates a sales invoice record (from inFakt API read-only, inFakt email, or manual entry) linked optionally to a TaskHub task and client. Idempotent by invoiceNumber, sourceExternalId (inFakt ID), and sourceMessageId (DB unique index protected). When source is "infakt_api" and allowOverwrite is false (default), NEVER overwrites manual edits or payment status in TaskHub on re-detection — only backfills empty fields and reports preservedManualFields/paymentStatusDiff. Keeps paymentDueDate separate from task.dueDate. Never stores bank account or card numbers. Requires MCP_WRITE_API_KEY. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: ['string', 'null'], maxLength: 120, description: 'Optional TaskHub task ID (omit or null if not unambiguously matched).' },
        taskTitle: { type: 'string', minLength: 1, maxLength: 300, description: 'Optional unambiguous task title lookup.' },
        invoiceNumber: { type: 'string', minLength: 1, maxLength: 100 },
        source: { type: 'string', enum: ['infakt_api', 'infakt_email', 'manual'], default: 'infakt_api' },
        sourceExternalId: { type: 'string', minLength: 1, maxLength: 120, description: 'Optional external invoice ID from inFakt API for strict deduplication.' },
        sourceMessageId: { type: 'string', minLength: 1, maxLength: 200 },
        sourceThreadId: { type: 'string', minLength: 1, maxLength: 200 },
        clientId: { type: 'string', minLength: 1, maxLength: 120, description: 'Optional known TaskHub client ID.' },
        clientName: { type: 'string', minLength: 1, maxLength: 200 },
        clientEmail: { type: 'string', format: 'email', maxLength: 254 },
        clientTaxId: { type: 'string', maxLength: 40, description: 'Client NIP / Tax ID if present.' },
        clientPhone: { type: 'string', maxLength: 50, description: 'Optional client phone number.' },
        clientAddress: { type: 'string', maxLength: 500, description: 'Optional client address from invoice.' },
        issueDate: {
          type: 'string',
          format: 'date',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$',
        },
        saleDate: {
          type: 'string',
          format: 'date',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$',
        },
        paymentDueDate: {
          type: 'string',
          format: 'date',
          pattern: '^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$',
          description: 'Invoice payment due date in YYYY-MM-DD (Europe/Warsaw), independent from task.dueDate.',
        },
        netAmountPln: { type: 'number', minimum: 0 },
        vatAmountPln: { type: 'number', minimum: 0 },
        grossAmountPln: { type: 'number', minimum: 0 },
        currency: { type: 'string', minLength: 3, maxLength: 10, default: 'PLN' },
        status: {
          type: 'string',
          enum: ['issued', 'partially_paid', 'paid', 'overdue', 'cancelled'],
          default: 'issued',
        },
        paidAmountPln: { type: 'number', minimum: 0 },
        paidAt: { type: 'string', maxLength: 40 },
        pdfUrl: { type: 'string', maxLength: 1000 },
        notes: { type: 'string', maxLength: 2000 },
        syncTaskPaid: {
          type: 'boolean',
          default: false,
          description: 'If true and status is "paid" with a linked taskId, sets task.isPaid = true without changing task.status.',
        },
        allowOverwrite: {
          type: 'boolean',
          default: false,
          description: 'For source="infakt_api", defaults to false so re-detection NEVER overwrites manual edits or payment status in TaskHub. Pass true only after explicit user confirmation.',
        },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['invoiceNumber', 'paymentDueDate', 'grossAmountPln'],
      additionalProperties: false,
    },
    annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
  },
  {
    name: 'update_invoice_payment',
    description:
      'Updates payment status of an existing invoice (issued, partially_paid, paid, overdue, cancelled) after user confirmation. Returns before/after diff in dryRun and live modes. When marked paid for a linked task (and syncTaskPaid is true, default), sets task.isPaid = true without modifying task.status. Requires MCP_WRITE_API_KEY. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        invoiceId: { type: 'string', minLength: 1, maxLength: 120 },
        invoiceNumber: { type: 'string', minLength: 1, maxLength: 100 },
        status: { type: 'string', enum: ['issued', 'partially_paid', 'paid', 'overdue', 'cancelled'] },
        paidAmountPln: { type: 'number', minimum: 0 },
        paidAt: { type: 'string', maxLength: 40 },
        paymentSource: { type: 'string', enum: ['infakt_api', 'manual'], default: 'manual', description: 'Origin of payment status confirmation (e.g. infakt_api after Jakub confirmed).' },
        syncTaskPaid: {
          type: 'boolean',
          default: true,
          description: 'When status is "paid" and invoice is linked to a task, sets task.isPaid = true (without changing task.status).',
        },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['status'],
      additionalProperties: false,
    },
    annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
  },
  {
    name: 'delete_invoice',
    description:
      'Permanently deletes an invoice record by invoiceId or invoiceNumber. Requires MCP_WRITE_API_KEY and explicit confirm: true. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        invoiceId: { type: 'string', minLength: 1, maxLength: 120 },
        invoiceNumber: { type: 'string', minLength: 1, maxLength: 100 },
        confirm: { type: 'boolean', description: 'Must be true to delete (unless dryRun is true).' },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['confirm'],
      additionalProperties: false,
    },
    annotations: WRITE_DESTRUCTIVE_ANNOTATIONS,
  },
  {
    name: 'list_clients',
    description:
      'Read-only. Lists TaskHub clients with search by name/NIP/email, archived filter, sorting, and live dynamically computed financial statistics (invoicesCount, totalGrossPln, paidTotalPln, unpaidTotalPln, overdueTotalPln, lastInvoiceDate, nearestUnpaidPaymentDueDate, tasksCount).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 200, description: 'Search substring across client name, normalized NIP, and email.' },
        includeArchived: { type: 'boolean', default: false },
        onlyWithReceivables: { type: 'boolean', default: false },
        sortBy: {
          type: 'string',
          enum: ['name', 'lastInvoiceDate', 'totalGrossPln', 'unpaidTotalPln', 'overdueTotalPln', 'invoicesCount', 'updatedAt'],
          default: 'lastInvoiceDate',
        },
        sortOrder: { type: 'string', enum: ['asc', 'desc'], default: 'desc' },
        offset: { type: 'integer', minimum: 0, default: 0, description: 'Pagination offset (0-based).' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 25, description: 'Page size (max 50 to prevent mass export).' },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_client',
    description:
      'Read-only. Fetches one client by clientId, NIP (taxId), email, or unambiguous name — returning contact details, live statistics, full invoice history, and linked tasks (including clientReviewUrl, driveFolderUrl, and finalsUrl).',
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1, maxLength: 120 },
        taxId: { type: 'string', minLength: 3, maxLength: 40 },
        email: { type: 'string', format: 'email', maxLength: 254 },
        name: { type: 'string', minLength: 1, maxLength: 200 },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'upsert_client',
    description:
      'Creates or updates a client record with strict deduplication by NIP -> email -> Polish-aware name and conflict protection (never auto-merges conflicting NIP/email). Requires MCP_WRITE_API_KEY. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1, maxLength: 120 },
        name: { type: 'string', minLength: 1, maxLength: 200 },
        taxId: { type: 'string', maxLength: 40 },
        email: { type: 'string', format: 'email', maxLength: 254 },
        phone: { type: 'string', maxLength: 50 },
        address: { type: 'string', maxLength: 500 },
        notes: { type: 'string', maxLength: 5000 },
        source: { type: 'string', enum: ['infakt_invoice', 'task', 'manual'], default: 'manual' },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['name'],
      additionalProperties: false,
    },
    annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
  },
  {
    name: 'update_client',
    description:
      'Updates an existing client by exact clientId (name, taxId, email, phone, address, notes, appendNote, isArchived). Validates against NIP/email conflicts with other clients. Requires MCP_WRITE_API_KEY. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1, maxLength: 120 },
        name: { type: 'string', minLength: 1, maxLength: 200 },
        taxId: { type: ['string', 'null'], maxLength: 40 },
        email: { type: ['string', 'null'], maxLength: 254 },
        phone: { type: ['string', 'null'], maxLength: 50 },
        address: { type: ['string', 'null'], maxLength: 500 },
        notes: { type: ['string', 'null'], maxLength: 5000 },
        appendNote: { type: 'string', minLength: 1, maxLength: 2000 },
        isArchived: { type: 'boolean' },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['clientId'],
      additionalProperties: false,
    },
    annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
  },
  {
    name: 'merge_clients',
    description:
      'Merges duplicate client sourceClientId into targetClientId: transfers all invoices and tasks to target, merges contact fields & notes, records mergedFromIds audit trail, and recomputes stats. Requires MCP_WRITE_API_KEY and explicit confirm: true. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        sourceClientId: { type: 'string', minLength: 1, maxLength: 120 },
        targetClientId: { type: 'string', minLength: 1, maxLength: 120 },
        confirm: { type: 'boolean', description: 'Must be true to execute merge (unless dryRun is true).' },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['sourceClientId', 'targetClientId', 'confirm'],
      additionalProperties: false,
    },
    annotations: WRITE_DESTRUCTIVE_ANNOTATIONS,
  },
  {
    name: 'delete_client',
    description:
      'Deletes a client record ONLY when it has 0 invoices and 0 tasks. If the client has history, rejects and recommends archiving via update_client({ isArchived: true }). Requires MCP_WRITE_API_KEY and explicit confirm: true. Supports dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        clientId: { type: 'string', minLength: 1, maxLength: 120 },
        confirm: { type: 'boolean', description: 'Must be true to delete (unless dryRun is true).' },
        dryRun: { type: 'boolean', default: false },
      },
      required: ['clientId', 'confirm'],
      additionalProperties: false,
    },
    annotations: WRITE_DESTRUCTIVE_ANNOTATIONS,
  },
];

// --- Tool Implementations (100% read-only) ---

const INVOICES_KEY = 'invoices';
const VALID_INVOICE_STATUSES = ['issued', 'partially_paid', 'paid', 'overdue', 'cancelled'];

function normalizeInvoiceNumber(num) {
  return String(num || '').trim().toUpperCase();
}

function getDbInvoiceNumKey(normNum) {
  const safe = normNum.length <= 140 ? normNum : `sha256:${sha256Hex(normNum)}`;
  return `mcp_invoice_num:${safe}`;
}

function getDbInvoiceMsgKey(msgId) {
  const trimmed = String(msgId || '').trim();
  const safe = trimmed.length <= 140 ? trimmed : `sha256:${sha256Hex(trimmed)}`;
  return `mcp_invoice_msg:${safe}`;
}

function getDbInvoiceExtKey(extId) {
  const trimmed = String(extId || '').trim();
  const safe = trimmed.length <= 140 ? trimmed : `sha256:${sha256Hex(trimmed)}`;
  return `mcp_invoice_ext:${safe}`;
}

function computeInvoiceMetrics(inv, todayDateStr) {
  const gross = round2(inv?.grossAmountPln || 0);
  const paidAmt =
    inv?.status === 'paid'
      ? round2(typeof inv.paidAmountPln === 'number' && inv.paidAmountPln > 0 ? inv.paidAmountPln : gross)
      : round2(inv?.paidAmountPln || 0);
  const remainingToPayPln = inv?.status === 'cancelled' || inv?.status === 'paid' ? 0 : round2(Math.max(0, gross - paidAmt));
  const daysToPaymentDue = inv?.paymentDueDate ? diffDays(inv.paymentDueDate, todayDateStr) : null;
  const isUnpaidActive = inv?.status !== 'paid' && inv?.status !== 'cancelled';
  const isOverdue = Boolean(
    inv?.status === 'overdue' || (isUnpaidActive && daysToPaymentDue !== null && daysToPaymentDue < 0)
  );
  const effectiveStatus = isOverdue && isUnpaidActive ? 'overdue' : inv?.status || 'issued';

  return {
    effectiveStatus,
    isOverdue,
    daysToPaymentDue,
    paidAmountPln: paidAmt,
    remainingToPayPln,
  };
}

function summarizeTaskInvoices(taskId, invoices = [], todayDateStr) {
  if (!taskId || !Array.isArray(invoices)) {
    return { invoices: [], invoiceStatus: null, paymentDueDate: null };
  }
  const linked = invoices
    .filter((inv) => inv && inv.taskId === taskId)
    .sort((a, b) => String(b.issueDate || b.createdAt || '').localeCompare(String(a.issueDate || a.createdAt || '')));

  if (linked.length === 0) {
    return { invoices: [], invoiceStatus: null, paymentDueDate: null };
  }

  const summaries = linked.map((inv) => {
    const m = computeInvoiceMetrics(inv, todayDateStr);
    return {
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      grossAmountPln: round2(inv.grossAmountPln),
      paidAmountPln: m.paidAmountPln,
      remainingToPayPln: m.remainingToPayPln,
      paymentDueDate: inv.paymentDueDate || null,
      daysToPaymentDue: m.daysToPaymentDue,
      status: inv.status,
      effectiveStatus: m.effectiveStatus,
    };
  });

  const active = summaries.filter((s) => s.status !== 'cancelled');
  const unpaid = active
    .filter((s) => s.status !== 'paid')
    .sort((a, b) => String(a.paymentDueDate || '9999-12-31').localeCompare(String(b.paymentDueDate || '9999-12-31')));

  let invoiceStatus = null;
  if (unpaid.some((s) => s.effectiveStatus === 'overdue')) invoiceStatus = 'overdue';
  else if (unpaid.some((s) => s.status === 'partially_paid')) invoiceStatus = 'partially_paid';
  else if (unpaid.length > 0) invoiceStatus = 'issued';
  else if (active.some((s) => s.status === 'paid')) invoiceStatus = 'paid';
  else if (summaries.length > 0) invoiceStatus = 'cancelled';

  const paymentDueDate = unpaid[0]?.paymentDueDate || active[0]?.paymentDueDate || null;

  return {
    invoices: summaries,
    invoiceStatus,
    paymentDueDate,
  };
}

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
    INVOICES_KEY,
    CLIENTS_KEY,
  ]);

  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks') : [];
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY) : [];
  const clients = Array.isArray(state.get(CLIENTS_KEY)) ? state.get(CLIENTS_KEY).filter(Boolean) : [];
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

  // Invoices receivables breakdown (inFakt sales invoices)
  const enrichedInvoices = invoices.filter(Boolean).map((inv) => ({
    inv,
    metrics: computeInvoiceMetrics(inv, today.dateStr),
  }));
  const unpaidInvoices = enrichedInvoices.filter(
    ({ inv }) => inv.status !== 'paid' && inv.status !== 'cancelled'
  );
  const overdueInvoices = unpaidInvoices.filter(({ metrics }) => metrics.isOverdue);
  const issuedUnpaidTotalPln = round2(
    unpaidInvoices.reduce((s, { metrics }) => s + metrics.remainingToPayPln, 0)
  );
  const overdueTotalPln = round2(
    overdueInvoices.reduce((s, { metrics }) => s + metrics.remainingToPayPln, 0)
  );
  const paidInvoicesMonthPln = round2(
    enrichedInvoices
      .filter(({ inv }) => inv.status === 'paid' && String(inv.paidAt || inv.issueDate || '').startsWith(targetYm))
      .reduce((s, { metrics }) => s + metrics.paidAmountPln, 0)
  );
  const upcomingPaymentDueDates = unpaidInvoices
    .sort((a, b) => String(a.inv.paymentDueDate || '9999-12-31').localeCompare(String(b.inv.paymentDueDate || '9999-12-31')))
    .slice(0, 10)
    .map(({ inv, metrics }) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      taskId: inv.taskId || null,
      clientName: inv.clientName || null,
      grossAmountPln: round2(inv.grossAmountPln),
      remainingToPayPln: metrics.remainingToPayPln,
      paymentDueDate: inv.paymentDueDate,
      daysToPaymentDue: metrics.daysToPaymentDue,
      isOverdue: metrics.isOverdue,
      effectiveStatus: metrics.effectiveStatus,
    }));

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
    invoicesReceivables: {
      totalInvoicesCount: enrichedInvoices.length,
      issuedUnpaidTotalPln,
      issuedUnpaidCount: unpaidInvoices.length,
      overdueTotalPln,
      overdueCount: overdueInvoices.length,
      paidInvoicesMonthPln,
      upcomingPaymentDueDates,
    },
    clientsSummary: (() => {
      const statsList = clients.map((c) => ({
        client: c,
        stats: computeClientStats(c, invoices, tasks, today.dateStr),
      }));
      const withRec = statsList
        .filter(({ stats }) => stats.unpaidTotalPln > 0)
        .sort((a, b) => b.stats.unpaidTotalPln - a.stats.unpaidTotalPln);
      return {
        totalClients: clients.length,
        activeClients: clients.filter((c) => !c.isArchived).length,
        archivedClients: clients.filter((c) => Boolean(c.isArchived)).length,
        clientsWithReceivablesCount: withRec.length,
        topReceivables: withRec.slice(0, 5).map(({ client, stats }) => ({
          clientId: client.id,
          name: client.name,
          unpaidTotalPln: stats.unpaidTotalPln,
          overdueTotalPln: stats.overdueTotalPln,
          nearestUnpaidPaymentDueDate: stats.nearestUnpaidPaymentDueDate,
        })),
      };
    })(),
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

function resolveTaskLinks(task, reviewsIndex = [], uploadsIndex = []) {
  const reviewEntry =
    task?.id && Array.isArray(reviewsIndex)
      ? reviewsIndex.find((r) => r && r.taskId === task.id && r.token)
      : null;
  const uploadEntry =
    task?.id && Array.isArray(uploadsIndex)
      ? uploadsIndex.find((u) => u && u.taskId === task.id && u.token)
      : null;

  return {
    clientReviewUrl: reviewEntry ? getClientReviewPublicUrl(reviewEntry.token) : null,
    uploadUrl: uploadEntry ? getClientUploadPublicUrl(uploadEntry.token) : UNIVERSAL_UPLOAD_URL,
    finalsUrl: task?.driveSubfolders?.ujeciaFinalne || null,
    driveFolderUrl: task?.driveFolderUrl || null,
  };
}

function findTaskByIdOrTitle(tasks, taskId, taskTitle) {
  if (taskId) {
    const idNeedle = String(taskId).trim();
    const idx = tasks.findIndex((t) => t && t.id === idNeedle);
    if (idx < 0) throw new McpValidationError(`Task with id "${idNeedle}" not found.`);
    return { task: tasks[idx], index: idx };
  }
  if (!taskTitle) {
    throw new McpValidationError('Either "taskId" or "taskTitle" is required.');
  }
  const titleNeedle = String(taskTitle).trim().toLowerCase();
  const exactMatches = tasks
    .map((t, idx) => ({ t, idx }))
    .filter(({ t }) => t && String(t.title || '').trim().toLowerCase() === titleNeedle);
  if (exactMatches.length === 1) return { task: exactMatches[0].t, index: exactMatches[0].idx };
  if (exactMatches.length > 1) {
    throw new McpValidationError(
      `Multiple tasks match exact title "${taskTitle}". Specify taskId instead: ${exactMatches.map((m) => `${m.t.id} (${m.t.title})`).join(', ')}`
    );
  }
  const partialMatches = tasks
    .map((t, idx) => ({ t, idx }))
    .filter(({ t }) => t && String(t.title || '').toLowerCase().includes(titleNeedle));
  if (partialMatches.length === 1) return { task: partialMatches[0].t, index: partialMatches[0].idx };
  if (partialMatches.length > 1) {
    throw new McpValidationError(
      `Multiple tasks match "${taskTitle}". Specify taskId instead: ${partialMatches.map((m) => `${m.t.id} (${m.t.title})`).join(', ')}`
    );
  }
  throw new McpValidationError(`No task found matching title "${taskTitle}".`);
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

  const state = await fetchTaskHubState(['tasks', CLIENT_REVIEWS_INDEX_KEY, CLIENT_UPLOADS_INDEX_KEY, INVOICES_KEY]);
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks') : [];
  const reviewsIndex = Array.isArray(state.get(CLIENT_REVIEWS_INDEX_KEY)) ? state.get(CLIENT_REVIEWS_INDEX_KEY) : [];
  const uploadsIndex = Array.isArray(state.get(CLIENT_UPLOADS_INDEX_KEY)) ? state.get(CLIENT_UPLOADS_INDEX_KEY) : [];
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY) : [];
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

function getEasterSundayUtc(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
}

function isPolishBusinessDayUtc(date) {
  const dow = date.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  const fixedHolidays = new Set([
    '1-1', '1-6', '5-1', '5-3', '8-15', '11-1', '11-11', '12-25', '12-26',
  ]);
  if (y >= 2025) fixedHolidays.add('12-24');
  if (fixedHolidays.has(`${m}-${d}`)) return false;

  const easter = getEasterSundayUtc(y);
  const easterMonday = new Date(easter.getTime() + 1 * 86400000);
  const corpusChristi = new Date(easter.getTime() + 60 * 86400000);
  const sameDay = (a, b) =>
    a.getUTCFullYear() === b.getUTCFullYear() &&
    a.getUTCMonth() === b.getUTCMonth() &&
    a.getUTCDate() === b.getUTCDate();
  if (sameDay(date, easterMonday) || sameDay(date, corpusChristi)) return false;
  return true;
}

function computeTaskPreviewInfo(task) {
  if (!task || task.category === 'personal' || task.status === 'todo') {
    return { previewDueDate: null, previewBusinessDays: null };
  }
  const price = typeof task.price === 'number' ? task.price : 0;
  const businessDays = price < 1500 ? 3 : 4;
  const rawStart = task.startDate || (typeof task.createdAt === 'string' ? task.createdAt.slice(0, 10) : null) || task.dueDate;
  if (!rawStart || !/^\d{4}-\d{2}-\d{2}$/.test(rawStart)) {
    return { previewDueDate: null, previewBusinessDays: businessDays };
  }
  const [y, m, d] = rawStart.split('-').map(Number);
  const cur = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  while (!isPolishBusinessDayUtc(cur)) {
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  let count = 0;
  let lastStr = null;
  while (count < businessDays) {
    if (isPolishBusinessDayUtc(cur)) {
      const cy = cur.getUTCFullYear();
      const cm = String(cur.getUTCMonth() + 1).padStart(2, '0');
      const cd = String(cur.getUTCDate()).padStart(2, '0');
      lastStr = `${cy}-${cm}-${cd}`;
      count++;
    }
    if (count < businessDays) {
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }
  return { previewDueDate: lastStr, previewBusinessDays: businessDays };
}

  const mapped = filtered.slice(0, limit).map((t) => {
    const subtasks = Array.isArray(t.subtasks) ? t.subtasks : [];
    const daysToDeadline = t.dueDate ? diffDays(t.dueDate, today.dateStr) : null;
    const links = resolveTaskLinks(t, reviewsIndex, uploadsIndex);
    const invSummary = summarizeTaskInvoices(t.id, invoices, today.dateStr);
    const previewInfo = computeTaskPreviewInfo(t);
    const item = {
      id: t.id,
      title: t.title,
      clientId: t.clientId || null,
      clientName: t.clientName || null,
      clientEmail: t.clientEmail || null,
      category: t.category || 'work',
      status: t.status,
      priority: t.priority || 'medium',
      price: t.price !== undefined && t.price !== null ? round2(t.price) : null,
      isPaid: isPaidTask(t),
      startDate: t.startDate || null,
      dueDate: t.dueDate || null,
      dueTime: t.dueTime || null,
      daysToDeadline,
      previewDueDate: previewInfo.previewDueDate,
      previewBusinessDays: previewInfo.previewBusinessDays,
      isWaitingForFeedback: Boolean(t.isWaitingForFeedback),
      needsDetails: Boolean(t.needsDetails),
      hasDriveFolder: Boolean(t.driveFolderUrl),
      driveFolderUrl: links.driveFolderUrl,
      clientReviewUrl: links.clientReviewUrl,
      uploadUrl: links.uploadUrl,
      finalsUrl: links.finalsUrl,
      invoices: invSummary.invoices,
      invoiceStatus: invSummary.invoiceStatus,
      paymentDueDate: invSummary.paymentDueDate,
      completedSubtasks: subtasks.filter((s) => s.completed).length,
      totalSubtasks: subtasks.length,
      notes: t.notes ? String(t.notes).slice(0, 300) : null,
    };
    if (includeSubtasks) {
      item.subtasks = subtasks.map((s) => ({ id: s.id || null, title: s.title, completed: Boolean(s.completed) }));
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
    const reminderDay = bill.reminderDay === -1 ? daysInMonth : Math.min(bill.reminderDay || dueDay, daysInMonth);
    let status = paid ? 'paid' : 'upcoming';
    if (!paid && targetYm === today.ym) {
      if (today.day > dueDay) status = 'overdue';
      else if (today.day >= reminderDay) {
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
      reminderDay,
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
      taskId: r.taskId || null,
      reviewToken: r.token || null,
      clientReviewUrl: getClientReviewPublicUrl(r.token),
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

function quarterTo2027Deadline(quarter) {
  switch (quarter) {
    case 'Q1':
      return '2027-03-31';
    case 'Q2':
      return '2027-06-30';
    case 'Q3':
      return '2027-09-30';
    case 'Q4':
      return '2027-12-31';
    default:
      return null;
  }
}

function getOverpaymentBillingMonthServer(dateStr) {
  if (!dateStr || typeof dateStr !== 'string' || dateStr.length < 7) return '';
  const parts = dateStr.split('-');
  if (parts.length < 3) return dateStr.slice(0, 7);
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const day = parseInt(parts[2], 10);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return dateStr.slice(0, 7);
  }
  if (day >= 1 && day <= 5) {
    let prevYear = year;
    let prevMonth = month - 1;
    if (prevMonth < 1) {
      prevMonth = 12;
      prevYear -= 1;
    }
    return `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

function summarizeMortgageOverpayments(payments) {
  const safe = Array.isArray(payments) ? payments.filter(Boolean) : [];
  const totalOverpaid = round2(safe.reduce((s, p) => s + (Number(p?.overpayment) || 0), 0));
  const billingMonths = new Set(
    safe
      .filter((p) => (Number(p?.overpayment) || 0) > 0 && typeof p?.date === 'string')
      .map((p) => getOverpaymentBillingMonthServer(p.date))
      .filter(Boolean)
  );
  const monthsCount = billingMonths.size;
  const averageMonthlyOverpayment = monthsCount > 0 ? round2(totalOverpaid / monthsCount) : 0;
  return { totalOverpaid, monthsCount, averageMonthlyOverpayment };
}

function recomputeMonthlyBillOverpayment(monthlyBillsObj, nextPayments, billingYm, nowIso) {
  if (!billingYm) return null;
  const monthEntries =
    monthlyBillsObj[billingYm] && typeof monthlyBillsObj[billingYm] === 'object'
      ? { ...monthlyBillsObj[billingYm] }
      : {};
  const matching = nextPayments.filter(
    (p) => (Number(p?.overpayment) || 0) > 0 && getOverpaymentBillingMonthServer(p.date) === billingYm
  );
  const sumMonthOverpayment = round2(
    matching.reduce((s, p) => s + (Number(p?.overpayment) || 0), 0)
  );
  const latestDate = matching
    .map((p) => String(p.date || ''))
    .filter(Boolean)
    .sort()
    .pop();

  const prevOver = monthEntries.mortgage_overpayment || {};
  monthEntries.mortgage_overpayment = {
    ...prevOver,
    amount: sumMonthOverpayment,
    paid: sumMonthOverpayment > 0,
    ...(sumMonthOverpayment > 0
      ? {
          paidAt: latestDate || prevOver.paidAt || nowIso.slice(0, 10),
          notes: 'Nadpłata kapitału kredytu (zsynchronizowano z sekcji Kredyt)',
        }
      : {
          paidAt: undefined,
          notes: 'Brak nadpłaty w kredycie (usunięto)',
        }),
    updatedAt: nowIso,
  };
  monthlyBillsObj[billingYm] = monthEntries;
  return {
    billingMonth: billingYm,
    amount: sumMonthOverpayment,
    paid: sumMonthOverpayment > 0,
  };
}

async function runGetMortgageAndGoalsSummary() {
  const today = getWarsawToday();
  const state = await fetchTaskHubState([
    'mortgage_config',
    'mortgage_payments',
    'goals_2027',
    'goals_2027_tracker',
    'tasks',
    'monthly_reports',
  ]);

  const mortgageConfig = state.get('mortgage_config') || {};
  const mortgagePayments = Array.isArray(state.get('mortgage_payments')) ? state.get('mortgage_payments') : [];
  const goals2027 = Array.isArray(state.get('goals_2027')) ? state.get('goals_2027').filter(Boolean) : [];
  const tracker = state.get('goals_2027_tracker') || {};
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks').filter(Boolean) : [];
  const monthlyReports = Array.isArray(state.get('monthly_reports')) ? state.get('monthly_reports').filter(Boolean) : [];

  const overStats = summarizeMortgageOverpayments(mortgagePayments);
  const totalOverpaid = overStats.totalOverpaid;
  const sortedPayments = [...mortgagePayments].sort((a, b) =>
    String(b?.date || '').localeCompare(String(a?.date || ''))
  );
  const formattedPayments = sortedPayments.map((p) => ({
    id: p?.id || null,
    date: p?.date || null,
    billingMonth: p?.date ? getOverpaymentBillingMonthServer(p.date) : null,
    regularInstallment: round2(p?.regularInstallment),
    overpayment: round2(p?.overpayment),
    totalPaid: round2((Number(p?.regularInstallment) || 0) + (Number(p?.overpayment) || 0)),
    notes: p?.notes || null,
    createdAt: p?.createdAt || null,
  }));
  const lastPayment = formattedPayments[0]
    ? {
        id: formattedPayments[0].id,
        date: formattedPayments[0].date,
        regularInstallment: formattedPayments[0].regularInstallment,
        overpayment: formattedPayments[0].overpayment,
      }
    : null;

  // 1. Annual revenue 2027 goal (300 000 PLN) — matches PersonalErrandsView calculation
  const REVENUE_2027_TARGET = 300000;
  const reports2027 = monthlyReports.filter((r) => Number(r?.year) === 2027);
  const archivedMonths2027 = new Set(reports2027.map((r) => Number(r.month)));
  let revenue2027Total = reports2027.reduce((sum, r) => sum + (Number(r?.financials?.paidRevenue) || 0), 0);
  for (const t of tasks) {
    if (t.category === 'personal') continue;
    if (!t.isPaid && t.status !== 'paid') continue;
    const dateStr = t.completedAt || t.dueDate || t.startDate || t.createdAt;
    if (!dateStr || typeof dateStr !== 'string') continue;
    const y = parseInt(dateStr.slice(0, 4), 10);
    const m = parseInt(dateStr.slice(5, 7), 10);
    if (y === 2027 && !archivedMonths2027.has(m)) {
      revenue2027Total += Number(t.price) || 0;
    }
  }
  revenue2027Total = round2(revenue2027Total);
  const revenue2027Remaining = round2(Math.max(0, REVENUE_2027_TARGET - revenue2027Total));
  const revenue2027ProgressPercent = Math.min(100, Math.round((revenue2027Total / REVENUE_2027_TARGET) * 1000) / 10);

  // 2. Mortgage average overpayment 2027 goal (5 000 PLN/month)
  const MORTGAGE_AVG_2027_TARGET = 5000;
  const overpaymentMonthsCount = Math.max(overStats.monthsCount, mortgagePayments.length > 0 ? 1 : 0);
  const averageOverpaymentPln = overStats.averageMonthlyOverpayment;
  const monthsLeftIn2027 =
    today.year < 2027 ? 12 : today.year === 2027 ? Math.max(1, 13 - today.month) : 1;
  const targetTotalByEnd2027 = (overpaymentMonthsCount + monthsLeftIn2027) * MORTGAGE_AVG_2027_TARGET;
  const neededPerRemainingMonthPln = Math.max(
    0,
    Math.ceil((targetTotalByEnd2027 - totalOverpaid) / monthsLeftIn2027)
  );
  const mortgage2027ProgressPercent = Math.min(
    100,
    Math.round((averageOverpaymentPln / MORTGAGE_AVG_2027_TARGET) * 100)
  );

  // 3. IKE ETF S&P 500 (1 unit/month)
  const IKE_MONTHLY_TARGET_UNITS = 1;
  const IKE_ANNUAL_TARGET_UNITS_2027 = 12;
  const ikeUnits = typeof tracker.ikeUnits === 'number' ? tracker.ikeUnits : 2;
  const ikeInvestedCost = typeof tracker.ikeInvestedCost === 'number' ? round2(tracker.ikeInvestedCost) : 590;
  const ikeLastPrice = typeof tracker.ikeLastPrice === 'number' ? round2(tracker.ikeLastPrice) : null;
  const ikeCheckedMonths = Array.isArray(tracker.ikeCheckedMonths)
    ? [...tracker.ikeCheckedMonths].filter((m) => typeof m === 'string').sort()
    : [];
  const ikeChecked2027 = ikeCheckedMonths.filter((m) => m.startsWith('2027-'));
  const ikeEstimatedValue = ikeLastPrice ? round2(ikeUnits * ikeLastPrice) : null;
  const ikeEstimatedMonthlyTargetPln = ikeLastPrice ? round2(ikeLastPrice * IKE_MONTHLY_TARGET_UNITS) : null;
  const ikeEstimatedAnnualTargetPln2027 = ikeLastPrice ? round2(ikeLastPrice * IKE_ANNUAL_TARGET_UNITS_2027) : null;
  const ikeProgressPercent = Math.min(100, Math.round((ikeChecked2027.length / IKE_ANNUAL_TARGET_UNITS_2027) * 100));

  // 4. Financial Cushion (150 PLN/month, 1 800 PLN/year in 2027)
  const CUSHION_MONTHLY_TARGET_PLN = 150;
  const CUSHION_ANNUAL_TARGET_PLN_2027 = CUSHION_MONTHLY_TARGET_PLN * 12;
  const cushionCheckedMonths = Array.isArray(tracker.cushionCheckedMonths)
    ? [...tracker.cushionCheckedMonths].filter((m) => typeof m === 'string').sort()
    : [];
  const cushionChecked2027 = cushionCheckedMonths.filter((m) => m.startsWith('2027-'));
  const cushionSavedTotalPln = round2(cushionCheckedMonths.length * CUSHION_MONTHLY_TARGET_PLN);
  const cushionSaved2027Pln = round2(cushionChecked2027.length * CUSHION_MONTHLY_TARGET_PLN);
  const cushionProgressPercent = Math.min(
    100,
    Math.round((cushionSaved2027Pln / CUSHION_ANNUAL_TARGET_PLN_2027) * 100)
  );

  // 5. Custom 2027 goals
  const customItems = goals2027.map((g) => {
    const completed = Boolean(g.completed);
    const targetQuarter = g.targetQuarter || null;
    const deadline = quarterTo2027Deadline(targetQuarter);
    return {
      id: g.id,
      title: g.title,
      type: 'custom',
      category: g.category || 'personal',
      targetAmountPln: null,
      currentAmountPln: null,
      monthlyTargetPln: null,
      progressPercent: completed ? 100 : 0,
      targetQuarter,
      deadline,
      status: completed ? 'completed' : 'active',
      completed,
      notes: g.notes || null,
      createdAt: g.createdAt || null,
      completedAt: g.completedAt || null,
    };
  });

  // Unified full list of all 2027 goals (built-in pillars + custom goals)
  const unifiedGoals = [
    {
      id: 'builtin-revenue-2027',
      title: 'Roczny przychód JC Studio 2027 (300 000 zł)',
      type: 'revenue_2027',
      category: 'business',
      targetAmountPln: REVENUE_2027_TARGET,
      currentAmountPln: revenue2027Total,
      monthlyTargetPln: round2(REVENUE_2027_TARGET / 12),
      progressPercent: revenue2027ProgressPercent,
      targetQuarter: 'Q4',
      deadline: '2027-12-31',
      status: revenue2027Total >= REVENUE_2027_TARGET ? 'completed' : 'active',
      completed: revenue2027Total >= REVENUE_2027_TARGET,
      notes: `Pozostało ${revenue2027Remaining} zł do celu rocznego 2027.`,
      createdAt: null,
      completedAt: null,
    },
    {
      id: 'builtin-mortgage-avg-2027',
      title: 'Średnia nadpłat kredytu 2027 (5 000 zł/mc)',
      type: 'mortgage_overpayment',
      category: 'finance',
      targetAmountPln: round2(MORTGAGE_AVG_2027_TARGET * 12),
      currentAmountPln: totalOverpaid,
      monthlyTargetPln: MORTGAGE_AVG_2027_TARGET,
      progressPercent: mortgage2027ProgressPercent,
      targetQuarter: 'Q4',
      deadline: '2027-12-31',
      status: averageOverpaymentPln >= MORTGAGE_AVG_2027_TARGET && today.year >= 2027 ? 'completed' : 'active',
      completed: averageOverpaymentPln >= MORTGAGE_AVG_2027_TARGET && today.year >= 2027,
      notes: `Aktualna średnia: ${averageOverpaymentPln} zł/mc; wymagane w kolejnych miesiącach 2027: ${neededPerRemainingMonthPln} zł/mc.`,
      createdAt: null,
      completedAt: null,
    },
    {
      id: 'builtin-ike-etf-sp500',
      title: 'IKE ETF S&P 500 (1 szt. miesięcznie)',
      type: 'ike',
      category: 'finance',
      targetAmountPln: ikeEstimatedAnnualTargetPln2027,
      currentAmountPln: ikeEstimatedValue ?? ikeInvestedCost,
      monthlyTargetPln: ikeEstimatedMonthlyTargetPln,
      progressPercent: ikeProgressPercent,
      targetQuarter: null,
      deadline: '2027-12-31',
      status: ikeChecked2027.length >= IKE_ANNUAL_TARGET_UNITS_2027 ? 'completed' : 'active',
      completed: ikeChecked2027.length >= IKE_ANNUAL_TARGET_UNITS_2027,
      notes: `Posiadane: ${ikeUnits} szt. (koszt ${ikeInvestedCost} zł). Odhaczone miesiące 2027: ${ikeChecked2027.length}/12 (bieżący miesiąc ${today.ym}: ${ikeCheckedMonths.includes(today.ym) ? 'odhaczony' : 'nieodhaczony'}).`,
      createdAt: null,
      completedAt: null,
    },
    {
      id: 'builtin-financial-cushion',
      title: 'Poduszka finansowa (150 zł miesięcznie)',
      type: 'cushion',
      category: 'finance',
      targetAmountPln: CUSHION_ANNUAL_TARGET_PLN_2027,
      currentAmountPln: cushionSaved2027Pln,
      monthlyTargetPln: CUSHION_MONTHLY_TARGET_PLN,
      progressPercent: cushionProgressPercent,
      targetQuarter: null,
      deadline: '2027-12-31',
      status: cushionChecked2027.length >= 12 ? 'completed' : 'active',
      completed: cushionChecked2027.length >= 12,
      notes: `Odłożone łącznie: ${cushionSavedTotalPln} zł (${cushionCheckedMonths.length} mies.), w 2027: ${cushionSaved2027Pln} zł (${cushionChecked2027.length}/12 mies., bieżący miesiąc ${today.ym}: ${cushionCheckedMonths.includes(today.ym) ? 'odhaczony' : 'nieodhaczony'}).`,
      createdAt: null,
      completedAt: null,
    },
    ...customItems,
  ];

  return {
    today: today.dateStr,
    currency: 'PLN',
    mortgage: {
      loanName: mortgageConfig.loanName || 'Kredyt hipoteczny',
      originalAmount: round2(mortgageConfig.originalAmount),
      currentRemainingCapital: round2(mortgageConfig.currentRemainingCapital),
      interestRatePercent: Number(mortgageConfig.interestRate) || null,
      regularInstallment: round2(mortgageConfig.regularInstallment),
      targetMonthlyOverpayment: round2(mortgageConfig.targetMonthlyOverpayment),
      totalOverpaid,
      overpaymentMonthsCount: overStats.monthsCount,
      averageMonthlyOverpayment: overStats.averageMonthlyOverpayment,
      paymentsCount: mortgagePayments.length,
      lastPayment,
      payments: formattedPayments,
    },
    goals2027: {
      annualRevenue2027: {
        targetAmountPln: REVENUE_2027_TARGET,
        currentAmountPln: revenue2027Total,
        remainingPln: revenue2027Remaining,
        progressPercent: revenue2027ProgressPercent,
        deadline: '2027-12-31',
      },
      mortgageOverpayment2027: {
        monthlyTargetPln: MORTGAGE_AVG_2027_TARGET,
        currentAveragePln: averageOverpaymentPln,
        totalOverpaidPln: totalOverpaid,
        monthsCount: overpaymentMonthsCount,
        monthsLeftIn2027,
        neededPerRemainingMonthPln,
        progressPercent: mortgage2027ProgressPercent,
        deadline: '2027-12-31',
      },
      ikeEtfSp500: {
        units: ikeUnits,
        investedCost: ikeInvestedCost,
        lastUnitPrice: ikeLastPrice,
        estimatedValue: ikeEstimatedValue,
        checkedMonthsCount: ikeCheckedMonths.length,
        checkedMonths: ikeCheckedMonths,
        checkedMonths2027Count: ikeChecked2027.length,
        currentMonthChecked: ikeCheckedMonths.includes(today.ym),
        monthlyTargetUnits: IKE_MONTHLY_TARGET_UNITS,
        annualTargetUnits2027: IKE_ANNUAL_TARGET_UNITS_2027,
        estimatedMonthlyTargetPln: ikeEstimatedMonthlyTargetPln,
        estimatedAnnualTargetPln2027: ikeEstimatedAnnualTargetPln2027,
        progressPercent2027: ikeProgressPercent,
      },
      financialCushion: {
        checkedMonthsCount: cushionCheckedMonths.length,
        checkedMonths: cushionCheckedMonths,
        checkedMonths2027Count: cushionChecked2027.length,
        currentMonthChecked: cushionCheckedMonths.includes(today.ym),
        monthlyTargetPln: CUSHION_MONTHLY_TARGET_PLN,
        annualTargetPln2027: CUSHION_ANNUAL_TARGET_PLN_2027,
        savedTotalPln: cushionSavedTotalPln,
        saved2027Pln: cushionSaved2027Pln,
        progressPercent2027: cushionProgressPercent,
      },
      customGoals: {
        completed: customItems.filter((g) => g.completed).length,
        total: customItems.length,
        items: customItems,
      },
      goals: unifiedGoals,
    },
  };
}

// --- Stage 2 Write Tool: create_task_from_email (Create-Only, Strictly Idempotent) ---

const ALLOWED_CREATE_TOP_KEYS = new Set([
  'source',
  'clientId',
  'clientName',
  'clientEmail',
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

  if (rawArgs.clientEmail !== undefined) {
    if (
      typeof rawArgs.clientEmail !== 'string' ||
      rawArgs.clientEmail.trim().length > 254 ||
      !EMAIL_RE.test(rawArgs.clientEmail.trim())
    ) {
      errors.push('"clientEmail" must be a valid email address.');
    }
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
    clientId: typeof rawArgs.clientId === 'string' && rawArgs.clientId.trim() ? rawArgs.clientId.trim() : undefined,
    clientName: rawArgs.clientName.trim(),
    clientEmail: rawArgs.clientEmail !== undefined ? rawArgs.clientEmail.trim().toLowerCase() : undefined,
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

function formatTaskForMcpResponse(task, fallbackRecord = null, reviewsIndex = [], uploadsIndex = [], invoices = []) {
  const src = task || fallbackRecord?.snapshot || {};
  const links = resolveTaskLinks(task || {}, reviewsIndex, uploadsIndex);
  const invSummary = summarizeTaskInvoices(task?.id || fallbackRecord?.taskId || null, invoices, getWarsawToday().dateStr);
  return {
    id: task?.id || fallbackRecord?.taskId || null,
    clientId: task?.clientId || fallbackRecord?.clientId || src.clientId || null,
    clientName: task?.clientName || fallbackRecord?.clientName || src.clientName || null,
    clientEmail: task?.clientEmail || fallbackRecord?.clientEmail || src.clientEmail || null,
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
    driveFolderUrl: links.driveFolderUrl,
    clientReviewUrl: links.clientReviewUrl,
    uploadUrl: links.uploadUrl,
    finalsUrl: links.finalsUrl,
    invoices: invSummary.invoices,
    invoiceStatus: invSummary.invoiceStatus,
    paymentDueDate: invSummary.paymentDueDate,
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
  if (incoming.clientEmail !== undefined || current.clientEmail) {
    compareField('clientEmail', current.clientEmail || null, incoming.clientEmail || null);
  }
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

  // 1. Check existing sourceKey (both unique DB index row and tasks list) + clients for auto-matching
  const initialState = await fetchTaskHubState([dbSourceRowKey, 'tasks', CLIENTS_KEY]);
  const existingSourceRecord = initialState.get(dbSourceRowKey) || null;
  const currentTasks = Array.isArray(initialState.get('tasks')) ? initialState.get('tasks') : [];
  const existingClients = Array.isArray(initialState.get(CLIENTS_KEY)) ? initialState.get(CLIENTS_KEY).filter(Boolean) : [];
  const existingTask =
    (existingSourceRecord?.taskId
      ? currentTasks.find((t) => t && t.id === existingSourceRecord.taskId)
      : null) || currentTasks.find((t) => t && t.sourceKey === validated.sourceKey) || null;

  if (existingSourceRecord || existingTask) {
    return buildDuplicateOrConflictResponse(existingTask, existingSourceRecord, validated, startedAt);
  }

  let resolvedClientId = null;
  if (validated.clientId) {
    if (!existingClients.some((c) => c.id === validated.clientId)) {
      throw new McpValidationError(`Client with id "${validated.clientId}" not found.`);
    }
    resolvedClientId = validated.clientId;
  } else if (existingClients.length > 0) {
    const autoMatch = matchClientRecord(existingClients, {
      email: validated.clientEmail,
      name: validated.clientName,
    });
    if (autoMatch.status === 'matched' && autoMatch.client) {
      resolvedClientId = autoMatch.client.id;
    }
  }

  const newTaskId = `mcp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const internalPriority = mapExternalPriorityToInternal(validated.priority);
  const sourceNote = validated.source.subject
    ? `Dodano przez MCP z Gmaila (${validated.source.subject})`
    : 'Dodano przez MCP z Gmaila';

  const newTask = {
    id: newTaskId,
    title: validated.title,
    ...(resolvedClientId ? { clientId: resolvedClientId } : {}),
    clientName: validated.clientName,
    ...(validated.clientEmail ? { clientEmail: validated.clientEmail } : {}),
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
    clientEmail: validated.clientEmail || null,
    createdAt: nowIso,
    snapshot: {
      clientName: validated.clientName,
      clientEmail: validated.clientEmail || null,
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

// --- Stage 3 Tools: Full Operational TaskHub Editing (Write tools strictly require MCP_WRITE_API_KEY) ---

const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const HTTP_URL_RE = /^https?:\/\/.+/i;

function normalizeAnyPriorityToInternal(p) {
  if (p === 'low') return 'low';
  if (p === 'high') return 'high';
  if (p === 'urgent') return 'urgent';
  return 'medium'; // 'normal' or 'medium'
}

function formatFullTaskOutput(t, reviewsIndex = [], uploadsIndex = [], invoices = []) {
  const subtasks = Array.isArray(t.subtasks) ? t.subtasks : [];
  const links = resolveTaskLinks(t, reviewsIndex, uploadsIndex);
  const invSummary = summarizeTaskInvoices(t.id, invoices, getWarsawToday().dateStr);
  return {
    id: t.id,
    title: t.title,
    category: t.category || 'work',
    clientId: t.clientId || null,
    clientName: t.clientName || null,
    clientEmail: t.clientEmail || null,
    description: t.description || null,
    notes: t.notes || null,
    price: typeof t.price === 'number' ? round2(t.price) : null,
    amountPln: typeof t.price === 'number' ? round2(t.price) : null,
    startDate: t.startDate || null,
    dueDate: t.dueDate || null,
    deadline: t.dueDate || null,
    dueTime: t.dueTime || null,
    priority: t.priority || 'medium',
    status: t.status || 'in_progress',
    isPaid: Boolean(t.isPaid || t.status === 'paid'),
    paidAt: t.paidAt || null,
    completedAt: t.completedAt || null,
    isWaitingForFeedback: Boolean(t.isWaitingForFeedback),
    needsDetails: Boolean(t.needsDetails),
    driveFolderUrl: links.driveFolderUrl,
    clientReviewUrl: links.clientReviewUrl,
    uploadUrl: links.uploadUrl,
    finalsUrl: links.finalsUrl,
    invoices: invSummary.invoices,
    invoiceStatus: invSummary.invoiceStatus,
    paymentDueDate: invSummary.paymentDueDate,
    recurrence: t.recurrence || null,
    sourceKey: t.sourceKey || null,
    subtasks: subtasks.map((s) => ({
      id: s.id || null,
      title: s.title,
      completed: Boolean(s.completed),
    })),
    createdAt: t.createdAt || null,
  };
}

function assertAllowedKeys(obj, allowedSet, contextLabel) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new McpValidationError(`${contextLabel} must be a JSON object.`);
  }
  const unknown = Object.keys(obj).filter((k) => !allowedSet.has(k));
  if (unknown.length > 0) {
    throw new McpValidationError(
      `Invalid ${contextLabel}: unknown properties (${unknown.join(', ')}).`,
      unknown.map((k) => `Unknown property "${k}"`)
    );
  }
}

async function runListNotes(args = {}) {
  assertAllowedKeys(args, new Set(['includeGoals']), 'list_notes arguments');
  const includeGoals = args.includeGoals !== undefined ? Boolean(args.includeGoals) : true;
  const keys = includeGoals ? ['notes', 'goals_2027', 'goals_2027_tracker'] : ['notes'];
  const state = await fetchTaskHubState(keys);
  const notes = Array.isArray(state.get('notes')) ? state.get('notes') : [];
  const res = {
    notesCount: notes.length,
    notes: notes.map((n) => ({
      id: n.id,
      title: n.title,
      content: n.content || '',
      updatedAt: n.updatedAt || null,
    })),
  };
  if (includeGoals) {
    const goals = Array.isArray(state.get('goals_2027')) ? state.get('goals_2027') : [];
    const tracker = state.get('goals_2027_tracker') || {};
    res.goals2027 = goals.map((g) => ({
      id: g.id,
      title: g.title,
      category: g.category || null,
      targetQuarter: g.targetQuarter || null,
      notes: g.notes || null,
      completed: Boolean(g.completed),
      completedAt: g.completedAt || null,
    }));
    res.tracker = {
      ikeUnits: Number(tracker.ikeUnits) || 0,
      ikeInvestedCost: Number(tracker.ikeInvestedCost) || 0,
      ikeLastPrice: Number(tracker.ikeLastPrice) || 0,
      ikeCheckedMonths: Array.isArray(tracker.ikeCheckedMonths) ? tracker.ikeCheckedMonths : [],
      cushionCheckedMonths: Array.isArray(tracker.cushionCheckedMonths) ? tracker.cushionCheckedMonths : [],
    };
  }
  return res;
}

const CREATE_TASK_KEYS = new Set([
  'title',
  'category',
  'clientId',
  'clientName',
  'clientEmail',
  'description',
  'notes',
  'price',
  'amountPln',
  'startDate',
  'dueDate',
  'deadline',
  'dueTime',
  'priority',
  'status',
  'isPaid',
  'isWaitingForFeedback',
  'needsDetails',
  'driveFolderUrl',
  'recurrence',
  'subtasks',
  'dryRun',
]);

async function runCreateTask(args = {}, startedAt) {
  assertAllowedKeys(args, CREATE_TASK_KEYS, 'create_task arguments');
  const errors = [];

  if (typeof args.title !== 'string' || args.title.trim().length < 1 || args.title.trim().length > 300) {
    errors.push('"title" is required and must be a non-empty string (1-300 chars).');
  }
  const category = args.category === undefined ? 'work' : args.category;
  if (!['work', 'personal'].includes(category)) {
    errors.push('"category" must be "work" or "personal".');
  }
  if (args.clientName !== undefined && (typeof args.clientName !== 'string' || args.clientName.trim().length < 1 || args.clientName.trim().length > 200)) {
    errors.push('"clientName" must be a non-empty string (1-200 chars).');
  }
  if (args.clientEmail !== undefined && (typeof args.clientEmail !== 'string' || args.clientEmail.trim().length > 254 || !EMAIL_RE.test(args.clientEmail.trim()))) {
    errors.push('"clientEmail" must be a valid email address.');
  }
  if (args.description !== undefined && (typeof args.description !== 'string' || args.description.length > 5000)) {
    errors.push('"description" must be a string up to 5000 chars.');
  }
  if (args.notes !== undefined && (typeof args.notes !== 'string' || args.notes.length > 5000)) {
    errors.push('"notes" must be a string up to 5000 chars.');
  }
  const rawPrice = args.price !== undefined ? args.price : args.amountPln;
  if (rawPrice !== undefined && (typeof rawPrice !== 'number' || !Number.isFinite(rawPrice) || rawPrice < 0)) {
    errors.push('"price" / "amountPln" must be a finite number >= 0.');
  }
  if (args.startDate !== undefined && (typeof args.startDate !== 'string' || !isValidCalendarDate(args.startDate.trim()))) {
    errors.push('"startDate" must be a valid YYYY-MM-DD date.');
  }
  const rawDue = args.dueDate !== undefined ? args.dueDate : args.deadline;
  if (rawDue !== undefined && (typeof rawDue !== 'string' || !isValidCalendarDate(rawDue.trim()))) {
    errors.push('"dueDate" / "deadline" must be a valid YYYY-MM-DD date.');
  }
  if (args.dueTime !== undefined && (typeof args.dueTime !== 'string' || !TIME_HHMM_RE.test(args.dueTime.trim()))) {
    errors.push('"dueTime" must be in HH:MM format.');
  }
  if (args.priority !== undefined && !['low', 'normal', 'medium', 'high', 'urgent'].includes(args.priority)) {
    errors.push('"priority" must be one of: low, normal, medium, high, urgent.');
  }
  if (args.status !== undefined && !['todo', 'in_progress', 'done', 'paid'].includes(args.status)) {
    errors.push('"status" must be one of: todo, in_progress, done, paid.');
  }
  if (args.driveFolderUrl !== undefined && (typeof args.driveFolderUrl !== 'string' || args.driveFolderUrl.length > 1000 || !HTTP_URL_RE.test(args.driveFolderUrl.trim()))) {
    errors.push('"driveFolderUrl" must be a valid http(s) URL.');
  }
  if (args.recurrence !== undefined && !['daily', 'weekly', 'monthly'].includes(args.recurrence)) {
    errors.push('"recurrence" must be daily, weekly, or monthly.');
  }
  if (args.subtasks !== undefined) {
    if (!Array.isArray(args.subtasks) || args.subtasks.length > 50 || args.subtasks.some((s) => typeof s !== 'string' || !s.trim() || s.length > 300)) {
      errors.push('"subtasks" must be an array of up to 50 non-empty strings (max 300 chars each).');
    }
  }
  for (const boolKey of ['isPaid', 'isWaitingForFeedback', 'needsDetails', 'dryRun']) {
    if (args[boolKey] !== undefined && typeof args[boolKey] !== 'boolean') {
      errors.push(`"${boolKey}" must be a boolean.`);
    }
  }
  if (errors.length > 0) {
    throw new McpValidationError(`Invalid create_task arguments: ${errors.join(' ')}`, errors);
  }

  const today = getWarsawToday();
  const nowIso = new Date().toISOString();
  const dryRun = Boolean(args.dryRun);
  const status = args.status || (category === 'personal' ? 'todo' : 'in_progress');
  const isPaid = Boolean(args.isPaid || status === 'paid');
  const newTaskId = `mcp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  const subtasks = Array.isArray(args.subtasks)
    ? args.subtasks.map((s, idx) => ({
        id: `sub-${Date.now()}-${idx}-${crypto.randomBytes(2).toString('hex')}`,
        title: s.trim(),
        completed: false,
      }))
    : [];

  const preState = await fetchTaskHubState([CLIENTS_KEY]);
  const existingClients = Array.isArray(preState.get(CLIENTS_KEY)) ? preState.get(CLIENTS_KEY).filter(Boolean) : [];
  let resolvedClientId = null;
  if (args.clientId !== undefined) {
    if (typeof args.clientId !== 'string' || !args.clientId.trim()) {
      throw new McpValidationError('"clientId" must be a non-empty string.');
    }
    if (!existingClients.some((c) => c.id === args.clientId.trim())) {
      throw new McpValidationError(`Client with id "${args.clientId.trim()}" not found.`);
    }
    resolvedClientId = args.clientId.trim();
  } else if (category !== 'personal' && existingClients.length > 0 && (args.clientEmail || args.clientName)) {
    const autoMatch = matchClientRecord(existingClients, {
      email: args.clientEmail,
      name: args.clientName || args.title,
    });
    if (autoMatch.status === 'matched' && autoMatch.client) {
      resolvedClientId = autoMatch.client.id;
    }
  }

  const newTask = {
    id: newTaskId,
    title: args.title.trim(),
    category,
    priority: normalizeAnyPriorityToInternal(args.priority || 'normal'),
    status: status === 'paid' ? 'done' : status,
    ...(resolvedClientId ? { clientId: resolvedClientId } : {}),
    ...(args.clientName ? { clientName: args.clientName.trim() } : {}),
    ...(args.clientEmail ? { clientEmail: args.clientEmail.trim().toLowerCase() } : {}),
    ...(args.description !== undefined && args.description.trim() ? { description: args.description.trim() } : {}),
    ...(args.notes !== undefined && args.notes.trim() ? { notes: args.notes.trim() } : {}),
    ...(rawPrice !== undefined ? { price: round2(rawPrice) } : {}),
    startDate: args.startDate ? args.startDate.trim() : today.dateStr,
    ...(rawDue ? { dueDate: rawDue.trim() } : {}),
    ...(args.dueTime ? { dueTime: args.dueTime.trim() } : {}),
    ...(isPaid ? { isPaid: true, paidAt: nowIso } : {}),
    ...(status === 'done' || status === 'paid' ? { completedAt: nowIso } : {}),
    isWaitingForFeedback: Boolean(args.isWaitingForFeedback),
    ...(args.needsDetails ? { needsDetails: true } : {}),
    ...(args.driveFolderUrl ? { driveFolderUrl: args.driveFolderUrl.trim() } : {}),
    ...(args.recurrence ? { recurrence: args.recurrence } : {}),
    subtasks,
    createdAt: nowIso,
    remindByEmail: false,
  };

  if (dryRun) {
    auditLog({
      event: 'mcp_write_action',
      tool: 'create_task',
      targetId: null,
      outcome: 'dry_run',
      dryRun: true,
      durationMs: Date.now() - startedAt,
    });
    return {
      created: false,
      dryRun: true,
      wouldCreate: true,
      task: { ...formatFullTaskOutput(newTask), id: null },
    };
  }

  const supabase = getSupabaseClient();
  const state = await fetchTaskHubState(['tasks']);
  const currentTasks = Array.isArray(state.get('tasks')) ? state.get('tasks') : [];
  const updatedTasks = [newTask, ...currentTasks];

  const { error: saveErr } = await supabase.from('taskhub_state').upsert(
    { key: 'tasks', data: updatedTasks, updated_at: nowIso },
    { onConflict: 'key' }
  );
  if (saveErr) throw new Error(`Failed to save task: ${saveErr.message}`);

  auditLog({
    event: 'mcp_write_action',
    tool: 'create_task',
    targetId: newTaskId,
    outcome: 'created',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    created: true,
    dryRun: false,
    task: formatFullTaskOutput(newTask),
  };
}

const UPDATE_TASK_KEYS = new Set([
  'taskId',
  'taskTitle',
  'title',
  'category',
  'clientId',
  'clientName',
  'clientEmail',
  'description',
  'notes',
  'appendNote',
  'price',
  'amountPln',
  'startDate',
  'dueDate',
  'deadline',
  'dueTime',
  'priority',
  'status',
  'isPaid',
  'isWaitingForFeedback',
  'needsDetails',
  'driveFolderUrl',
  'recurrence',
  'addSubtasks',
  'toggleSubtasks',
  'removeSubtasks',
  'dryRun',
]);

async function runUpdateTask(args = {}, startedAt) {
  assertAllowedKeys(args, UPDATE_TASK_KEYS, 'update_task arguments');
  const errors = [];

  if (!args.taskId && !args.taskTitle) {
    errors.push('Either "taskId" or "taskTitle" is required to locate the task.');
  }
  if (args.taskId !== undefined && (typeof args.taskId !== 'string' || !args.taskId.trim())) {
    errors.push('"taskId" must be a non-empty string.');
  }
  if (args.taskTitle !== undefined && (typeof args.taskTitle !== 'string' || !args.taskTitle.trim())) {
    errors.push('"taskTitle" must be a non-empty string.');
  }
  if (args.title !== undefined && (typeof args.title !== 'string' || args.title.trim().length < 1 || args.title.trim().length > 300)) {
    errors.push('"title" must be a non-empty string (1-300 chars).');
  }
  if (args.category !== undefined && !['work', 'personal'].includes(args.category)) {
    errors.push('"category" must be "work" or "personal".');
  }
  if (args.clientName !== undefined && args.clientName !== null && (typeof args.clientName !== 'string' || args.clientName.trim().length > 200)) {
    errors.push('"clientName" must be a string (max 200 chars) or null.');
  }
  if (args.clientEmail !== undefined && args.clientEmail !== null) {
    if (typeof args.clientEmail !== 'string' || args.clientEmail.trim().length > 254 || !EMAIL_RE.test(args.clientEmail.trim())) {
      errors.push('"clientEmail" must be a valid email address or null.');
    }
  }
  if (args.description !== undefined && args.description !== null && (typeof args.description !== 'string' || args.description.length > 5000)) {
    errors.push('"description" must be a string (max 5000 chars) or null.');
  }
  if (args.notes !== undefined && args.notes !== null && (typeof args.notes !== 'string' || args.notes.length > 5000)) {
    errors.push('"notes" must be a string (max 5000 chars) or null.');
  }
  if (args.appendNote !== undefined && (typeof args.appendNote !== 'string' || !args.appendNote.trim() || args.appendNote.length > 2000)) {
    errors.push('"appendNote" must be a non-empty string (max 2000 chars).');
  }
  const hasPrice = args.price !== undefined || args.amountPln !== undefined;
  const rawPrice = args.price !== undefined ? args.price : args.amountPln;
  if (hasPrice && rawPrice !== null && (typeof rawPrice !== 'number' || !Number.isFinite(rawPrice) || rawPrice < 0)) {
    errors.push('"price" / "amountPln" must be a finite number >= 0 or null.');
  }
  if (args.startDate !== undefined && args.startDate !== null && (typeof args.startDate !== 'string' || !isValidCalendarDate(args.startDate.trim()))) {
    errors.push('"startDate" must be a valid YYYY-MM-DD date or null.');
  }
  const hasDue = args.dueDate !== undefined || args.deadline !== undefined;
  const rawDue = args.dueDate !== undefined ? args.dueDate : args.deadline;
  if (hasDue && rawDue !== null && (typeof rawDue !== 'string' || !isValidCalendarDate(rawDue.trim()))) {
    errors.push('"dueDate" / "deadline" must be a valid YYYY-MM-DD date or null.');
  }
  if (args.dueTime !== undefined && args.dueTime !== null && (typeof args.dueTime !== 'string' || !TIME_HHMM_RE.test(args.dueTime.trim()))) {
    errors.push('"dueTime" must be HH:MM or null.');
  }
  if (args.priority !== undefined && !['low', 'normal', 'medium', 'high', 'urgent'].includes(args.priority)) {
    errors.push('"priority" must be one of: low, normal, medium, high, urgent.');
  }
  if (args.status !== undefined && !['todo', 'in_progress', 'done', 'paid'].includes(args.status)) {
    errors.push('"status" must be one of: todo, in_progress, done, paid.');
  }
  if (args.driveFolderUrl !== undefined && args.driveFolderUrl !== null && (typeof args.driveFolderUrl !== 'string' || args.driveFolderUrl.length > 1000 || !HTTP_URL_RE.test(args.driveFolderUrl.trim()))) {
    errors.push('"driveFolderUrl" must be a valid http(s) URL or null.');
  }
  if (args.recurrence !== undefined && args.recurrence !== null && !['daily', 'weekly', 'monthly'].includes(args.recurrence)) {
    errors.push('"recurrence" must be daily, weekly, monthly, or null.');
  }
  if (args.addSubtasks !== undefined) {
    if (!Array.isArray(args.addSubtasks) || args.addSubtasks.length > 30 || args.addSubtasks.some((s) => typeof s !== 'string' || !s.trim() || s.length > 300)) {
      errors.push('"addSubtasks" must be an array of up to 30 non-empty strings.');
    }
  }
  if (args.toggleSubtasks !== undefined) {
    if (
      !Array.isArray(args.toggleSubtasks) ||
      args.toggleSubtasks.length > 30 ||
      args.toggleSubtasks.some((s) => !s || typeof s !== 'object' || typeof s.completed !== 'boolean' || (!s.id && !s.title))
    ) {
      errors.push('"toggleSubtasks" items must have { id or title, completed: boolean }.');
    }
  }
  if (args.removeSubtasks !== undefined) {
    if (!Array.isArray(args.removeSubtasks) || args.removeSubtasks.length > 30 || args.removeSubtasks.some((s) => typeof s !== 'string' || !s.trim())) {
      errors.push('"removeSubtasks" must be an array of non-empty strings (IDs or titles).');
    }
  }
  for (const boolKey of ['isPaid', 'isWaitingForFeedback', 'needsDetails', 'dryRun']) {
    if (args[boolKey] !== undefined && typeof args[boolKey] !== 'boolean') {
      errors.push(`"${boolKey}" must be a boolean.`);
    }
  }

  if (errors.length > 0) {
    throw new McpValidationError(`Invalid update_task arguments: ${errors.join(' ')}`, errors);
  }

  const state = await fetchTaskHubState(['tasks', CLIENT_REVIEWS_INDEX_KEY, CLIENT_UPLOADS_INDEX_KEY, INVOICES_KEY]);
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks') : [];
  const reviewsIndex = Array.isArray(state.get(CLIENT_REVIEWS_INDEX_KEY)) ? state.get(CLIENT_REVIEWS_INDEX_KEY) : [];
  const uploadsIndex = Array.isArray(state.get(CLIENT_UPLOADS_INDEX_KEY)) ? state.get(CLIENT_UPLOADS_INDEX_KEY) : [];
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY) : [];

  let targetIdx = -1;
  if (args.taskId) {
    const idNeedle = args.taskId.trim();
    targetIdx = tasks.findIndex((t) => t && t.id === idNeedle);
    if (targetIdx < 0) {
      throw new McpValidationError(`Task with id "${idNeedle}" not found.`);
    }
  } else {
    const titleNeedle = args.taskTitle.trim().toLowerCase();
    const exactMatches = tasks
      .map((t, idx) => ({ t, idx }))
      .filter(({ t }) => t && String(t.title || '').trim().toLowerCase() === titleNeedle);
    if (exactMatches.length === 1) {
      targetIdx = exactMatches[0].idx;
    } else if (exactMatches.length > 1) {
      throw new McpValidationError(
        `Multiple tasks match exact title "${args.taskTitle}". Specify taskId instead: ${exactMatches.map((m) => `${m.t.id} (${m.t.title})`).join(', ')}`
      );
    } else {
      const partialMatches = tasks
        .map((t, idx) => ({ t, idx }))
        .filter(({ t }) => t && String(t.title || '').toLowerCase().includes(titleNeedle));
      if (partialMatches.length === 1) {
        targetIdx = partialMatches[0].idx;
      } else if (partialMatches.length > 1) {
        throw new McpValidationError(
          `Multiple tasks match "${args.taskTitle}". Specify taskId instead: ${partialMatches.map((m) => `${m.t.id} (${m.t.title})`).join(', ')}`
        );
      } else {
        throw new McpValidationError(`No task found matching title "${args.taskTitle}".`);
      }
    }
  }

  const nowIso = new Date().toISOString();
  const dryRun = Boolean(args.dryRun);
  const existing = tasks[targetIdx];
  const updated = { ...existing, subtasks: Array.isArray(existing.subtasks) ? existing.subtasks.map((s) => ({ ...s })) : [] };
  const changedFields = [];

  const markChange = (field) => {
    if (!changedFields.includes(field)) changedFields.push(field);
  };

  if (args.title !== undefined && args.title.trim() !== updated.title) {
    updated.title = args.title.trim();
    markChange('title');
  }
  if (args.category !== undefined && args.category !== (updated.category || 'work')) {
    updated.category = args.category;
    markChange('category');
  }
  if (args.clientId !== undefined) {
    if (args.clientId === null || (typeof args.clientId === 'string' && !args.clientId.trim())) {
      if (updated.clientId) {
        delete updated.clientId;
        markChange('clientId');
      }
    } else if (typeof args.clientId === 'string') {
      const targetCid = args.clientId.trim();
      const cState = await fetchTaskHubState([CLIENTS_KEY]);
      const allClients = Array.isArray(cState.get(CLIENTS_KEY)) ? cState.get(CLIENTS_KEY).filter(Boolean) : [];
      if (!allClients.some((c) => c.id === targetCid)) {
        throw new McpValidationError(`Client with id "${targetCid}" not found.`);
      }
      if (updated.clientId !== targetCid) {
        updated.clientId = targetCid;
        markChange('clientId');
      }
    } else {
      throw new McpValidationError('"clientId" must be a string or null.');
    }
  }
  if (args.clientName !== undefined) {
    const nextVal = args.clientName === null || !args.clientName.trim() ? undefined : args.clientName.trim();
    if (nextVal !== updated.clientName) {
      if (nextVal === undefined) delete updated.clientName;
      else updated.clientName = nextVal;
      markChange('clientName');
    }
  }
  if (args.clientEmail !== undefined) {
    const nextVal = args.clientEmail === null ? undefined : args.clientEmail.trim().toLowerCase();
    if (nextVal !== updated.clientEmail) {
      if (nextVal === undefined) delete updated.clientEmail;
      else updated.clientEmail = nextVal;
      markChange('clientEmail');
    }
  }
  if (args.description !== undefined) {
    const nextVal = args.description === null || !args.description.trim() ? undefined : args.description.trim();
    if (nextVal !== updated.description) {
      if (nextVal === undefined) delete updated.description;
      else updated.description = nextVal;
      markChange('description');
    }
  }
  if (args.notes !== undefined) {
    const nextVal = args.notes === null || !args.notes.trim() ? undefined : args.notes.trim();
    if (nextVal !== updated.notes) {
      if (nextVal === undefined) delete updated.notes;
      else updated.notes = nextVal;
      markChange('notes');
    }
  }
  if (args.appendNote !== undefined) {
    const addition = args.appendNote.trim();
    updated.notes = updated.notes ? `${updated.notes}\n${addition}` : addition;
    markChange('notes');
  }
  if (hasPrice) {
    const nextPrice = rawPrice === null ? undefined : round2(rawPrice);
    if (nextPrice !== updated.price) {
      if (nextPrice === undefined) delete updated.price;
      else updated.price = nextPrice;
      markChange('price');
    }
  }
  if (args.startDate !== undefined) {
    const nextStart = args.startDate === null ? undefined : args.startDate.trim();
    if (nextStart !== updated.startDate) {
      if (nextStart === undefined) delete updated.startDate;
      else updated.startDate = nextStart;
      markChange('startDate');
    }
  }
  if (hasDue) {
    const nextDue = rawDue === null ? undefined : rawDue.trim();
    if (nextDue !== updated.dueDate) {
      if (nextDue === undefined) delete updated.dueDate;
      else updated.dueDate = nextDue;
      markChange('dueDate');
    }
  }
  if (args.dueTime !== undefined) {
    const nextTime = args.dueTime === null ? undefined : args.dueTime.trim();
    if (nextTime !== updated.dueTime) {
      if (nextTime === undefined) delete updated.dueTime;
      else updated.dueTime = nextTime;
      markChange('dueTime');
    }
  }
  if (args.priority !== undefined) {
    const nextPrio = normalizeAnyPriorityToInternal(args.priority);
    if (nextPrio !== updated.priority) {
      updated.priority = nextPrio;
      markChange('priority');
    }
  }
  if (args.status !== undefined) {
    const nextStatus = args.status === 'paid' ? 'done' : args.status;
    if (nextStatus !== updated.status) {
      updated.status = nextStatus;
      if (nextStatus === 'done') {
        updated.completedAt = updated.completedAt || nowIso;
      } else {
        delete updated.completedAt;
      }
      markChange('status');
    }
    if (args.status === 'paid' && !updated.isPaid) {
      updated.isPaid = true;
      updated.paidAt = updated.paidAt || nowIso;
      markChange('isPaid');
    }
  }
  if (args.isPaid !== undefined && Boolean(args.isPaid) !== Boolean(updated.isPaid)) {
    updated.isPaid = args.isPaid;
    if (args.isPaid) {
      updated.paidAt = updated.paidAt || nowIso;
    } else {
      delete updated.paidAt;
    }
    markChange('isPaid');
  }
  if (args.isWaitingForFeedback !== undefined && Boolean(args.isWaitingForFeedback) !== Boolean(updated.isWaitingForFeedback)) {
    updated.isWaitingForFeedback = args.isWaitingForFeedback;
    markChange('isWaitingForFeedback');
  }
  if (args.needsDetails !== undefined && Boolean(args.needsDetails) !== Boolean(updated.needsDetails)) {
    if (args.needsDetails) updated.needsDetails = true;
    else delete updated.needsDetails;
    markChange('needsDetails');
  }
  if (args.driveFolderUrl !== undefined) {
    const nextUrl = args.driveFolderUrl === null ? undefined : args.driveFolderUrl.trim();
    if (nextUrl !== updated.driveFolderUrl) {
      if (nextUrl === undefined) delete updated.driveFolderUrl;
      else updated.driveFolderUrl = nextUrl;
      markChange('driveFolderUrl');
    }
  }
  if (args.recurrence !== undefined) {
    const nextRec = args.recurrence === null ? undefined : args.recurrence;
    if (nextRec !== updated.recurrence) {
      if (nextRec === undefined) delete updated.recurrence;
      else updated.recurrence = nextRec;
      markChange('recurrence');
    }
  }
  if (Array.isArray(args.addSubtasks) && args.addSubtasks.length > 0) {
    args.addSubtasks.forEach((st, idx) => {
      updated.subtasks.push({
        id: `sub-${Date.now()}-${idx}-${crypto.randomBytes(2).toString('hex')}`,
        title: st.trim(),
        completed: false,
      });
    });
    markChange('subtasks');
  }
  if (Array.isArray(args.toggleSubtasks) && args.toggleSubtasks.length > 0) {
    for (const toggle of args.toggleSubtasks) {
      const targetSub = updated.subtasks.find((s) =>
        toggle.id
          ? s.id === toggle.id
          : String(s.title || '').trim().toLowerCase() === String(toggle.title || '').trim().toLowerCase()
      );
      if (targetSub && Boolean(targetSub.completed) !== toggle.completed) {
        targetSub.completed = toggle.completed;
        markChange('subtasks');
      }
    }
  }
  if (Array.isArray(args.removeSubtasks) && args.removeSubtasks.length > 0) {
    const removeSet = new Set(args.removeSubtasks.map((r) => r.trim().toLowerCase()));
    const beforeLen = updated.subtasks.length;
    updated.subtasks = updated.subtasks.filter(
      (s) => !removeSet.has(String(s.id || '').toLowerCase()) && !removeSet.has(String(s.title || '').trim().toLowerCase())
    );
    if (updated.subtasks.length !== beforeLen) {
      markChange('subtasks');
    }
  }

  if (dryRun) {
    auditLog({
      event: 'mcp_write_action',
      tool: 'update_task',
      targetId: updated.id,
      changedFields,
      outcome: 'dry_run',
      dryRun: true,
      durationMs: Date.now() - startedAt,
    });
    return {
      updated: false,
      dryRun: true,
      wouldUpdate: changedFields.length > 0,
      changedFields,
      task: formatFullTaskOutput(updated, reviewsIndex, uploadsIndex, invoices),
    };
  }

  if (changedFields.length === 0) {
    auditLog({
      event: 'mcp_write_action',
      tool: 'update_task',
      targetId: updated.id,
      changedFields: [],
      outcome: 'no_change',
      dryRun: false,
      durationMs: Date.now() - startedAt,
    });
    return {
      updated: false,
      dryRun: false,
      changedFields: [],
      task: formatFullTaskOutput(updated, reviewsIndex, uploadsIndex, invoices),
    };
  }

  const nextTasks = tasks.slice();
  nextTasks[targetIdx] = updated;
  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(
    { key: 'tasks', data: nextTasks, updated_at: nowIso },
    { onConflict: 'key' }
  );
  if (saveErr) throw new Error(`Failed to update task: ${saveErr.message}`);

  auditLog({
    event: 'mcp_write_action',
    tool: 'update_task',
    targetId: updated.id,
    changedFields,
    outcome: 'updated',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    updated: true,
    dryRun: false,
    changedFields,
    task: formatFullTaskOutput(updated, reviewsIndex, uploadsIndex, invoices),
  };
}

async function runDeleteTask(args = {}, startedAt) {
  assertAllowedKeys(args, new Set(['taskId', 'confirm', 'dryRun']), 'delete_task arguments');
  if (typeof args.taskId !== 'string' || !args.taskId.trim()) {
    throw new McpValidationError('"taskId" is required and must be a non-empty string.');
  }
  if (typeof args.confirm !== 'boolean') {
    throw new McpValidationError('"confirm" must be a boolean.');
  }
  if (args.dryRun !== undefined && typeof args.dryRun !== 'boolean') {
    throw new McpValidationError('"dryRun" must be a boolean.');
  }
  const dryRun = Boolean(args.dryRun);
  if (!dryRun && args.confirm !== true) {
    throw new McpValidationError('Deletion refused: pass confirm: true to permanently delete a task.');
  }

  const idNeedle = args.taskId.trim();
  const state = await fetchTaskHubState(['tasks', CLIENT_REVIEWS_INDEX_KEY, CLIENT_UPLOADS_INDEX_KEY, INVOICES_KEY]);
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks') : [];
  const reviewsIndex = Array.isArray(state.get(CLIENT_REVIEWS_INDEX_KEY)) ? state.get(CLIENT_REVIEWS_INDEX_KEY) : [];
  const uploadsIndex = Array.isArray(state.get(CLIENT_UPLOADS_INDEX_KEY)) ? state.get(CLIENT_UPLOADS_INDEX_KEY) : [];
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY) : [];
  const target = tasks.find((t) => t && t.id === idNeedle);
  if (!target) {
    throw new McpValidationError(`Task with id "${idNeedle}" not found.`);
  }

  if (dryRun) {
    auditLog({
      event: 'mcp_write_action',
      tool: 'delete_task',
      targetId: target.id,
      outcome: 'dry_run',
      dryRun: true,
      durationMs: Date.now() - startedAt,
    });
    return {
      deleted: false,
      dryRun: true,
      wouldDelete: true,
      task: formatFullTaskOutput(target),
    };
  }

  const nextTasks = tasks.filter((t) => t && t.id !== idNeedle);
  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(
    { key: 'tasks', data: nextTasks, updated_at: new Date().toISOString() },
    { onConflict: 'key' }
  );
  if (saveErr) throw new Error(`Failed to delete task: ${saveErr.message}`);

  auditLog({
    event: 'mcp_write_action',
    tool: 'delete_task',
    targetId: target.id,
    outcome: 'deleted',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    deleted: true,
    dryRun: false,
    deletedTask: formatFullTaskOutput(target),
  };
}

async function runUpdateMonthlyBill(args = {}, startedAt) {
  assertAllowedKeys(args, new Set(['billId', 'month', 'amount', 'paid', 'notes', 'dryRun']), 'update_monthly_bill arguments');
  const errors = [];
  if (typeof args.billId !== 'string' || !args.billId.trim() || args.billId.trim().length > 80) {
    errors.push('"billId" is required (1-80 chars).');
  }
  const today = getWarsawToday();
  const targetYm = args.month !== undefined ? String(args.month).trim() : today.ym;
  if (!isValidMonth(targetYm)) {
    errors.push('"month" must be in YYYY-MM format.');
  }
  if (args.amount !== undefined && (typeof args.amount !== 'number' || !Number.isFinite(args.amount) || args.amount < 0)) {
    errors.push('"amount" must be a finite number >= 0.');
  }
  if (args.paid !== undefined && typeof args.paid !== 'boolean') {
    errors.push('"paid" must be a boolean.');
  }
  if (args.notes !== undefined && args.notes !== null && (typeof args.notes !== 'string' || args.notes.length > 500)) {
    errors.push('"notes" must be a string (max 500 chars) or null.');
  }
  if (args.dryRun !== undefined && typeof args.dryRun !== 'boolean') {
    errors.push('"dryRun" must be a boolean.');
  }
  if (args.amount === undefined && args.paid === undefined && args.notes === undefined) {
    errors.push('Provide at least one field to update: "amount", "paid", or "notes".');
  }
  if (errors.length > 0) {
    throw new McpValidationError(`Invalid update_monthly_bill arguments: ${errors.join(' ')}`, errors);
  }

  const billId = args.billId.trim();
  const dryRun = Boolean(args.dryRun);
  const nowIso = new Date().toISOString();

  const state = await fetchTaskHubState(['monthly_bills', 'fixed_bills', 'mortgage_config']);
  const monthlyBills = state.get('monthly_bills') && typeof state.get('monthly_bills') === 'object'
    ? { ...state.get('monthly_bills') }
    : {};
  const monthEntries = monthlyBills[targetYm] && typeof monthlyBills[targetYm] === 'object'
    ? { ...monthlyBills[targetYm] }
    : {};
  const fixedBills = resolveFixedBills(state.get('fixed_bills'), state.get('mortgage_config'), monthEntries);
  const billMeta = fixedBills.find((b) => b.id === billId);
  const prevEntry = monthEntries[billId] || {};

  const resolvedAmount =
    args.amount !== undefined
      ? round2(args.amount)
      : typeof prevEntry.amount === 'number' && !Number.isNaN(prevEntry.amount)
      ? round2(prevEntry.amount)
      : round2(billMeta?.defaultAmount || 0);

  const resolvedPaid = args.paid !== undefined ? args.paid : Boolean(prevEntry.paid);
  const nextEntry = {
    ...prevEntry,
    amount: resolvedAmount,
    paid: resolvedPaid,
    updatedAt: nowIso,
  };
  if (resolvedPaid) {
    nextEntry.paidAt = prevEntry.paid ? (prevEntry.paidAt || nowIso) : nowIso;
  } else {
    delete nextEntry.paidAt;
  }
  if (args.notes !== undefined) {
    if (args.notes === null || !args.notes.trim()) delete nextEntry.notes;
    else nextEntry.notes = args.notes.trim();
  }

  if (dryRun) {
    auditLog({
      event: 'mcp_write_action',
      tool: 'update_monthly_bill',
      targetId: `${targetYm}:${billId}`,
      outcome: 'dry_run',
      dryRun: true,
      durationMs: Date.now() - startedAt,
    });
    return {
      updated: false,
      dryRun: true,
      wouldUpdate: true,
      month: targetYm,
      billId,
      title: billMeta?.title || billId,
      entry: nextEntry,
    };
  }

  monthEntries[billId] = nextEntry;
  monthlyBills[targetYm] = monthEntries;

  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(
    { key: 'monthly_bills', data: monthlyBills, updated_at: nowIso },
    { onConflict: 'key' }
  );
  if (saveErr) throw new Error(`Failed to update monthly bill: ${saveErr.message}`);

  auditLog({
    event: 'mcp_write_action',
    tool: 'update_monthly_bill',
    targetId: `${targetYm}:${billId}`,
    outcome: 'updated',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    updated: true,
    dryRun: false,
    month: targetYm,
    billId,
    title: billMeta?.title || billId,
    entry: nextEntry,
  };
}

async function runAddMortgagePayment(args = {}, startedAt) {
  assertAllowedKeys(
    args,
    new Set(['date', 'regularInstallment', 'overpayment', 'notes', 'updateRemainingCapital', 'syncMonthlyBill', 'dryRun']),
    'add_mortgage_payment arguments'
  );
  const today = getWarsawToday();
  const errors = [];
  const dateStr = args.date !== undefined ? String(args.date).trim() : today.dateStr;
  if (!isValidCalendarDate(dateStr)) {
    errors.push('"date" must be a valid YYYY-MM-DD date.');
  }
  const regularInstallment = args.regularInstallment !== undefined ? args.regularInstallment : 0;
  const overpayment = args.overpayment !== undefined ? args.overpayment : 0;
  if (typeof regularInstallment !== 'number' || !Number.isFinite(regularInstallment) || regularInstallment < 0) {
    errors.push('"regularInstallment" must be a finite number >= 0.');
  }
  if (typeof overpayment !== 'number' || !Number.isFinite(overpayment) || overpayment < 0) {
    errors.push('"overpayment" must be a finite number >= 0.');
  }
  if (regularInstallment <= 0 && overpayment <= 0) {
    errors.push('At least one of "regularInstallment" or "overpayment" must be > 0.');
  }
  if (args.notes !== undefined && (typeof args.notes !== 'string' || args.notes.length > 500)) {
    errors.push('"notes" must be a string up to 500 chars.');
  }
  for (const boolKey of ['updateRemainingCapital', 'syncMonthlyBill', 'dryRun']) {
    if (args[boolKey] !== undefined && typeof args[boolKey] !== 'boolean') {
      errors.push(`"${boolKey}" must be a boolean.`);
    }
  }
  if (errors.length > 0) {
    throw new McpValidationError(`Invalid add_mortgage_payment arguments: ${errors.join(' ')}`, errors);
  }

  const updateRemainingCapital = args.updateRemainingCapital !== false;
  const syncMonthlyBill = args.syncMonthlyBill !== false;
  const dryRun = Boolean(args.dryRun);
  const nowIso = new Date().toISOString();
  const paymentId = `mcp-mort-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const payment = {
    id: paymentId,
    date: dateStr,
    regularInstallment: round2(regularInstallment),
    overpayment: round2(overpayment),
    totalPaid: round2(regularInstallment + overpayment),
    notes: args.notes ? args.notes.trim() : overpayment > 0 ? 'Nadpłata kapitału (dodano przez MCP)' : 'Rata kredytu (dodano przez MCP)',
    createdAt: nowIso,
  };

  const state = await fetchTaskHubState(['mortgage_payments', 'mortgage_config', 'monthly_bills']);
  const payments = Array.isArray(state.get('mortgage_payments')) ? state.get('mortgage_payments') : [];
  const config = state.get('mortgage_config') && typeof state.get('mortgage_config') === 'object'
    ? { ...state.get('mortgage_config') }
    : null;

  let nextRemainingCapital = config?.currentRemainingCapital ?? null;
  if (config && updateRemainingCapital && payment.overpayment > 0 && typeof config.currentRemainingCapital === 'number') {
    nextRemainingCapital = round2(Math.max(0, config.currentRemainingCapital - payment.overpayment));
  }

  if (dryRun) {
    auditLog({
      event: 'mcp_write_action',
      tool: 'add_mortgage_payment',
      targetId: null,
      outcome: 'dry_run',
      dryRun: true,
      durationMs: Date.now() - startedAt,
    });
    return {
      created: false,
      dryRun: true,
      wouldCreate: true,
      payment: { ...payment, id: null },
      projectedRemainingCapital: nextRemainingCapital,
    };
  }

  const nextPayments = [payment, ...payments].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const upserts = [{ key: 'mortgage_payments', data: nextPayments, updated_at: nowIso }];

  if (config && updateRemainingCapital && payment.overpayment > 0 && nextRemainingCapital !== null) {
    config.currentRemainingCapital = nextRemainingCapital;
    upserts.push({ key: 'mortgage_config', data: config, updated_at: nowIso });
  }

  if (syncMonthlyBill && payment.overpayment > 0) {
    const billingYm = getOverpaymentBillingMonthServer(dateStr) || dateStr.slice(0, 7);
    const monthlyBills = state.get('monthly_bills') && typeof state.get('monthly_bills') === 'object'
      ? { ...state.get('monthly_bills') }
      : {};
    recomputeMonthlyBillOverpayment(monthlyBills, nextPayments, billingYm, nowIso);
    upserts.push({ key: 'monthly_bills', data: monthlyBills, updated_at: nowIso });
  }

  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(upserts, { onConflict: 'key' });
  if (saveErr) throw new Error(`Failed to log mortgage payment: ${saveErr.message}`);

  auditLog({
    event: 'mcp_write_action',
    tool: 'add_mortgage_payment',
    targetId: paymentId,
    outcome: 'created',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    created: true,
    dryRun: false,
    payment,
    currentRemainingCapital: nextRemainingCapital,
  };
}

async function runUpdateMortgagePayment(args = {}, startedAt) {
  assertAllowedKeys(
    args,
    new Set(['id', 'date', 'regularInstallment', 'overpayment', 'notes', 'updateRemainingCapital', 'syncMonthlyBill', 'dryRun']),
    'update_mortgage_payment arguments'
  );

  const errors = [];
  if (typeof args.id !== 'string' || !args.id.trim() || args.id.trim().length > 120) {
    errors.push('"id" must be a non-empty string (exact mortgage payment ID).');
  }
  if (args.date !== undefined && !isValidCalendarDate(String(args.date).trim())) {
    errors.push('"date" must be a valid YYYY-MM-DD date.');
  }
  if (
    args.regularInstallment !== undefined &&
    (typeof args.regularInstallment !== 'number' || !Number.isFinite(args.regularInstallment) || args.regularInstallment < 0)
  ) {
    errors.push('"regularInstallment" must be a finite number >= 0.');
  }
  if (
    args.overpayment !== undefined &&
    (typeof args.overpayment !== 'number' || !Number.isFinite(args.overpayment) || args.overpayment < 0)
  ) {
    errors.push('"overpayment" must be a finite number >= 0.');
  }
  if (args.notes !== undefined && args.notes !== null && (typeof args.notes !== 'string' || args.notes.length > 500)) {
    errors.push('"notes" must be a string up to 500 chars or null.');
  }
  for (const boolKey of ['updateRemainingCapital', 'syncMonthlyBill', 'dryRun']) {
    if (args[boolKey] !== undefined && typeof args[boolKey] !== 'boolean') {
      errors.push(`"${boolKey}" must be a boolean.`);
    }
  }
  if (
    args.date === undefined &&
    args.regularInstallment === undefined &&
    args.overpayment === undefined &&
    args.notes === undefined
  ) {
    errors.push('At least one field to update ("date", "regularInstallment", "overpayment", "notes") must be provided.');
  }
  if (errors.length > 0) {
    throw new McpValidationError(`Invalid update_mortgage_payment arguments: ${errors.join(' ')}`, errors);
  }

  const paymentId = args.id.trim();
  const updateRemainingCapital = args.updateRemainingCapital !== false;
  const syncMonthlyBill = args.syncMonthlyBill !== false;
  const dryRun = Boolean(args.dryRun);

  const state = await fetchTaskHubState(['mortgage_payments', 'mortgage_config', 'monthly_bills']);
  const payments = Array.isArray(state.get('mortgage_payments')) ? state.get('mortgage_payments') : [];
  const config = state.get('mortgage_config') && typeof state.get('mortgage_config') === 'object'
    ? { ...state.get('mortgage_config') }
    : null;

  const idx = payments.findIndex((p) => p && p.id === paymentId);
  if (idx < 0) {
    throw new McpValidationError(`Mortgage payment with id "${paymentId}" was not found.`);
  }

  const before = payments[idx];
  const nextDate = args.date !== undefined ? String(args.date).trim() : before.date;
  const nextRegular = args.regularInstallment !== undefined ? round2(args.regularInstallment) : round2(before.regularInstallment);
  const nextOverpayment = args.overpayment !== undefined ? round2(args.overpayment) : round2(before.overpayment);
  if (nextRegular <= 0 && nextOverpayment <= 0) {
    throw new McpValidationError('Updated entry must have regularInstallment > 0 or overpayment > 0 (use delete_mortgage_payment to remove it completely).');
  }
  const nextNotes =
    args.notes === undefined
      ? before.notes
      : args.notes === null
      ? undefined
      : args.notes.trim() || undefined;

  const nowIso = new Date().toISOString();
  const updatedPayment = {
    ...before,
    date: nextDate,
    regularInstallment: nextRegular,
    overpayment: nextOverpayment,
    totalPaid: round2(nextRegular + nextOverpayment),
    ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
  };
  if (nextNotes === undefined) delete updatedPayment.notes;

  const nextPayments = payments
    .map((p, i) => (i === idx ? updatedPayment : p))
    .sort((a, b) => String(b?.date || '').localeCompare(String(a?.date || '')));

  const oldOver = round2(before.overpayment);
  const overpaymentDelta = round2(nextOverpayment - oldOver);
  let nextRemainingCapital = config?.currentRemainingCapital ?? null;
  if (config && updateRemainingCapital && overpaymentDelta !== 0 && typeof config.currentRemainingCapital === 'number') {
    nextRemainingCapital = round2(Math.max(0, config.currentRemainingCapital - overpaymentDelta));
  }

  const nextStats = summarizeMortgageOverpayments(nextPayments);
  const affectedMonths = Array.from(
    new Set(
      [getOverpaymentBillingMonthServer(before.date), getOverpaymentBillingMonthServer(nextDate)].filter(Boolean)
    )
  );

  if (dryRun) {
    auditLog({
      event: 'mcp_write_action',
      tool: 'update_mortgage_payment',
      targetId: paymentId,
      outcome: 'dry_run',
      dryRun: true,
      durationMs: Date.now() - startedAt,
    });
    return {
      updated: false,
      dryRun: true,
      wouldUpdate: true,
      before,
      after: updatedPayment,
      overpaymentDeltaPln: overpaymentDelta,
      projectedRemainingCapital: nextRemainingCapital,
      projectedTotalOverpaid: nextStats.totalOverpaid,
      projectedAverageMonthlyOverpayment: nextStats.averageMonthlyOverpayment,
      affectedBillingMonths: syncMonthlyBill ? affectedMonths : [],
    };
  }

  const upserts = [{ key: 'mortgage_payments', data: nextPayments, updated_at: nowIso }];
  if (config && updateRemainingCapital && overpaymentDelta !== 0 && nextRemainingCapital !== null) {
    config.currentRemainingCapital = nextRemainingCapital;
    upserts.push({ key: 'mortgage_config', data: config, updated_at: nowIso });
  }

  const syncedBills = [];
  if (syncMonthlyBill && affectedMonths.length > 0 && (overpaymentDelta !== 0 || before.date !== nextDate)) {
    const monthlyBills = state.get('monthly_bills') && typeof state.get('monthly_bills') === 'object'
      ? { ...state.get('monthly_bills') }
      : {};
    for (const ym of affectedMonths) {
      const resSync = recomputeMonthlyBillOverpayment(monthlyBills, nextPayments, ym, nowIso);
      if (resSync) syncedBills.push(resSync);
    }
    upserts.push({ key: 'monthly_bills', data: monthlyBills, updated_at: nowIso });
  }

  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(upserts, { onConflict: 'key' });
  if (saveErr) throw new Error(`Failed to update mortgage payment: ${sanitizeErrorMessage(saveErr.message)}`);

  const event = await emitTaskHubEvent({
    type: 'mortgage_payment_updated',
    summary: `Zaktualizowano wpis kredytowy (${updatedPayment.date}): rata ${updatedPayment.regularInstallment} zł, nadpłata ${updatedPayment.overpayment} zł (zmiana nadpłaty: ${overpaymentDelta >= 0 ? '+' : ''}${overpaymentDelta} zł).`,
    meta: {
      paymentId,
      date: updatedPayment.date,
      oldOverpayment: oldOver,
      newOverpayment: nextOverpayment,
      overpaymentDeltaPln: overpaymentDelta,
      currentRemainingCapital: nextRemainingCapital,
      totalOverpaid: nextStats.totalOverpaid,
      averageMonthlyOverpayment: nextStats.averageMonthlyOverpayment,
    },
  });

  auditLog({
    event: 'mcp_write_action',
    tool: 'update_mortgage_payment',
    targetId: paymentId,
    outcome: 'updated',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    updated: true,
    dryRun: false,
    before,
    after: updatedPayment,
    overpaymentDeltaPln: overpaymentDelta,
    currentRemainingCapital: nextRemainingCapital,
    totalOverpaid: nextStats.totalOverpaid,
    averageMonthlyOverpayment: nextStats.averageMonthlyOverpayment,
    overpaymentMonthsCount: nextStats.monthsCount,
    paymentsCount: nextPayments.length,
    syncedBills,
    eventId: event?.id || null,
  };
}

async function runDeleteMortgagePayment(args = {}, startedAt) {
  assertAllowedKeys(
    args,
    new Set(['id', 'revertRemainingCapital', 'revertRegularPrincipal', 'syncMonthlyBill', 'confirm', 'dryRun']),
    'delete_mortgage_payment arguments'
  );

  const errors = [];
  if (typeof args.id !== 'string' || !args.id.trim() || args.id.trim().length > 120) {
    errors.push('"id" must be a non-empty string (exact mortgage payment ID).');
  }
  for (const boolKey of ['revertRemainingCapital', 'revertRegularPrincipal', 'syncMonthlyBill', 'confirm', 'dryRun']) {
    if (args[boolKey] !== undefined && typeof args[boolKey] !== 'boolean') {
      errors.push(`"${boolKey}" must be a boolean.`);
    }
  }
  if (errors.length > 0) {
    throw new McpValidationError(`Invalid delete_mortgage_payment arguments: ${errors.join(' ')}`, errors);
  }

  const paymentId = args.id.trim();
  const dryRun = Boolean(args.dryRun);
  const confirm = Boolean(args.confirm);
  const revertRemainingCapital = args.revertRemainingCapital !== false;
  const revertRegularPrincipal = Boolean(args.revertRegularPrincipal);

  if (!dryRun && !confirm) {
    throw new McpValidationError(
      'Deleting a mortgage payment requires confirm: true (or run with dryRun: true first to preview impact).'
    );
  }

  const syncMonthlyBill = args.syncMonthlyBill !== false;
  const state = await fetchTaskHubState(['mortgage_payments', 'mortgage_config', 'monthly_bills']);
  const payments = Array.isArray(state.get('mortgage_payments')) ? state.get('mortgage_payments') : [];
  const config = state.get('mortgage_config') && typeof state.get('mortgage_config') === 'object'
    ? { ...state.get('mortgage_config') }
    : null;

  const idx = payments.findIndex((p) => p && p.id === paymentId);
  if (idx < 0) {
    throw new McpValidationError(`Mortgage payment with id "${paymentId}" was not found.`);
  }

  const target = payments[idx];
  const nextPayments = payments.filter((_, i) => i !== idx);
  const deletedOver = round2(target.overpayment);
  const deletedReg = round2(target.regularInstallment);

  let restoredCapitalDelta = 0;
  let nextRemainingCapital = config?.currentRemainingCapital ?? null;
  if (config && revertRemainingCapital && typeof config.currentRemainingCapital === 'number') {
    let regularPrincipalPart = 0;
    if (revertRegularPrincipal && deletedReg > 0) {
      const rate = Number(config.interestRate) || 0;
      const monthlyInterest = config.currentRemainingCapital * ((rate / 100) / 12);
      regularPrincipalPart = Math.max(0, round2(deletedReg - monthlyInterest));
    }
    restoredCapitalDelta = round2(deletedOver + regularPrincipalPart);
    if (restoredCapitalDelta > 0) {
      nextRemainingCapital = round2(config.currentRemainingCapital + restoredCapitalDelta);
    }
  }

  const nextStats = summarizeMortgageOverpayments(nextPayments);
  const billingYm = target.date ? getOverpaymentBillingMonthServer(target.date) : '';

  if (dryRun) {
    auditLog({
      event: 'mcp_write_action',
      tool: 'delete_mortgage_payment',
      targetId: paymentId,
      outcome: 'dry_run',
      dryRun: true,
      durationMs: Date.now() - startedAt,
    });
    return {
      deleted: false,
      dryRun: true,
      wouldDelete: true,
      targetPayment: target,
      restoredCapitalDeltaPln: restoredCapitalDelta,
      projectedRemainingCapital: nextRemainingCapital,
      projectedTotalOverpaid: nextStats.totalOverpaid,
      projectedAverageMonthlyOverpayment: nextStats.averageMonthlyOverpayment,
      projectedOverpaymentMonthsCount: nextStats.monthsCount,
      projectedPaymentsCount: nextPayments.length,
      affectedBillingMonth: syncMonthlyBill && deletedOver > 0 ? billingYm : null,
    };
  }

  const nowIso = new Date().toISOString();
  const upserts = [{ key: 'mortgage_payments', data: nextPayments, updated_at: nowIso }];
  if (config && revertRemainingCapital && restoredCapitalDelta > 0 && nextRemainingCapital !== null) {
    config.currentRemainingCapital = nextRemainingCapital;
    upserts.push({ key: 'mortgage_config', data: config, updated_at: nowIso });
  }

  let syncedBill = null;
  if (syncMonthlyBill && deletedOver > 0 && billingYm) {
    const monthlyBills = state.get('monthly_bills') && typeof state.get('monthly_bills') === 'object'
      ? { ...state.get('monthly_bills') }
      : {};
    syncedBill = recomputeMonthlyBillOverpayment(monthlyBills, nextPayments, billingYm, nowIso);
    upserts.push({ key: 'monthly_bills', data: monthlyBills, updated_at: nowIso });
  }

  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(upserts, { onConflict: 'key' });
  if (saveErr) throw new Error(`Failed to delete mortgage payment: ${sanitizeErrorMessage(saveErr.message)}`);

  const event = await emitTaskHubEvent({
    type: 'mortgage_payment_deleted',
    summary: `Usunięto wpis kredytowy z ${target.date} (rata ${deletedReg} zł, nadpłata ${deletedOver} zł); przywrócono kapitał +${restoredCapitalDelta} zł.`,
    meta: {
      paymentId,
      date: target.date,
      deletedRegularInstallment: deletedReg,
      deletedOverpayment: deletedOver,
      restoredCapitalDeltaPln: restoredCapitalDelta,
      currentRemainingCapital: nextRemainingCapital,
      totalOverpaid: nextStats.totalOverpaid,
      averageMonthlyOverpayment: nextStats.averageMonthlyOverpayment,
    },
  });

  auditLog({
    event: 'mcp_write_action',
    tool: 'delete_mortgage_payment',
    targetId: paymentId,
    outcome: 'deleted',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    deleted: true,
    dryRun: false,
    deletedPayment: target,
    restoredCapitalDeltaPln: restoredCapitalDelta,
    currentRemainingCapital: nextRemainingCapital,
    totalOverpaid: nextStats.totalOverpaid,
    averageMonthlyOverpayment: nextStats.averageMonthlyOverpayment,
    overpaymentMonthsCount: nextStats.monthsCount,
    paymentsCount: nextPayments.length,
    syncedBill,
    eventId: event?.id || null,
  };
}

async function runManageNote(args = {}, startedAt) {
  assertAllowedKeys(args, new Set(['action', 'noteId', 'title', 'content', 'appendContent', 'confirm', 'dryRun']), 'manage_note arguments');
  const action = args.action;
  if (!['create', 'update', 'delete'].includes(action)) {
    throw new McpValidationError('"action" must be one of: create, update, delete.');
  }
  const dryRun = Boolean(args.dryRun);
  const nowIso = new Date().toISOString();
  const state = await fetchTaskHubState(['notes']);
  const notes = Array.isArray(state.get('notes')) ? state.get('notes').map((n) => ({ ...n })) : [];

  if (action === 'create') {
    if (typeof args.title !== 'string' || !args.title.trim() || args.title.length > 200) {
      throw new McpValidationError('"title" is required for create (1-200 chars).');
    }
    if (args.content !== undefined && (typeof args.content !== 'string' || args.content.length > 10000)) {
      throw new McpValidationError('"content" must be a string up to 10000 chars.');
    }
    const newNote = {
      id: `mcp-note-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      title: args.title.trim(),
      content: (args.content || '').trim(),
      updatedAt: nowIso,
    };
    if (dryRun) {
      return { created: false, dryRun: true, wouldCreate: true, note: { ...newNote, id: null } };
    }
    const supabase = getSupabaseClient();
    const { error } = await supabase.from('taskhub_state').upsert(
      { key: 'notes', data: [newNote, ...notes], updated_at: nowIso },
      { onConflict: 'key' }
    );
    if (error) throw new Error(`Failed to create note: ${error.message}`);
    auditLog({ event: 'mcp_write_action', tool: 'manage_note', action: 'create', targetId: newNote.id, outcome: 'created', durationMs: Date.now() - startedAt });
    return { created: true, dryRun: false, note: newNote };
  }

  if (typeof args.noteId !== 'string' || !args.noteId.trim()) {
    throw new McpValidationError('"noteId" is required for update/delete.');
  }
  const idx = notes.findIndex((n) => n && n.id === args.noteId.trim());
  if (idx < 0) {
    throw new McpValidationError(`Note with id "${args.noteId}" not found.`);
  }

  if (action === 'delete') {
    if (!dryRun && args.confirm !== true) {
      throw new McpValidationError('Note deletion requires confirm: true.');
    }
    const target = notes[idx];
    if (dryRun) {
      return { deleted: false, dryRun: true, wouldDelete: true, note: target };
    }
    const nextNotes = notes.filter((n) => n.id !== target.id);
    const supabase = getSupabaseClient();
    const { error } = await supabase.from('taskhub_state').upsert(
      { key: 'notes', data: nextNotes, updated_at: nowIso },
      { onConflict: 'key' }
    );
    if (error) throw new Error(`Failed to delete note: ${error.message}`);
    auditLog({ event: 'mcp_write_action', tool: 'manage_note', action: 'delete', targetId: target.id, outcome: 'deleted', durationMs: Date.now() - startedAt });
    return { deleted: true, dryRun: false, deletedNote: target };
  }

  // action === 'update'
  const updated = { ...notes[idx], updatedAt: nowIso };
  if (args.title !== undefined) {
    if (typeof args.title !== 'string' || !args.title.trim() || args.title.length > 200) {
      throw new McpValidationError('"title" must be 1-200 chars.');
    }
    updated.title = args.title.trim();
  }
  if (args.content !== undefined) {
    if (typeof args.content !== 'string' || args.content.length > 10000) {
      throw new McpValidationError('"content" must be up to 10000 chars.');
    }
    updated.content = args.content;
  }
  if (args.appendContent !== undefined) {
    if (typeof args.appendContent !== 'string' || !args.appendContent.trim() || args.appendContent.length > 5000) {
      throw new McpValidationError('"appendContent" must be a non-empty string up to 5000 chars.');
    }
    updated.content = updated.content ? `${updated.content}\n${args.appendContent.trim()}` : args.appendContent.trim();
  }
  if (dryRun) {
    return { updated: false, dryRun: true, wouldUpdate: true, note: updated };
  }
  notes[idx] = updated;
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('taskhub_state').upsert(
    { key: 'notes', data: notes, updated_at: nowIso },
    { onConflict: 'key' }
  );
  if (error) throw new Error(`Failed to update note: ${error.message}`);
  auditLog({ event: 'mcp_write_action', tool: 'manage_note', action: 'update', targetId: updated.id, outcome: 'updated', durationMs: Date.now() - startedAt });
  return { updated: true, dryRun: false, note: updated };
}

async function runUpdateGoal2027(args = {}, startedAt) {
  assertAllowedKeys(
    args,
    new Set([
      'action',
      'goalId',
      'title',
      'category',
      'targetQuarter',
      'notes',
      'completed',
      'month',
      'checked',
      'ikeUnits',
      'ikeInvestedCost',
      'ikeLastPrice',
      'confirm',
      'dryRun',
    ]),
    'update_goal_2027 arguments'
  );

  const action = args.action;
  const validActions = ['add_goal', 'toggle_goal', 'delete_goal', 'set_ike_month', 'set_cushion_month', 'update_ike_stats'];
  if (!validActions.includes(action)) {
    throw new McpValidationError(`"action" must be one of: ${validActions.join(', ')}.`);
  }
  const dryRun = Boolean(args.dryRun);
  const nowIso = new Date().toISOString();
  const supabase = getSupabaseClient();

  if (action === 'add_goal' || action === 'toggle_goal' || action === 'delete_goal') {
    const state = await fetchTaskHubState(['goals_2027']);
    const goals = Array.isArray(state.get('goals_2027')) ? state.get('goals_2027').map((g) => ({ ...g })) : [];

    if (action === 'add_goal') {
      if (typeof args.title !== 'string' || !args.title.trim() || args.title.length > 300) {
        throw new McpValidationError('"title" is required for add_goal (1-300 chars).');
      }
      const newGoal = {
        id: `mcp-goal-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        title: args.title.trim(),
        ...(args.category ? { category: args.category } : {}),
        ...(args.targetQuarter ? { targetQuarter: args.targetQuarter } : {}),
        ...(args.notes ? { notes: args.notes.trim() } : {}),
        completed: Boolean(args.completed),
        createdAt: nowIso,
        ...(args.completed ? { completedAt: nowIso } : {}),
      };
      if (dryRun) return { created: false, dryRun: true, wouldCreate: true, goal: { ...newGoal, id: null } };
      const { error } = await supabase.from('taskhub_state').upsert(
        { key: 'goals_2027', data: [newGoal, ...goals], updated_at: nowIso },
        { onConflict: 'key' }
      );
      if (error) throw new Error(`Failed to add goal: ${error.message}`);
      auditLog({ event: 'mcp_write_action', tool: 'update_goal_2027', action, targetId: newGoal.id, outcome: 'created', durationMs: Date.now() - startedAt });
      return { created: true, dryRun: false, goal: newGoal };
    }

    if (typeof args.goalId !== 'string' || !args.goalId.trim()) {
      throw new McpValidationError('"goalId" is required.');
    }
    const idx = goals.findIndex((g) => g && g.id === args.goalId.trim());
    if (idx < 0) throw new McpValidationError(`Goal with id "${args.goalId}" not found.`);

    if (action === 'delete_goal') {
      if (!dryRun && args.confirm !== true) throw new McpValidationError('Goal deletion requires confirm: true.');
      const target = goals[idx];
      if (dryRun) return { deleted: false, dryRun: true, wouldDelete: true, goal: target };
      const { error } = await supabase.from('taskhub_state').upsert(
        { key: 'goals_2027', data: goals.filter((g) => g.id !== target.id), updated_at: nowIso },
        { onConflict: 'key' }
      );
      if (error) throw new Error(`Failed to delete goal: ${error.message}`);
      auditLog({ event: 'mcp_write_action', tool: 'update_goal_2027', action, targetId: target.id, outcome: 'deleted', durationMs: Date.now() - startedAt });
      return { deleted: true, dryRun: false, deletedGoal: target };
    }

    const updated = { ...goals[idx] };
    if (args.completed !== undefined) {
      updated.completed = Boolean(args.completed);
      if (updated.completed) updated.completedAt = updated.completedAt || nowIso;
      else delete updated.completedAt;
    }
    if (args.title !== undefined && typeof args.title === 'string' && args.title.trim()) updated.title = args.title.trim();
    if (args.category !== undefined) updated.category = args.category;
    if (args.targetQuarter !== undefined) updated.targetQuarter = args.targetQuarter;
    if (args.notes !== undefined) updated.notes = args.notes.trim();
    if (dryRun) return { updated: false, dryRun: true, wouldUpdate: true, goal: updated };
    goals[idx] = updated;
    const { error } = await supabase.from('taskhub_state').upsert(
      { key: 'goals_2027', data: goals, updated_at: nowIso },
      { onConflict: 'key' }
    );
    if (error) throw new Error(`Failed to update goal: ${error.message}`);
    auditLog({ event: 'mcp_write_action', tool: 'update_goal_2027', action, targetId: updated.id, outcome: 'updated', durationMs: Date.now() - startedAt });
    return { updated: true, dryRun: false, goal: updated };
  }

  // Tracker actions: set_ike_month, set_cushion_month, update_ike_stats
  const state = await fetchTaskHubState(['goals_2027_tracker']);
  const tracker = state.get('goals_2027_tracker') && typeof state.get('goals_2027_tracker') === 'object'
    ? { ...state.get('goals_2027_tracker') }
    : { ikeCheckedMonths: [], cushionCheckedMonths: [] };

  if (action === 'set_ike_month' || action === 'set_cushion_month') {
    const ym = args.month ? String(args.month).trim() : getWarsawToday().ym;
    if (!isValidMonth(ym)) throw new McpValidationError('"month" must be in YYYY-MM format.');
    if (typeof args.checked !== 'boolean') throw new McpValidationError('"checked" boolean is required.');
    const field = action === 'set_ike_month' ? 'ikeCheckedMonths' : 'cushionCheckedMonths';
    const current = Array.isArray(tracker[field]) ? tracker[field].slice() : [];
    const next = args.checked
      ? Array.from(new Set([...current, ym])).sort()
      : current.filter((m) => m !== ym);
    tracker[field] = next;
  } else {
    if (args.ikeUnits !== undefined) {
      if (typeof args.ikeUnits !== 'number' || !Number.isFinite(args.ikeUnits) || args.ikeUnits < 0) throw new McpValidationError('"ikeUnits" must be >= 0.');
      tracker.ikeUnits = args.ikeUnits;
    }
    if (args.ikeInvestedCost !== undefined) {
      if (typeof args.ikeInvestedCost !== 'number' || !Number.isFinite(args.ikeInvestedCost) || args.ikeInvestedCost < 0) throw new McpValidationError('"ikeInvestedCost" must be >= 0.');
      tracker.ikeInvestedCost = round2(args.ikeInvestedCost);
    }
    if (args.ikeLastPrice !== undefined) {
      if (typeof args.ikeLastPrice !== 'number' || !Number.isFinite(args.ikeLastPrice) || args.ikeLastPrice < 0) throw new McpValidationError('"ikeLastPrice" must be >= 0.');
      tracker.ikeLastPrice = round2(args.ikeLastPrice);
      tracker.ikeLastUpdatedAt = nowIso;
    }
  }

  if (dryRun) return { updated: false, dryRun: true, wouldUpdate: true, tracker };
  const { error } = await supabase.from('taskhub_state').upsert(
    { key: 'goals_2027_tracker', data: tracker, updated_at: nowIso },
    { onConflict: 'key' }
  );
  if (error) throw new Error(`Failed to update 2027 tracker: ${error.message}`);
  auditLog({ event: 'mcp_write_action', tool: 'update_goal_2027', action, targetId: 'goals_2027_tracker', outcome: 'updated', durationMs: Date.now() - startedAt });
  return { updated: true, dryRun: false, tracker };
}

// --- Stage 4 Tools: Client Review Management, Direct Task Emails & Workflow Events ---

async function runGetClientReview(args = {}) {
  assertAllowedKeys(args, new Set(['taskId', 'taskTitle', 'reviewToken']), 'get_client_review arguments');
  if (!args.taskId && !args.taskTitle && !args.reviewToken) {
    throw new McpValidationError('Provide at least one of: "taskId", "taskTitle", or "reviewToken".');
  }

  const state = await fetchTaskHubState(['tasks', CLIENT_REVIEWS_INDEX_KEY, CLIENT_UPLOADS_INDEX_KEY, INVOICES_KEY]);
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks') : [];
  const reviewsIndex = Array.isArray(state.get(CLIENT_REVIEWS_INDEX_KEY)) ? state.get(CLIENT_REVIEWS_INDEX_KEY) : [];
  const uploadsIndex = Array.isArray(state.get(CLIENT_UPLOADS_INDEX_KEY)) ? state.get(CLIENT_UPLOADS_INDEX_KEY) : [];
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY) : [];

  let matchedTask = null;
  if (args.taskId || args.taskTitle) {
    matchedTask = findTaskByIdOrTitle(tasks, args.taskId, args.taskTitle).task;
  }

  let token = args.reviewToken ? String(args.reviewToken).trim() : '';
  if (!token && matchedTask?.id) {
    const idxEntry = reviewsIndex.find((r) => r && r.taskId === matchedTask.id);
    if (idxEntry?.token) token = idxEntry.token;
  }

  if (!token) {
    const links = matchedTask ? resolveTaskLinks(matchedTask, reviewsIndex, uploadsIndex) : null;
    return {
      found: false,
      active: false,
      taskId: matchedTask?.id || null,
      projectTitle: matchedTask?.title || null,
      reviewToken: null,
      clientReviewUrl: null,
      finalsUrl: links?.finalsUrl || null,
      driveFolderUrl: links?.driveFolderUrl || null,
      status: null,
      currentRound: null,
      shotsCount: 0,
      approvedShotsCount: 0,
      openCommentsCount: 0,
      lastClientActivityAt: null,
      shots: [],
    };
  }

  const reviewState = await fetchTaskHubState([`${CLIENT_REVIEW_KEY_PREFIX}${token}`]);
  const review = reviewState.get(`${CLIENT_REVIEW_KEY_PREFIX}${token}`) || null;
  if (!review) {
    return {
      found: false,
      active: false,
      taskId: matchedTask?.id || null,
      reviewToken: token,
      clientReviewUrl: null,
      status: null,
      currentRound: null,
      shotsCount: 0,
      approvedShotsCount: 0,
      openCommentsCount: 0,
      lastClientActivityAt: null,
      shots: [],
    };
  }

  if (!matchedTask && review.taskId) {
    matchedTask = tasks.find((t) => t && t.id === review.taskId) || null;
  }
  const links = matchedTask ? resolveTaskLinks(matchedTask, reviewsIndex, uploadsIndex) : null;

  const currentRound = Number(review.currentRound) || 1;
  const allShots = Array.isArray(review.shots) ? review.shots : [];
  const activeShots = allShots.filter((s) => s.round === currentRound);
  const pool = activeShots.length > 0 ? activeShots : allShots;
  const approvedShotsCount = pool.filter((s) => s.status === 'approved').length;
  const openCommentsCount = pool.reduce(
    (sum, shot) =>
      sum +
      (Array.isArray(shot.comments)
        ? shot.comments.filter((c) => c.author === 'client' && !c.resolved).length
        : 0),
    0
  );

  return {
    found: true,
    active: true,
    taskId: review.taskId || matchedTask?.id || null,
    reviewToken: review.token,
    clientReviewUrl: getClientReviewPublicUrl(review.token),
    finalsUrl: links?.finalsUrl || null,
    driveFolderUrl: links?.driveFolderUrl || null,
    projectTitle: review.projectTitle || matchedTask?.title || null,
    clientName: review.clientName || matchedTask?.clientName || null,
    status: computeReviewStatusServer(review),
    currentRound,
    shotsCount: pool.length,
    totalShotsAllRounds: allShots.length,
    approvedShotsCount,
    openCommentsCount,
    updatedAt: review.updatedAt || null,
    lastClientActivityAt: review.lastClientActivityAt || null,
    shots: pool.map((s) => ({
      id: s.id,
      title: s.title,
      round: s.round,
      status: s.status,
      openComments: Array.isArray(s.comments)
        ? s.comments
            .filter((c) => c.author === 'client' && !c.resolved)
            .map((c) => ({
              authorName: c.authorName || null,
              text: String(c.text || '').slice(0, 500),
              createdAt: c.createdAt || null,
            }))
        : [],
    })),
  };
}

function sanitizeTaskDriveFolderName(projectTitle, clientName, clientEmail) {
  const emailPrefix = extractEmailPrefix(clientEmail);
  if (emailPrefix) {
    return emailPrefix;
  }
  const cleanTitle = String(projectTitle || 'Projekt')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const cleanClient = clientName
    ? String(clientName)
        .replace(/[\\/:*?"<>|]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 40)
    : '';
  return cleanClient && !cleanTitle.toLowerCase().includes(cleanClient.toLowerCase())
    ? `${cleanTitle} (${cleanClient})`
    : cleanTitle;
}

function buildDriveSubfolderIds(subfolders) {
  const src = subfolders && typeof subfolders === 'object' ? subfolders : {};
  return {
    dokumentacja: extractFolderIdFromUrl(src.dokumentacja || '') || null,
    ujeciaWstepne: extractFolderIdFromUrl(src.ujeciaWstepne || '') || null,
    korekty: extractFolderIdFromUrl(src.korekty || '') || null,
    ujeciaFinalne: extractFolderIdFromUrl(src.ujeciaFinalne || '') || null,
  };
}

async function runEnsureTaskDriveFolder(args = {}, startedAt) {
  assertAllowedKeys(
    args,
    new Set(['taskId', 'dryRun']),
    'ensure_task_drive_folder arguments'
  );

  if (typeof args.taskId !== 'string' || !args.taskId.trim() || args.taskId.trim().length > 120) {
    throw new McpValidationError('"taskId" must be a non-empty string (exact task ID).');
  }
  if (args.dryRun !== undefined && typeof args.dryRun !== 'boolean') {
    throw new McpValidationError('"dryRun" must be a boolean.');
  }

  const taskId = args.taskId.trim();
  const dryRun = Boolean(args.dryRun);

  const state = await fetchTaskHubState([
    'tasks',
    DRIVE_SETTINGS_KEY,
    CLIENT_UPLOADS_INDEX_KEY,
    CLIENTS_KEY,
  ]);
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks') : [];
  const uploadsIndex = Array.isArray(state.get(CLIENT_UPLOADS_INDEX_KEY))
    ? state.get(CLIENT_UPLOADS_INDEX_KEY)
    : [];
  const clients = Array.isArray(state.get(CLIENTS_KEY)) ? state.get(CLIENTS_KEY) : [];
  const driveSettings = state.get(DRIVE_SETTINGS_KEY) || null;

  const taskIdx = tasks.findIndex((t) => t && t.id === taskId);
  if (taskIdx < 0) {
    throw new McpValidationError(`Task with taskId "${taskId}" was not found.`);
  }

  const task = tasks[taskIdx];
  const linkedClient = task.clientId ? clients.find((c) => c && c.id === task.clientId) : null;
  const effectiveClientEmail =
    (typeof task.clientEmail === 'string' && task.clientEmail.trim()) ||
    (typeof linkedClient?.email === 'string' && linkedClient.email.trim()) ||
    '';
  const effectiveClientName =
    (typeof task.clientName === 'string' && task.clientName.trim()) ||
    (typeof linkedClient?.name === 'string' && linkedClient.name.trim()) ||
    '';

  const plannedFolderName = sanitizeTaskDriveFolderName(
    task.title,
    effectiveClientName,
    effectiveClientEmail
  );

  const matchedUpload = uploadsIndex.find((u) => u && u.taskId === task.id && u.driveFolderUrl);
  const existingDriveFolderUrl =
    (typeof task.driveFolderUrl === 'string' && task.driveFolderUrl.trim()) ||
    (typeof matchedUpload?.driveFolderUrl === 'string' && matchedUpload.driveFolderUrl.trim()) ||
    '';
  const existingFolderId = extractFolderIdFromUrl(existingDriveFolderUrl);
  const existingSubfolders =
    task.driveSubfolders && typeof task.driveSubfolders === 'object' ? task.driveSubfolders : {};
  const hasCompleteSubfolders = Boolean(
    existingSubfolders.dokumentacja &&
      existingSubfolders.ujeciaWstepne &&
      existingSubfolders.korekty &&
      existingSubfolders.ujeciaFinalne
  );

  // Fast-path idempotency: task already has both Drive folder URL and all 4 subfolder URLs
  if (task.driveFolderUrl && hasCompleteSubfolders) {
    const subfolderIds = buildDriveSubfolderIds(existingSubfolders);
    auditLog({
      event: 'mcp_write_action',
      tool: 'ensure_task_drive_folder',
      targetId: task.id,
      outcome: dryRun ? 'dry_run_exists' : 'already_exists',
      dryRun,
      durationMs: Date.now() - startedAt,
    });

    return {
      dryRun,
      taskId: task.id,
      projectTitle: task.title,
      clientName: effectiveClientName || null,
      clientEmail: effectiveClientEmail || null,
      created: false,
      alreadyExisted: true,
      wouldCreate: false,
      updatedTask: false,
      folderName: plannedFolderName || null,
      driveFolderId: existingFolderId || null,
      driveFolderUrl: task.driveFolderUrl,
      finalsUrl: existingSubfolders.ujeciaFinalne || null,
      dokumentacjaUrl: existingSubfolders.dokumentacja || null,
      dokumentacjaFolderId: subfolderIds.dokumentacja,
      subfolders: {
        dokumentacja: existingSubfolders.dokumentacja || null,
        ujeciaWstepne: existingSubfolders.ujeciaWstepne || null,
        korekty: existingSubfolders.korekty || null,
        ujeciaFinalne: existingSubfolders.ujeciaFinalne || null,
      },
      subfolderIds,
    };
  }

  const hasDriveBridge = Boolean(
    driveSettings?.webAppUrl &&
      driveSettings?.secret &&
      isSafeAppsScriptUrl(driveSettings.webAppUrl)
  );
  const rootFolderName = driveSettings?.rootFolderName || DEFAULT_ROOT_FOLDER;

  if (dryRun) {
    const existingSubIds = buildDriveSubfolderIds(existingSubfolders);
    auditLog({
      event: 'mcp_write_action',
      tool: 'ensure_task_drive_folder',
      targetId: task.id,
      outcome: 'dry_run',
      dryRun: true,
      durationMs: Date.now() - startedAt,
    });

    return {
      dryRun: true,
      taskId: task.id,
      projectTitle: task.title,
      clientName: effectiveClientName || null,
      clientEmail: effectiveClientEmail || null,
      created: false,
      alreadyExisted: Boolean(existingFolderId),
      wouldCreate: !existingFolderId,
      wouldBackfillSubfolders: Boolean(existingFolderId && !hasCompleteSubfolders),
      updatedTask: false,
      driveBridgeConfigured: hasDriveBridge,
      rootFolderName,
      plannedFolderName,
      plannedSubfolders: [
        { name: 'Dokumentacja', sharing: 'private' },
        { name: 'Ujęcia wstępne', sharing: 'anyone_with_link_view' },
        { name: 'Korekty', sharing: 'anyone_with_link_view' },
        { name: 'Ujęcia finalne', sharing: 'anyone_with_link_view' },
      ],
      driveFolderId: existingFolderId || null,
      driveFolderUrl: existingDriveFolderUrl || null,
      finalsUrl: existingSubfolders.ujeciaFinalne || null,
      dokumentacjaUrl: existingSubfolders.dokumentacja || null,
      dokumentacjaFolderId: existingSubIds.dokumentacja,
      subfolders: Object.keys(existingSubfolders).length > 0 ? existingSubfolders : null,
    };
  }

  if (!hasDriveBridge) {
    throw new McpValidationError(
      'Google Drive bridge is not configured in TaskHub Settings (missing Apps Script URL or secret).'
    );
  }

  // Non-mutating pre-check when task had no folderId yet, so we accurately distinguish created vs alreadyExisted
  let targetExistingFolderId = existingFolderId;
  let existedOnDrive = Boolean(existingFolderId);
  if (!targetExistingFolderId && plannedFolderName) {
    try {
      const checkRes = await callAppsScriptJson(driveSettings.webAppUrl, {
        secret: driveSettings.secret,
        action: 'list_project_shots',
        rootFolderName,
        folderName: plannedFolderName,
      });
      if (checkRes?.ok && checkRes.folderId) {
        targetExistingFolderId = String(checkRes.folderId);
        existedOnDrive = true;
      }
    } catch {
      // Expected when folder does not exist yet on Drive
      existedOnDrive = false;
    }
  }

  // Calls the exact same Apps Script getOrCreateProjectStructure flow as /upload (init_upload creates 0 Drive files when uploadUrl is discarded)
  const scriptRes = await callAppsScriptJson(driveSettings.webAppUrl, {
    secret: driveSettings.secret,
    action: 'init_upload',
    rootFolderName,
    folderName: plannedFolderName,
    existingFolderId: targetExistingFolderId || '',
    fileName: '.taskhub_folder_init',
    mimeType: 'application/octet-stream',
    fileSize: 1,
    origin: PUBLIC_BASE_URL,
  });

  // Deliberately ignore/discard scriptRes.uploadUrl (resumable session URI is never logged or exposed)
  const resolvedFolderUrl = scriptRes.folderUrl || existingDriveFolderUrl || null;
  const resolvedFolderId = scriptRes.folderId || extractFolderIdFromUrl(resolvedFolderUrl || '') || null;
  const resolvedFolderName = scriptRes.folderName || plannedFolderName;
  const returnedSubs = scriptRes.subfolders && typeof scriptRes.subfolders === 'object' ? scriptRes.subfolders : {};

  const mergedSubfolders = {
    ...(task.driveSubfolders || {}),
    ...(returnedSubs.dokumentacja ? { dokumentacja: returnedSubs.dokumentacja } : {}),
    ...(returnedSubs.ujeciaWstepne ? { ujeciaWstepne: returnedSubs.ujeciaWstepne } : {}),
    ...(returnedSubs.korekty ? { korekty: returnedSubs.korekty } : {}),
    ...(returnedSubs.ujeciaFinalne ? { ujeciaFinalne: returnedSubs.ujeciaFinalne } : {}),
  };

  const nextTasks = tasks.slice();
  nextTasks[taskIdx] = {
    ...task,
    ...(effectiveClientEmail && !task.clientEmail ? { clientEmail: effectiveClientEmail } : {}),
    ...(resolvedFolderUrl ? { driveFolderUrl: resolvedFolderUrl } : {}),
    driveSubfolders: mergedSubfolders,
  };

  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(
    { key: 'tasks', data: nextTasks, updated_at: new Date().toISOString() },
    { onConflict: 'key' }
  );
  if (saveErr) {
    throw new Error(`Failed to persist Drive folder links on task: ${sanitizeErrorMessage(saveErr.message)}`);
  }

  const subfolderIds = buildDriveSubfolderIds(mergedSubfolders);
  const createdNewFolder = !existedOnDrive;

  const event = await emitTaskHubEvent({
    type: 'drive_folder_ensured',
    taskId: task.id,
    projectTitle: task.title,
    clientName: effectiveClientName || null,
    driveFolderUrl: resolvedFolderUrl,
    finalsUrl: mergedSubfolders.ujeciaFinalne || null,
    summary: createdNewFolder
      ? `Utworzono strukturę folderów Dysku Google (${resolvedFolderName}) dla zadania`
      : `Podpięto istniejący folder Dysku Google (${resolvedFolderName}) do zadania`,
    meta: {
      created: createdNewFolder,
      alreadyExistedOnDrive: existedOnDrive,
      folderName: resolvedFolderName,
      driveFolderId: resolvedFolderId,
      dokumentacjaFolderId: subfolderIds.dokumentacja,
    },
  });

  auditLog({
    event: 'mcp_write_action',
    tool: 'ensure_task_drive_folder',
    targetId: task.id,
    created: createdNewFolder,
    alreadyExisted: existedOnDrive,
    outcome: createdNewFolder ? 'created' : 'linked_existing',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    dryRun: false,
    taskId: task.id,
    projectTitle: task.title,
    clientName: effectiveClientName || null,
    clientEmail: effectiveClientEmail || null,
    created: createdNewFolder,
    alreadyExisted: existedOnDrive,
    wouldCreate: false,
    updatedTask: true,
    rootFolderName,
    folderName: resolvedFolderName,
    driveFolderId: resolvedFolderId,
    driveFolderUrl: resolvedFolderUrl,
    finalsUrl: mergedSubfolders.ujeciaFinalne || null,
    dokumentacjaUrl: mergedSubfolders.dokumentacja || null,
    dokumentacjaFolderId: subfolderIds.dokumentacja,
    subfolders: {
      dokumentacja: mergedSubfolders.dokumentacja || null,
      ujeciaWstepne: mergedSubfolders.ujeciaWstepne || null,
      korekty: mergedSubfolders.korekty || null,
      ujeciaFinalne: mergedSubfolders.ujeciaFinalne || null,
    },
    subfolderIds,
    eventId: event?.id || null,
  };
}

async function runCreateOrRefreshClientReview(args = {}, startedAt) {
  assertAllowedKeys(
    args,
    new Set(['taskId', 'taskTitle', 'roundType', 'dryRun']),
    'create_or_refresh_client_review arguments'
  );
  const roundType = args.roundType || 'auto';
  if (!['auto', 'initial', 'revision'].includes(roundType)) {
    throw new McpValidationError('"roundType" must be one of: auto, initial, revision.');
  }
  if (args.dryRun !== undefined && typeof args.dryRun !== 'boolean') {
    throw new McpValidationError('"dryRun" must be a boolean.');
  }
  const dryRun = Boolean(args.dryRun);

  const state = await fetchTaskHubState(['tasks', DRIVE_SETTINGS_KEY, CLIENT_UPLOADS_INDEX_KEY]);
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks') : [];
  const uploadsIndex = Array.isArray(state.get(CLIENT_UPLOADS_INDEX_KEY)) ? state.get(CLIENT_UPLOADS_INDEX_KEY) : [];
  const driveSettings = state.get(DRIVE_SETTINGS_KEY) || null;
  const { task, index: taskIdx } = findTaskByIdOrTitle(tasks, args.taskId, args.taskTitle);

  let folderId = extractFolderIdFromUrl(task.driveFolderUrl || '');
  let folderName = task.clientEmail ? extractEmailPrefix(task.clientEmail) : '';
  if (!folderId) {
    const matchedUpload = uploadsIndex.find((u) => u && u.taskId === task.id && u.driveFolderUrl);
    if (matchedUpload?.driveFolderUrl) {
      folderId = extractFolderIdFromUrl(matchedUpload.driveFolderUrl);
    }
  }

  let previewFiles = [];
  let revisionFiles = [];
  let discoveredFinalUrl = task.driveSubfolders?.ujeciaFinalne || null;
  let driveSynced = false;
  let driveNote = null;

  if (driveSettings?.webAppUrl && driveSettings?.secret && (folderId || folderName)) {
    const listRes = await callAppsScriptJson(driveSettings.webAppUrl, {
      secret: driveSettings.secret,
      action: 'list_project_shots',
      rootFolderName: driveSettings.rootFolderName || DEFAULT_ROOT_FOLDER,
      folderId,
      folderName,
    });
    previewFiles = Array.isArray(listRes.previewFiles) ? listRes.previewFiles : [];
    revisionFiles = Array.isArray(listRes.revisionFiles) ? listRes.revisionFiles : [];
    if (listRes.finalFolderUrl) {
      discoveredFinalUrl = listRes.finalFolderUrl;
    }
    driveSynced = true;
  } else {
    driveNote = 'Task has no linked Google Drive folder yet (or Drive bridge not configured); created/returned review shell without Drive import.';
  }

  const syncRes = await syncShotsIntoClientReview({
    task,
    previewFiles,
    revisionFiles,
    roundType,
    dryRun,
  });

  // Persist newly discovered finalsUrl onto task.driveSubfolders so future reads return finalsUrl immediately
  if (!dryRun && discoveredFinalUrl && task.driveSubfolders?.ujeciaFinalne !== discoveredFinalUrl) {
    const nextTasks = tasks.slice();
    nextTasks[taskIdx] = {
      ...task,
      driveSubfolders: {
        ...(task.driveSubfolders || {}),
        ujeciaFinalne: discoveredFinalUrl,
      },
    };
    const supabase = getSupabaseClient();
    await supabase.from('taskhub_state').upsert(
      { key: 'tasks', data: nextTasks, updated_at: new Date().toISOString() },
      { onConflict: 'key' }
    );
  }

  auditLog({
    event: 'mcp_write_action',
    tool: 'create_or_refresh_client_review',
    targetId: task.id,
    reviewToken: syncRes.review?.token || null,
    roundType,
    createdNewReview: syncRes.createdNewReview,
    addedCount: syncRes.addedCount,
    outcome: dryRun ? 'dry_run' : syncRes.createdNewReview ? 'created' : syncRes.addedCount > 0 ? 'refreshed' : 'no_change',
    dryRun,
    durationMs: Date.now() - startedAt,
  });

  return {
    dryRun,
    taskId: task.id,
    projectTitle: task.title,
    roundType,
    driveSynced,
    ...(driveNote ? { note: driveNote } : {}),
    createdNewReview: syncRes.createdNewReview,
    addedCount: syncRes.addedCount,
    previewAdded: syncRes.previewAdded,
    revisionAdded: syncRes.revisionAdded,
    reviewToken: syncRes.review?.token || null,
    clientReviewUrl: syncRes.clientReviewUrl,
    finalsUrl: discoveredFinalUrl,
    status: syncRes.summary?.status || syncRes.review?.status || 'draft',
    currentRound: syncRes.summary?.currentRound || syncRes.review?.currentRound || 1,
    shotsCount: syncRes.summary?.shotsCount || 0,
    approvedShotsCount: syncRes.summary?.approvedShotsCount || 0,
    openCommentsCount: syncRes.summary?.openCommentsCount || 0,
  };
}

async function runSendTaskEmail(args = {}, startedAt) {
  assertAllowedKeys(
    args,
    new Set(['taskId', 'taskTitle', 'type', 'testTo', 'customSubject', 'customIntro', 'forceResend', 'dryRun']),
    'send_task_email arguments'
  );
  const validTypes = ['materials_upload', 'client_review', 'finals'];
  if (!validTypes.includes(args.type)) {
    throw new McpValidationError(`"type" must be one of: ${validTypes.join(', ')}.`);
  }
  if (args.testTo !== undefined && (typeof args.testTo !== 'string' || !EMAIL_RE.test(args.testTo.trim()))) {
    throw new McpValidationError('"testTo" must be a valid email address.');
  }
  if (args.customSubject !== undefined && (typeof args.customSubject !== 'string' || !args.customSubject.trim() || args.customSubject.length > 200)) {
    throw new McpValidationError('"customSubject" must be 1-200 chars.');
  }
  if (args.customIntro !== undefined && (typeof args.customIntro !== 'string' || !args.customIntro.trim() || args.customIntro.length > 2000)) {
    throw new McpValidationError('"customIntro" must be 1-2000 chars.');
  }
  for (const boolKey of ['forceResend', 'dryRun']) {
    if (args[boolKey] !== undefined && typeof args[boolKey] !== 'boolean') {
      throw new McpValidationError(`"${boolKey}" must be a boolean.`);
    }
  }

  const dryRun = Boolean(args.dryRun);
  const forceResend = Boolean(args.forceResend);
  const isTestMode = Boolean(args.testTo);

  const state = await fetchTaskHubState(['tasks', CLIENT_REVIEWS_INDEX_KEY, CLIENT_UPLOADS_INDEX_KEY, INVOICES_KEY]);
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks') : [];
  const reviewsIndex = Array.isArray(state.get(CLIENT_REVIEWS_INDEX_KEY)) ? state.get(CLIENT_REVIEWS_INDEX_KEY) : [];
  const uploadsIndex = Array.isArray(state.get(CLIENT_UPLOADS_INDEX_KEY)) ? state.get(CLIENT_UPLOADS_INDEX_KEY) : [];
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY) : [];

  const { task } = findTaskByIdOrTitle(tasks, args.taskId, args.taskTitle);
  const links = resolveTaskLinks(task, reviewsIndex, uploadsIndex);
  const reviewEntry = reviewsIndex.find((r) => r && r.taskId === task.id) || null;
  const round = args.type === 'client_review' ? Number(reviewEntry?.currentRound) || 1 : 0;

  const recipient = isTestMode ? args.testTo.trim().toLowerCase() : (task.clientEmail || '').trim().toLowerCase();
  if (!recipient || !EMAIL_RE.test(recipient)) {
    throw new McpValidationError(
      `Task "${task.title}" has no valid clientEmail assigned. Set clientEmail via update_task (or pass testTo for testing).`
    );
  }

  let targetUrl = null;
  if (args.type === 'materials_upload') {
    targetUrl = links.uploadUrl;
  } else if (args.type === 'client_review') {
    if (!links.clientReviewUrl) {
      throw new McpValidationError(
        `Task "${task.title}" has no active Client Review yet. Run create_or_refresh_client_review first.`
      );
    }
    targetUrl = links.clientReviewUrl;
  } else {
    if (!links.finalsUrl) {
      throw new McpValidationError(
        `Task "${task.title}" has no finalsUrl ("Ujęcia finalne") linked yet. Link the Google Drive folder or run create_or_refresh_client_review first.`
      );
    }
    targetUrl = links.finalsUrl;
  }

  const emailContent = buildTaskEmailContent({
    type: args.type,
    task,
    targetUrl,
    round: round || 1,
    customSubject: args.customSubject?.trim(),
    customIntro: args.customIntro?.trim(),
  });

  // Duplicate-send guard key per (taskId, type, round)
  const sendGuardKey = `mcp_email_sent:${task.id}:${args.type}:r${round}`;
  const guardState = await fetchTaskHubState([sendGuardKey]);
  const existingSendRecord = guardState.get(sendGuardKey) || null;

  if (!isTestMode && existingSendRecord && !forceResend) {
    auditLog({
      event: 'mcp_write_action',
      tool: 'send_task_email',
      targetId: task.id,
      emailType: args.type,
      round,
      outcome: 'already_sent_blocked',
      dryRun,
      durationMs: Date.now() - startedAt,
    });
    return {
      sent: false,
      alreadySent: true,
      dryRun,
      taskId: task.id,
      type: args.type,
      round: round || null,
      to: recipient,
      subject: emailContent.subject,
      linkLabel: emailContent.linkLabel,
      targetUrl,
      previousSentAt: existingSendRecord.sentAt || null,
    };
  }

  if (dryRun) {
    auditLog({
      event: 'mcp_write_action',
      tool: 'send_task_email',
      targetId: task.id,
      emailType: args.type,
      round,
      isTestMode,
      outcome: 'dry_run',
      dryRun: true,
      durationMs: Date.now() - startedAt,
    });
    return {
      sent: false,
      alreadySent: Boolean(existingSendRecord),
      dryRun: true,
      wouldSend: true,
      isTestMode,
      taskId: task.id,
      type: args.type,
      round: round || null,
      to: recipient,
      subject: emailContent.subject,
      linkLabel: emailContent.linkLabel,
      targetUrl,
    };
  }

  // Atomic DB lock before sending to production recipient (prevents duplicate concurrent sends!)
  const supabase = getSupabaseClient();
  const nowIso = new Date().toISOString();
  if (!isTestMode && !forceResend) {
    const { error: lockErr } = await supabase.from('taskhub_state').insert({
      key: sendGuardKey,
      data: {
        taskId: task.id,
        type: args.type,
        round,
        sentAt: nowIso,
        status: 'sending',
      },
      updated_at: nowIso,
    });
    if (lockErr) {
      if (lockErr.code === '23505') {
        const fresh = await fetchTaskHubState([sendGuardKey]);
        const prev = fresh.get(sendGuardKey) || {};
        return {
          sent: false,
          alreadySent: true,
          dryRun: false,
          taskId: task.id,
          type: args.type,
          round: round || null,
          to: recipient,
          subject: emailContent.subject,
          linkLabel: emailContent.linkLabel,
          targetUrl,
          previousSentAt: prev.sentAt || null,
        };
      }
      throw new Error(`Email duplicate-send lock failed: ${lockErr.message}`);
    }
  }

  let sendResult;
  try {
    sendResult = await sendClientGmailEmail({
      to: recipient,
      subject: emailContent.subject,
      htmlBody: emailContent.htmlBody,
      textBody: emailContent.textBody,
    });
  } catch (err) {
    if (!isTestMode && !forceResend) {
      await supabase.from('taskhub_state').delete().eq('key', sendGuardKey);
    }
    throw err;
  }

  if (!isTestMode) {
    await supabase.from('taskhub_state').upsert(
      {
        key: sendGuardKey,
        data: {
          taskId: task.id,
          type: args.type,
          round,
          sentAt: sendResult.sentAt,
          sender: sendResult.sender,
          status: 'sent',
        },
        updated_at: sendResult.sentAt,
      },
      { onConflict: 'key' }
    );

    await emitTaskHubEvent({
      type: args.type === 'finals' ? 'finals_ready' : 'task_email_sent',
      taskId: task.id,
      projectTitle: task.title,
      clientName: task.clientName || null,
      reviewToken: reviewEntry?.token || null,
      round: round || null,
      clientReviewUrl: links.clientReviewUrl,
      driveFolderUrl: links.driveFolderUrl,
      finalsUrl: links.finalsUrl,
      summary: `Wysłano e-mail (${args.type}) dla projektu „${task.title}”`,
      meta: { emailType: args.type, round: round || null },
    });
  }

  auditLog({
    event: 'mcp_write_action',
    tool: 'send_task_email',
    targetId: task.id,
    emailType: args.type,
    round,
    isTestMode,
    outcome: 'sent',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    sent: true,
    alreadySent: false,
    dryRun: false,
    isTestMode,
    taskId: task.id,
    type: args.type,
    round: round || null,
    sender: sendResult.sender,
    to: recipient,
    subject: emailContent.subject,
    linkLabel: emailContent.linkLabel,
    targetUrl,
    sentAt: sendResult.sentAt,
  };
}

async function runListEvents(args = {}) {
  assertAllowedKeys(args, new Set(['afterEventId', 'since', 'types', 'taskId', 'limit']), 'list_events arguments');
  const limit = Number.isInteger(args.limit) ? Math.min(100, Math.max(1, args.limit)) : 30;
  if (args.types !== undefined) {
    if (!Array.isArray(args.types) || args.types.some((t) => !VALID_EVENT_TYPES.includes(t))) {
      throw new McpValidationError(`"types" must be an array of: ${VALID_EVENT_TYPES.join(', ')}.`);
    }
  }

  const state = await fetchTaskHubState([MCP_EVENTS_KEY]);
  const allEvents = Array.isArray(state.get(MCP_EVENTS_KEY)) ? state.get(MCP_EVENTS_KEY) : [];

  let filtered = allEvents;
  if (args.afterEventId) {
    const idx = filtered.findIndex((e) => e && e.id === String(args.afterEventId).trim());
    if (idx >= 0) {
      filtered = filtered.slice(0, idx);
    }
  }
  if (args.since) {
    const sinceIso = String(args.since).trim();
    filtered = filtered.filter((e) => e && String(e.ts || '') > sinceIso);
  }
  if (Array.isArray(args.types) && args.types.length > 0) {
    const typeSet = new Set(args.types);
    filtered = filtered.filter((e) => e && typeSet.has(e.type));
  }
  if (args.taskId) {
    const tid = String(args.taskId).trim();
    filtered = filtered.filter((e) => e && e.taskId === tid);
  }

  const returned = filtered.slice(0, limit);
  return {
    totalAvailable: allEvents.length,
    returnedCount: returned.length,
    latestEventId: allEvents[0]?.id || null,
    webhookConfigured: Boolean(String(process.env.MCP_WEBHOOK_URL || '').trim()),
    events: returned,
  };
}

// --- Stage 5 Tools: inFakt Sales Invoices (Separate paymentDueDate, Idempotent Upsert, Payment Sync) ---

function formatInvoiceOutput(inv, tasksById, todayDateStr, clientsById = null) {
  const m = computeInvoiceMetrics(inv, todayDateStr);
  const linkedTask = inv.taskId && tasksById ? tasksById.get(inv.taskId) || null : null;
  const linkedClient = inv.clientId && clientsById ? clientsById.get(inv.clientId) || null : null;
  return {
    id: inv.id,
    taskId: inv.taskId || null,
    taskTitle: linkedTask?.title || null,
    clientId: inv.clientId || null,
    needsClientAssignment: Boolean(inv.needsClientAssignment),
    clientSummary: linkedClient ? summarizeClientBrief(linkedClient) : null,
    invoiceNumber: inv.invoiceNumber,
    source: inv.source || 'infakt_email',
    sourceExternalId: inv.sourceExternalId || null,
    sourceMessageId: inv.sourceMessageId || null,
    sourceThreadId: inv.sourceThreadId || null,
    paymentSyncSource: inv.paymentSyncSource || null,
    clientName: inv.clientName || linkedClient?.name || linkedTask?.clientName || null,
    clientEmail: inv.clientEmail || linkedClient?.email || linkedTask?.clientEmail || null,
    clientTaxId: inv.clientTaxId || linkedClient?.taxId || null,
    clientPhone: inv.clientPhone || linkedClient?.phone || null,
    clientAddress: inv.clientAddress || linkedClient?.address || null,
    issueDate: inv.issueDate || null,
    saleDate: inv.saleDate || null,
    paymentDueDate: inv.paymentDueDate,
    daysToPaymentDue: m.daysToPaymentDue,
    isOverdue: m.isOverdue,
    netAmountPln: typeof inv.netAmountPln === 'number' ? round2(inv.netAmountPln) : null,
    vatAmountPln: typeof inv.vatAmountPln === 'number' ? round2(inv.vatAmountPln) : null,
    grossAmountPln: round2(inv.grossAmountPln),
    currency: inv.currency || 'PLN',
    status: inv.status || 'issued',
    effectiveStatus: m.effectiveStatus,
    paidAmountPln: m.paidAmountPln,
    remainingToPayPln: m.remainingToPayPln,
    paidAt: inv.paidAt || null,
    pdfUrl: inv.pdfUrl || null,
    notes: inv.notes || null,
    createdAt: inv.createdAt || null,
    updatedAt: inv.updatedAt || null,
  };
}

async function runListInvoices(args = {}) {
  assertAllowedKeys(
    args,
    new Set(['status', 'taskId', 'clientId', 'clientEmail', 'dueBefore', 'dueAfter', 'onlyUnpaid', 'limit']),
    'list_invoices arguments'
  );
  const statusFilter = args.status || 'all';
  if (!['all', ...VALID_INVOICE_STATUSES].includes(statusFilter)) {
    throw new McpValidationError(`Invalid "status". Allowed: all, ${VALID_INVOICE_STATUSES.join(', ')}.`);
  }
  if (args.dueBefore !== undefined && !isValidCalendarDate(String(args.dueBefore).trim())) {
    throw new McpValidationError('"dueBefore" must be YYYY-MM-DD.');
  }
  if (args.dueAfter !== undefined && !isValidCalendarDate(String(args.dueAfter).trim())) {
    throw new McpValidationError('"dueAfter" must be YYYY-MM-DD.');
  }
  const limit = Number.isInteger(args.limit) ? Math.min(100, Math.max(1, args.limit)) : 50;
  const onlyUnpaid = Boolean(args.onlyUnpaid);
  const today = getWarsawToday();

  const state = await fetchTaskHubState([INVOICES_KEY, 'tasks', CLIENTS_KEY]);
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY).filter(Boolean) : [];
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks').filter(Boolean) : [];
  const clients = Array.isArray(state.get(CLIENTS_KEY)) ? state.get(CLIENTS_KEY).filter(Boolean) : [];
  const tasksById = new Map(tasks.map((t) => [t.id, t]));
  const clientsById = new Map(clients.map((c) => [c.id, c]));

  const formattedAll = invoices.map((inv) => formatInvoiceOutput(inv, tasksById, today.dateStr, clientsById));
  let filtered = formattedAll;

  if (statusFilter !== 'all') {
    filtered = filtered.filter((i) => i.status === statusFilter || i.effectiveStatus === statusFilter);
  }
  if (onlyUnpaid) {
    filtered = filtered.filter((i) => i.status !== 'paid' && i.status !== 'cancelled');
  }
  if (args.taskId) {
    const tid = String(args.taskId).trim();
    filtered = filtered.filter((i) => i.taskId === tid);
  }
  if (args.clientId) {
    const cid = String(args.clientId).trim();
    filtered = filtered.filter((i) => i.clientId === cid);
  }
  if (args.clientEmail) {
    const ce = String(args.clientEmail).trim().toLowerCase();
    filtered = filtered.filter((i) => String(i.clientEmail || '').toLowerCase() === ce);
  }
  if (args.dueBefore) {
    const db = String(args.dueBefore).trim();
    filtered = filtered.filter((i) => i.paymentDueDate && i.paymentDueDate <= db);
  }
  if (args.dueAfter) {
    const da = String(args.dueAfter).trim();
    filtered = filtered.filter((i) => i.paymentDueDate && i.paymentDueDate >= da);
  }

  filtered.sort((a, b) =>
    String(a.paymentDueDate || '9999-12-31').localeCompare(String(b.paymentDueDate || '9999-12-31'))
  );

  const unpaidPool = filtered.filter((i) => i.status !== 'paid' && i.status !== 'cancelled');
  const overduePool = unpaidPool.filter((i) => i.isOverdue);

  return {
    today: today.dateStr,
    currency: 'PLN',
    totalMatched: filtered.length,
    returnedCount: Math.min(filtered.length, limit),
    totals: {
      unpaidCount: unpaidPool.length,
      totalUnpaidPln: round2(unpaidPool.reduce((s, i) => s + i.remainingToPayPln, 0)),
      overdueCount: overduePool.length,
      totalOverduePln: round2(overduePool.reduce((s, i) => s + i.remainingToPayPln, 0)),
    },
    invoices: filtered.slice(0, limit),
  };
}

const UPSERT_INVOICE_KEYS = new Set([
  'taskId',
  'taskTitle',
  'clientId',
  'invoiceNumber',
  'source',
  'sourceExternalId',
  'sourceMessageId',
  'sourceThreadId',
  'clientName',
  'clientEmail',
  'clientTaxId',
  'clientPhone',
  'clientAddress',
  'issueDate',
  'saleDate',
  'paymentDueDate',
  'netAmountPln',
  'vatAmountPln',
  'grossAmountPln',
  'currency',
  'status',
  'paidAmountPln',
  'paidAt',
  'pdfUrl',
  'notes',
  'syncTaskPaid',
  'allowOverwrite',
  'dryRun',
]);

async function runUpsertInvoice(args = {}, startedAt) {
  assertAllowedKeys(args, UPSERT_INVOICE_KEYS, 'upsert_invoice arguments');
  const errors = [];

  if (typeof args.invoiceNumber !== 'string' || !args.invoiceNumber.trim() || args.invoiceNumber.trim().length > 100) {
    errors.push('"invoiceNumber" is required (1-100 chars).');
  }
  if (typeof args.paymentDueDate !== 'string' || !isValidCalendarDate(args.paymentDueDate.trim())) {
    errors.push('"paymentDueDate" is required and must be a valid YYYY-MM-DD date.');
  }
  if (typeof args.grossAmountPln !== 'number' || !Number.isFinite(args.grossAmountPln) || args.grossAmountPln < 0) {
    errors.push('"grossAmountPln" is required and must be a finite number >= 0.');
  }
  if (args.netAmountPln !== undefined && (typeof args.netAmountPln !== 'number' || !Number.isFinite(args.netAmountPln) || args.netAmountPln < 0)) {
    errors.push('"netAmountPln" must be a finite number >= 0.');
  }
  if (args.vatAmountPln !== undefined && (typeof args.vatAmountPln !== 'number' || !Number.isFinite(args.vatAmountPln) || args.vatAmountPln < 0)) {
    errors.push('"vatAmountPln" must be a finite number >= 0.');
  }
  if (args.paidAmountPln !== undefined && (typeof args.paidAmountPln !== 'number' || !Number.isFinite(args.paidAmountPln) || args.paidAmountPln < 0)) {
    errors.push('"paidAmountPln" must be a finite number >= 0.');
  }
  if (args.issueDate !== undefined && (typeof args.issueDate !== 'string' || !isValidCalendarDate(args.issueDate.trim()))) {
    errors.push('"issueDate" must be YYYY-MM-DD.');
  }
  if (args.saleDate !== undefined && (typeof args.saleDate !== 'string' || !isValidCalendarDate(args.saleDate.trim()))) {
    errors.push('"saleDate" must be YYYY-MM-DD.');
  }
  if (args.source !== undefined && !['infakt_api', 'infakt_email', 'manual'].includes(args.source)) {
    errors.push('"source" must be "infakt_api", "infakt_email", or "manual".');
  }
  if (args.sourceExternalId !== undefined && (typeof args.sourceExternalId !== 'string' || !args.sourceExternalId.trim() || args.sourceExternalId.trim().length > 120)) {
    errors.push('"sourceExternalId" must be a non-empty string up to 120 chars.');
  }
  if (args.status !== undefined && !VALID_INVOICE_STATUSES.includes(args.status)) {
    errors.push(`"status" must be one of: ${VALID_INVOICE_STATUSES.join(', ')}.`);
  }
  if (args.clientId !== undefined && (typeof args.clientId !== 'string' || !args.clientId.trim())) {
    errors.push('"clientId" must be a non-empty string.');
  }
  if (args.clientEmail !== undefined && (typeof args.clientEmail !== 'string' || !EMAIL_RE.test(args.clientEmail.trim()))) {
    errors.push('"clientEmail" must be a valid email address.');
  }
  if (args.clientPhone !== undefined && (typeof args.clientPhone !== 'string' || args.clientPhone.length > 50)) {
    errors.push('"clientPhone" must be a string up to 50 chars.');
  }
  if (args.clientAddress !== undefined && (typeof args.clientAddress !== 'string' || args.clientAddress.length > 500)) {
    errors.push('"clientAddress" must be a string up to 500 chars.');
  }
  if (args.pdfUrl !== undefined && (typeof args.pdfUrl !== 'string' || args.pdfUrl.length > 1000)) {
    errors.push('"pdfUrl" must be a string up to 1000 chars.');
  }
  if (args.notes !== undefined && (typeof args.notes !== 'string' || args.notes.length > 2000)) {
    errors.push('"notes" must be a string up to 2000 chars.');
  }
  for (const boolKey of ['syncTaskPaid', 'allowOverwrite', 'dryRun']) {
    if (args[boolKey] !== undefined && typeof args[boolKey] !== 'boolean') {
      errors.push(`"${boolKey}" must be a boolean.`);
    }
  }
  if (errors.length > 0) {
    throw new McpValidationError(`Invalid upsert_invoice arguments: ${errors.join(' ')}`, errors);
  }

  const today = getWarsawToday();
  const nowIso = new Date().toISOString();
  const dryRun = Boolean(args.dryRun);
  const syncTaskPaid = Boolean(args.syncTaskPaid);
  const invoiceNumber = args.invoiceNumber.trim();
  const normNum = normalizeInvoiceNumber(invoiceNumber);
  const sourceExternalId = args.sourceExternalId ? args.sourceExternalId.trim() : null;
  const sourceMessageId = args.sourceMessageId ? args.sourceMessageId.trim() : null;
  const sourceThreadId = args.sourceThreadId ? args.sourceThreadId.trim() : null;
  const effectiveSource =
    args.source || (sourceExternalId ? 'infakt_api' : sourceMessageId ? 'infakt_email' : 'infakt_api');
  // By default, infakt_api re-detection NEVER overwrites existing manual edits or payment status in TaskHub
  const protectManualEdits =
    effectiveSource === 'infakt_api' ? args.allowOverwrite !== true : args.allowOverwrite === false;

  const state = await fetchTaskHubState([INVOICES_KEY, 'tasks', CLIENTS_KEY]);
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY).filter(Boolean).map((i) => ({ ...i })) : [];
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks').filter(Boolean).map((t) => ({ ...t })) : [];
  const clients = Array.isArray(state.get(CLIENTS_KEY)) ? state.get(CLIENTS_KEY).filter(Boolean).map((c) => ({ ...c })) : [];
  const tasksById = new Map(tasks.map((t) => [t.id, t]));
  const clientsById = new Map(clients.map((c) => [c.id, c]));

  // Resolve optional taskId/taskTitle strictly (never guess!)
  let resolvedTaskId = undefined;
  if (args.taskId === null) {
    resolvedTaskId = null;
  } else if (args.taskId || args.taskTitle) {
    const matched = findTaskByIdOrTitle(tasks, args.taskId, args.taskTitle);
    resolvedTaskId = matched.task.id;
  }

  // Idempotent lookup by invoiceNumber, sourceExternalId (inFakt API ID), AND sourceMessageId
  const idxByNum = invoices.findIndex((i) => normalizeInvoiceNumber(i.invoiceNumber) === normNum);
  const idxByExt = sourceExternalId
    ? invoices.findIndex((i) => i.sourceExternalId && String(i.sourceExternalId).trim() === sourceExternalId)
    : -1;
  const idxByMsg = sourceMessageId
    ? invoices.findIndex((i) => i.sourceMessageId && String(i.sourceMessageId).trim() === sourceMessageId)
    : -1;

  if (idxByNum >= 0 && idxByExt >= 0 && idxByNum !== idxByExt) {
    const existing = invoices[idxByNum];
    auditLog({
      event: 'mcp_write_action',
      tool: 'upsert_invoice',
      targetId: existing.id,
      invoiceNumber,
      outcome: 'conflict',
      conflictingFields: ['invoiceNumber', 'sourceExternalId'],
      dryRun,
      durationMs: Date.now() - startedAt,
    });
    return {
      created: false,
      updated: false,
      duplicate: true,
      conflict: true,
      conflictingFields: ['invoiceNumber', 'sourceExternalId'],
      dryRun,
      clientId: existing.clientId || null,
      clientCreated: false,
      clientUpdated: false,
      clientConflict: null,
      invoice: formatInvoiceOutput(existing, tasksById, today.dateStr, clientsById),
    };
  }

  if (idxByNum < 0 && idxByExt >= 0) {
    const existing = invoices[idxByExt];
    auditLog({
      event: 'mcp_write_action',
      tool: 'upsert_invoice',
      targetId: existing.id,
      invoiceNumber,
      outcome: 'conflict',
      conflictingFields: ['invoiceNumber', 'sourceExternalId'],
      dryRun,
      durationMs: Date.now() - startedAt,
    });
    return {
      created: false,
      updated: false,
      duplicate: true,
      conflict: true,
      conflictingFields: ['invoiceNumber', 'sourceExternalId'],
      dryRun,
      clientId: existing.clientId || null,
      clientCreated: false,
      clientUpdated: false,
      clientConflict: null,
      invoice: formatInvoiceOutput(existing, tasksById, today.dateStr, clientsById),
    };
  }

  if (idxByNum >= 0 && idxByMsg >= 0 && idxByNum !== idxByMsg) {
    const existing = invoices[idxByNum];
    auditLog({
      event: 'mcp_write_action',
      tool: 'upsert_invoice',
      targetId: existing.id,
      invoiceNumber,
      outcome: 'conflict',
      conflictingFields: ['invoiceNumber', 'sourceMessageId'],
      dryRun,
      durationMs: Date.now() - startedAt,
    });
    return {
      created: false,
      updated: false,
      duplicate: true,
      conflict: true,
      conflictingFields: ['invoiceNumber', 'sourceMessageId'],
      dryRun,
      clientId: existing.clientId || null,
      clientCreated: false,
      clientUpdated: false,
      clientConflict: null,
      invoice: formatInvoiceOutput(existing, tasksById, today.dateStr, clientsById),
    };
  }

  if (idxByNum < 0 && idxByMsg >= 0) {
    const existing = invoices[idxByMsg];
    auditLog({
      event: 'mcp_write_action',
      tool: 'upsert_invoice',
      targetId: existing.id,
      invoiceNumber,
      outcome: 'conflict',
      conflictingFields: ['invoiceNumber'],
      dryRun,
      durationMs: Date.now() - startedAt,
    });
    return {
      created: false,
      updated: false,
      duplicate: true,
      conflict: true,
      conflictingFields: ['invoiceNumber'],
      dryRun,
      clientId: existing.clientId || null,
      clientCreated: false,
      clientUpdated: false,
      clientConflict: null,
      invoice: formatInvoiceOutput(existing, tasksById, today.dateStr, clientsById),
    };
  }

  const existingIdx = idxByNum >= 0 ? idxByNum : idxByExt >= 0 ? idxByExt : idxByMsg;
  const existingInv = existingIdx >= 0 ? invoices[existingIdx] : null;
  const effectiveTaskId =
    protectManualEdits && existingInv?.taskId
      ? existingInv.taskId
      : resolvedTaskId !== undefined
      ? resolvedTaskId
      : existingInv?.taskId ?? null;
  const linkedTaskForFallback = effectiveTaskId ? tasksById.get(effectiveTaskId) || null : null;

  // Plan automatic client upsert/match from invoice data (NIP -> email -> name)
  // When protectManualEdits is active and the existing invoice already has a linked clientId, preserve it
  const effectiveClientIdInput =
    protectManualEdits && existingInv?.clientId
      ? existingInv.clientId
      : args.clientId
      ? args.clientId.trim()
      : existingInv?.clientId && !args.clientTaxId && !args.clientEmail && !args.clientName
      ? existingInv.clientId
      : undefined;
  const effectiveClientName =
    args.clientName !== undefined
      ? args.clientName.trim()
      : existingInv?.clientName || linkedTaskForFallback?.clientName || undefined;
  const effectiveClientEmail =
    args.clientEmail !== undefined
      ? args.clientEmail.trim().toLowerCase()
      : existingInv?.clientEmail || linkedTaskForFallback?.clientEmail || undefined;
  const effectiveClientTaxId =
    args.clientTaxId !== undefined
      ? args.clientTaxId.trim() || undefined
      : existingInv?.clientTaxId || undefined;
  const effectiveClientPhone =
    args.clientPhone !== undefined
      ? args.clientPhone.trim() || undefined
      : existingInv?.clientPhone || undefined;
  const effectiveClientAddress =
    args.clientAddress !== undefined
      ? args.clientAddress.trim() || undefined
      : existingInv?.clientAddress || undefined;

  const clientPlan = planClientUpsert(
    clients,
    {
      clientId: effectiveClientIdInput,
      name: effectiveClientName,
      email: effectiveClientEmail,
      taxId: effectiveClientTaxId,
      phone: effectiveClientPhone,
      address: effectiveClientAddress,
      source: 'infakt_invoice',
      overwriteExisting: false,
    },
    nowIso
  );

  const hasClientConflict = clientPlan.action === 'conflict';
  const resolvedClient = hasClientConflict ? null : clientPlan.client;
  const resolvedClientId = resolvedClient ? resolvedClient.id : null;
  const needsClientAssignment = hasClientConflict || !resolvedClientId;
  const nextClientsList = hasClientConflict ? clients : clientPlan.nextClients;
  const nextClientsById = new Map(nextClientsList.map((c) => [c.id, c]));
  const supabase = getSupabaseClient();

  const buildClientResponseFields = (projectedInvoices, projectedTasks, isDry) => {
    const clientCreated = !isDry && clientPlan.action === 'create';
    const clientUpdated = !isDry && clientPlan.action === 'update';
    const clientObj = resolvedClient
      ? {
          ...summarizeClientBrief(resolvedClient),
          stats: computeClientStats(resolvedClient, projectedInvoices, projectedTasks, today.dateStr),
        }
      : null;
    return {
      clientId: resolvedClientId,
      clientCreated,
      clientUpdated,
      ...(isDry
        ? {
            wouldCreateClient: clientPlan.action === 'create',
            wouldUpdateClient: clientPlan.action === 'update',
          }
        : {}),
      clientMatchStatus: clientPlan.action,
      clientMatchedBy: clientPlan.matchedBy || null,
      needsClientAssignment,
      client: clientObj,
      clientConflict: clientPlan.conflict || null,
    };
  };

  // --- Case A: Existing Invoice (Update / Safe Non-Overwrite Re-detection / No-op) ---
  if (existingIdx >= 0) {
    const existing = invoices[existingIdx];
    const updated = { ...existing };
    const changedFields = [];
    const preservedManualFields = [];
    let paymentStatusDiff = null;

    const isEmptyVal = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

    const setIfAllowed = (field, nextVal, { neverAutoChangeOnProtect = false } = {}) => {
      if (nextVal === undefined || updated[field] === nextVal) return;
      if (protectManualEdits) {
        if (neverAutoChangeOnProtect) {
          preservedManualFields.push(field);
          return;
        }
        // Only backfill previously empty fields; preserve any existing/manual value in TaskHub!
        if (!isEmptyVal(updated[field])) {
          preservedManualFields.push(field);
          return;
        }
      }
      updated[field] = nextVal;
      changedFields.push(field);
    };

    if (resolvedTaskId !== undefined) setIfAllowed('taskId', resolvedTaskId);
    if (resolvedClientId !== (updated.clientId || null)) {
      if (protectManualEdits && updated.clientId && resolvedClientId !== updated.clientId) {
        preservedManualFields.push('clientId');
      } else if (!hasClientConflict) {
        setIfAllowed('clientId', resolvedClientId);
      }
    }
    if (!protectManualEdits && Boolean(needsClientAssignment) !== Boolean(updated.needsClientAssignment)) {
      setIfAllowed('needsClientAssignment', Boolean(needsClientAssignment));
    } else if (protectManualEdits && !updated.clientId && resolvedClientId && updated.needsClientAssignment) {
      updated.needsClientAssignment = false;
      changedFields.push('needsClientAssignment');
    }
    if (sourceExternalId !== null) setIfAllowed('sourceExternalId', sourceExternalId);
    if (sourceMessageId !== null) setIfAllowed('sourceMessageId', sourceMessageId);
    if (sourceThreadId !== null) setIfAllowed('sourceThreadId', sourceThreadId);
    if (args.clientName !== undefined) setIfAllowed('clientName', args.clientName.trim());
    if (args.clientEmail !== undefined) setIfAllowed('clientEmail', args.clientEmail.trim().toLowerCase());
    if (args.clientTaxId !== undefined) setIfAllowed('clientTaxId', args.clientTaxId.trim() || null);
    if (args.clientPhone !== undefined) setIfAllowed('clientPhone', args.clientPhone.trim() || null);
    if (args.clientAddress !== undefined) setIfAllowed('clientAddress', args.clientAddress.trim() || null);
    if (args.issueDate !== undefined) setIfAllowed('issueDate', args.issueDate.trim());
    if (args.saleDate !== undefined) setIfAllowed('saleDate', args.saleDate.trim());
    setIfAllowed('paymentDueDate', args.paymentDueDate.trim());
    if (args.netAmountPln !== undefined) setIfAllowed('netAmountPln', round2(args.netAmountPln));
    if (args.vatAmountPln !== undefined) setIfAllowed('vatAmountPln', round2(args.vatAmountPln));
    setIfAllowed('grossAmountPln', round2(args.grossAmountPln));
    if (args.currency !== undefined) setIfAllowed('currency', args.currency.trim().toUpperCase());

    // Payment status is NEVER silently changed on infakt_api re-detection; report diff for Jakub's confirmation via update_invoice_payment
    if (protectManualEdits) {
      const incomingStatus = args.status;
      const incomingPaid = args.paidAmountPln !== undefined ? round2(args.paidAmountPln) : undefined;
      const statusDiffers = incomingStatus !== undefined && incomingStatus !== existing.status;
      const paidDiffers = incomingPaid !== undefined && incomingPaid !== round2(existing.paidAmountPln || 0);
      if (statusDiffers || paidDiffers) {
        paymentStatusDiff = {
          currentStatus: existing.status,
          incomingStatus: incomingStatus ?? existing.status,
          currentPaidAmountPln: round2(existing.paidAmountPln || 0),
          incomingPaidAmountPln: incomingPaid ?? round2(existing.paidAmountPln || 0),
          requiresUpdateInvoicePayment: true,
        };
        if (statusDiffers) preservedManualFields.push('status');
        if (paidDiffers) preservedManualFields.push('paidAmountPln');
      }
    } else {
      if (args.status !== undefined) setIfAllowed('status', args.status);
      if (args.paidAmountPln !== undefined) setIfAllowed('paidAmountPln', round2(args.paidAmountPln));
      if (args.paidAt !== undefined) setIfAllowed('paidAt', args.paidAt.trim());
    }

    if (args.pdfUrl !== undefined) setIfAllowed('pdfUrl', args.pdfUrl.trim() || null);
    if (args.notes !== undefined) setIfAllowed('notes', args.notes.trim() || null);

    if (!protectManualEdits && updated.status === 'paid') {
      if (!updated.paidAmountPln || updated.paidAmountPln < updated.grossAmountPln) {
        updated.paidAmountPln = updated.grossAmountPln;
      }
      if (!updated.paidAt) updated.paidAt = nowIso;
    }

    const clientNeedsSave = clientPlan.action === 'create' || clientPlan.action === 'update';
    const projectedInvoices = invoices.slice();
    projectedInvoices[existingIdx] = updated;
    const hasAnyConflict = hasClientConflict || preservedManualFields.length > 0;
    const combinedConflictingFields = Array.from(
      new Set([
        ...(hasClientConflict ? clientPlan.conflict.conflictingFields : []),
        ...preservedManualFields,
      ])
    );

    if (changedFields.length === 0 && !clientNeedsSave) {
      auditLog({
        event: 'mcp_write_action',
        tool: 'upsert_invoice',
        targetId: existing.id,
        invoiceNumber: existing.invoiceNumber,
        clientId: updated.clientId || resolvedClientId,
        preservedManualFields,
        outcome: hasAnyConflict ? 'duplicate_preserved' : 'duplicate',
        dryRun,
        durationMs: Date.now() - startedAt,
      });
      return {
        created: false,
        updated: false,
        duplicate: true,
        conflict: hasAnyConflict,
        conflictingFields: combinedConflictingFields,
        preservedManualFields,
        paymentStatusDiff,
        dryRun,
        ...buildClientResponseFields(invoices, tasks, dryRun),
        invoice: formatInvoiceOutput(existing, tasksById, today.dateStr, nextClientsById),
      };
    }

    updated.updatedAt = nowIso;
    if (dryRun) {
      auditLog({
        event: 'mcp_write_action',
        tool: 'upsert_invoice',
        targetId: existing.id,
        invoiceNumber: existing.invoiceNumber,
        changedFields,
        preservedManualFields,
        outcome: 'dry_run',
        dryRun: true,
        durationMs: Date.now() - startedAt,
      });
      return {
        created: false,
        updated: false,
        wouldUpdate: true,
        duplicate: true,
        conflict: hasAnyConflict,
        conflictingFields: hasAnyConflict ? combinedConflictingFields : changedFields,
        changedFields,
        preservedManualFields,
        paymentStatusDiff,
        dryRun: true,
        ...buildClientResponseFields(projectedInvoices, tasks, true),
        invoice: formatInvoiceOutput(updated, tasksById, today.dateStr, nextClientsById),
      };
    }

    invoices[existingIdx] = updated;
    const upserts = [{ key: INVOICES_KEY, data: invoices, updated_at: nowIso }];
    if (clientNeedsSave) {
      upserts.push({ key: CLIENTS_KEY, data: nextClientsList, updated_at: nowIso });
    }
    if (sourceExternalId && !existing.sourceExternalId) {
      upserts.push({
        key: getDbInvoiceExtKey(sourceExternalId),
        data: { invoiceId: updated.id, invoiceNumber: updated.invoiceNumber, sourceExternalId, createdAt: nowIso },
        updated_at: nowIso,
      });
    }

    let taskSyncedPaid = false;
    let taskLinkedClient = false;
    let nextTasks = tasks;
    if (updated.taskId) {
      const tIdx = tasks.findIndex((t) => t.id === updated.taskId);
      if (tIdx >= 0) {
        const prevTask = tasks[tIdx];
        const taskPatch = { ...prevTask };
        let taskDirty = false;
        if (resolvedClientId && prevTask.clientId !== resolvedClientId) {
          taskPatch.clientId = resolvedClientId;
          taskDirty = true;
          taskLinkedClient = true;
        }
        if (syncTaskPaid && updated.status === 'paid' && !prevTask.isPaid) {
          taskPatch.isPaid = true;
          taskPatch.paidAt = updated.paidAt || nowIso;
          taskDirty = true;
          taskSyncedPaid = true;
        }
        if (taskDirty) {
          nextTasks = tasks.slice();
          nextTasks[tIdx] = taskPatch;
          upserts.push({ key: 'tasks', data: nextTasks, updated_at: nowIso });
        }
      }
    }

    const { error: saveErr } = await supabase.from('taskhub_state').upsert(upserts, { onConflict: 'key' });
    if (saveErr) throw new Error(`Failed to update invoice: ${saveErr.message}`);

    if (clientPlan.action === 'create' || clientPlan.action === 'update') {
      await emitTaskHubEvent({
        type: clientPlan.action === 'create' ? 'client_created' : 'client_updated',
        taskId: updated.taskId || null,
        clientName: resolvedClient.name,
        summary:
          clientPlan.action === 'create'
            ? `Utworzono klienta „${resolvedClient.name}” na podstawie faktury ${updated.invoiceNumber}`
            : `Zaktualizowano klienta „${resolvedClient.name}” na podstawie faktury ${updated.invoiceNumber}`,
        meta: { clientId: resolvedClient.id, invoiceNumber: updated.invoiceNumber, changedFields: clientPlan.changedFields },
      });
    }

    await emitTaskHubEvent({
      type: updated.status === 'paid' ? 'invoice_paid' : 'invoice_upserted',
      taskId: updated.taskId || null,
      projectTitle: updated.taskId ? tasksById.get(updated.taskId)?.title || null : null,
      clientName: updated.clientName || null,
      summary: `Zaktualizowano fakturę ${updated.invoiceNumber} (${updated.grossAmountPln} ${updated.currency}, termin ${updated.paymentDueDate})`,
      meta: { invoiceId: updated.id, invoiceNumber: updated.invoiceNumber, clientId: resolvedClientId, status: updated.status, changedFields },
    });

    auditLog({
      event: 'mcp_write_action',
      tool: 'upsert_invoice',
      targetId: updated.id,
      invoiceNumber: updated.invoiceNumber,
      clientId: resolvedClientId,
      changedFields,
      outcome: 'updated',
      dryRun: false,
      durationMs: Date.now() - startedAt,
    });

    return {
      created: false,
      updated: true,
      duplicate: true,
      conflict: hasAnyConflict,
      conflictingFields: hasAnyConflict ? combinedConflictingFields : changedFields,
      changedFields,
      preservedManualFields,
      paymentStatusDiff,
      taskSyncedPaid,
      taskLinkedClient,
      dryRun: false,
      ...buildClientResponseFields(invoices, nextTasks, false),
      invoice: formatInvoiceOutput(updated, tasksById, today.dateStr, nextClientsById),
    };
  }

  // --- Case B: Create New Invoice ---
  const newId = `inv-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const status = args.status || 'issued';
  const grossAmountPln = round2(args.grossAmountPln);
  const paidAmountPln =
    status === 'paid'
      ? round2(args.paidAmountPln !== undefined ? args.paidAmountPln : grossAmountPln)
      : round2(args.paidAmountPln || 0);

  const newInvoice = {
    id: newId,
    taskId: resolvedTaskId ?? null,
    clientId: resolvedClientId,
    needsClientAssignment,
    invoiceNumber,
    source: effectiveSource,
    sourceExternalId,
    sourceMessageId,
    sourceThreadId,
    paymentSyncSource: status === 'paid' || status === 'partially_paid' ? (effectiveSource === 'infakt_api' ? 'infakt_api' : 'manual') : null,
    clientName: effectiveClientName || null,
    clientEmail: effectiveClientEmail || null,
    clientTaxId: effectiveClientTaxId || null,
    clientPhone: effectiveClientPhone || null,
    clientAddress: effectiveClientAddress || null,
    issueDate: args.issueDate ? args.issueDate.trim() : null,
    saleDate: args.saleDate ? args.saleDate.trim() : null,
    paymentDueDate: args.paymentDueDate.trim(),
    netAmountPln: args.netAmountPln !== undefined ? round2(args.netAmountPln) : null,
    vatAmountPln: args.vatAmountPln !== undefined ? round2(args.vatAmountPln) : null,
    grossAmountPln,
    currency: (args.currency || 'PLN').trim().toUpperCase(),
    status,
    paidAmountPln,
    paidAt: args.paidAt ? args.paidAt.trim() : status === 'paid' ? nowIso : null,
    pdfUrl: args.pdfUrl ? args.pdfUrl.trim() : null,
    notes: args.notes ? args.notes.trim() : null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (dryRun) {
    auditLog({
      event: 'mcp_write_action',
      tool: 'upsert_invoice',
      targetId: null,
      invoiceNumber,
      clientMatchStatus: clientPlan.action,
      outcome: 'dry_run',
      dryRun: true,
      durationMs: Date.now() - startedAt,
    });
    const projectedInvoices = [newInvoice, ...invoices];
    return {
      created: false,
      updated: false,
      wouldCreate: true,
      duplicate: false,
      conflict: hasClientConflict,
      conflictingFields: hasClientConflict ? clientPlan.conflict.conflictingFields : [],
      dryRun: true,
      ...buildClientResponseFields(projectedInvoices, tasks, true),
      invoice: { ...formatInvoiceOutput(newInvoice, tasksById, today.dateStr, nextClientsById), id: null },
    };
  }

  // Atomic DB-level uniqueness locks (invoiceNumber + optional sourceExternalId + optional sourceMessageId)
  const numLockKey = getDbInvoiceNumKey(normNum);
  const extLockKey = sourceExternalId ? getDbInvoiceExtKey(sourceExternalId) : null;
  const msgLockKey = sourceMessageId ? getDbInvoiceMsgKey(sourceMessageId) : null;
  const acquiredLocks = [];

  const { error: numLockErr } = await supabase.from('taskhub_state').insert({
    key: numLockKey,
    data: { invoiceId: newId, invoiceNumber, normNum, createdAt: nowIso },
    updated_at: nowIso,
  });
  if (numLockErr) {
    if (numLockErr.code === '23505') {
      return {
        created: false,
        updated: false,
        duplicate: true,
        conflict: true,
        conflictingFields: ['invoiceNumber'],
        dryRun: false,
        clientId: resolvedClientId,
        clientCreated: false,
        clientUpdated: false,
        clientConflict: null,
        invoice: formatInvoiceOutput(newInvoice, tasksById, today.dateStr, nextClientsById),
      };
    }
    throw new Error(`Invoice uniqueness lock failed: ${numLockErr.message}`);
  }
  acquiredLocks.push(numLockKey);

  if (extLockKey) {
    const { error: extLockErr } = await supabase.from('taskhub_state').insert({
      key: extLockKey,
      data: { invoiceId: newId, invoiceNumber, sourceExternalId, createdAt: nowIso },
      updated_at: nowIso,
    });
    if (extLockErr) {
      await supabase.from('taskhub_state').delete().in('key', acquiredLocks);
      if (extLockErr.code === '23505') {
        return {
          created: false,
          updated: false,
          duplicate: true,
          conflict: true,
          conflictingFields: ['sourceExternalId'],
          dryRun: false,
          clientId: resolvedClientId,
          clientCreated: false,
          clientUpdated: false,
          clientConflict: null,
          invoice: formatInvoiceOutput(newInvoice, tasksById, today.dateStr, nextClientsById),
        };
      }
      throw new Error(`Invoice external ID lock failed: ${extLockErr.message}`);
    }
    acquiredLocks.push(extLockKey);
  }

  if (msgLockKey) {
    const { error: msgLockErr } = await supabase.from('taskhub_state').insert({
      key: msgLockKey,
      data: { invoiceId: newId, invoiceNumber, sourceMessageId, createdAt: nowIso },
      updated_at: nowIso,
    });
    if (msgLockErr) {
      await supabase.from('taskhub_state').delete().in('key', acquiredLocks);
      if (msgLockErr.code === '23505') {
        return {
          created: false,
          updated: false,
          duplicate: true,
          conflict: true,
          conflictingFields: ['sourceMessageId'],
          dryRun: false,
          clientId: resolvedClientId,
          clientCreated: false,
          clientUpdated: false,
          clientConflict: null,
          invoice: formatInvoiceOutput(newInvoice, tasksById, today.dateStr, nextClientsById),
        };
      }
      throw new Error(`Invoice message lock failed: ${msgLockErr.message}`);
    }
    acquiredLocks.push(msgLockKey);
  }

  let taskSyncedPaid = false;
  let taskLinkedClient = false;
  let savedInvoices = [];
  let savedTasks = [];
  try {
    const freshState = await fetchTaskHubState([INVOICES_KEY, 'tasks', CLIENTS_KEY]);
    const freshInvoices = Array.isArray(freshState.get(INVOICES_KEY)) ? freshState.get(INVOICES_KEY).filter(Boolean) : [];
    const freshTasks = Array.isArray(freshState.get('tasks')) ? freshState.get('tasks').filter(Boolean) : [];
    savedInvoices = [newInvoice, ...freshInvoices];
    savedTasks = freshTasks;

    const upserts = [{ key: INVOICES_KEY, data: savedInvoices, updated_at: nowIso }];
    if (clientPlan.action === 'create' || clientPlan.action === 'update') {
      upserts.push({ key: CLIENTS_KEY, data: nextClientsList, updated_at: nowIso });
    }

    if (newInvoice.taskId) {
      const tIdx = freshTasks.findIndex((t) => t.id === newInvoice.taskId);
      if (tIdx >= 0) {
        const prevTask = freshTasks[tIdx];
        const taskPatch = { ...prevTask };
        let taskDirty = false;
        if (resolvedClientId && prevTask.clientId !== resolvedClientId) {
          taskPatch.clientId = resolvedClientId;
          taskDirty = true;
          taskLinkedClient = true;
        }
        if (syncTaskPaid && newInvoice.status === 'paid' && !prevTask.isPaid) {
          taskPatch.isPaid = true;
          taskPatch.paidAt = newInvoice.paidAt || nowIso;
          taskDirty = true;
          taskSyncedPaid = true;
        }
        if (taskDirty) {
          savedTasks = freshTasks.slice();
          savedTasks[tIdx] = taskPatch;
          upserts.push({ key: 'tasks', data: savedTasks, updated_at: nowIso });
        }
      }
    }

    const { error: saveErr } = await supabase.from('taskhub_state').upsert(upserts, { onConflict: 'key' });
    if (saveErr) throw new Error(`Failed to save invoice: ${saveErr.message}`);
  } catch (err) {
    await supabase.from('taskhub_state').delete().in('key', acquiredLocks);
    throw err;
  }

  if (clientPlan.action === 'create' || clientPlan.action === 'update') {
    await emitTaskHubEvent({
      type: clientPlan.action === 'create' ? 'client_created' : 'client_updated',
      taskId: newInvoice.taskId || null,
      clientName: resolvedClient.name,
      summary:
        clientPlan.action === 'create'
          ? `Utworzono klienta „${resolvedClient.name}” na podstawie faktury ${newInvoice.invoiceNumber}`
          : `Zaktualizowano klienta „${resolvedClient.name}” na podstawie faktury ${newInvoice.invoiceNumber}`,
      meta: { clientId: resolvedClient.id, invoiceNumber: newInvoice.invoiceNumber, changedFields: clientPlan.changedFields },
    });
  }

  await emitTaskHubEvent({
    type: newInvoice.status === 'paid' ? 'invoice_paid' : 'invoice_upserted',
    taskId: newInvoice.taskId || null,
    projectTitle: newInvoice.taskId ? tasksById.get(newInvoice.taskId)?.title || null : null,
    clientName: newInvoice.clientName || null,
    summary: `Dodano fakturę ${newInvoice.invoiceNumber} (${newInvoice.grossAmountPln} ${newInvoice.currency}, termin płatności ${newInvoice.paymentDueDate})`,
    meta: { invoiceId: newId, invoiceNumber: newInvoice.invoiceNumber, clientId: resolvedClientId, status: newInvoice.status },
  });

  auditLog({
    event: 'mcp_write_action',
    tool: 'upsert_invoice',
    targetId: newId,
    invoiceNumber: newInvoice.invoiceNumber,
    clientId: resolvedClientId,
    clientMatchStatus: clientPlan.action,
    outcome: 'created',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    created: true,
    updated: false,
    duplicate: false,
    conflict: hasClientConflict,
    conflictingFields: hasClientConflict ? clientPlan.conflict.conflictingFields : [],
    taskSyncedPaid,
    taskLinkedClient,
    dryRun: false,
    ...buildClientResponseFields(savedInvoices, savedTasks, false),
    invoice: formatInvoiceOutput(newInvoice, tasksById, today.dateStr, nextClientsById),
  };
}

async function runUpdateInvoicePayment(args = {}, startedAt) {
  assertAllowedKeys(
    args,
    new Set(['invoiceId', 'invoiceNumber', 'status', 'paidAmountPln', 'paidAt', 'paymentSource', 'syncTaskPaid', 'dryRun']),
    'update_invoice_payment arguments'
  );
  if (!args.invoiceId && !args.invoiceNumber) {
    throw new McpValidationError('Provide either "invoiceId" or "invoiceNumber".');
  }
  if (!VALID_INVOICE_STATUSES.includes(args.status)) {
    throw new McpValidationError(`"status" must be one of: ${VALID_INVOICE_STATUSES.join(', ')}.`);
  }
  if (args.paymentSource !== undefined && !['infakt_api', 'manual'].includes(args.paymentSource)) {
    throw new McpValidationError('"paymentSource" must be "infakt_api" or "manual".');
  }
  if (args.paidAmountPln !== undefined && (typeof args.paidAmountPln !== 'number' || !Number.isFinite(args.paidAmountPln) || args.paidAmountPln < 0)) {
    throw new McpValidationError('"paidAmountPln" must be a finite number >= 0.');
  }
  for (const boolKey of ['syncTaskPaid', 'dryRun']) {
    if (args[boolKey] !== undefined && typeof args[boolKey] !== 'boolean') {
      throw new McpValidationError(`"${boolKey}" must be a boolean.`);
    }
  }

  const syncTaskPaid = args.syncTaskPaid !== false;
  const paymentSource = args.paymentSource || 'manual';
  const dryRun = Boolean(args.dryRun);
  const today = getWarsawToday();
  const nowIso = new Date().toISOString();

  const state = await fetchTaskHubState([INVOICES_KEY, 'tasks', CLIENTS_KEY]);
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY).filter(Boolean).map((i) => ({ ...i })) : [];
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks').filter(Boolean) : [];
  const clients = Array.isArray(state.get(CLIENTS_KEY)) ? state.get(CLIENTS_KEY).filter(Boolean) : [];
  const tasksById = new Map(tasks.map((t) => [t.id, t]));
  const clientsById = new Map(clients.map((c) => [c.id, c]));

  const idx = args.invoiceId
    ? invoices.findIndex((i) => i.id === String(args.invoiceId).trim())
    : invoices.findIndex((i) => normalizeInvoiceNumber(i.invoiceNumber) === normalizeInvoiceNumber(args.invoiceNumber));

  if (idx < 0) {
    throw new McpValidationError(`Invoice not found (${args.invoiceId || args.invoiceNumber}).`);
  }

  const prev = invoices[idx];
  const previousStatus = prev.status || 'issued';
  const previousPaidAmountPln = round2(prev.paidAmountPln || 0);
  const updated = { ...prev, status: args.status, paymentSyncSource: paymentSource, updatedAt: nowIso };
  if (args.status === 'paid') {
    updated.paidAmountPln = round2(args.paidAmountPln !== undefined ? args.paidAmountPln : updated.grossAmountPln);
    updated.paidAt = args.paidAt ? String(args.paidAt).trim() : updated.paidAt || nowIso;
  } else if (args.status === 'partially_paid') {
    if (args.paidAmountPln !== undefined) updated.paidAmountPln = round2(args.paidAmountPln);
    if (args.paidAt !== undefined) updated.paidAt = String(args.paidAt).trim();
  } else if (args.status === 'issued' || args.status === 'overdue' || args.status === 'cancelled') {
    if (args.paidAmountPln !== undefined) updated.paidAmountPln = round2(args.paidAmountPln);
    else if (args.status === 'issued') {
      updated.paidAmountPln = 0;
      updated.paidAt = null;
    }
  }

  const linkedTaskIdx = updated.taskId
    ? tasks.findIndex((t) => String(t.id) === String(updated.taskId))
    : -1;
  const linkedTaskBefore = linkedTaskIdx >= 0 ? tasks[linkedTaskIdx] : null;
  const linkedTaskAlreadyPaid = Boolean(
    linkedTaskBefore && (linkedTaskBefore.isPaid || linkedTaskBefore.status === 'paid')
  );
  const willSyncTaskPaid = Boolean(
    syncTaskPaid && updated.status === 'paid' && linkedTaskIdx >= 0 && !linkedTaskAlreadyPaid
  );
  const linkedClient = updated.clientId ? clientsById.get(updated.clientId) || null : null;
  const projectedInvoices = invoices.slice();
  projectedInvoices[idx] = updated;

  const formatSyncedTask = (t) =>
    t
      ? {
          id: t.id,
          title: t.title,
          status: t.status,
          isPaid: Boolean(t.isPaid || t.status === 'paid'),
          paidAt: t.paidAt || null,
        }
      : null;

  if (dryRun) {
    const projectedTask = willSyncTaskPaid
      ? { ...linkedTaskBefore, isPaid: true, paidAt: updated.paidAt || nowIso }
      : linkedTaskBefore;
    auditLog({
      event: 'mcp_write_action',
      tool: 'update_invoice_payment',
      targetId: updated.id,
      invoiceNumber: updated.invoiceNumber,
      status: updated.status,
      paymentSource,
      outcome: 'dry_run',
      dryRun: true,
      durationMs: Date.now() - startedAt,
    });
    return {
      updated: false,
      wouldUpdate: true,
      previousStatus,
      newStatus: updated.status,
      previousPaidAmountPln,
      newPaidAmountPln: round2(updated.paidAmountPln || 0),
      paymentSource,
      wouldSyncTaskPaid: willSyncTaskPaid,
      syncedTask: formatSyncedTask(projectedTask),
      dryRun: true,
      clientStats: linkedClient ? computeClientStats(linkedClient, projectedInvoices, tasks, today.dateStr) : null,
      invoice: formatInvoiceOutput(updated, tasksById, today.dateStr, clientsById),
    };
  }

  invoices[idx] = updated;
  const upserts = [{ key: INVOICES_KEY, data: invoices, updated_at: nowIso }];
  let nextTasks = tasks;
  let updatedLinkedTask = linkedTaskBefore;
  if (willSyncTaskPaid) {
    nextTasks = tasks.slice();
    // Strictly set isPaid = true WITHOUT modifying task.status
    updatedLinkedTask = {
      ...tasks[linkedTaskIdx],
      isPaid: true,
      paidAt: updated.paidAt || nowIso,
    };
    nextTasks[linkedTaskIdx] = updatedLinkedTask;
    upserts.push({ key: 'tasks', data: nextTasks, updated_at: nowIso });
  }

  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(upserts, { onConflict: 'key' });
  if (saveErr) throw new Error(`Failed to update invoice payment: ${saveErr.message}`);

  if (updated.status === 'paid') {
    await emitTaskHubEvent({
      type: 'invoice_paid',
      taskId: updated.taskId || null,
      projectTitle: updated.taskId ? tasksById.get(updated.taskId)?.title || null : null,
      clientName: updated.clientName || null,
      summary: `Faktura ${updated.invoiceNumber} oznaczona jako opłacona (${updated.paidAmountPln} ${updated.currency})`,
      meta: { invoiceId: updated.id, invoiceNumber: updated.invoiceNumber, clientId: updated.clientId || null, paymentSource, taskSyncedPaid: willSyncTaskPaid },
    });
  }

  auditLog({
    event: 'mcp_write_action',
    tool: 'update_invoice_payment',
    targetId: updated.id,
    invoiceNumber: updated.invoiceNumber,
    status: updated.status,
    paymentSource,
    taskSyncedPaid: willSyncTaskPaid,
    outcome: 'updated',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    updated: true,
    previousStatus,
    newStatus: updated.status,
    previousPaidAmountPln,
    newPaidAmountPln: round2(updated.paidAmountPln || 0),
    paymentSource,
    taskSyncedPaid: willSyncTaskPaid,
    syncedTask: formatSyncedTask(updatedLinkedTask),
    dryRun: false,
    clientStats: linkedClient ? computeClientStats(linkedClient, invoices, nextTasks, today.dateStr) : null,
    invoice: formatInvoiceOutput(updated, tasksById, today.dateStr, clientsById),
  };
}

async function runDeleteInvoice(args = {}, startedAt) {
  assertAllowedKeys(args, new Set(['invoiceId', 'invoiceNumber', 'confirm', 'dryRun']), 'delete_invoice arguments');
  if (!args.invoiceId && !args.invoiceNumber) {
    throw new McpValidationError('Provide either "invoiceId" or "invoiceNumber".');
  }
  if (typeof args.confirm !== 'boolean') {
    throw new McpValidationError('"confirm" must be a boolean.');
  }
  const dryRun = Boolean(args.dryRun);
  if (!dryRun && args.confirm !== true) {
    throw new McpValidationError('Deletion refused: pass confirm: true to permanently delete an invoice.');
  }

  const today = getWarsawToday();
  const state = await fetchTaskHubState([INVOICES_KEY, 'tasks', CLIENTS_KEY]);
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY).filter(Boolean) : [];
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks').filter(Boolean) : [];
  const clients = Array.isArray(state.get(CLIENTS_KEY)) ? state.get(CLIENTS_KEY).filter(Boolean) : [];
  const tasksById = new Map(tasks.map((t) => [t.id, t]));
  const clientsById = new Map(clients.map((c) => [c.id, c]));

  const target = args.invoiceId
    ? invoices.find((i) => i.id === String(args.invoiceId).trim())
    : invoices.find((i) => normalizeInvoiceNumber(i.invoiceNumber) === normalizeInvoiceNumber(args.invoiceNumber));

  if (!target) {
    throw new McpValidationError(`Invoice not found (${args.invoiceId || args.invoiceNumber}).`);
  }

  const nextInvoices = invoices.filter((i) => i.id !== target.id);
  const linkedClient = target.clientId ? clientsById.get(target.clientId) || null : null;

  if (dryRun) {
    return {
      deleted: false,
      wouldDelete: true,
      dryRun: true,
      clientPreserved: Boolean(linkedClient),
      projectedClientStats: linkedClient ? computeClientStats(linkedClient, nextInvoices, tasks, today.dateStr) : null,
      invoice: formatInvoiceOutput(target, tasksById, today.dateStr, clientsById),
    };
  }

  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(
    { key: INVOICES_KEY, data: nextInvoices, updated_at: new Date().toISOString() },
    { onConflict: 'key' }
  );
  if (saveErr) throw new Error(`Failed to delete invoice: ${saveErr.message}`);

  const lockKeysToDelete = [getDbInvoiceNumKey(normalizeInvoiceNumber(target.invoiceNumber))];
  if (target.sourceExternalId) lockKeysToDelete.push(getDbInvoiceExtKey(target.sourceExternalId));
  if (target.sourceMessageId) lockKeysToDelete.push(getDbInvoiceMsgKey(target.sourceMessageId));
  await supabase.from('taskhub_state').delete().in('key', lockKeysToDelete);

  auditLog({
    event: 'mcp_write_action',
    tool: 'delete_invoice',
    targetId: target.id,
    invoiceNumber: target.invoiceNumber,
    clientId: target.clientId || null,
    outcome: 'deleted',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  // Note: deleting an invoice NEVER deletes the client record; stats are recalculated dynamically.
  return {
    deleted: true,
    dryRun: false,
    clientPreserved: Boolean(linkedClient),
    updatedClientStats: linkedClient ? computeClientStats(linkedClient, nextInvoices, tasks, today.dateStr) : null,
    deletedInvoice: formatInvoiceOutput(target, tasksById, today.dateStr, clientsById),
  };
}

// --- Stage 6 Tools: Clients CRM Database (Read, Upsert, Update, Merge, Safe Delete) ---

function formatClientWithStats(client, invoices, tasks, todayDateStr) {
  return {
    id: client.id,
    name: client.name,
    taxId: client.taxId || null,
    email: client.email || null,
    phone: client.phone || null,
    address: client.address || null,
    notes: client.notes || null,
    source: client.source || 'infakt_invoice',
    isArchived: Boolean(client.isArchived),
    archivedAt: client.archivedAt || null,
    mergedFromIds: Array.isArray(client.mergedFromIds) ? client.mergedFromIds : [],
    createdAt: client.createdAt || null,
    updatedAt: client.updatedAt || null,
    stats: computeClientStats(client, invoices, tasks, todayDateStr),
  };
}

async function runListClients(args = {}, requestCtx = {}) {
  assertAllowedKeys(
    args,
    new Set(['query', 'includeArchived', 'onlyWithReceivables', 'sortBy', 'sortOrder', 'offset', 'limit']),
    'list_clients arguments'
  );
  const sortBy = args.sortBy || 'lastInvoiceDate';
  const validSorts = ['name', 'lastInvoiceDate', 'totalGrossPln', 'unpaidTotalPln', 'overdueTotalPln', 'invoicesCount', 'updatedAt'];
  if (!validSorts.includes(sortBy)) {
    throw new McpValidationError(`"sortBy" must be one of: ${validSorts.join(', ')}.`);
  }
  const sortOrder = args.sortOrder || (sortBy === 'name' ? 'asc' : 'desc');
  if (!['asc', 'desc'].includes(sortOrder)) {
    throw new McpValidationError('"sortOrder" must be "asc" or "desc".');
  }
  const offset = Number.isInteger(args.offset) && args.offset >= 0 ? args.offset : 0;
  const limit = Number.isInteger(args.limit) ? Math.min(50, Math.max(1, args.limit)) : 25;

  // Anti-mass-export protection + PII-free read audit
  const actorKey = `${requestCtx.scope || 'read'}:${requestCtx.ipHash || 'unknown'}`;
  const guard = checkAndRecordClientsRead(actorKey, limit);
  if (!guard.allowed) {
    const err = new Error('Client directory export rate limit exceeded. Narrow your query or retry in 60 seconds.');
    err.httpStatus = 429;
    auditLog({
      event: 'mcp_clients_bulk_read_blocked',
      scope: requestCtx.scope || 'read',
      ipHash: requestCtx.ipHash || 'unknown',
      recordsLast5Min: guard.recordsLast5Min,
      callsLastMin: guard.callsLastMin,
      status: 429,
    });
    const lastAlert = lastExportAlertAt.get(actorKey) || 0;
    if (Date.now() - lastAlert > 10 * 60_000) {
      lastExportAlertAt.set(actorKey, Date.now());
      await emitTaskHubEvent({
        type: 'security_alert',
        summary: `Zablokowano nietypowo częsty odczyt bazy klientów przez MCP (${guard.recordsLast5Min} rekordów / 5 min)`,
        meta: { event: 'clients_bulk_read_blocked', scope: requestCtx.scope || 'read', recordsLast5Min: guard.recordsLast5Min },
      });
    }
    throw err;
  }

  const includeArchived = Boolean(args.includeArchived);
  const onlyWithReceivables = Boolean(args.onlyWithReceivables);
  const today = getWarsawToday();

  const state = await fetchTaskHubState([CLIENTS_KEY, INVOICES_KEY, 'tasks']);
  const clients = Array.isArray(state.get(CLIENTS_KEY)) ? state.get(CLIENTS_KEY).filter(Boolean) : [];
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY).filter(Boolean) : [];
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks').filter(Boolean) : [];

  let enriched = clients.map((c) => formatClientWithStats(c, invoices, tasks, today.dateStr));
  if (!includeArchived) {
    enriched = enriched.filter((c) => !c.isArchived);
  }
  if (onlyWithReceivables) {
    enriched = enriched.filter((c) => c.stats.unpaidTotalPln > 0);
  }
  const hasQuery = Boolean(args.query && String(args.query).trim());
  if (hasQuery) {
    const q = String(args.query).trim().toLocaleLowerCase('pl-PL');
    const qTax = normalizeTaxId(args.query);
    enriched = enriched.filter((c) => {
      const nameHit = String(c.name || '').toLocaleLowerCase('pl-PL').includes(q);
      const emailHit = String(c.email || '').toLowerCase().includes(q);
      const taxHit = qTax ? normalizeTaxId(c.taxId || '').includes(qTax) : String(c.taxId || '').toLowerCase().includes(q);
      return nameHit || emailHit || taxHit;
    });
  }

  const dir = sortOrder === 'asc' ? 1 : -1;
  enriched.sort((a, b) => {
    if (sortBy === 'name') return a.name.localeCompare(b.name, 'pl') * dir;
    if (sortBy === 'lastInvoiceDate') {
      return String(a.stats.lastInvoiceDate || '').localeCompare(String(b.stats.lastInvoiceDate || '')) * dir;
    }
    if (sortBy === 'updatedAt') {
      return String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')) * dir;
    }
    return ((a.stats[sortBy] || 0) - (b.stats[sortBy] || 0)) * dir;
  });

  const page = enriched.slice(offset, offset + limit);
  const hasMore = offset + page.length < enriched.length;
  guard.commit(page.length);

  // PII-free audit log of every client directory read
  auditLog({
    event: 'mcp_clients_read',
    scope: requestCtx.scope || 'read',
    ipHash: requestCtx.ipHash || 'unknown',
    offset,
    limit,
    returnedCount: page.length,
    hasQuery,
  });

  if (guard.shouldAlert) {
    const lastAlert = lastExportAlertAt.get(actorKey) || 0;
    if (Date.now() - lastAlert > 10 * 60_000) {
      lastExportAlertAt.set(actorKey, Date.now());
      await emitTaskHubEvent({
        type: 'security_alert',
        summary: `Alert bezpieczeństwa: wzmożony odczyt listy klientów przez MCP (${guard.recordsLast5Min + page.length} rekordów / 5 min)`,
        meta: { event: 'clients_bulk_read_alert', scope: requestCtx.scope || 'read', recordsLast5Min: guard.recordsLast5Min + page.length },
      });
    }
  }

  return {
    today: today.dateStr,
    currency: 'PLN',
    totalClients: clients.length,
    totalMatched: enriched.length,
    offset,
    limit,
    returnedCount: page.length,
    hasMore,
    nextOffset: hasMore ? offset + page.length : null,
    totals: {
      totalGrossPln: round2(enriched.reduce((s, c) => s + c.stats.totalGrossPln, 0)),
      unpaidTotalPln: round2(enriched.reduce((s, c) => s + c.stats.unpaidTotalPln, 0)),
      overdueTotalPln: round2(enriched.reduce((s, c) => s + c.stats.overdueTotalPln, 0)),
      clientsWithReceivablesCount: enriched.filter((c) => c.stats.unpaidTotalPln > 0).length,
    },
    clients: page,
  };
}

async function runGetClient(args = {}) {
  assertAllowedKeys(args, new Set(['clientId', 'taxId', 'email', 'name']), 'get_client arguments');
  if (!args.clientId && !args.taxId && !args.email && !args.name) {
    throw new McpValidationError('Provide at least one of: "clientId", "taxId", "email", or "name".');
  }
  const today = getWarsawToday();
  const state = await fetchTaskHubState([
    CLIENTS_KEY,
    INVOICES_KEY,
    'tasks',
    CLIENT_REVIEWS_INDEX_KEY,
    CLIENT_UPLOADS_INDEX_KEY,
  ]);
  const clients = Array.isArray(state.get(CLIENTS_KEY)) ? state.get(CLIENTS_KEY).filter(Boolean) : [];
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY).filter(Boolean) : [];
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks').filter(Boolean) : [];
  const reviewsIndex = Array.isArray(state.get(CLIENT_REVIEWS_INDEX_KEY)) ? state.get(CLIENT_REVIEWS_INDEX_KEY) : [];
  const uploadsIndex = Array.isArray(state.get(CLIENT_UPLOADS_INDEX_KEY)) ? state.get(CLIENT_UPLOADS_INDEX_KEY) : [];

  const match = matchClientRecord(clients, args);
  if (match.status === 'conflict') {
    return {
      found: false,
      conflict: true,
      clientConflict: match.conflict,
      client: null,
      invoices: [],
      tasks: [],
    };
  }
  if (match.status === 'not_found' || !match.client) {
    return {
      found: false,
      conflict: false,
      client: null,
      invoices: [],
      tasks: [],
    };
  }

  const client = match.client;
  const tasksById = new Map(tasks.map((t) => [t.id, t]));
  const clientsById = new Map(clients.map((c) => [c.id, c]));

  const clientInvoices = invoices
    .filter((inv) => inv.clientId === client.id)
    .sort((a, b) => String(b.issueDate || b.createdAt || '').localeCompare(String(a.issueDate || a.createdAt || '')))
    .map((inv) => formatInvoiceOutput(inv, tasksById, today.dateStr, clientsById));

  const clientTasks = tasks
    .filter((t) => t.category !== 'personal' && t.clientId === client.id)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .map((t) => formatFullTaskOutput(t, reviewsIndex, uploadsIndex, invoices));

  return {
    found: true,
    conflict: false,
    matchedBy: match.matchedBy,
    client: formatClientWithStats(client, invoices, tasks, today.dateStr),
    invoices: clientInvoices,
    tasks: clientTasks,
  };
}

async function runUpsertClient(args = {}, startedAt) {
  assertAllowedKeys(
    args,
    new Set(['clientId', 'name', 'taxId', 'email', 'phone', 'address', 'notes', 'source', 'dryRun']),
    'upsert_client arguments'
  );
  const errors = [];
  if (typeof args.name !== 'string' || !args.name.trim() || args.name.trim().length > 200) {
    errors.push('"name" is required (1-200 chars).');
  }
  if (args.email !== undefined && (typeof args.email !== 'string' || !EMAIL_RE.test(args.email.trim()))) {
    errors.push('"email" must be a valid email address.');
  }
  if (args.taxId !== undefined && (typeof args.taxId !== 'string' || args.taxId.length > 40)) {
    errors.push('"taxId" must be a string up to 40 chars.');
  }
  if (args.phone !== undefined && (typeof args.phone !== 'string' || args.phone.length > 50)) {
    errors.push('"phone" must be a string up to 50 chars.');
  }
  if (args.address !== undefined && (typeof args.address !== 'string' || args.address.length > 500)) {
    errors.push('"address" must be a string up to 500 chars.');
  }
  if (args.notes !== undefined && (typeof args.notes !== 'string' || args.notes.length > 5000)) {
    errors.push('"notes" must be a string up to 5000 chars.');
  }
  if (args.source !== undefined && !VALID_CLIENT_SOURCES.includes(args.source)) {
    errors.push(`"source" must be one of: ${VALID_CLIENT_SOURCES.join(', ')}.`);
  }
  if (args.dryRun !== undefined && typeof args.dryRun !== 'boolean') {
    errors.push('"dryRun" must be a boolean.');
  }
  if (errors.length > 0) {
    throw new McpValidationError(`Invalid upsert_client arguments: ${errors.join(' ')}`, errors);
  }

  const today = getWarsawToday();
  const nowIso = new Date().toISOString();
  const dryRun = Boolean(args.dryRun);

  const state = await fetchTaskHubState([CLIENTS_KEY, INVOICES_KEY, 'tasks']);
  const clients = Array.isArray(state.get(CLIENTS_KEY)) ? state.get(CLIENTS_KEY).filter(Boolean) : [];
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY).filter(Boolean) : [];
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks').filter(Boolean) : [];

  const plan = planClientUpsert(
    clients,
    {
      clientId: args.clientId,
      name: args.name,
      taxId: args.taxId,
      email: args.email,
      phone: args.phone,
      address: args.address,
      notes: args.notes,
      source: args.source || 'manual',
      overwriteExisting: true,
    },
    nowIso
  );

  if (plan.action === 'conflict') {
    auditLog({
      event: 'mcp_write_action',
      tool: 'upsert_client',
      outcome: 'conflict',
      reason: plan.conflict?.reason,
      dryRun,
      durationMs: Date.now() - startedAt,
    });
    return {
      created: false,
      updated: false,
      conflict: true,
      conflictingFields: plan.conflict.conflictingFields,
      clientConflict: plan.conflict,
      dryRun,
      client: null,
    };
  }

  if (plan.action === 'no_change') {
    return {
      created: false,
      updated: false,
      duplicate: true,
      conflict: false,
      matchedBy: plan.matchedBy,
      dryRun,
      client: formatClientWithStats(plan.client, invoices, tasks, today.dateStr),
    };
  }

  if (dryRun) {
    return {
      created: false,
      updated: false,
      wouldCreate: plan.action === 'create',
      wouldUpdate: plan.action === 'update',
      conflict: false,
      matchedBy: plan.matchedBy,
      changedFields: plan.changedFields,
      dryRun: true,
      client: {
        ...formatClientWithStats(plan.client, invoices, tasks, today.dateStr),
        ...(plan.action === 'create' ? { id: null } : {}),
      },
    };
  }

  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(
    { key: CLIENTS_KEY, data: plan.nextClients, updated_at: nowIso },
    { onConflict: 'key' }
  );
  if (saveErr) throw new Error(`Failed to save client: ${saveErr.message}`);

  await emitTaskHubEvent({
    type: plan.action === 'create' ? 'client_created' : 'client_updated',
    clientName: plan.client.name,
    summary:
      plan.action === 'create'
        ? `Dodano klienta „${plan.client.name}”`
        : `Zaktualizowano klienta „${plan.client.name}”`,
    meta: { clientId: plan.client.id, changedFields: plan.changedFields },
  });

  auditLog({
    event: 'mcp_write_action',
    tool: 'upsert_client',
    targetId: plan.client.id,
    changedFields: plan.changedFields,
    outcome: plan.action === 'create' ? 'created' : 'updated',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    created: plan.action === 'create',
    updated: plan.action === 'update',
    conflict: false,
    matchedBy: plan.matchedBy,
    changedFields: plan.changedFields,
    dryRun: false,
    client: formatClientWithStats(plan.client, invoices, tasks, today.dateStr),
  };
}

async function runUpdateClient(args = {}, startedAt) {
  assertAllowedKeys(
    args,
    new Set(['clientId', 'name', 'taxId', 'email', 'phone', 'address', 'notes', 'appendNote', 'isArchived', 'dryRun']),
    'update_client arguments'
  );
  if (typeof args.clientId !== 'string' || !args.clientId.trim()) {
    throw new McpValidationError('"clientId" is required.');
  }
  if (args.name !== undefined && (typeof args.name !== 'string' || !args.name.trim() || args.name.trim().length > 200)) {
    throw new McpValidationError('"name" must be 1-200 chars.');
  }
  if (args.email !== undefined && args.email !== null && (typeof args.email !== 'string' || !EMAIL_RE.test(args.email.trim()))) {
    throw new McpValidationError('"email" must be a valid email address or null.');
  }
  if (args.isArchived !== undefined && typeof args.isArchived !== 'boolean') {
    throw new McpValidationError('"isArchived" must be a boolean.');
  }
  if (args.dryRun !== undefined && typeof args.dryRun !== 'boolean') {
    throw new McpValidationError('"dryRun" must be a boolean.');
  }

  const today = getWarsawToday();
  const nowIso = new Date().toISOString();
  const dryRun = Boolean(args.dryRun);
  const cid = args.clientId.trim();

  const state = await fetchTaskHubState([CLIENTS_KEY, INVOICES_KEY, 'tasks']);
  const clients = Array.isArray(state.get(CLIENTS_KEY)) ? state.get(CLIENTS_KEY).filter(Boolean).map((c) => ({ ...c })) : [];
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY).filter(Boolean) : [];
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks').filter(Boolean) : [];

  const idx = clients.findIndex((c) => c.id === cid);
  if (idx < 0) throw new McpValidationError(`Client with id "${cid}" not found.`);

  // Guard against introducing NIP/email collision with another existing client
  const others = clients.filter((c) => c.id !== cid);
  if (args.taxId) {
    const nt = normalizeTaxId(args.taxId);
    const conflictTax = nt ? others.find((c) => normalizeTaxId(c.taxId) === nt) : null;
    if (conflictTax) {
      return {
        updated: false,
        conflict: true,
        conflictingFields: ['taxId'],
        clientConflict: {
          reason: 'duplicate_tax_id',
          conflictingFields: ['taxId'],
          conflictingClients: [summarizeClientBrief(conflictTax)],
          message: `NIP "${args.taxId}" already belongs to client "${conflictTax.name}" (${conflictTax.id}). Use merge_clients if they are duplicates.`,
        },
        dryRun,
        client: formatClientWithStats(clients[idx], invoices, tasks, today.dateStr),
      };
    }
  }
  if (args.email) {
    const ne = normalizeEmail(args.email);
    const conflictMail = ne ? others.find((c) => normalizeEmail(c.email) === ne) : null;
    if (conflictMail) {
      return {
        updated: false,
        conflict: true,
        conflictingFields: ['email'],
        clientConflict: {
          reason: 'duplicate_email',
          conflictingFields: ['email'],
          conflictingClients: [summarizeClientBrief(conflictMail)],
          message: `Email "${args.email}" already belongs to client "${conflictMail.name}" (${conflictMail.id}). Use merge_clients if they are duplicates.`,
        },
        dryRun,
        client: formatClientWithStats(clients[idx], invoices, tasks, today.dateStr),
      };
    }
  }

  const updated = { ...clients[idx] };
  const changedFields = [];
  const mark = (f) => {
    if (!changedFields.includes(f)) changedFields.push(f);
  };

  if (args.name !== undefined && args.name.trim() !== updated.name) {
    updated.name = args.name.trim();
    mark('name');
  }
  for (const field of ['taxId', 'phone', 'address', 'notes']) {
    if (args[field] !== undefined) {
      const nextVal = args[field] === null || !String(args[field]).trim() ? null : String(args[field]).trim();
      if (nextVal !== (updated[field] || null)) {
        updated[field] = nextVal;
        mark(field);
      }
    }
  }
  if (args.email !== undefined) {
    const nextEmail = args.email === null ? null : args.email.trim().toLowerCase();
    if (nextEmail !== (updated.email || null)) {
      updated.email = nextEmail;
      mark('email');
    }
  }
  if (args.appendNote !== undefined && typeof args.appendNote === 'string' && args.appendNote.trim()) {
    updated.notes = updated.notes ? `${updated.notes}\n${args.appendNote.trim()}` : args.appendNote.trim();
    mark('notes');
  }
  if (args.isArchived !== undefined && Boolean(args.isArchived) !== Boolean(updated.isArchived)) {
    updated.isArchived = args.isArchived;
    updated.archivedAt = args.isArchived ? nowIso : null;
    mark('isArchived');
  }

  if (changedFields.length === 0) {
    return {
      updated: false,
      conflict: false,
      changedFields: [],
      dryRun,
      client: formatClientWithStats(updated, invoices, tasks, today.dateStr),
    };
  }

  updated.updatedAt = nowIso;
  if (dryRun) {
    return {
      updated: false,
      wouldUpdate: true,
      conflict: false,
      changedFields,
      dryRun: true,
      client: formatClientWithStats(updated, invoices, tasks, today.dateStr),
    };
  }

  clients[idx] = updated;
  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(
    { key: CLIENTS_KEY, data: clients, updated_at: nowIso },
    { onConflict: 'key' }
  );
  if (saveErr) throw new Error(`Failed to update client: ${saveErr.message}`);

  await emitTaskHubEvent({
    type: 'client_updated',
    clientName: updated.name,
    summary: `Zaktualizowano dane klienta „${updated.name}”`,
    meta: { clientId: updated.id, changedFields },
  });

  auditLog({
    event: 'mcp_write_action',
    tool: 'update_client',
    targetId: updated.id,
    changedFields,
    outcome: 'updated',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    updated: true,
    conflict: false,
    changedFields,
    dryRun: false,
    client: formatClientWithStats(updated, invoices, tasks, today.dateStr),
  };
}

async function runMergeClients(args = {}, startedAt) {
  assertAllowedKeys(args, new Set(['sourceClientId', 'targetClientId', 'confirm', 'dryRun']), 'merge_clients arguments');
  if (typeof args.sourceClientId !== 'string' || !args.sourceClientId.trim()) {
    throw new McpValidationError('"sourceClientId" is required.');
  }
  if (typeof args.targetClientId !== 'string' || !args.targetClientId.trim()) {
    throw new McpValidationError('"targetClientId" is required.');
  }
  if (typeof args.confirm !== 'boolean') {
    throw new McpValidationError('"confirm" must be a boolean.');
  }
  const dryRun = Boolean(args.dryRun);
  if (!dryRun && args.confirm !== true) {
    throw new McpValidationError('Merge refused: pass confirm: true after user confirmation.');
  }

  const today = getWarsawToday();
  const nowIso = new Date().toISOString();
  const state = await fetchTaskHubState([CLIENTS_KEY, INVOICES_KEY, 'tasks']);
  const clients = Array.isArray(state.get(CLIENTS_KEY)) ? state.get(CLIENTS_KEY).filter(Boolean) : [];
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY).filter(Boolean) : [];
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks').filter(Boolean) : [];

  let merged;
  try {
    merged = mergeClientRecords(
      clients,
      invoices,
      tasks,
      args.sourceClientId.trim(),
      args.targetClientId.trim(),
      nowIso
    );
  } catch (err) {
    throw new McpValidationError(err?.message || 'Merge validation failed.');
  }

  if (dryRun) {
    return {
      merged: false,
      wouldMerge: true,
      dryRun: true,
      movedInvoicesCount: merged.movedInvoicesCount,
      movedTasksCount: merged.movedTasksCount,
      removedSourceClient: summarizeClientBrief(merged.removedSourceClient),
      targetClient: formatClientWithStats(merged.targetClient, merged.nextInvoices, merged.nextTasks, today.dateStr),
    };
  }

  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(
    [
      { key: CLIENTS_KEY, data: merged.nextClients, updated_at: nowIso },
      { key: INVOICES_KEY, data: merged.nextInvoices, updated_at: nowIso },
      { key: 'tasks', data: merged.nextTasks, updated_at: nowIso },
    ],
    { onConflict: 'key' }
  );
  if (saveErr) throw new Error(`Failed to merge clients: ${saveErr.message}`);

  await emitTaskHubEvent({
    type: 'client_merged',
    clientName: merged.targetClient.name,
    summary: `Połączono duplikat „${merged.removedSourceClient.name}” → „${merged.targetClient.name}” (przeniesiono ${merged.movedInvoicesCount} faktur, ${merged.movedTasksCount} zadań)`,
    meta: {
      sourceClientId: merged.removedSourceClient.id,
      targetClientId: merged.targetClient.id,
      movedInvoicesCount: merged.movedInvoicesCount,
      movedTasksCount: merged.movedTasksCount,
    },
  });

  auditLog({
    event: 'mcp_write_action',
    tool: 'merge_clients',
    sourceClientId: merged.removedSourceClient.id,
    targetId: merged.targetClient.id,
    movedInvoicesCount: merged.movedInvoicesCount,
    movedTasksCount: merged.movedTasksCount,
    outcome: 'merged',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    merged: true,
    dryRun: false,
    movedInvoicesCount: merged.movedInvoicesCount,
    movedTasksCount: merged.movedTasksCount,
    removedSourceClient: summarizeClientBrief(merged.removedSourceClient),
    targetClient: formatClientWithStats(merged.targetClient, merged.nextInvoices, merged.nextTasks, today.dateStr),
  };
}

async function runDeleteClient(args = {}, startedAt) {
  assertAllowedKeys(args, new Set(['clientId', 'confirm', 'dryRun']), 'delete_client arguments');
  if (typeof args.clientId !== 'string' || !args.clientId.trim()) {
    throw new McpValidationError('"clientId" is required.');
  }
  if (typeof args.confirm !== 'boolean') {
    throw new McpValidationError('"confirm" must be a boolean.');
  }
  const dryRun = Boolean(args.dryRun);
  if (!dryRun && args.confirm !== true) {
    throw new McpValidationError('Deletion refused: pass confirm: true to delete a client.');
  }

  const cid = args.clientId.trim();
  const state = await fetchTaskHubState([CLIENTS_KEY, INVOICES_KEY, 'tasks']);
  const clients = Array.isArray(state.get(CLIENTS_KEY)) ? state.get(CLIENTS_KEY).filter(Boolean) : [];
  const invoices = Array.isArray(state.get(INVOICES_KEY)) ? state.get(INVOICES_KEY).filter(Boolean) : [];
  const tasks = Array.isArray(state.get('tasks')) ? state.get('tasks').filter(Boolean) : [];

  const target = clients.find((c) => c.id === cid);
  if (!target) throw new McpValidationError(`Client with id "${cid}" not found.`);

  const linkedInvoicesCount = invoices.filter((i) => i.clientId === cid).length;
  const linkedTasksCount = tasks.filter((t) => t.clientId === cid).length;

  if (linkedInvoicesCount > 0 || linkedTasksCount > 0) {
    return {
      deleted: false,
      blockedByHistory: true,
      linkedInvoicesCount,
      linkedTasksCount,
      recommendation: 'Archive this client instead using update_client({ clientId, isArchived: true }) to preserve invoice and task history.',
      dryRun,
      client: summarizeClientBrief(target),
    };
  }

  if (dryRun) {
    return {
      deleted: false,
      wouldDelete: true,
      dryRun: true,
      client: summarizeClientBrief(target),
    };
  }

  const nextClients = clients.filter((c) => c.id !== cid);
  const supabase = getSupabaseClient();
  const { error: saveErr } = await supabase.from('taskhub_state').upsert(
    { key: CLIENTS_KEY, data: nextClients, updated_at: new Date().toISOString() },
    { onConflict: 'key' }
  );
  if (saveErr) throw new Error(`Failed to delete client: ${saveErr.message}`);

  auditLog({
    event: 'mcp_write_action',
    tool: 'delete_client',
    targetId: cid,
    outcome: 'deleted',
    dryRun: false,
    durationMs: Date.now() - startedAt,
  });

  return {
    deleted: true,
    dryRun: false,
    deletedClient: summarizeClientBrief(target),
  };
}

async function executeTool(name, args, startedAt, requestCtx = {}) {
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
    case 'list_notes':
      return runListNotes(args);
    case 'get_client_review':
      return runGetClientReview(args);
    case 'list_events':
      return runListEvents(args);
    case 'list_invoices':
      return runListInvoices(args);
    case 'list_clients':
      return runListClients(args, requestCtx);
    case 'get_client':
      return runGetClient(args);
    case 'create_task_from_email':
      return runCreateTaskFromEmail(args, startedAt);
    case 'create_task':
      return runCreateTask(args, startedAt);
    case 'update_task':
      return runUpdateTask(args, startedAt);
    case 'delete_task':
      return runDeleteTask(args, startedAt);
    case 'update_monthly_bill':
      return runUpdateMonthlyBill(args, startedAt);
    case 'add_mortgage_payment':
      return runAddMortgagePayment(args, startedAt);
    case 'update_mortgage_payment':
      return runUpdateMortgagePayment(args, startedAt);
    case 'delete_mortgage_payment':
      return runDeleteMortgagePayment(args, startedAt);
    case 'manage_note':
      return runManageNote(args, startedAt);
    case 'update_goal_2027':
      return runUpdateGoal2027(args, startedAt);
    case 'ensure_task_drive_folder':
      return runEnsureTaskDriveFolder(args, startedAt);
    case 'create_or_refresh_client_review':
      return runCreateOrRefreshClientReview(args, startedAt);
    case 'send_task_email':
      return runSendTaskEmail(args, startedAt);
    case 'upsert_invoice':
      return runUpsertInvoice(args, startedAt);
    case 'update_invoice_payment':
      return runUpdateInvoicePayment(args, startedAt);
    case 'delete_invoice':
      return runDeleteInvoice(args, startedAt);
    case 'upsert_client':
      return runUpsertClient(args, startedAt);
    case 'update_client':
      return runUpdateClient(args, startedAt);
    case 'merge_clients':
      return runMergeClients(args, startedAt);
    case 'delete_client':
      return runDeleteClient(args, startedAt);
    default:
      return null;
  }
}

async function handleJsonRpcMessage(msg, auth, requestCtx = {}) {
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
            'TaskHub MCP server v6.5.0. Provides 11 read-only tools (MCP_API_KEY / MCP_API_KEY_NEXT) including full 2027 goals and payment history with IDs in get_mortgage_and_goals_summary, paginated list_clients (max 50/page with export rate guard), get_client, list_invoices, get_client_review, and list_events, plus 20 write tools strictly requiring separate MCP_WRITE_API_KEY / MCP_WRITE_API_KEY_NEXT (including ensure_task_drive_folder, update_mortgage_payment, and confirm-gated delete_mortgage_payment). Supports source="infakt_api" + sourceExternalId with default non-overwrite protection for manual TaskHub edits and confirmation-gated payment status updates. Never modifies app code, auth, or credentials. Does not connect to any bank account.',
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
      const result = await executeTool(toolName, toolArgs, startedAt, {
        scope: auth?.scope || 'read',
        ipHash: requestCtx.ipHash || 'unknown',
      });
      if (!WRITE_TOOLS.has(toolName) && toolName !== 'list_clients') {
        auditLog({ event: 'mcp_tool_call', tool: toolName, scope: auth?.scope || 'read', status: 'ok', durationMs: Date.now() - startedAt });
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
      if (err?.httpStatus === 429) {
        return {
          httpStatus: 429,
          payload: {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32029,
              message: sanitizeErrorMessage(err.message),
            },
          },
        };
      }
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
              message: sanitizeErrorMessage(err.message),
              data: { validationErrors: err.details },
            },
          },
        };
      }

      const errMessage = sanitizeErrorMessage(err?.message || 'Tool execution failed');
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
  applySecurityHeaders(req, res, {
    allowBrowserCors: false,
    methods: 'POST, OPTIONS',
    headers: 'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version',
    exposeHeaders: 'Mcp-Protocol-Version, X-RateLimit-Limit, X-RateLimit-Remaining',
  });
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
  const ipHash = hashForAudit(clientIp);
  const rate = checkRateLimit(clientIp);
  res.setHeader('X-RateLimit-Limit', String(rate.limit));
  res.setHeader('X-RateLimit-Remaining', String(rate.remaining));

  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    auditLog({ event: 'mcp_rate_limited', ipHash, status: 429 });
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
    auditLog({ event: 'mcp_auth_failed', ipHash, status: auth.status });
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

  const requestCtx = { ipHash };

  try {
    if (Array.isArray(body)) {
      if (body.length === 0 || body.length > 20) {
        return res.status(400).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Batch size must be between 1 and 20 requests' },
        });
      }
      const handled = (await Promise.all(body.map((item) => handleJsonRpcMessage(item, auth, requestCtx)))).filter(Boolean);
      if (handled.length === 0) return res.status(202).end();
      const hasTooMany = handled.some((h) => h.httpStatus === 429);
      const hasForbidden = handled.some((h) => h.httpStatus === 403);
      return res.status(hasTooMany ? 429 : hasForbidden ? 403 : 200).json(handled.map((h) => h.payload));
    }

    const handled = await handleJsonRpcMessage(body, auth, requestCtx);
    if (!handled) {
      return res.status(202).end();
    }
    return res.status(handled.httpStatus || 200).json(handled.payload);
  } catch (err) {
    auditLog({ event: 'mcp_unhandled_error', ipHash, status: 500 });
    return res.status(500).json({
      jsonrpc: '2.0',
      id: body?.id ?? null,
      error: { code: -32603, message: 'Internal MCP server error' },
    });
  }
}
