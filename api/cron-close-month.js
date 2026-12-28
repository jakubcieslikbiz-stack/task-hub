// Vercel Serverless Function / Cron Job: Automatic End-of-Month Closing (/api/cron-close-month)
// Schedule (vercel.json):
//   - Winter (CET, UTC+1 -> 23:59 Warsaw = 22:59 UTC): "59 22 28-31 1,2,10,11,12 *"
//   - Summer (CEST, UTC+2 -> 23:59 Warsaw = 21:59 UTC): "59 21 30-31 3,4,5,6,7,8,9 *"
// STRICTLY PROTECTED: requires CRON_SECRET (Bearer) or valid Admin Session JWT; returns 401 otherwise.
// Idempotent: closing an already-closed month never creates duplicate reports or overwrites existing archives.

import {
  applySecurityHeaders,
  isAuthorizedCronOrAdmin,
  sanitizeErrorMessage,
} from './_lib/security.js';
import {
  readStateKeysServer,
  upsertStateRowsServer,
} from './_lib/supabaseServer.js';
import { emitTaskHubEvent } from './_lib/events.js';
import {
  CLOSED_MONTHS_KEY,
  MONTHLY_REPORTS_KEY,
  computeCloseMonthState,
  resolveCronTargetMonth,
} from './_lib/closeMonth.js';

const CLOSE_MONTH_STATE_KEYS = [
  'tasks',
  'costs',
  'fixed_bills',
  'monthly_bills',
  'mortgage_config',
  MONTHLY_REPORTS_KEY,
  CLOSED_MONTHS_KEY,
];

function parseRequestBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'object') return req.body;
  try {
    return JSON.parse(String(req.body));
  } catch {
    return {};
  }
}

export default async function handler(req, res) {
  applySecurityHeaders(req, res, {
    methods: 'GET, POST, OPTIONS',
    headers: 'Content-Type, Authorization, X-TaskHub-Token',
  });

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  const authCheck = isAuthorizedCronOrAdmin(req);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ ok: false, error: authCheck.error });
  }

  try {
    const body = parseRequestBody(req);
    const dryRun =
      req.query?.dryRun === '1' ||
      req.query?.dryRun === 'true' ||
      body.dryRun === true;

    const now = new Date();
    let targetYear;
    let targetMonth;
    let trigger;
    let windowInfo = null;

    if (authCheck.actor === 'admin' && req.method === 'POST' && body.year && body.month) {
      targetYear = Number(body.year);
      targetMonth = Number(body.month);
      trigger = 'manual';
      if (!Number.isInteger(targetYear) || !Number.isInteger(targetMonth) || targetMonth < 1 || targetMonth > 12) {
        return res.status(400).json({ ok: false, error: 'Nieprawidłowy rok lub miesiąc.' });
      }
    } else {
      // Scheduled Vercel Cron (or admin GET/cron test)
      const resolved = resolveCronTargetMonth(now);
      windowInfo = resolved.warsaw;

      if (!resolved.shouldRun) {
        return res.status(200).json({
          ok: true,
          skipped: true,
          reason: resolved.reason,
          dryRun,
          warsawNow: resolved.warsaw,
        });
      }

      targetYear = resolved.year;
      targetMonth = resolved.month;
      trigger = authCheck.actor === 'admin' && body.source === 'manual' ? 'manual' : 'cron';
    }

    const stateMap = await readStateKeysServer(CLOSE_MONTH_STATE_KEYS);
    const tasks = Array.isArray(stateMap.get('tasks')) ? stateMap.get('tasks') : [];
    const costs = stateMap.get('costs') && typeof stateMap.get('costs') === 'object'
      ? stateMap.get('costs')
      : { zus: 0, tax: 0 };
    const fixedBills = Array.isArray(stateMap.get('fixed_bills')) ? stateMap.get('fixed_bills') : [];
    const monthlyBills = stateMap.get('monthly_bills') && typeof stateMap.get('monthly_bills') === 'object'
      ? stateMap.get('monthly_bills')
      : {};
    const monthlyReports = Array.isArray(stateMap.get(MONTHLY_REPORTS_KEY))
      ? stateMap.get(MONTHLY_REPORTS_KEY)
      : [];
    const closedMonths = stateMap.get(CLOSED_MONTHS_KEY) && typeof stateMap.get(CLOSED_MONTHS_KEY) === 'object'
      ? stateMap.get(CLOSED_MONTHS_KEY)
      : {};
    const mortgageConfig = stateMap.get('mortgage_config') && typeof stateMap.get('mortgage_config') === 'object'
      ? stateMap.get('mortgage_config')
      : null;

    const result = computeCloseMonthState({
      year: targetYear,
      month: targetMonth,
      tasks,
      costs,
      fixedBills,
      monthlyBills,
      monthlyReports,
      closedMonths,
      mortgageConfig,
      now,
      trigger,
    });

    if (result.alreadyClosed) {
      return res.status(200).json({
        ok: true,
        skipped: true,
        alreadyClosed: true,
        dryRun,
        month: result.ym,
        reportId: result.reportId,
        closedMeta: result.closedMeta,
        report: result.existingReport || null,
        warsawNow: windowInfo,
      });
    }

    if (dryRun) {
      return res.status(200).json({
        ok: true,
        dryRun: true,
        wouldClose: true,
        month: result.ym,
        nextMonth: result.nextYm,
        reportId: result.reportId,
        cleanedCount: result.cleanedCount,
        carriedCount: result.carriedCount,
        financials: result.report.financials,
        warsawNow: windowInfo,
      });
    }

    const nowIso = now.toISOString();
    await upsertStateRowsServer([
      { key: MONTHLY_REPORTS_KEY, data: result.nextMonthlyReports, updated_at: nowIso },
      { key: CLOSED_MONTHS_KEY, data: result.nextClosedMonths, updated_at: nowIso },
      { key: 'tasks', data: result.nextTasks, updated_at: nowIso },
      { key: 'costs', data: result.nextCosts, updated_at: nowIso },
      { key: 'monthly_bills', data: result.nextMonthlyBills, updated_at: nowIso },
    ]);

    const event = await emitTaskHubEvent({
      type: 'month_closed',
      summary: `Miesiąc ${result.report.monthName} zamknięty (${trigger === 'cron' ? 'automatycznie' : 'ręcznie'}): zarchiwizowano ${result.cleanedCount} zleceń, przeniesiono ${result.carriedCount} w toku, przychód ${result.report.financials.paidRevenue} zł, zysk netto ${result.report.financials.netProfit} zł.`,
      meta: {
        month: result.ym,
        nextMonth: result.nextYm,
        result: 'closed',
        trigger,
        reportId: result.reportId,
        cleanedCount: result.cleanedCount,
        carriedCount: result.carriedCount,
        paidRevenue: result.report.financials.paidRevenue,
        pendingRevenue: result.report.financials.pendingRevenue,
        totalCosts: result.report.financials.totalCosts,
        netProfit: result.report.financials.netProfit,
      },
    });

    return res.status(200).json({
      ok: true,
      closed: true,
      alreadyClosed: false,
      dryRun: false,
      trigger,
      month: result.ym,
      nextMonth: result.nextYm,
      reportId: result.reportId,
      cleanedCount: result.cleanedCount,
      carriedCount: result.carriedCount,
      eventId: event?.id || null,
      report: result.report,
      // Return updated state for admin UI immediate refresh
      ...(authCheck.actor === 'admin'
        ? {
            tasks: result.nextTasks,
            costs: result.nextCosts,
            monthlyBills: result.nextMonthlyBills,
            monthlyReports: result.nextMonthlyReports,
          }
        : {}),
    });
  } catch (error) {
    console.error('api/cron-close-month error:', sanitizeErrorMessage(error?.message));
    return res.status(500).json({ ok: false, error: 'Błąd zamykania miesiąca.' });
  }
}
