// Vercel Cron Job: Daily Morning Briefing at 08:30 Europe/Warsaw
// Scheduled in vercel.json: "30 7 * * *" (08:30 CET) — also triggerable manually via ?force=true

import { createClient } from '@supabase/supabase-js';

const DEFAULT_RECIPIENT_EMAIL = 'jakub.cieslik.biz@gmail.com';
const FALLBACK_SUPABASE_URL = 'https://uaqmfuvqqmlkhjyufvyq.supabase.co';
const FALLBACK_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVhcW1mdXZxcW1sa2hqeXVmdnlxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5OTUzNTcsImV4cCI6MjEwOTU3MTM1N30.3DnRobGK1NRZE7MCOnONRlnL-Zp0qlCgMe_ZcEV-WqA';

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getWarsawTodayInfo(now = new Date()) {
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Warsaw',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now); // YYYY-MM-DD

  const formattedPl = new Intl.DateTimeFormat('pl-PL', {
    timeZone: 'Europe/Warsaw',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);

  const [y, m, d] = dateStr.split('-').map(Number);
  return {
    dateStr,
    ym: `${y}-${String(m).padStart(2, '0')}`,
    year: y,
    month: m, // 1-12
    day: d,
    formattedPl,
  };
}

function diffDays(dateA, dateB) {
  const [ya, ma, da] = dateA.split('-').map(Number);
  const [yb, mb, db] = dateB.split('-').map(Number);
  if (!ya || !yb) return 0;
  const a = Date.UTC(ya, ma - 1, da);
  const b = Date.UTC(yb, mb - 1, db);
  return Math.round((a - b) / (1000 * 60 * 60 * 24));
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const isForce = req.query?.force === 'true' || req.body?.force === true;

  try {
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

    const supabase = createClient(supabaseUrl, supabaseKey);

    const { data, error } = await supabase
      .from('taskhub_state')
      .select('key, data')
      .in('key', [
        'tasks',
        'fixed_bills',
        'monthly_bills',
        'client_reviews_index',
        'email_settings',
        'last_morning_brief_date',
      ]);

    if (error) {
      return res.status(500).json({ error: error.message || 'Błąd odczytu bazy Supabase' });
    }

    const byKey = new Map((data || []).map((row) => [row.key, row.data]));
    const tasks = Array.isArray(byKey.get('tasks')) ? byKey.get('tasks') : [];
    const fixedBills = Array.isArray(byKey.get('fixed_bills')) ? byKey.get('fixed_bills') : [];
    const monthlyBills = byKey.get('monthly_bills') || {};
    const clientReviews = Array.isArray(byKey.get('client_reviews_index'))
      ? byKey.get('client_reviews_index')
      : [];
    const emailSettings = byKey.get('email_settings') || {};
    const lastSentDate = byKey.get('last_morning_brief_date') || null;

    const today = getWarsawTodayInfo(new Date());

    if (!isForce && emailSettings.morningBriefEnabled === false) {
      return res.status(200).json({
        success: true,
        skipped: true,
        message: 'Poranny Briefing jest wyłączony w ustawieniach.',
      });
    }

    if (!isForce && lastSentDate === today.dateStr) {
      return res.status(200).json({
        success: true,
        skipped: true,
        message: `Poranny Briefing za ${today.dateStr} został już dzisiaj wysłany.`,
      });
    }

    const resendApiKey =
      process.env.RESEND_API_KEY ||
      process.env.VITE_RESEND_API_KEY ||
      emailSettings.resendApiKey ||
      '';

    if (!resendApiKey) {
      return res.status(400).json({ error: 'Brak klucza Resend API w chmurze (email_settings).' });
    }

    const recipient =
      process.env.RESEND_RECIPIENT_EMAIL ||
      emailSettings.recipientEmail ||
      DEFAULT_RECIPIENT_EMAIL;

    // 1. Work orders due soon / overdue (next 5 days or overdue)
    const activeWorkOrders = tasks.filter(
      (t) => t.category !== 'personal' && t.status !== 'done' && t.status !== 'paid'
    );
    const urgentOrders = activeWorkOrders
      .filter((t) => {
        if (!t.dueDate) return false;
        const d = diffDays(t.dueDate, today.dateStr);
        return d <= 5;
      })
      .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));

    // 2. Personal errands due today or overdue
    const personalToday = tasks
      .filter((t) => t.category === 'personal' && t.status !== 'done')
      .filter((t) => !t.dueDate || diffDays(t.dueDate, today.dateStr) <= 1)
      .sort((a, b) => (a.dueTime || '99:99').localeCompare(b.dueTime || '99:99'));

    // 3. Client Review updates (revisions needed or approved)
    const reviewRevisions = clientReviews.filter((r) => r.status === 'changes_requested');
    const reviewApproved = clientReviews.filter((r) => r.status === 'approved');

    // 4. Unpaid completed orders (Pilnowacz płatności)
    const unpaidCompleted = tasks
      .filter((t) => t.category !== 'personal' && t.status === 'done' && !t.isPaid)
      .map((t) => {
        const refDate = (t.completedAt || t.dueDate || t.createdAt || today.dateStr).slice(0, 10);
        const daysWaiting = Math.max(0, diffDays(today.dateStr, refDate));
        return { ...t, daysWaiting };
      })
      .sort((a, b) => b.daysWaiting - a.daysWaiting);

    const unpaidTotal = unpaidCompleted.reduce((sum, t) => sum + (Number(t.price) || 0), 0);

    // 5. Upcoming / overdue fixed bills (next 5 days or overdue)
    const monthBillsMap = monthlyBills[today.ym] || {};
    const daysInMonth = new Date(today.year, today.month, 0).getDate();
    const upcomingBills = fixedBills
      .map((bill) => {
        const record = monthBillsMap[bill.id];
        if (record?.paid) return null;
        const dueDay = bill.dueDay === -1 ? daysInMonth : Math.min(bill.dueDay || daysInMonth, daysInMonth);
        const daysLeft = dueDay - today.day;
        if (daysLeft > 5) return null;
        const amount = record?.amount > 0 ? record.amount : bill.defaultAmount || 0;
        return {
          title: bill.title,
          dueDay,
          daysLeft,
          amount,
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.daysLeft - b.daysLeft);

    // 6. Monthly paid revenue quick stat
    const paidThisMonth = tasks
      .filter((t) => t.category !== 'personal' && (t.isPaid || t.status === 'paid'))
      .filter((t) => {
        const ymMatch =
          (t.paidAt || '').startsWith(today.ym) ||
          (t.completedAt || '').startsWith(today.ym) ||
          (t.dueDate || '').startsWith(today.ym) ||
          (t.createdAt || '').startsWith(today.ym);
        return ymMatch;
      })
      .reduce((sum, t) => sum + (Number(t.price) || 0), 0);

    const sectionCard = (title, accentColor, contentHtml) => `
      <div style="background:#16110d;border:1px solid #2b211a;border-radius:16px;padding:16px 18px;margin-bottom:14px;">
        <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:${accentColor};font-weight:700;margin-bottom:10px;">
          ${title}
        </div>
        ${contentHtml}
      </div>
    `;

    const ordersHtml =
      urgentOrders.length === 0
        ? `<p style="margin:0;font-size:13px;color:#8a7c70;">Brak pilnych deadline'ów w najbliższych 5 dniach. Masz ${activeWorkOrders.length} aktywnych zleceń.</p>`
        : urgentOrders
            .map((t) => {
              const d = diffDays(t.dueDate, today.dateStr);
              const badgeColor = d < 0 ? '#e07a68' : d === 0 ? '#f59e0b' : '#7ec29a';
              const badgeText =
                d < 0
                  ? `${Math.abs(d)} dni po terminie`
                  : d === 0
                  ? 'DZISIAJ'
                  : d === 1
                  ? 'JUTRO'
                  : `za ${d} dni (${t.dueDate})`;
              return `
                <div style="padding:8px 0;border-bottom:1px solid #241b15;display:flex;justify-content:space-between;gap:12px;">
                  <div>
                    <div style="font-size:13px;color:#f5ede4;font-weight:600;">${escapeHtml(t.title)}</div>
                    ${
                      t.isWaitingForFeedback
                        ? `<div style="font-size:11px;color:#c084fc;margin-top:2px;">⏳ Czekasz na uwagi klienta</div>`
                        : ''
                    }
                  </div>
                  <div style="font-size:11px;color:${badgeColor};font-weight:600;white-space:nowrap;">${badgeText}</div>
                </div>
              `;
            })
            .join('');

    const reviewsHtml =
      reviewRevisions.length === 0 && reviewApproved.length === 0
        ? `<p style="margin:0;font-size:13px;color:#8a7c70;">Brak otwartych poprawek od klientów w Client Review.</p>`
        : [
            ...reviewRevisions.map(
              (r) => `
              <div style="padding:7px 0;border-bottom:1px solid #241b15;font-size:13px;">
                <span style="color:#e07a68;font-weight:600;">💬 Poprawki (${r.openCommentsCount}):</span>
                <span style="color:#f5ede4;"> ${escapeHtml(r.projectTitle)}</span>
                <span style="color:#8a7c70;font-size:11px;"> (Runda ${r.currentRound})</span>
              </div>`
            ),
            ...reviewApproved.map(
              (r) => `
              <div style="padding:7px 0;border-bottom:1px solid #241b15;font-size:13px;">
                <span style="color:#7ec29a;font-weight:600;">✅ Zaakceptowany:</span>
                <span style="color:#f5ede4;"> ${escapeHtml(r.projectTitle)}</span>
              </div>`
            ),
          ].join('');

    const paymentsHtml =
      unpaidCompleted.length === 0
        ? `<p style="margin:0;font-size:13px;color:#7ec29a;">Wszystkie ukończone zlecenia są opłacone! 🎉</p>`
        : `
          <div style="font-size:12px;color:#d99b5a;margin-bottom:8px;">
            Łącznie do ściągnięcia: <strong>${unpaidTotal.toLocaleString('pl-PL')} zł</strong>
          </div>
          ${unpaidCompleted
            .map(
              (t) => `
            <div style="padding:7px 0;border-bottom:1px solid #241b15;font-size:13px;display:flex;justify-content:space-between;gap:10px;">
              <span style="color:#f5ede4;">${escapeHtml(t.title)} (${(Number(t.price) || 0).toLocaleString('pl-PL')} zł)</span>
              <span style="color:${t.daysWaiting >= 7 ? '#e07a68' : '#d99b5a'};font-size:11px;font-weight:600;white-space:nowrap;">
                ${t.daysWaiting} dni bez przelewu
              </span>
            </div>`
            )
            .join('')}
        `;

    const billsHtml =
      upcomingBills.length === 0
        ? `<p style="margin:0;font-size:13px;color:#7ec29a;">Brak pilnych rachunków w najbliższych 5 dniach.</p>`
        : upcomingBills
            .map(
              (b) => `
            <div style="padding:7px 0;border-bottom:1px solid #241b15;font-size:13px;display:flex;justify-content:space-between;gap:10px;">
              <span style="color:#f5ede4;">${escapeHtml(b.title)}${b.amount > 0 ? ` (${Math.round(b.amount).toLocaleString('pl-PL')} zł)` : ''}</span>
              <span style="color:${b.daysLeft < 0 ? '#e07a68' : b.daysLeft === 0 ? '#f59e0b' : '#d99b5a'};font-size:11px;font-weight:600;white-space:nowrap;">
                ${b.daysLeft < 0 ? `${Math.abs(b.daysLeft)} dni po terminie` : b.daysLeft === 0 ? 'Termin DZISIAJ' : `za ${b.daysLeft} dni (${b.dueDay}.)`}
              </span>
            </div>`
            )
            .join('');

    const personalHtml =
      personalToday.length === 0
        ? ''
        : sectionCard(
            `📌 Sprawy osobiste & Karteczki (${personalToday.length})`,
            '#c084fc',
            personalToday
              .map(
                (t) => `
              <div style="padding:6px 0;border-bottom:1px solid #241b15;font-size:13px;color:#f5ede4;">
                • ${escapeHtml(t.title)}${t.dueTime ? ` <span style="color:#d99b5a;font-size:11px;">(godz. ${escapeHtml(t.dueTime)})</span>` : ''}
              </div>`
              )
              .join('')
          );

    const html = `
      <div style="margin:0;padding:24px;background-color:#090706;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#f5ede4;">
        <div style="max-width:620px;margin:0 auto;background-color:#110d0a;border:1px solid #2e231c;border-radius:22px;padding:28px;">
          <div style="font-size:10px;letter-spacing:0.2em;text-transform:uppercase;color:#d99b5a;margin-bottom:6px;">
            JC STUDIO • PORANNY BRIEFING (08:30)
          </div>
          <h1 style="margin:0 0 6px 0;font-size:22px;font-weight:500;color:#f8f3ed;">
            Dzień dobry, Jakub! ☕
          </h1>
          <p style="margin:0 0 20px 0;font-size:13px;color:#9e8f82;text-transform:capitalize;">
            ${escapeHtml(today.formattedPl)}
          </p>

          <!-- Quick Financial Strip -->
          <div style="display:flex;gap:12px;margin-bottom:18px;">
            <div style="flex:1;background:#16110d;border:1px solid #2e231c;border-radius:14px;padding:12px 14px;">
              <div style="font-size:10px;text-transform:uppercase;color:#7ec29a;">Opłacone w tym mies.</div>
              <div style="font-size:18px;font-weight:600;color:#f5ede4;margin-top:4px;">${Math.round(paidThisMonth).toLocaleString('pl-PL')} zł</div>
            </div>
            <div style="flex:1;background:#16110d;border:1px solid #2e231c;border-radius:14px;padding:12px 14px;">
              <div style="font-size:10px;text-transform:uppercase;color:#d99b5a;">Oczekujące płatności</div>
              <div style="font-size:18px;font-weight:600;color:#f5ede4;margin-top:4px;">${Math.round(unpaidTotal).toLocaleString('pl-PL')} zł</div>
            </div>
          </div>

          ${sectionCard(`🎯 Zlecenia i terminy (${urgentOrders.length} pilnych)`, '#d99b5a', ordersHtml)}
          ${personalHtml}
          ${sectionCard('🎨 Client Review — Aktywność klientów', '#7ec29a', reviewsHtml)}
          ${sectionCard(`💰 Pilnowacz płatności (${unpaidCompleted.length})`, unpaidCompleted.some((t) => t.daysWaiting >= 7) ? '#e07a68' : '#d99b5a', paymentsHtml)}
          ${sectionCard(`🧾 Nadchodzące opłaty i rachunki (${upcomingBills.length})`, '#d99b5a', billsHtml)}

          <div style="margin-top:22px;text-align:center;">
            <a href="https://task-hub-pied-delta.vercel.app/" style="display:inline-block;background:#f5ede4;color:#120d0a;text-decoration:none;font-weight:600;font-size:13px;padding:12px 24px;border-radius:999px;">
              Otwórz panel TaskHub →
            </a>
          </div>
        </div>
      </div>
    `;

    const subject = `☕ Poranny Briefing JC Studio • ${today.dateStr} (${urgentOrders.length} pilnych${
      reviewRevisions.length > 0 ? `, ${reviewRevisions.length} poprawek` : ''
    })`;

    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'TaskHub <onboarding@resend.dev>',
        to: [recipient],
        subject,
        html,
      }),
    });

    const resendData = await resendRes.json();
    if (!resendRes.ok) {
      return res.status(resendRes.status).json({ error: resendData?.message || 'Błąd Resend API', details: resendData });
    }

    if (!isForce) {
      await supabase.from('taskhub_state').upsert(
        {
          key: 'last_morning_brief_date',
          data: today.dateStr,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
    }

    return res.status(200).json({
      success: true,
      id: resendData.id,
      date: today.dateStr,
      recipient,
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Błąd generowania Porannego Briefingu' });
  }
}
