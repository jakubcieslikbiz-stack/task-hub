// Shared internal helper (not exposed as a public Vercel route under api/_lib/)
// Client matching, deduplication, conflict detection, dynamic statistics, merging, and idempotent migration.

import crypto from 'node:crypto';

export const CLIENTS_KEY = 'clients';
export const VALID_CLIENT_SOURCES = ['infakt_invoice', 'task', 'manual'];

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function diffDays(dateA, dateB) {
  const [y1, m1, d1] = String(dateA || '').split('-').map(Number);
  const [y2, m2, d2] = String(dateB || '').split('-').map(Number);
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return null;
  const a = Date.UTC(y1, m1 - 1, d1);
  const b = Date.UTC(y2, m2 - 1, d2);
  return Math.round((a - b) / 86_400_000);
}

/**
 * Normalizes NIP / Tax ID: trims, uppercases, removes optional leading PL prefix and all separators.
 */
export function normalizeTaxId(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/^PL[\s\-_.:]*/i, '')
    .replace(/[^0-9A-Z]/g, '');
  return cleaned.length >= 3 ? cleaned : '';
}

export function normalizeEmail(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

/**
 * Careful Polish-aware client name normalization:
 * trims, collapses whitespace, lowercases using pl-PL locale, strips outer quotes/extra punctuation,
 * while preserving Polish diacritics so distinct Polish names never collide falsely.
 */
export function normalizeClientName(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/^["'„”«»()[\]\s]+|["'„”«»()[\]\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('pl-PL');
}

export function summarizeClientBrief(c) {
  if (!c) return null;
  return {
    id: c.id,
    name: c.name,
    taxId: c.taxId || null,
    email: c.email || null,
    phone: c.phone || null,
    address: c.address || null,
    isArchived: Boolean(c.isArchived),
  };
}

/**
 * Matches a client strictly in priority order:
 *   0. explicit clientId (if given)
 *   1. normalized taxId (NIP)
 *   2. normalized email
 *   3. normalized name (Polish-aware)
 *
 * Conflict rules:
 * - If taxId matches client A and email matches a DIFFERENT client B -> conflict (never auto-merge).
 * - If multiple clients share the same taxId, email, or name without disambiguation -> conflict.
 */
export function matchClientRecord(clients = [], criteria = {}) {
  const list = Array.isArray(clients) ? clients.filter(Boolean) : [];
  const activeOrAll = (matches) => {
    const active = matches.filter((c) => !c.isArchived);
    return active.length > 0 ? active : matches;
  };

  if (criteria.clientId) {
    const idNeedle = String(criteria.clientId).trim();
    const byId = list.find((c) => c.id === idNeedle);
    if (!byId) {
      return {
        status: 'conflict',
        conflict: {
          reason: 'client_id_not_found',
          conflictingFields: ['clientId'],
          conflictingClients: [],
          message: `Client with id "${idNeedle}" not found.`,
        },
      };
    }
    return { status: 'matched', matchedBy: 'clientId', client: byId };
  }

  const normTax = normalizeTaxId(criteria.taxId);
  const normMail = normalizeEmail(criteria.email);
  const normName = normalizeClientName(criteria.name);

  const taxMatches = normTax
    ? activeOrAll(list.filter((c) => normalizeTaxId(c.taxId) === normTax))
    : [];
  const emailMatches = normMail
    ? activeOrAll(list.filter((c) => normalizeEmail(c.email) === normMail))
    : [];
  const nameMatches = normName
    ? activeOrAll(list.filter((c) => normalizeClientName(c.name) === normName))
    : [];

  // Conflict check 1: multiple clients with same NIP
  if (taxMatches.length > 1) {
    return {
      status: 'conflict',
      conflict: {
        reason: 'duplicate_tax_id',
        conflictingFields: ['taxId'],
        conflictingClients: taxMatches.map(summarizeClientBrief),
        message: `Multiple clients share NIP "${criteria.taxId}". Resolve duplicates with merge_clients.`,
      },
    };
  }

  // Conflict check 2: multiple clients with same email
  if (emailMatches.length > 1 && taxMatches.length === 0) {
    return {
      status: 'conflict',
      conflict: {
        reason: 'duplicate_email',
        conflictingFields: ['email'],
        conflictingClients: emailMatches.map(summarizeClientBrief),
        message: `Multiple clients share email "${criteria.email}". Resolve duplicates with merge_clients.`,
      },
    };
  }

  // Conflict check 3: NIP points to client A, email points to DIFFERENT client B -> NEVER auto-merge!
  if (taxMatches.length === 1 && emailMatches.length >= 1) {
    const taxClient = taxMatches[0];
    const diffEmailClients = emailMatches.filter((c) => c.id !== taxClient.id);
    if (diffEmailClients.length > 0) {
      return {
        status: 'conflict',
        conflict: {
          reason: 'taxId_email_mismatch',
          conflictingFields: ['taxId', 'email'],
          conflictingClients: [summarizeClientBrief(taxClient), ...diffEmailClients.map(summarizeClientBrief)],
          message: `NIP "${criteria.taxId}" matches client "${taxClient.name}" (${taxClient.id}), while email "${criteria.email}" matches "${diffEmailClients[0].name}" (${diffEmailClients[0].id}). Refusing to auto-merge.`,
        },
      };
    }
    return { status: 'matched', matchedBy: 'taxId', client: taxClient };
  }

  if (taxMatches.length === 1) {
    return { status: 'matched', matchedBy: 'taxId', client: taxMatches[0] };
  }

  if (emailMatches.length === 1) {
    return { status: 'matched', matchedBy: 'email', client: emailMatches[0] };
  }

  // Fallback 3: normalized name (only if unambiguous!)
  if (nameMatches.length === 1) {
    const candidate = nameMatches[0];
    // Extra safety: if incoming has a NIP and the name-matched client already has a DIFFERENT NIP -> conflict!
    const candTax = normalizeTaxId(candidate.taxId);
    if (normTax && candTax && normTax !== candTax) {
      return {
        status: 'conflict',
        conflict: {
          reason: 'name_taxId_mismatch',
          conflictingFields: ['name', 'taxId'],
          conflictingClients: [summarizeClientBrief(candidate)],
          message: `Name "${criteria.name}" matches existing client "${candidate.name}" (${candidate.id}), which has a different NIP (${candidate.taxId}).`,
        },
      };
    }
    return { status: 'matched', matchedBy: 'name', client: candidate };
  }

  if (nameMatches.length > 1) {
    return {
      status: 'conflict',
      conflict: {
        reason: 'ambiguous_name',
        conflictingFields: ['name'],
        conflictingClients: nameMatches.map(summarizeClientBrief),
        message: `Name "${criteria.name}" matches ${nameMatches.length} clients. Provide clientId, NIP, or email.`,
      },
    };
  }

  return { status: 'not_found' };
}

/**
 * Pure planner for creating or updating a client record (works identically for dryRun and real writes).
 */
export function planClientUpsert(clients = [], incoming = {}, nowIso = new Date().toISOString()) {
  const list = Array.isArray(clients) ? clients.filter(Boolean).map((c) => ({ ...c })) : [];
  const match = matchClientRecord(list, {
    clientId: incoming.clientId,
    taxId: incoming.taxId,
    email: incoming.email,
    name: incoming.name,
  });

  if (match.status === 'conflict') {
    return {
      action: 'conflict',
      matchedBy: null,
      client: null,
      nextClients: list,
      changedFields: [],
      conflict: match.conflict,
    };
  }

  if (match.status === 'matched') {
    const idx = list.findIndex((c) => c.id === match.client.id);
    const existing = list[idx];
    const updated = { ...existing };
    const changedFields = [];

    const setField = (field, nextVal, { onlyIfEmpty = false } = {}) => {
      if (nextVal === undefined || nextVal === null || nextVal === '') return;
      if (onlyIfEmpty && updated[field]) return;
      if (updated[field] !== nextVal) {
        updated[field] = nextVal;
        changedFields.push(field);
      }
    };

    const overwrite = Boolean(incoming.overwriteExisting);
    const cleanName = typeof incoming.name === 'string' && incoming.name.trim() ? incoming.name.trim() : null;
    const cleanTaxId = typeof incoming.taxId === 'string' && incoming.taxId.trim() ? incoming.taxId.trim() : null;
    const cleanEmail = typeof incoming.email === 'string' && incoming.email.trim() ? incoming.email.trim().toLowerCase() : null;
    const cleanPhone = typeof incoming.phone === 'string' && incoming.phone.trim() ? incoming.phone.trim() : null;
    const cleanAddress = typeof incoming.address === 'string' && incoming.address.trim() ? incoming.address.trim() : null;
    const cleanNotes = typeof incoming.notes === 'string' && incoming.notes.trim() ? incoming.notes.trim() : null;

    // On automatic invoice upsert (overwrite=false): enrich empty fields and keep richer name if needed;
    // On explicit upsert_client (overwrite=true): update provided non-empty fields.
    if (cleanName) setField('name', cleanName, { onlyIfEmpty: !overwrite });
    if (cleanTaxId) setField('taxId', cleanTaxId, { onlyIfEmpty: !overwrite });
    if (cleanEmail) setField('email', cleanEmail, { onlyIfEmpty: !overwrite });
    if (cleanPhone) setField('phone', cleanPhone, { onlyIfEmpty: !overwrite });
    if (cleanAddress) setField('address', cleanAddress, { onlyIfEmpty: !overwrite });
    if (cleanNotes) setField('notes', cleanNotes, { onlyIfEmpty: !overwrite });

    if (changedFields.length === 0) {
      return {
        action: 'no_change',
        matchedBy: match.matchedBy,
        client: existing,
        nextClients: list,
        changedFields: [],
        conflict: null,
      };
    }

    updated.updatedAt = nowIso;
    list[idx] = updated;
    return {
      action: 'update',
      matchedBy: match.matchedBy,
      client: updated,
      nextClients: list,
      changedFields,
      conflict: null,
    };
  }

  // Not found -> create new client if we have at least name, email, or taxId
  const derivedName =
    (typeof incoming.name === 'string' && incoming.name.trim()) ||
    (typeof incoming.email === 'string' && incoming.email.trim()) ||
    (typeof incoming.taxId === 'string' && incoming.taxId.trim() ? `NIP ${incoming.taxId.trim()}` : '');

  if (!derivedName) {
    return {
      action: 'skip_empty',
      matchedBy: null,
      client: null,
      nextClients: list,
      changedFields: [],
      conflict: null,
    };
  }

  const newClient = {
    id: `cli-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    name: derivedName,
    taxId: typeof incoming.taxId === 'string' && incoming.taxId.trim() ? incoming.taxId.trim() : null,
    email: typeof incoming.email === 'string' && incoming.email.trim() ? incoming.email.trim().toLowerCase() : null,
    phone: typeof incoming.phone === 'string' && incoming.phone.trim() ? incoming.phone.trim() : null,
    address: typeof incoming.address === 'string' && incoming.address.trim() ? incoming.address.trim() : null,
    notes: typeof incoming.notes === 'string' && incoming.notes.trim() ? incoming.notes.trim() : null,
    source: VALID_CLIENT_SOURCES.includes(incoming.source) ? incoming.source : 'infakt_invoice',
    isArchived: false,
    archivedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return {
    action: 'create',
    matchedBy: null,
    client: newClient,
    nextClients: [newClient, ...list],
    changedFields: ['name', 'taxId', 'email', 'phone', 'address'].filter((k) => Boolean(newClient[k])),
    conflict: null,
  };
}

/**
 * Dynamically computes full financial & operational stats for a client from linked invoices and tasks.
 */
export function computeClientStats(client, invoices = [], tasks = [], todayDateStr) {
  const linkedInvoices = (Array.isArray(invoices) ? invoices : [])
    .filter((inv) => inv && inv.clientId === client.id)
    .sort((a, b) => String(b.issueDate || b.createdAt || '').localeCompare(String(a.issueDate || a.createdAt || '')));

  const linkedTasks = (Array.isArray(tasks) ? tasks : []).filter(
    (t) => t && t.category !== 'personal' && t.clientId === client.id
  );

  let activeInvoicesCount = 0;
  let cancelledInvoicesCount = 0;
  let totalGrossPln = 0;
  let paidTotalPln = 0;
  let unpaidTotalPln = 0;
  let overdueTotalPln = 0;
  let unpaidInvoicesCount = 0;
  let overdueInvoicesCount = 0;

  let firstInvoiceDate = null;
  let lastInvoiceDate = null;
  let lastInvoiceNumber = null;
  let lastPaymentDueDate = null;
  let nearestUnpaidPaymentDueDate = null;

  for (const inv of linkedInvoices) {
    const invDate = inv.issueDate || (inv.createdAt ? String(inv.createdAt).slice(0, 10) : null);
    if (inv.status === 'cancelled') {
      cancelledInvoicesCount++;
      continue;
    }

    activeInvoicesCount++;
    if (invDate) {
      if (!firstInvoiceDate || invDate < firstInvoiceDate) firstInvoiceDate = invDate;
      if (!lastInvoiceDate || invDate >= lastInvoiceDate) {
        lastInvoiceDate = invDate;
        lastInvoiceNumber = inv.invoiceNumber;
      }
    } else if (!lastInvoiceNumber) {
      lastInvoiceNumber = inv.invoiceNumber;
    }

    if (inv.paymentDueDate) {
      if (!lastPaymentDueDate || inv.paymentDueDate > lastPaymentDueDate) {
        lastPaymentDueDate = inv.paymentDueDate;
      }
    }

    const gross = round2(inv.grossAmountPln || 0);
    const paidAmt =
      inv.status === 'paid'
        ? round2(typeof inv.paidAmountPln === 'number' && inv.paidAmountPln > 0 ? inv.paidAmountPln : gross)
        : round2(inv.paidAmountPln || 0);
    const remaining = inv.status === 'paid' ? 0 : round2(Math.max(0, gross - paidAmt));

    totalGrossPln += gross;
    paidTotalPln += paidAmt;

    if (inv.status !== 'paid' && remaining > 0) {
      unpaidInvoicesCount++;
      unpaidTotalPln += remaining;
      if (inv.paymentDueDate) {
        if (!nearestUnpaidPaymentDueDate || inv.paymentDueDate < nearestUnpaidPaymentDueDate) {
          nearestUnpaidPaymentDueDate = inv.paymentDueDate;
        }
      }
      const d = inv.paymentDueDate ? diffDays(inv.paymentDueDate, todayDateStr) : null;
      const isOverdue = inv.status === 'overdue' || (d !== null && d < 0);
      if (isOverdue) {
        overdueInvoicesCount++;
        overdueTotalPln += remaining;
      }
    }
  }

  return {
    invoicesCount: activeInvoicesCount,
    totalInvoicesIncludingCancelled: linkedInvoices.length,
    cancelledInvoicesCount,
    firstInvoiceDate,
    lastInvoiceDate,
    totalGrossPln: round2(totalGrossPln),
    paidTotalPln: round2(paidTotalPln),
    unpaidTotalPln: round2(unpaidTotalPln),
    overdueTotalPln: round2(overdueTotalPln),
    unpaidInvoicesCount,
    overdueInvoicesCount,
    lastInvoiceNumber,
    lastPaymentDueDate,
    nearestUnpaidPaymentDueDate,
    tasksCount: linkedTasks.length,
    activeTasksCount: linkedTasks.filter((t) => t.status !== 'done' && t.status !== 'paid').length,
    doneTasksCount: linkedTasks.filter((t) => t.status === 'done' || t.status === 'paid').length,
  };
}

/**
 * Pure deterministic duplicate merge: transfers all invoices & tasks from source -> target,
 * fills missing contact details on target, preserves audit trail in target.mergedFromIds.
 */
export function mergeClientRecords(clients = [], invoices = [], tasks = [], sourceClientId, targetClientId, nowIso = new Date().toISOString()) {
  const nextClients = clients.filter(Boolean).map((c) => ({ ...c }));
  const source = nextClients.find((c) => c.id === sourceClientId);
  const targetIdx = nextClients.findIndex((c) => c.id === targetClientId);
  if (!source) throw new Error(`Source client "${sourceClientId}" not found.`);
  if (targetIdx < 0) throw new Error(`Target client "${targetClientId}" not found.`);
  if (sourceClientId === targetClientId) throw new Error('sourceClientId and targetClientId must be different.');

  const target = { ...nextClients[targetIdx] };
  const mergedNotes = [target.notes, source.notes]
    .filter((n) => typeof n === 'string' && n.trim())
    .join('\n---\n');

  target.taxId = target.taxId || source.taxId || null;
  target.email = target.email || source.email || null;
  target.phone = target.phone || source.phone || null;
  target.address = target.address || source.address || null;
  target.notes = mergedNotes || null;
  target.mergedFromIds = Array.from(
    new Set([...(Array.isArray(target.mergedFromIds) ? target.mergedFromIds : []), ...(Array.isArray(source.mergedFromIds) ? source.mergedFromIds : []), source.id])
  );
  target.updatedAt = nowIso;
  nextClients[targetIdx] = target;

  const filteredClients = nextClients.filter((c) => c.id !== sourceClientId);

  let movedInvoicesCount = 0;
  const nextInvoices = (Array.isArray(invoices) ? invoices : []).map((inv) => {
    if (inv && inv.clientId === sourceClientId) {
      movedInvoicesCount++;
      return { ...inv, clientId: targetClientId, needsClientAssignment: false, updatedAt: nowIso };
    }
    return inv;
  });

  let movedTasksCount = 0;
  const nextTasks = (Array.isArray(tasks) ? tasks : []).map((t) => {
    if (t && t.clientId === sourceClientId) {
      movedTasksCount++;
      return { ...t, clientId: targetClientId };
    }
    return t;
  });

  return {
    targetClient: target,
    removedSourceClient: source,
    nextClients: filteredClients,
    nextInvoices,
    nextTasks,
    movedInvoicesCount,
    movedTasksCount,
  };
}

/**
 * Idempotent migration of existing invoices and tasks into the Clients database.
 * NEVER modifies task amounts, dates, payment statuses, or task notes/content.
 */
export function runClientsMigration(clients = [], invoices = [], tasks = [], nowIso = new Date().toISOString()) {
  let workingClients = Array.isArray(clients) ? clients.filter(Boolean).map((c) => ({ ...c })) : [];
  const nextInvoices = Array.isArray(invoices) ? invoices.filter(Boolean).map((i) => ({ ...i })) : [];
  const nextTasks = Array.isArray(tasks) ? tasks.filter(Boolean).map((t) => ({ ...t })) : [];

  const report = {
    clientsCreated: 0,
    clientsUpdated: 0,
    invoicesLinked: 0,
    tasksLinked: 0,
    ambiguousInvoices: [],
    ambiguousTasks: [],
  };

  // 1 & 2. Create/update clients from existing invoices and link invoice.clientId
  for (let i = 0; i < nextInvoices.length; i++) {
    const inv = nextInvoices[i];
    if (inv.clientId && workingClients.some((c) => c.id === inv.clientId)) {
      continue;
    }
    const plan = planClientUpsert(
      workingClients,
      {
        name: inv.clientName,
        email: inv.clientEmail,
        taxId: inv.clientTaxId,
        phone: inv.clientPhone,
        address: inv.clientAddress,
        source: 'infakt_invoice',
        overwriteExisting: false,
      },
      nowIso
    );

    if (plan.action === 'conflict') {
      nextInvoices[i] = { ...inv, clientId: null, needsClientAssignment: true };
      report.ambiguousInvoices.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        reason: plan.conflict?.reason || 'conflict',
      });
    } else if (plan.client) {
      workingClients = plan.nextClients;
      if (plan.action === 'create') report.clientsCreated++;
      if (plan.action === 'update') report.clientsUpdated++;
      nextInvoices[i] = { ...inv, clientId: plan.client.id, needsClientAssignment: false };
      report.invoicesLinked++;
    }
  }

  // 3. Link existing work tasks to existing clients (ONLY by clientEmail, then unambiguous clientName/title)
  // NEVER touches task price, dueDate, isPaid, status, or notes!
  for (let i = 0; i < nextTasks.length; i++) {
    const t = nextTasks[i];
    if (!t || t.category === 'personal') continue;
    if (t.clientId && workingClients.some((c) => c.id === t.clientId)) continue;

    // First check if a linked invoice already resolved clientId for this task
    const linkedInv = nextInvoices.find((inv) => inv.taskId === t.id && inv.clientId);
    if (linkedInv) {
      nextTasks[i] = { ...t, clientId: linkedInv.clientId };
      report.tasksLinked++;
      continue;
    }

    if (workingClients.length === 0) continue;

    const match = matchClientRecord(workingClients, {
      email: t.clientEmail,
      name: t.clientName || t.title,
    });
    if (match.status === 'matched' && match.client) {
      nextTasks[i] = { ...t, clientId: match.client.id };
      report.tasksLinked++;
    } else if (match.status === 'conflict') {
      report.ambiguousTasks.push({
        taskId: t.id,
        title: t.title,
        reason: match.conflict?.reason || 'conflict',
      });
    }
  }

  return {
    nextClients: workingClients,
    nextInvoices,
    nextTasks,
    report,
  };
}
