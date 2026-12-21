// Shared internal helper (not exposed as a public Vercel route under api/_lib/)
// Sends polished HTML emails with hidden clickable links + official JC Studio signature
// via Jakub's jc.visualization.studio@gmail.com Google Apps Script stored in Supabase ("client_gmail_settings").

import { readStateKeyRest } from './driveReviewSync.js';

export const CLIENT_GMAIL_SETTINGS_KEY = 'client_gmail_settings';

export const JC_STUDIO_HTML_SIGNATURE = `
<div style="margin-top:20px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:600px; max-width:600px; background-color:transparent; border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt; font-family:'Raleway', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; color:#181B18;">
  <tr>
    <td style="padding:16px 0; background-color:transparent;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%; border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt;">
        <tr>
          <td width="120" valign="bottom" align="left" style="width:120px; padding:16px 42px 0 0; vertical-align:bottom;">
            <img src="https://task-hub-pied-delta.vercel.app/logo-jc-studio.png" alt="jc studio" width="120" height="100" border="0" style="display:block; width:120px; height:100px; border:0; outline:none; text-decoration:none;">
          </td>
          <td valign="top" align="left" style="border-left:2px solid #8CA168; padding:6px 0 0 22px; vertical-align:top;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%; border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt;">
              <tr>
                <td style="padding:0 0 11px 0; font-family:'Raleway', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; font-size:20px; line-height:24px; font-weight:500; color:#181B18; letter-spacing:0.1px;">
                  Jakub Cieślik
                </td>
              </tr>
              <tr>
                <td style="padding:0 0 16px 0; font-family:'Raleway', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; font-size:12px; line-height:16px; font-weight:400; color:#181B18;">
                  Wizualizacje architektoniczne
                </td>
              </tr>
              <tr>
                <td style="padding:0 0 12px 0; font-family:'Raleway', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; font-size:18px; line-height:22px; font-weight:400; color:#8CA168; letter-spacing:0.4px;">
                  <a href="tel:+48600113078" style="color:#8CA168; text-decoration:none;"><span style="color:#8CA168; text-decoration:none;">600 113 078</span></a>
                </td>
              </tr>
              <tr>
                <td style="padding:0 0 13px 0; font-size:1px; line-height:1px;">
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%; border-collapse:collapse;">
                    <tr>
                      <td height="1" bgcolor="#CFD2C7" style="height:1px; background-color:#CFD2C7; font-size:1px; line-height:1px;">&nbsp;</td>
                    </tr>
                  </table>
                </td>
              </tr>
              <tr>
                <td style="padding:0; font-family:'Raleway', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; font-size:12px; line-height:15px; font-weight:400; color:#181B18;">
                  Shaping spaces that don't exist&mdash;yet.
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</div>`;

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildTaskEmailContent({ type, task, targetUrl, round = 1, customSubject, customIntro }) {
  const projectTitle = task.title || 'Projekt JC Studio';
  let subject = '';
  let linkLabel = '';
  let intro = '';
  let outro = '';

  if (type === 'materials_upload') {
    subject = customSubject || `Przekazanie materiałów do projektu – ${projectTitle}`;
    linkLabel = 'Prześlij materiały do projektu';
    intro =
      customIntro ||
      `Dzień dobry,\n\ndziękuję za akceptację wyceny dla projektu „${projectTitle}”! Poniżej przesyłam link do wygodnego przekazania materiałów (rzuty DWG/PDF, wytyczne, zdjęcia działki lub inspiracje):`;
    outro =
      'Wystarczy wpisać swoje imię/e-mail i przeciągnąć pliki na stronę (bez zakładania konta i bez limitów jak na WeTransfer).\n\nPo przesłaniu materiałów od razu startuję z pracą.\n\nPozdrawiam,\nJakub Cieślik';
  } else if (type === 'client_review') {
    const isRevision = round >= 2;
    subject =
      customSubject ||
      (isRevision
        ? `Poprawione ujęcia (Runda ${round}) – ${projectTitle}`
        : `Panel korekt ujęć – ${projectTitle} (Runda ${round})`);
    linkLabel = 'Panel korekt wizualizacji';
    intro =
      customIntro ||
      (isRevision
        ? `Dzień dobry,\n\nprzesyłam poprawione ujęcia dla projektu „${projectTitle}” (Runda ${round}). Nowe kadry są już dostępne pod poniższym linkiem:`
        : `Dzień dobry,\n\nzałączam link do prywatnego podglądu ujęć dla projektu „${projectTitle}” (Runda ${round}):`);
    outro =
      'Na stronie można wygodnie obejrzeć wizualizacje, zaznaczyć wybrane miejsca bezpośrednio na ujęciach (lub narysować / wpisać uwagi obok każdego kadru), a na końcu przesłać je do mnie przyciskiem „Wyślij uwagi do studia” lub zaakceptować gotowe ujęcia.\n\nW razie pytań jestem do dyspozycji.\n\nPozdrawiam,\nJakub Cieślik';
  } else {
    // finals
    subject = customSubject || `Finalne wizualizacje 4K – ${projectTitle}`;
    linkLabel = 'Pobierz finalne wizualizacje 4K (Dysk Google)';
    intro =
      customIntro ||
      `Dzień dobry,\n\ndziękuję za akceptację projektu „${projectTitle}”! Poniżej przesyłam link do folderu z gotowymi wizualizacjami w pełnej rozdzielczości 4K:`;
    outro =
      'W razie potrzeby dodatkowych formatów lub pytań proszę o kontakt.\n\nPozdrawiam,\nJakub Cieślik';
  }

  const introHtml = escapeHtml(intro).replace(/\n/g, '<br/>');
  const outroHtml = escapeHtml(outro).replace(/\n/g, '<br/>');
  const linkHtml = `<a href="${escapeHtml(targetUrl)}" style="color:#2b6cb0; font-weight:600; text-decoration:underline;">${escapeHtml(linkLabel)}</a>`;

  const htmlBody = `<div style="font-family:'Segoe UI', Arial, sans-serif; font-size:14px; line-height:1.6; color:#181B18;">
  <p style="margin:0 0 14px 0;">${introHtml}</p>
  <p style="margin:0 0 16px 0;">👉 ${linkHtml}</p>
  <p style="margin:0;">${outroHtml}</p>
</div>${JC_STUDIO_HTML_SIGNATURE}`;

  const textBody = `${intro}\n\n👉 ${linkLabel}: ${targetUrl}\n\n${outro}`;

  return { subject, linkLabel, htmlBody, textBody };
}

export async function sendClientGmailEmail({ to, subject, htmlBody, textBody }) {
  const stored = await readStateKeyRest(CLIENT_GMAIL_SETTINGS_KEY);
  const webAppUrl = typeof stored?.webAppUrl === 'string' ? stored.webAppUrl.trim() : '';
  const secret = typeof stored?.secret === 'string' ? stored.secret.trim() : '';

  if (!webAppUrl || !secret) {
    throw new Error('Client Gmail bridge is not configured in TaskHub Settings (client_gmail_settings).');
  }

  const response = await fetch(webAppUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      secret,
      action: 'send',
      to,
      subject,
      htmlBody,
      textBody,
      senderName: 'Jakub Cieślik – JC Studio',
    }),
  });

  const rawText = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(`Unexpected response from Client Gmail bridge (HTTP ${response.status}).`);
  }

  if (!parsed?.ok) {
    throw new Error(parsed?.error || 'Failed to send email via jc.visualization.studio@gmail.com bridge.');
  }

  return {
    sender: parsed.sender || stored?.senderEmail || 'jc.visualization.studio@gmail.com',
    sentAt: new Date().toISOString(),
  };
}
