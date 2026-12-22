// Vercel Serverless Function / Cron Job to create monthly mid-month backup and email it
// STRICTLY PROTECTED: requires Vercel Cron auth (CRON_SECRET / x-vercel-cron) or Admin JWT.
// SECURITY:
// - Zero hardcoded API keys (reads RESEND_API_KEY env or cloud email_settings only).
// - Never backs up credentials/secrets (auth, email_settings, drive_settings, client_gmail_settings).
// - Supports AES-256-GCM encryption via BACKUP_ENCRYPTION_KEY (recommended for CRM/NIP/invoice data).

import crypto from 'node:crypto';
import {
  applySecurityHeaders,
  isAuthorizedCronOrAdmin,
  sanitizeErrorMessage,
} from './_lib/security.js';
import { getSupabaseServerClient } from './_lib/supabaseServer.js';

const DEFAULT_RECIPIENT_EMAIL = 'jakub.cieslik.biz@gmail.com';

function encryptBackupJson(plainJsonString, passphrase) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainJsonString, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return JSON.stringify(
    {
      encrypted: true,
      format: 'taskhub-encrypted-backup-v1',
      alg: 'AES-256-GCM',
      kdf: 'scrypt',
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: encrypted.toString('base64'),
    },
    null,
    2
  );
}

export default async function handler(req, res) {
  applySecurityHeaders(req, res, {
    methods: 'GET, POST, OPTIONS',
    headers: 'Content-Type, Authorization, X-TaskHub-Token',
  });

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const authCheck = isAuthorizedCronOrAdmin(req);
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }

  try {
    const supabaseClient = getSupabaseServerClient();

    let tasks = [];
    let notes = [];
    let costs = { zus: 1600, tax: 1500, other: 0 };
    let fixedBills = [];
    let monthlyBills = {};
    let portfolio = [];
    let clients = [];
    let salesInvoices = [];
    let mortgageConfig = null;
    let mortgagePayments = [];
    let lastBackupMonth = null;
    let cloudEmailSettings = null;

    const now = new Date();
    const curYear = now.getFullYear();
    const curMonth = now.getMonth() + 1;
    const currentYm = `${curYear}-${String(curMonth).padStart(2, '0')}`;

    const BACKUP_KEYS = [
      'tasks',
      'notes',
      'costs',
      'fixed_bills',
      'monthly_bills',
      'portfolio',
      'clients',
      'invoices',
      'mortgage_config',
      'mortgage_payments',
      'last_backup_email_month',
      'email_settings',
    ];

    const { data, error } = await supabaseClient
      .from('taskhub_state')
      .select('key, data')
      .in('key', BACKUP_KEYS);

    if (!error && Array.isArray(data)) {
      for (const item of data) {
        if (item.key === 'tasks' && Array.isArray(item.data)) tasks = item.data;
        if (item.key === 'notes' && Array.isArray(item.data)) notes = item.data;
        if (item.key === 'costs' && item.data) costs = item.data;
        if (item.key === 'fixed_bills' && Array.isArray(item.data)) fixedBills = item.data;
        if (item.key === 'monthly_bills' && item.data) monthlyBills = item.data;
        if (item.key === 'portfolio' && Array.isArray(item.data)) portfolio = item.data;
        if (item.key === 'clients' && Array.isArray(item.data)) clients = item.data;
        if (item.key === 'invoices' && Array.isArray(item.data)) salesInvoices = item.data;
        if (item.key === 'mortgage_config' && item.data) mortgageConfig = item.data;
        if (item.key === 'mortgage_payments' && Array.isArray(item.data)) mortgagePayments = item.data;
        if (item.key === 'last_backup_email_month') lastBackupMonth = item.data;
        if (item.key === 'email_settings' && item.data) cloudEmailSettings = item.data;
      }
    }

    // Stop if backup was ALREADY sent this month (unless forced by authenticated admin)
    if (lastBackupMonth === currentYm && !(authCheck.actor === 'admin' && req.query?.force === 'true')) {
      return res.status(200).json({
        success: true,
        skipped: true,
        message: `Miesięczna kopia zapasowa za ${currentYm} została już wysłana w tym miesiącu.`,
      });
    }

    const resendApiKey = String(
      process.env.RESEND_API_KEY ||
        process.env.VITE_RESEND_API_KEY ||
        cloudEmailSettings?.resendApiKey ||
        ''
    ).trim();

    if (!resendApiKey) {
      return res.status(500).json({
        success: false,
        error: 'Brak klucza RESEND_API_KEY (ustaw w zmiennych środowiskowych Vercel lub w Ustawieniach TaskHub).',
      });
    }

    const recipient =
      process.env.BACKUP_RECIPIENT_EMAIL ||
      process.env.RESEND_RECIPIENT_EMAIL ||
      cloudEmailSettings?.recipientEmail ||
      DEFAULT_RECIPIENT_EMAIL;

    const dateStr = now.toISOString().split('T')[0];

    // Explicitly exclude credentials, secrets, API keys, and auth hashes from backup
    const backupObject = {
      version: 2,
      source: 'TaskHub Cloud Cron Backup',
      exportedAt: now.toISOString(),
      tasks,
      notes,
      costs,
      fixedBills,
      monthlyBills,
      portfolio,
      clients,
      salesInvoices,
      mortgageConfig,
      mortgagePayments,
    };

    const rawJson = JSON.stringify(backupObject, null, 2);
    const encryptionKey = String(process.env.BACKUP_ENCRYPTION_KEY || '').trim();
    const isEncrypted = encryptionKey.length >= 16;

    const finalContent = isEncrypted ? encryptBackupJson(rawJson, encryptionKey) : rawJson;
    const filename = isEncrypted
      ? `taskhub-backup-${dateStr}.enc.json`
      : `taskhub-backup-${dateStr}.json`;

    const base64Content = Buffer.from(finalContent, 'utf8').toString('base64');
    const fileSizeBytes = Buffer.byteLength(finalContent, 'utf8');
    const fileSizeFormatted = `${(fileSizeBytes / 1024).toFixed(1)} KB`;

    const formattedDate = now.toLocaleDateString('pl-PL', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });

    const securityBadge = isEncrypted
      ? `<p style="color: #7ec29a; font-size: 12px; margin-top: 12px;">🔒 Załącznik jest zaszyfrowany (AES-256-GCM). Odszyfrujesz go lokalnie skryptem <code>scripts/decrypt-backup.mjs</code> używając swojego <code>BACKUP_ENCRYPTION_KEY</code>.</p>`
      : `<p style="color: #d99b5a; font-size: 12px; margin-top: 12px;">⚠️ Kopia nie jest zaszyfrowana. Ustaw zmienną <code>BACKUP_ENCRYPTION_KEY</code> w Vercel, aby automatycznie szyfrować załącznik AES-256-GCM.</p>`;

    const html = `
      <div style="margin: 0; padding: 24px; background-color: #0b0806; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f5ede4;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #140f0c; border: 1px solid #2e231c; border-radius: 20px; overflow: hidden; padding: 30px;">
          <h2 style="color: #d99b5a; margin-top: 0;">📦 Miesięczna Kopia Zapasowa TaskHub (Połowa Miesiąca)</h2>
          <p style="color: #c7b8aa; font-size: 14px; line-height: 1.6;">
            Cześć Jakub! Poniżej comiesięczna kopia zapasowa Twojej bazy TaskHub wygenerowana w połowie miesiąca (bez haseł i kluczy API).
          </p>
          <ul style="color: #f5ede4; font-size: 13px; line-height: 1.8;">
            <li>Data wygenerowania: <strong>${formattedDate}</strong></li>
            <li>Rozmiar pliku: <strong>${fileSizeFormatted}</strong></li>
            <li>Liczba zleceń: <strong>${tasks.length}</strong></li>
            <li>Liczba klientów CRM: <strong>${clients.length}</strong></li>
            <li>Liczba faktur: <strong>${salesInvoices.length}</strong></li>
            <li>Szyfrowanie załącznika: <strong>${isEncrypted ? 'AES-256-GCM (aktywne)' : 'wyłączone'}</strong></li>
          </ul>
          ${securityBadge}
        </div>
      </div>
    `;

    const resendResp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'TaskHub <onboarding@resend.dev>',
        to: [recipient],
        subject: `📦 [TaskHub] Miesięczna kopia zapasowa (${formattedDate}${isEncrypted ? ' • Szyfrowana' : ''})`,
        html,
        attachments: [
          {
            filename,
            content: base64Content,
          },
        ],
      }),
    });

    const dataRes = await resendResp.json();
    if (!resendResp.ok) {
      return res.status(resendResp.status).json({
        success: false,
        error: sanitizeErrorMessage(dataRes?.message || 'Błąd Resend API'),
      });
    }

    try {
      await supabaseClient.from('taskhub_state').upsert(
        {
          key: 'last_backup_email_month',
          data: currentYm,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      );
    } catch {}

    return res.status(200).json({
      success: true,
      emailId: dataRes.id,
      filename,
      encrypted: isEncrypted,
      size: fileSizeFormatted,
      tasksCount: tasks.length,
      clientsCount: clients.length,
    });
  } catch (error) {
    console.error('api/cron-backup error:', sanitizeErrorMessage(error?.message));
    return res.status(500).json({ error: 'Błąd generowania kopii zapasowej' });
  }
}
