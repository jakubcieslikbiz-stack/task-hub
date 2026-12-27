import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Settings,
  KeyRound,
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Sparkles,
  Cloud,
  RefreshCw,
  Smartphone,
  Copy,
  Check,
  Download,
  Upload,
  ShieldCheck,
  Cpu,
  Database,
  DollarSign,
  Info,
  CheckSquare,
  User,
  StickyNote,
  Volume2,
  VolumeX,
  Mail,
  Bell,
  Mic,
  FolderOpen,
  ExternalLink,
  Code2,
  FileCheck2,
  FileText,
  Trash2,
  Users,
} from 'lucide-react';
import { RemindersScheduleView } from './RemindersScheduleView';
import { MonthlyReportModal } from './MonthlyReportModal';
import { calculateMonthlyBillsSummary, DEFAULT_FIXED_BILLS } from '../data/fixedBills';
import {
  generateMonthlyReport,
  getStoredMonthlyReports,
  saveMonthlyReport,
  deleteMonthlyReport,
} from '../lib/monthlyReport';
import {
  buildGoogleAppsScriptCode,
  DEFAULT_DRIVE_ROOT_FOLDER,
  fetchDriveSettingsFromCloud,
  generateDriveSecret,
  getLocalDriveSettings,
  saveDriveSettingsToCloud,
  testDriveBridgeConnection,
} from '../lib/clientUpload';
import {
  buildClientGmailScriptCode,
  DEFAULT_TEST_RECIPIENT_EMAIL,
  fetchClientGmailSettingsFromCloud,
  generateClientGmailSecret,
  getLocalClientGmailSettings,
  saveClientGmailSettingsToCloud,
  sendDirectClientEmail,
  STUDIO_SENDER_EMAIL,
  testClientGmailConnection,
} from '../lib/clientGmail';
import {
  hashPassword,
  verifyPassword,
  saveStoredCredentials,
  backendChangePassword,
  type AuthCredentials,
} from '../lib/auth';
import { getAuthHeaders } from '../lib/cloudState';
import {
  getStoredResendKey,
  setStoredResendKey,
  getStoredRecipientEmail,
  setStoredRecipientEmail,
  sendTestEmail,
  syncEmailSettingsToCloud,
} from '../lib/email';
import type { MonthlyCosts, MonthlyReport, Task, FixedBillItem, MonthlyBillsData } from '../types';

interface SettingsViewProps {
  // Auth & Security
  storedCredentials: AuthCredentials | null;
  onCredentialsUpdated: (newCreds: AuthCredentials) => Promise<void> | void;
  onLockApp: () => void;
  // AI Settings
  apiKey: string;
  onSaveApiKey: (newKey: string) => void;
  // Cloud & Sync
  cloudSynced: boolean;
  isSyncing: boolean;
  onForceSync: () => Promise<void>;
  localIp?: string;
  // Backup & Data
  onExportData: () => void;
  onImportData: () => void;
  onSendBackupEmail?: () => Promise<{ success: boolean; error?: string; filename?: string; stats?: any }>;
  tasksCount: number;
  personalCount: number;
  notesCount: number;
  // Finances defaults
  costs: MonthlyCosts;
  onSaveCosts: (newCosts: MonthlyCosts) => void;
  // Harmonogram Powiadomień (osobna sekcja w Ustawieniach)
  tasks?: Task[];
  fixedBills?: FixedBillItem[];
  monthlyBills?: MonthlyBillsData;
  monthlyReports?: MonthlyReport[];
  clientsCount?: number;
  onUpdateTask?: (task: Task) => void;
  onAddTask?: (task: any) => void;
  onNavigateToPersonal?: () => void;
  onNavigateToClients?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  storedCredentials,
  onCredentialsUpdated,
  onLockApp,
  apiKey,
  onSaveApiKey,
  cloudSynced,
  isSyncing,
  onForceSync,
  localIp,
  onExportData,
  onImportData,
  onSendBackupEmail,
  tasksCount,
  personalCount,
  notesCount,
  costs,
  onSaveCosts,
  tasks = [],
  fixedBills = [],
  monthlyBills = {},
  monthlyReports,
  clientsCount = 0,
  onUpdateTask,
  onAddTask,
  onNavigateToPersonal,
  onNavigateToClients,
}) => {
  // Monthly Reports Archive (moved from FinancesView to SettingsView)
  const [reports, setReports] = useState<MonthlyReport[]>(() =>
    monthlyReports && monthlyReports.length > 0 ? monthlyReports : getStoredMonthlyReports()
  );
  const [activeReport, setActiveReport] = useState<MonthlyReport | null>(null);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);

  useEffect(() => {
    if (monthlyReports && monthlyReports.length > 0) {
      setReports(monthlyReports);
    } else {
      setReports(getStoredMonthlyReports());
    }
  }, [monthlyReports]);

  const nowForReport = new Date();
  const reportYear = nowForReport.getFullYear();
  const reportMonth = nowForReport.getMonth(); // 0-indexed
  const reportDaysInMonth = new Date(reportYear, reportMonth + 1, 0).getDate();
  const nextScheduledReportStr = `${reportDaysInMonth}.${String(reportMonth + 1).padStart(2, '0')}.${reportYear} o 23:59 (auto serwer)`;

  const handleGeneratePreviewReport = () => {
    const ym = `${reportYear}-${String(reportMonth + 1).padStart(2, '0')}`;
    const billsForMonth = monthlyBills?.[ym] || {};
    const { total: monthlyBillsTotal } = calculateMonthlyBillsSummary(
      fixedBills.length > 0 ? fixedBills : DEFAULT_FIXED_BILLS,
      billsForMonth
    );
    const effectiveCosts =
      monthlyBillsTotal > 0 ? { zus: monthlyBillsTotal, tax: 0 } : costs;
    const report = generateMonthlyReport(reportYear, reportMonth + 1, tasks, effectiveCosts, false);
    const updated = saveMonthlyReport(report);
    setReports(updated);
    setActiveReport(report);
    setIsReportModalOpen(true);
  };

  const handleOpenReport = (rep: MonthlyReport) => {
    setActiveReport(rep);
    setIsReportModalOpen(true);
  };

  const handleDeleteReport = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.confirm('Czy na pewno chcesz usunąć ten zarchiwizowany raport?')) {
      const updated = deleteMonthlyReport(id);
      setReports(updated);
    }
  };
  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [isPasswordLoading, setIsPasswordLoading] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState(false);

  // API Key state
  const [inputApiKey, setInputApiKey] = useState(apiKey);
  const [showApiKey, setShowApiKey] = useState(false);
  const [isTestingApiKey, setIsTestingApiKey] = useState(false);
  const [apiKeyStatus, setApiKeyStatus] = useState<{
    type: 'success' | 'error' | null;
    message: string;
  }>({ type: null, message: '' });

  // Voice & Email states (moved from floating main bar to Settings)
  const [voiceResponseEnabled, setVoiceResponseEnabled] = useState<boolean>(() => {
    return localStorage.getItem('taskhub_voice_enabled') !== 'false';
  });

  const handleToggleVoiceResponse = (enabled: boolean) => {
    setVoiceResponseEnabled(enabled);
    localStorage.setItem('taskhub_voice_enabled', String(enabled));
    window.dispatchEvent(new Event('taskhub_voice_changed'));
  };

  const [resendKeyInput, setResendKeyInput] = useState(() => getStoredResendKey());
  const [showResendKey, setShowResendKey] = useState(false);
  const [recipientEmailInput, setRecipientEmailInput] = useState(() => getStoredRecipientEmail());
  const [isTestingEmail, setIsTestingEmail] = useState(false);
  const [isSendingBrief, setIsSendingBrief] = useState(false);
  const [morningBriefEnabled, setMorningBriefEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('taskhub_morning_brief_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [uploadEmailEnabled, setUploadEmailEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('taskhub_upload_email_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [reviewFeedbackEmailEnabled, setReviewFeedbackEmailEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('taskhub_review_feedback_email_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [emailStatus, setEmailStatus] = useState<{ type: 'success' | 'error' | null; message: string }>({
    type: null,
    message: '',
  });

  // Google Drive Bridge (Odbiór materiałów od klientów → Dysk Google)
  const [driveWebAppUrl, setDriveWebAppUrl] = useState<string>(() => getLocalDriveSettings()?.webAppUrl || '');
  const [driveSecret, setDriveSecret] = useState<string>(
    () => getLocalDriveSettings()?.secret || generateDriveSecret()
  );
  const [driveRootFolder, setDriveRootFolder] = useState<string>(
    () => getLocalDriveSettings()?.rootFolderName || DEFAULT_DRIVE_ROOT_FOLDER
  );
  const [showDriveScript, setShowDriveScript] = useState(false);
  const [copiedDriveScript, setCopiedDriveScript] = useState(false);
  const [isTestingDrive, setIsTestingDrive] = useState(false);
  const [driveStatus, setDriveStatus] = useState<{ type: 'success' | 'error' | null; message: string }>({
    type: null,
    message: '',
  });

  // Direct Client Gmail Sender (jc.visualization.studio@gmail.com)
  const [clientGmailUrl, setClientGmailUrl] = useState<string>(
    () => getLocalClientGmailSettings()?.webAppUrl || ''
  );
  const [clientGmailSecret, setClientGmailSecret] = useState<string>(
    () => getLocalClientGmailSettings()?.secret || generateClientGmailSecret()
  );
  const [showClientGmailScript, setShowClientGmailScript] = useState(false);
  const [copiedClientGmailScript, setCopiedClientGmailScript] = useState(false);
  const [isTestingClientGmail, setIsTestingClientGmail] = useState(false);
  const [isSendingClientGmailTest, setIsSendingClientGmailTest] = useState(false);
  const [clientGmailStatus, setClientGmailStatus] = useState<{
    type: 'success' | 'error' | null;
    message: string;
  }>({ type: null, message: '' });

  useEffect(() => {
    let mounted = true;
    fetchDriveSettingsFromCloud().then((saved) => {
      if (!mounted || !saved) return;
      if (saved.webAppUrl) setDriveWebAppUrl(saved.webAppUrl);
      if (saved.secret) setDriveSecret(saved.secret);
      if (saved.rootFolderName) setDriveRootFolder(saved.rootFolderName);
    });
    fetchClientGmailSettingsFromCloud().then((saved) => {
      if (!mounted || !saved) return;
      if (saved.webAppUrl) setClientGmailUrl(saved.webAppUrl);
      if (saved.secret) setClientGmailSecret(saved.secret);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const clientGmailScriptCode = buildClientGmailScriptCode(clientGmailSecret);

  const handleCopyClientGmailScript = () => {
    navigator.clipboard.writeText(clientGmailScriptCode);
    setCopiedClientGmailScript(true);
    setTimeout(() => setCopiedClientGmailScript(false), 2400);
  };

  const handleSaveAndTestClientGmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const urlTrim = clientGmailUrl.trim();
    if (!urlTrim.startsWith('https://script.google.com/macros/s/')) {
      setClientGmailStatus({
        type: 'error',
        message: 'Wklej poprawny adres Web App z konta jc.visualization.studio@gmail.com (https://script.google.com/macros/s/.../exec).',
      });
      return;
    }

    setIsTestingClientGmail(true);
    setClientGmailStatus({ type: null, message: '' });
    try {
      const cfg = {
        webAppUrl: urlTrim,
        secret: clientGmailSecret.trim() || generateClientGmailSecret(),
        senderEmail: STUDIO_SENDER_EMAIL,
      };
      const saveRes = await saveClientGmailSettingsToCloud(cfg);
      if (!saveRes.ok) {
        setClientGmailStatus({ type: 'error', message: saveRes.error || 'Błąd zapisu ustawień.' });
        return;
      }
      const pingRes = await testClientGmailConnection(cfg);
      if (pingRes.ok) {
        setClientGmailStatus({
          type: 'success',
          message: pingRes.message || `Połączono z Gmail (${STUDIO_SENDER_EMAIL})!`,
        });
      } else {
        setClientGmailStatus({
          type: 'error',
          message: pingRes.error || 'Zapisano adres, ale test połączenia nie powiódł się.',
        });
      }
    } finally {
      setIsTestingClientGmail(false);
    }
  };

  const handleSendSampleClientGmailTest = async () => {
    setIsSendingClientGmailTest(true);
    setClientGmailStatus({ type: null, message: '' });
    try {
      const res = await sendDirectClientEmail({
        to: DEFAULT_TEST_RECIPIENT_EMAIL,
        subject: 'Test wysyłki z TaskHub – JC Studio',
        plainBody:
          'Dzień dobry,\n\nto jest wiadomość testowa wysłana bezpośrednio z TaskHuba z konta jc.visualization.studio@gmail.com.\n\nPozdrawiam,\nJakub Cieślik',
        htmlBody: `<div style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.65; color: #222222;">
  <p style="margin: 0 0 12px;">Dzień dobry,</p>
  <p style="margin: 0 0 12px;">to jest <strong>wiadomość testowa</strong> wysłana jednym kliknięciem prosto z TaskHuba z konta <code>${STUDIO_SENDER_EMAIL}</code> wraz z Twoją oficjalną stopką firmową.</p>
  <p style="margin: 0 0 14px;">👉 <a href="https://task-hub-pied-delta.vercel.app/portfolio" style="color: #1f7a4c; font-weight: 600; text-decoration: underline;">Przykładowy ukryty link (Portfolio JC Studio)</a></p>
  <p style="margin: 0;">Pozdrawiam,<br>Jakub Cieślik</p>
</div>`,
        includeSignature: true,
      });
      if (res.ok) {
        setClientGmailStatus({
          type: 'success',
          message: `Wysłano mail testowy ze stopką na ${res.sentTo} (nadawca: ${res.senderEmail})! Sprawdź skrzynkę.`,
        });
      } else {
        setClientGmailStatus({
          type: 'error',
          message: res.error || 'Nie udało się wysłać maila testowego.',
        });
      }
    } finally {
      setIsSendingClientGmailTest(false);
    }
  };

  const driveScriptCode = buildGoogleAppsScriptCode(driveSecret, driveRootFolder);

  const handleCopyDriveScript = () => {
    navigator.clipboard.writeText(driveScriptCode);
    setCopiedDriveScript(true);
    setTimeout(() => setCopiedDriveScript(false), 2400);
  };

  const handleSaveAndTestDrive = async (e: React.FormEvent) => {
    e.preventDefault();
    const urlTrim = driveWebAppUrl.trim();
    if (!urlTrim.startsWith('https://script.google.com/macros/s/')) {
      setDriveStatus({
        type: 'error',
        message: 'Wklej poprawny adres wdrożonej aplikacji internetowej zaczynający się od https://script.google.com/macros/s/...',
      });
      return;
    }

    setIsTestingDrive(true);
    setDriveStatus({ type: null, message: '' });
    try {
      const settingsObj = {
        webAppUrl: urlTrim,
        secret: driveSecret.trim() || generateDriveSecret(),
        rootFolderName: driveRootFolder.trim() || DEFAULT_DRIVE_ROOT_FOLDER,
      };
      const saveRes = await saveDriveSettingsToCloud(settingsObj);
      if (!saveRes.ok) {
        setDriveStatus({ type: 'error', message: saveRes.error || 'Nie udało się zapisać ustawień.' });
        return;
      }

      const pingRes = await testDriveBridgeConnection(settingsObj);
      if (pingRes.ok) {
        setDriveStatus({
          type: 'success',
          message: pingRes.message || 'Połączono z Dyskiem Google! Gotowe do odbioru plików od klientów.',
        });
      } else {
        setDriveStatus({
          type: 'error',
          message: pingRes.error || 'Zapisano adres, ale test połączenia z Google Apps Script nie powiódł się.',
        });
      }
    } finally {
      setIsTestingDrive(false);
    }
  };

  const handleToggleMorningBrief = async (enabled: boolean) => {
    setMorningBriefEnabled(enabled);
    try {
      localStorage.setItem('taskhub_morning_brief_enabled', String(enabled));
    } catch {}
    syncEmailSettingsToCloud(
      resendKeyInput.trim() || undefined,
      recipientEmailInput.trim() || undefined,
      enabled
    );
  };

  const handleToggleUploadEmail = (enabled: boolean) => {
    setUploadEmailEnabled(enabled);
    try {
      localStorage.setItem('taskhub_upload_email_enabled', String(enabled));
    } catch {}
    syncEmailSettingsToCloud(
      resendKeyInput.trim() || undefined,
      recipientEmailInput.trim() || undefined,
      morningBriefEnabled,
      { uploadEmailEnabled: enabled, reviewFeedbackEmailEnabled }
    );
  };

  const handleToggleReviewFeedbackEmail = (enabled: boolean) => {
    setReviewFeedbackEmailEnabled(enabled);
    try {
      localStorage.setItem('taskhub_review_feedback_email_enabled', String(enabled));
    } catch {}
    syncEmailSettingsToCloud(
      resendKeyInput.trim() || undefined,
      recipientEmailInput.trim() || undefined,
      morningBriefEnabled,
      { uploadEmailEnabled, reviewFeedbackEmailEnabled: enabled }
    );
  };

  const handleSendMorningBriefNow = async () => {
    setIsSendingBrief(true);
    setEmailStatus({ type: null, message: '' });
    try {
      const res = await fetch('/api/cron-morning-brief?force=true', {
        method: 'POST',
        headers: getAuthHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setEmailStatus({
          type: 'success',
          message: `Poranny Briefing wysłany na adres: ${data.recipient || recipientEmailInput}!`,
        });
      } else {
        setEmailStatus({
          type: 'error',
          message: data.error || `Błąd wysyłki briefingu (HTTP ${res.status})`,
        });
      }
    } catch (err: any) {
      setEmailStatus({
        type: 'error',
        message: err?.message || 'Błąd połączenia z serwerem briefingu.',
      });
    } finally {
      setIsSendingBrief(false);
    }
  };

  const handleSaveEmailSettings = () => {
    setStoredResendKey(resendKeyInput);
    setStoredRecipientEmail(recipientEmailInput);
    setEmailStatus({ type: 'success', message: 'Zapisano ustawienia powiadomień e-mail!' });
    setTimeout(() => setEmailStatus({ type: null, message: '' }), 3000);
  };

  const handleTestEmailSend = async () => {
    setIsTestingEmail(true);
    setEmailStatus({ type: null, message: '' });
    try {
      setStoredResendKey(resendKeyInput);
      setStoredRecipientEmail(recipientEmailInput);
      const res = await sendTestEmail();
      if (res.success) {
        setEmailStatus({ type: 'success', message: `Wysłano e-mail testowy na adres: ${recipientEmailInput}!` });
      } else {
        setEmailStatus({ type: 'error', message: res.error || 'Błąd wysyłki e-maila' });
      }
    } catch (err: any) {
      setEmailStatus({ type: 'error', message: err.message || 'Wystąpił błąd podczas wysyłania' });
    } finally {
      setIsTestingEmail(false);
    }
  };

  // Backup Email state
  const [isSendingBackupEmail, setIsSendingBackupEmail] = useState(false);
  const [backupEmailStatus, setBackupEmailStatus] = useState<{
    type: 'success' | 'error' | null;
    message: string;
  }>({ type: null, message: '' });

  const handleSendBackupEmailNow = async () => {
    if (!onSendBackupEmail) return;
    setIsSendingBackupEmail(true);
    setBackupEmailStatus({ type: null, message: '' });
    try {
      const res = await onSendBackupEmail();
      if (res.success) {
        setBackupEmailStatus({
          type: 'success',
          message: `Wysłano kopię zapasową na adres: ${recipientEmailInput}! Sprawdź skrzynkę odbiorczą.`,
        });
      } else {
        setBackupEmailStatus({
          type: 'error',
          message: res.error || 'Błąd wysyłki kopii zapasowej na e-mail.',
        });
      }
    } catch (err: any) {
      setBackupEmailStatus({
        type: 'error',
        message: err.message || 'Wystąpił błąd podczas wysyłania kopii.',
      });
    } finally {
      setIsSendingBackupEmail(false);
    }
  };

  // Costs state
  const [zusCost, setZusCost] = useState(costs.zus.toString());
  const [taxCost, setTaxCost] = useState(costs.tax.toString());
  const [costsSuccess, setCostsSuccess] = useState(false);

  // Phone QR state
  const [copiedPhoneUrl, setCopiedPhoneUrl] = useState(false);
  const [syncSuccess, setSyncSuccess] = useState(false);

  // Mobile URL
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const isLocalhost = currentOrigin.includes('localhost') || currentOrigin.includes('127.0.0.1');
  const phoneUrl = isLocalhost ? `http://${localIp || '192.168.0.179'}:5173` : currentOrigin;

  // Handle Password Submit
  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);

    if (storedCredentials) {
      setIsPasswordLoading(true);
      const isCurrentValid = await verifyPassword(currentPassword, storedCredentials);
      if (!isCurrentValid) {
        setIsPasswordLoading(false);
        setPasswordError('Aktualne hasło jest nieprawidłowe.');
        return;
      }
    }

    if (newPassword.length < 4) {
      setIsPasswordLoading(false);
      setPasswordError('Nowe hasło musi mieć co najmniej 4 znaki.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setIsPasswordLoading(false);
      setPasswordError('Nowe hasła nie są identyczne.');
      return;
    }

    try {
      setIsPasswordLoading(true);

      // Backend sync if available
      try {
        await backendChangePassword(currentPassword, newPassword);
      } catch (backendErr: any) {
        if (backendErr?.message && !backendErr.message.includes('fetch')) {
          setPasswordError(backendErr.message);
          setIsPasswordLoading(false);
          return;
        }
      }

      // Hash with salt PBKDF2
      const { hash, salt } = await hashPassword(newPassword);
      const newCreds: AuthCredentials = {
        loginHash: storedCredentials?.loginHash,
        hash,
        salt,
        updatedAt: new Date().toISOString(),
      };

      saveStoredCredentials(newCreds);
      await onCredentialsUpdated(newCreds);

      setPasswordSuccess(true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => setPasswordSuccess(false), 3000);
    } catch (err: any) {
      setPasswordError(err?.message || 'Nie udało się zmienić hasła.');
    } finally {
      setIsPasswordLoading(false);
    }
  };

  // Handle Save API Key
  const handleSaveApiKey = () => {
    const trimmed = inputApiKey.trim();
    onSaveApiKey(trimmed);
    localStorage.setItem('openai_api_key', trimmed);
    setApiKeyStatus({
      type: 'success',
      message: 'Klucz API został pomyślnie zapisany!',
    });
    setTimeout(() => setApiKeyStatus({ type: null, message: '' }), 3000);
  };

  // Handle Test API Key
  const handleTestApiKey = async () => {
    const keyToTest = inputApiKey.trim() || apiKey.trim();
    if (!keyToTest) {
      setApiKeyStatus({ type: 'error', message: 'Wprowadź klucz OpenAI API przed testem.' });
      return;
    }

    setIsTestingApiKey(true);
    setApiKeyStatus({ type: null, message: '' });
    const startTime = Date.now();

    try {
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${keyToTest}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 5,
        }),
      });

      const latency = Date.now() - startTime;

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson?.error?.message || `Błąd OpenAI (${resp.status})`);
      }

      setApiKeyStatus({
        type: 'success',
        message: `Połączenie z OpenAI (gpt-4o-mini) aktywne! Czas odpowiedzi: ${latency} ms.`,
      });
    } catch (err: any) {
      setApiKeyStatus({
        type: 'error',
        message: `Błąd połączenia: ${err?.message || 'Nieprawidłowy klucz API.'}`,
      });
    } finally {
      setIsTestingApiKey(false);
    }
  };

  // Handle Save Costs
  const handleSaveCostsSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const zus = parseFloat(zusCost) || 0;
    const tax = parseFloat(taxCost) || 0;
    onSaveCosts({ zus, tax });
    setCostsSuccess(true);
    setTimeout(() => setCostsSuccess(false), 3000);
  };

  // Handle Force Sync
  const handleTriggerSync = async () => {
    try {
      await onForceSync();
      setSyncSuccess(true);
      setTimeout(() => setSyncSuccess(false), 3000);
    } catch {}
  };

  const [copiedVoiceUrl, setCopiedVoiceUrl] = useState(false);

  const voiceShortcutUrl = `${phoneUrl.replace(/\/$/, '')}/?voice=1`;

  const handleCopyPhoneUrl = () => {
    navigator.clipboard.writeText(phoneUrl);
    setCopiedPhoneUrl(true);
    setTimeout(() => setCopiedPhoneUrl(false), 2000);
  };

  const handleCopyVoiceUrl = () => {
    navigator.clipboard.writeText(voiceShortcutUrl);
    setCopiedVoiceUrl(true);
    setTimeout(() => setCopiedVoiceUrl(false), 2000);
  };

  return (
    <div className="space-y-7 animate-in fade-in duration-300 pb-16 max-w-5xl mx-auto">
      {/* Top Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#1c140e] via-[#150f0b] to-[#0c0907] border border-[#3d2c20]/80 p-6 sm:p-8 shadow-2xl">
        <div className="absolute top-0 right-0 -mr-16 -mt-16 w-64 h-64 bg-[#d99b5a]/10 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-[#2a1c12] text-[#d99b5a] border border-[#d99b5a]/30 shadow-inner">
              <Settings className="w-3.5 h-3.5" />
              <span>CENTRUM KONTROLI & USTAWIENIA</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#f5ede4]">
              Ustawienia Panelu JC Studio
            </h1>
            <p className="text-sm text-[#a89687] max-w-2xl leading-relaxed">
              Dostosuj bezpieczeństwo dostępu, klucze API sztucznej inteligencji, synchronizację z telefonem oraz kopie zapasowe swoich projektów.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
            <button
              onClick={onLockApp}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-medium bg-[#2a1411] hover:bg-[#381a16] text-[#e07a68] border border-[#52251e] shadow-lg transition-all active:scale-95"
              title="Zablokuj panel natychmiast"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Zablokuj panel</span>
            </button>
          </div>
        </div>

        {/* Status badges bar */}
        <div className="mt-6 pt-5 border-t border-[#2e2117] flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#140e0a] border border-[#2e2117] text-[#c4b5a5]">
            <ShieldCheck className="w-4 h-4 text-[#7ec29a]" />
            <span>Hasło: <strong className="text-[#f5ede4]">PBKDF2 (100k)</strong></span>
          </div>

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#140e0a] border border-[#2e2117] text-[#c4b5a5]">
            <Cloud className={`w-4 h-4 ${cloudSynced ? 'text-[#7ec29a]' : 'text-[#d99b5a]'}`} />
            <span>Chmura: <strong className="text-[#f5ede4]">{cloudSynced ? 'Aktywna na żywo' : 'Lokalna'}</strong></span>
          </div>

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#140e0a] border border-[#2e2117] text-[#c4b5a5]">
            <Cpu className="w-4 h-4 text-[#d99b5a]" />
            <span>Model AI: <strong className="text-[#f5ede4]">OpenAI GPT-4o-mini</strong></span>
          </div>
        </div>
      </div>

      {/* Grid of Settings Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* CARD 1: Bezpieczeństwo i Zmiana Hasła */}
        <div className="glass-panel border border-[#2b211a] rounded-3xl p-6 sm:p-7 shadow-xl space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#2e231c]">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-[#d99b5a]/10 text-[#d99b5a]">
                <KeyRound className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#f5ede4]">Bezpieczeństwo & Zmiana Hasła</h3>
                <p className="text-[11px] text-[#8c7b6d]">Kryptograficzne hashowanie PBKDF2</p>
              </div>
            </div>
            <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[#1f1712] text-[#7ec29a] border border-[#7ec29a]/30">
              Aktywne
            </span>
          </div>

          {passwordSuccess && (
            <div className="p-3.5 rounded-2xl bg-[#142318] border border-[#7ec29a]/40 text-[#7ec29a] text-xs flex items-center gap-2.5 animate-in fade-in duration-200">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Hasło zostało pomyślnie zmienione i zabezpieczone!</span>
            </div>
          )}

          {passwordError && (
            <div className="p-3.5 rounded-2xl bg-[#2b1212] border border-red-500/40 text-red-300 text-xs flex items-center gap-2.5 animate-in fade-in duration-200">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{passwordError}</span>
            </div>
          )}

          <form onSubmit={handlePasswordSubmit} className="space-y-3.5 text-xs">
            <div>
              <label className="block text-[11px] font-mono text-[#8c7b6d] uppercase mb-1">
                Aktualne hasło:
              </label>
              <input
                type={showPasswords ? 'text' : 'password'}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Wpisz obecne hasło"
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a] transition-colors"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-mono text-[#8c7b6d] uppercase mb-1">
                  Nowe hasło:
                </label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min. 4 znaki"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a] transition-colors"
                />
              </div>

              <div>
                <label className="block text-[11px] font-mono text-[#8c7b6d] uppercase mb-1">
                  Powtórz nowe hasło:
                </label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Powtórz hasło"
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a] transition-colors"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => setShowPasswords(!showPasswords)}
                className="text-[11px] text-[#8c7b6d] hover:text-[#f5ede4] flex items-center gap-1.5 transition-colors"
              >
                {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showPasswords ? 'Ukryj znaki' : 'Pokaż znaki hasła'}</span>
              </button>

              <button
                type="submit"
                disabled={isPasswordLoading}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-[#d99b5a] hover:bg-[#e2aa6e] text-[#120e0a] transition-all shadow-md active:scale-95 disabled:opacity-50"
              >
                {isPasswordLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Zapisz nowe hasło</span>
              </button>
            </div>
          </form>
        </div>

        {/* CARD 2: Klucz OpenAI API & Asystent AI */}
        <div className="glass-panel border border-[#2b211a] rounded-3xl p-6 sm:p-7 shadow-xl space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#2e231c]">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-[#d99b5a]/10 text-[#d99b5a]">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#f5ede4]">Sztuczna Inteligencja & OpenAI</h3>
                <p className="text-[11px] text-[#8c7b6d]">Asystent głosowy, szkice ofert i parsowanie</p>
              </div>
            </div>
            <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[#1f1712] text-[#d99b5a] border border-[#d99b5a]/30">
              gpt-4o-mini
            </span>
          </div>

          {apiKeyStatus.message && (
            <div
              className={`p-3.5 rounded-2xl text-xs flex items-center gap-2.5 animate-in fade-in duration-200 ${
                apiKeyStatus.type === 'success'
                  ? 'bg-[#142318] border border-[#7ec29a]/40 text-[#7ec29a]'
                  : 'bg-[#2b1212] border border-red-500/40 text-red-300'
              }`}
            >
              {apiKeyStatus.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{apiKeyStatus.message}</span>
            </div>
          )}

          <div className="space-y-3 text-xs">
            <div>
              <label className="block text-[11px] font-mono text-[#8c7b6d] uppercase mb-1">
                Twój klucz OpenAI API:
              </label>
              <div className="relative">
                <input
                  type={showApiKey ? 'text' : 'password'}
                  value={inputApiKey}
                  onChange={(e) => setInputApiKey(e.target.value)}
                  placeholder="sk-proj-..."
                  className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs font-mono text-[#f5ede4] focus:outline-none focus:border-[#d99b5a] transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey(!showApiKey)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#8c7b6d] hover:text-[#f5ede4] transition-colors"
                  title={showApiKey ? 'Ukryj klucz' : 'Pokaż klucz'}
                >
                  {showApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <p className="text-[11px] text-[#7a6b5e] leading-relaxed">
              Klucz jest bezpiecznie przechowywany w lokalnej pamięci Twojego urządzenia i służy do obsługi asystenta oraz ofert. Koszt zapytań jest minimalny (ułamki grosza).
            </p>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={handleTestApiKey}
                disabled={isTestingApiKey}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-[#251b14] hover:bg-[#33241b] text-[#d99b5a] border border-[#3d2c20] transition-colors active:scale-95 disabled:opacity-50"
              >
                {isTestingApiKey ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>Testuj połączenie</span>
              </button>

              <button
                type="button"
                onClick={handleSaveApiKey}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#d99b5a] hover:bg-[#e2aa6e] text-[#120e0a] transition-all shadow-md active:scale-95"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Zapisz klucz</span>
              </button>
            </div>

            {/* Voice Response Setting (Moved from main screen) */}
            <div className="pt-4 mt-2 border-t border-[#2e231c] flex items-center justify-between">
              <div>
                <span className="block text-[11px] font-mono text-[#8c7b6d] uppercase">
                  Odpowiedzi głosowe asystenta (Lektorka)
                </span>
                <p className="text-[11px] text-[#7a6b5e] mt-0.5">
                  Czytanie na głos odpowiedzi przez syntezator mowy
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleToggleVoiceResponse(!voiceResponseEnabled)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium transition-all ${
                  voiceResponseEnabled
                    ? 'bg-[#251b14] text-[#d99b5a] border border-[#d99b5a]/40 shadow-sm'
                    : 'bg-[#140f0c] text-[#7a6b5e] border border-[#2e231c]'
                }`}
              >
                {voiceResponseEnabled ? (
                  <>
                    <Volume2 className="w-3.5 h-3.5 text-[#d99b5a]" />
                    <span>Głos aktywny</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="w-3.5 h-3.5 text-[#7a6b5e]" />
                    <span>Wyciszony</span>
                  </>
                )}
              </button>
            </div>

            {/* Email Notifications (Resend API) */}
            <div className="pt-4 mt-2 border-t border-[#2e231c] space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="block text-[11px] font-mono text-[#8c7b6d] uppercase">
                    Powiadomienia E-mail (Resend)
                  </span>
                  <p className="text-[11px] text-[#7a6b5e] mt-0.5">
                    Wysyłka przypomnień o terminach zleceń i opłat
                  </p>
                </div>
                <div className="p-1.5 rounded-lg bg-[#251b14] text-[#d99b5a]">
                  <Mail className="w-3.5 h-3.5" />
                </div>
              </div>

              {emailStatus.message && (
                <div
                  className={`p-2.5 rounded-xl text-xs flex items-center gap-2 ${
                    emailStatus.type === 'success'
                      ? 'bg-[#142318] border border-[#7ec29a]/40 text-[#7ec29a]'
                      : 'bg-[#2b1212] border border-red-500/40 text-red-300'
                  }`}
                >
                  {emailStatus.type === 'success' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{emailStatus.message}</span>
                </div>
              )}

              <div>
                <label className="block text-[10px] font-mono text-[#7a6b5e] uppercase mb-1">
                  Adres e-mail odbiorcy powiadomień:
                </label>
                <input
                  type="email"
                  value={recipientEmailInput}
                  onChange={(e) => setRecipientEmailInput(e.target.value)}
                  placeholder="twoj.mail@example.com"
                  className="w-full px-3 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs font-mono text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
                />
              </div>

              <div>
                <label className="block text-[10px] font-mono text-[#7a6b5e] uppercase mb-1">
                  Klucz Resend API (opcjonalny, domyślnie wbudowany):
                </label>
                <div className="relative">
                  <input
                    type={showResendKey ? 'text' : 'password'}
                    value={resendKeyInput}
                    onChange={(e) => setResendKeyInput(e.target.value)}
                    placeholder="re_..."
                    className="w-full pl-3 pr-9 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs font-mono text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResendKey(!showResendKey)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8c7b6d] hover:text-[#f5ede4]"
                  >
                    {showResendKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleTestEmailSend}
                  disabled={isTestingEmail}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-[#251b14] hover:bg-[#33241b] text-[#d99b5a] border border-[#3d2c20] transition-colors active:scale-95 disabled:opacity-50"
                >
                  {isTestingEmail ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Mail className="w-3.5 h-3.5" />
                  )}
                  <span>Wyślij testowy e-mail</span>
                </button>

                <button
                  type="button"
                  onClick={handleSaveEmailSettings}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[#251b14] hover:bg-[#33241b] text-[#7ec29a] border border-[#7ec29a]/30 transition-colors active:scale-95"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Zapisz e-mail</span>
                </button>
              </div>

              {/* Codzienny Poranny Briefing o 8:30 */}
              <div className="pt-3 mt-3 border-t border-[#261d17] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="block text-[11px] font-mono text-[#d99b5a] uppercase">
                    ☕ Poranny Briefing — codziennie 8:30
                  </span>
                  <p className="text-[11px] text-[#7a6b5e] mt-0.5">
                    Deadliny, uwagi klientów, zaległe płatności i rachunki prosto na maila
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleSendMorningBriefNow}
                    disabled={isSendingBrief}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-medium bg-[#1f1712] hover:bg-[#2b2018] text-[#f1c38e] border border-[#3a2c22] transition-colors disabled:opacity-50"
                  >
                    {isSendingBrief ? <Loader2 className="w-3 h-3 animate-spin" /> : <Mail className="w-3 h-3" />}
                    <span>Wyślij teraz</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleMorningBrief(!morningBriefEnabled)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 transition-colors ${
                      morningBriefEnabled
                        ? 'bg-[#7ec29a] border-[#7ec29a]'
                        : 'bg-[#251b14] border-[#3d2f24]'
                    }`}
                    title={morningBriefEnabled ? 'Wyłącz Poranny Briefing e-mail' : 'Włącz Poranny Briefing e-mail'}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition mt-[2px] ${
                        morningBriefEnabled ? 'translate-x-5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Przełączniki wyciszania maili (gdy powiadomienia przejmuje Meta Muse) */}
              <div className="pt-3 mt-3 border-t border-[#261d17] space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <span className="block text-[11px] font-mono text-[#c9baa9] uppercase">
                      📂 Maile o materiałach (/upload)
                    </span>
                    <p className="text-[11px] text-[#7a6b5e] mt-0.5">
                      {uploadEmailEnabled
                        ? 'Wysyła e-mail po wrzuceniu plików przez klienta'
                        : 'Wyciszone — obsługuje Meta Muse przez list_events'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleUploadEmail(!uploadEmailEnabled)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 transition-colors ${
                      uploadEmailEnabled
                        ? 'bg-[#7ec29a] border-[#7ec29a]'
                        : 'bg-[#251b14] border-[#3d2f24]'
                    }`}
                    title={uploadEmailEnabled ? 'Wycisz maile o materiałach' : 'Włącz maile o materiałach'}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition mt-[2px] ${
                        uploadEmailEnabled ? 'translate-x-5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <span className="block text-[11px] font-mono text-[#c9baa9] uppercase">
                      💬 Maile o uwagach i akceptacjach (Panel Korekt)
                    </span>
                    <p className="text-[11px] text-[#7a6b5e] mt-0.5">
                      {reviewFeedbackEmailEnabled
                        ? 'Wysyła e-mail po uwagach lub akceptacji klienta'
                        : 'Wyciszone — obsługuje Meta Muse przez list_events'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleReviewFeedbackEmail(!reviewFeedbackEmailEnabled)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 transition-colors ${
                      reviewFeedbackEmailEnabled
                        ? 'bg-[#7ec29a] border-[#7ec29a]'
                        : 'bg-[#251b14] border-[#3d2f24]'
                    }`}
                    title={reviewFeedbackEmailEnabled ? 'Wycisz maile z Panelu Korekt' : 'Włącz maile z Panelu Korekt'}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition mt-[2px] ${
                        reviewFeedbackEmailEnabled ? 'translate-x-5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                <p className="text-[10px] text-[#6d5e53] leading-relaxed">
                  Wyciszenie dotyczy wyłącznie duplikujących maili do Ciebie — zdarzenia MCP (<code className="text-[#9e8f82]">list_events</code>) dla Muse oraz miesięczny backup nadal działają normalnie.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* CARD 3: Synchronizacja Chmury & Telefon QR */}
        <div className="glass-panel border border-[#2b211a] rounded-3xl p-6 sm:p-7 shadow-xl space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#2e231c]">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-[#7ec29a]/10 text-[#7ec29a]">
                <Cloud className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#f5ede4]">Chmura & Synchronizacja z Telefonem</h3>
                <p className="text-[11px] text-[#8c7b6d]">Baza Supabase w czasie rzeczywistym</p>
              </div>
            </div>
            <button
              onClick={handleTriggerSync}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-medium bg-[#1a130e] hover:bg-[#251b14] text-[#7ec29a] border border-[#7ec29a]/30 transition-colors"
              title="Wymuś synchronizację z bazą"
            >
              <RefreshCw className={`w-3 h-3 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Zapisywanie...' : 'Wymuś sync'}</span>
            </button>
          </div>

          {syncSuccess && (
            <div className="p-3 rounded-xl bg-[#142318] border border-[#7ec29a]/40 text-[#7ec29a] text-xs flex items-center gap-2">
              <Check className="w-4 h-4" />
              <span>Stan bazy został pomyślnie zsynchronizowany z chmurą!</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-center gap-5 pt-1">
            {/* QR Code */}
            <div className="bg-white p-3 rounded-2xl shadow-xl shrink-0">
              <QRCodeSVG value={phoneUrl} size={110} level="M" />
            </div>

            <div className="space-y-2.5 text-xs flex-1">
              <div className="font-semibold text-[#f5ede4] flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-[#d99b5a]" />
                <span>Otwórz TaskHub na telefonie</span>
              </div>
              <p className="text-[11px] text-[#9e8f82] leading-relaxed">
                Zeskanuj powyższy kod QR aparatem w telefonie. Zmiany wprowadzone na telefonie pojawiają się na komputerze w ułamku sekundy.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleCopyPhoneUrl}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-medium bg-[#251b14] hover:bg-[#302319] text-[#f5ede4] border border-[#3d2c20] transition-colors"
                >
                  {copiedPhoneUrl ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Skopiowano adres!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Kopiuj link do panelu</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Szybki skrót głosowy na ekran główny telefonu (iOS Shortcut / PWA) */}
          <div className="pt-4 border-t border-[#2e231c] space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-[#f5ede4] flex items-center gap-1.5">
                <Mic className="w-4 h-4 text-[#d99b5a]" />
                <span>Skrót głosowy na ekran główny (iPhone / Android)</span>
              </div>
            </div>
            <p className="text-[11px] text-[#9e8f82] leading-relaxed">
              Otwarcie linku poniżej od razu uruchamia mikrofon Asystenta AI. Na iPhonie dodaj go w aplikacji <strong className="text-[#f5ede4]">Skróty</strong> (akcja <em>Otwórz URL</em> → <em>Dodaj do ekranu początkowego</em>) albo przytrzymaj ikonę PWA TaskHub.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="flex-1 min-w-[200px] px-3 py-1.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-[11px] text-[#d99b5a] font-mono truncate">
                {voiceShortcutUrl}
              </code>
              <button
                type="button"
                onClick={handleCopyVoiceUrl}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold bg-[#d99b5a]/20 hover:bg-[#d99b5a]/30 text-[#f1c38e] border border-[#d99b5a]/40 transition-colors"
              >
                {copiedVoiceUrl ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#7ec29a]" />
                    <span>Skopiowano!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Kopiuj skrót głosowy</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* CARD 4: Kopia Zapasowa & Zarządzanie Danymi */}
        <div className="glass-panel border border-[#2b211a] rounded-3xl p-6 sm:p-7 shadow-xl space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#2e231c]">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-[#d99b5a]/10 text-[#d99b5a]">
                <Database className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#f5ede4]">Kopia Zapasowa & Pamięć</h3>
                <p className="text-[11px] text-[#8c7b6d]">Eksport i import stanu aplikacji w formacie JSON</p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="p-2.5 rounded-2xl bg-[#140f0c] border border-[#2e231c]">
              <span className="text-[10px] font-mono uppercase text-[#8c7b6d] flex items-center justify-center gap-1 mb-0.5">
                <CheckSquare className="w-3 h-3 text-[#d99b5a]" />
                Zlecenia
              </span>
              <span className="text-lg font-bold text-[#f5ede4] font-mono">{tasksCount}</span>
            </div>
            <div className="p-2.5 rounded-2xl bg-[#140f0c] border border-[#2e231c]">
              <span className="text-[10px] font-mono uppercase text-[#8c7b6d] flex items-center justify-center gap-1 mb-0.5">
                <User className="w-3 h-3 text-[#7ec29a]" />
                Osobiste
              </span>
              <span className="text-lg font-bold text-[#7ec29a] font-mono">{personalCount}</span>
            </div>
            <div className="p-2.5 rounded-2xl bg-[#140f0c] border border-[#2e231c]">
              <span className="text-[10px] font-mono uppercase text-[#8c7b6d] flex items-center justify-center gap-1 mb-0.5">
                <StickyNote className="w-3 h-3 text-[#f59e0b]" />
                Notatki
              </span>
              <span className="text-lg font-bold text-[#d99b5a] font-mono">{notesCount}</span>
            </div>
          </div>

          <p className="text-[11px] text-[#8c7b6d] leading-relaxed">
            Pobierz pełną kopię bazy (zadania, koszty, notatki, portfolio) na swój dysk lub wgraj z pliku, aby odzyskać stan na nowym urządzeniu.
          </p>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              onClick={onExportData}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#251b14] hover:bg-[#302319] text-[#f5ede4] border border-[#3d2c20] transition-all active:scale-95 shadow-sm"
            >
              <Download className="w-3.5 h-3.5 text-[#d99b5a]" />
              <span>Pobierz kopię (JSON)</span>
            </button>

            <button
              onClick={onImportData}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#251b14] hover:bg-[#302319] text-[#f5ede4] border border-[#3d2c20] transition-all active:scale-95 shadow-sm"
            >
              <Upload className="w-3.5 h-3.5 text-[#7ec29a]" />
              <span>Wgraj kopię z pliku</span>
            </button>
          </div>

          {/* Automated Mid-month Email Backup */}
          <div className="pt-4 mt-2 border-t border-[#2e231c] space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="block text-[11px] font-mono text-[#8c7b6d] uppercase flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-[#d99b5a]" />
                  Miesięczna Kopia na E-mail
                </span>
                <p className="text-[11px] text-[#7a6b5e] mt-0.5">
                  Wysyłana w połowie każdego miesiąca (15-tego) jako lekki plik JSON
                </p>
              </div>
              <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[#1f1712] text-[#7ec29a] border border-[#7ec29a]/30">
                Aktywna (15. każdego msc)
              </span>
            </div>

            {backupEmailStatus.message && (
              <div
                className={`p-2.5 rounded-xl text-xs flex items-center gap-2 ${
                  backupEmailStatus.type === 'success'
                    ? 'bg-[#142318] border border-[#7ec29a]/40 text-[#7ec29a]'
                    : 'bg-[#2b1212] border border-red-500/40 text-red-300'
                }`}
              >
                {backupEmailStatus.type === 'success' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{backupEmailStatus.message}</span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
              <span className="text-[11px] text-[#8c7b6d]">
                Odbiorca: <strong className="text-[#f5ede4] font-mono">{recipientEmailInput}</strong>
              </span>

              <button
                type="button"
                onClick={handleSendBackupEmailNow}
                disabled={isSendingBackupEmail}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[#251b14] hover:bg-[#33241b] text-[#d99b5a] border border-[#3d2c20] transition-colors active:scale-95 disabled:opacity-50"
              >
                {isSendingBackupEmail ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Mail className="w-3.5 h-3.5" />
                )}
                <span>Wyślij kopię na e-mail teraz</span>
              </button>
            </div>
          </div>
        </div>

        {/* CARD 5: Domyślne Koszty & Finanse */}
        <div className="glass-panel border border-[#2b211a] rounded-3xl p-6 sm:p-7 shadow-xl space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#2e231c]">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-[#7ec29a]/10 text-[#7ec29a]">
                <DollarSign className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#f5ede4]">Domyślne Koszty Miesięczne</h3>
                <p className="text-[11px] text-[#8c7b6d]">Stałe składki do automatycznych kalkulacji zysku</p>
              </div>
            </div>
          </div>

          {costsSuccess && (
            <div className="p-3 rounded-xl bg-[#142318] border border-[#7ec29a]/40 text-[#7ec29a] text-xs flex items-center gap-2">
              <Check className="w-4 h-4" />
              <span>Zaktualizowano domyślne koszty stałe!</span>
            </div>
          )}

          <form onSubmit={handleSaveCostsSubmit} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-mono text-[#8c7b6d] uppercase mb-1">
                  Składka ZUS (zł / msc):
                </label>
                <input
                  type="number"
                  value={zusCost}
                  onChange={(e) => setZusCost(e.target.value)}
                  placeholder="np. 1600"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#7ec29a]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-mono text-[#8c7b6d] uppercase mb-1">
                  Zaliczka na podatek (zł / msc):
                </label>
                <input
                  type="number"
                  value={taxCost}
                  onChange={(e) => setTaxCost(e.target.value)}
                  placeholder="np. 0"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#7ec29a]"
                />
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#2a1d14] hover:bg-[#382619] text-[#7ec29a] border border-[#7ec29a]/30 transition-all active:scale-95"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Zapisz koszty</span>
              </button>
            </div>
          </form>
        </div>

        {/* CARD 6: Informacje o aplikacji & Architektura */}
        <div className="glass-panel border border-[#2b211a] rounded-3xl p-6 sm:p-7 shadow-xl space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#2e231c]">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-[#d99b5a]/10 text-[#d99b5a]">
                <Info className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#f5ede4]">O Aplikacji JC Studio</h3>
                <p className="text-[11px] text-[#8c7b6d]">Specyfikacja techniczna i bezpieczeństwo</p>
              </div>
            </div>
            <span className="text-[10px] font-mono text-[#a89687]">v2.5</span>
          </div>

          <div className="space-y-2.5 text-xs text-[#9e8f82] leading-relaxed">
            <div className="flex items-center justify-between py-1 border-b border-[#221710]">
              <span>Architektura:</span>
              <strong className="text-[#f5ede4]">Offline-First PWA + Supabase Realtime</strong>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-[#221710]">
              <span>Kryptografia dostępu:</span>
              <strong className="text-[#f5ede4]">PBKDF2-SHA256 (100 000 rund)</strong>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-[#221710]">
              <span>Prywatność danych:</span>
              <strong className="text-[#7ec29a]">Brak śledzenia i reklam</strong>
            </div>
            <div className="flex items-center justify-between py-1">
              <span>Hosting:</span>
              <strong className="text-[#f5ede4]">Vercel Edge Network (Polska/Frankfurt)</strong>
            </div>
          </div>
        </div>

        {/* CARD 7: Dysk Google — Automatyczny odbiór materiałów od klientów */}
        <div className="lg:col-span-2 glass-panel border border-[#2b211a] rounded-3xl p-6 sm:p-7 shadow-xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#2e231c]">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-[#7ec29a]/15 text-[#7ec29a] border border-[#7ec29a]/30">
                <FolderOpen className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#f5ede4]">
                  Dysk Google — Odbiór materiałów od klientów
                </h3>
                <p className="text-[11px] text-[#8c7b6d]">
                  Automatyczne tworzenie folderu projektu na Twoim Dysku Google i przesyłanie plików z linku dla klienta
                </p>
              </div>
            </div>

            {driveWebAppUrl ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#7ec29a]/15 text-[#7ec29a] border border-[#7ec29a]/30">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Skonfigurowano</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#d99b5a]/15 text-[#f1c38e] border border-[#d99b5a]/30">
                <span>Jednorazowa konfiguracja (~2 min)</span>
              </span>
            )}
          </div>

          {/* 3-step visual setup */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="rounded-2xl bg-[#140f0c] border border-[#261d17] p-3.5 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#d99b5a]">Krok 1</div>
              <p className="text-[#e7ddd3] leading-relaxed">
                Otwórz{' '}
                <a
                  href="https://script.google.com/home/start"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#7ec29a] underline inline-flex items-center gap-0.5"
                >
                  script.google.com <ExternalLink className="w-3 h-3" />
                </a>{' '}
                (na koncie z Twoim Dyskiem Google) i kliknij <strong>Nowy projekt</strong>.
              </p>
            </div>
            <div className="rounded-2xl bg-[#140f0c] border border-[#261d17] p-3.5 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#d99b5a]">Krok 2</div>
              <p className="text-[#e7ddd3] leading-relaxed">
                Skasuj domyślny kod, wklej skopiowany poniżej skrypt i kliknij{' '}
                <strong>Wdróż → Nowe wdrożenie → Aplikacja internetowa</strong>.
              </p>
            </div>
            <div className="rounded-2xl bg-[#140f0c] border border-[#261d17] p-3.5 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#d99b5a]">Krok 3</div>
              <p className="text-[#e7ddd3] leading-relaxed">
                Ustaw: <strong>Wykonaj jako: Ja</strong> oraz <strong>Kto ma dostęp: Każdy</strong>, zatwierdź uprawnienia i wklej wygenerowany adres URL poniżej.
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-[#111b15] border border-[#7ec29a]/30 px-4 py-3 text-xs text-[#b8d8c5] leading-relaxed">
            <strong className="text-[#7ec29a]">Automatyczne wciąganie „Ujęć wstępnych” i „Korekt” co 5 minut (opcjonalnie):</strong>{' '}
            W Google Apps Script kliknij po lewej ikonę zegarka <strong>Triggers (Wyzwalacze)</strong> → <strong>Add Trigger</strong> → funkcja{' '}
            <code className="px-1.5 py-0.5 rounded bg-[#0c120e] text-[#f1c38e]">autoSyncPreviewFolders</code> → <strong>Time-driven → Minutes timer → Every 5 minutes</strong> → Save. Od tego momentu wrzucenie zdjęcia do folderu <em>Ujęcia wstępne</em> samo zaciągnie je do Panelu Korekt!
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyDriveScript}
              className="px-4 py-2 rounded-xl bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold flex items-center gap-1.5 active:scale-95 shadow-sm"
            >
              {copiedDriveScript ? (
                <Check className="w-3.5 h-3.5 text-[#2d7a4f]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedDriveScript ? 'Skopiowano kod skryptu!' : 'Kopiuj gotowy kod Google Apps Script'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowDriveScript((v) => !v)}
              className="px-3.5 py-2 rounded-xl bg-[#140f0c] hover:bg-[#1f1712] border border-[#2e231c] text-xs text-[#9e8f82] hover:text-[#f5ede4] flex items-center gap-1.5"
            >
              <Code2 className="w-3.5 h-3.5 text-[#d99b5a]" />
              <span>{showDriveScript ? 'Ukryj kod skryptu' : 'Podgląd kodu skryptu'}</span>
            </button>
          </div>

          {showDriveScript && (
            <pre className="p-4 rounded-2xl bg-[#0c0907] border border-[#2a2019] text-[11px] font-mono text-[#c4b5a5] overflow-x-auto max-h-64 overflow-y-auto leading-relaxed">
              {driveScriptCode}
            </pre>
          )}

          <form onSubmit={handleSaveAndTestDrive} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <label className="block text-[11px] font-mono text-[#8c7b6d] uppercase mb-1">
                  Adres aplikacji internetowej (Google Apps Script URL):
                </label>
                <input
                  type="url"
                  value={driveWebAppUrl}
                  onChange={(e) => setDriveWebAppUrl(e.target.value)}
                  placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs font-mono text-[#f5ede4] focus:outline-none focus:border-[#7ec29a]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-mono text-[#8c7b6d] uppercase mb-1">
                  Folder główny na Dysku Google:
                </label>
                <input
                  type="text"
                  value={driveRootFolder}
                  onChange={(e) => setDriveRootFolder(e.target.value)}
                  placeholder="JC Studio – Materiały od klientów"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#7ec29a]"
                />
              </div>
            </div>

            {driveStatus.message && (
              <div
                className={`p-3 rounded-xl text-xs flex items-start gap-2 ${
                  driveStatus.type === 'success'
                    ? 'bg-[#142318] border border-[#7ec29a]/40 text-[#7ec29a]'
                    : 'bg-[#2b1212] border border-red-500/40 text-red-300'
                }`}
              >
                {driveStatus.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{driveStatus.message}</span>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isTestingDrive}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-semibold bg-[#7ec29a] hover:bg-[#93d4ae] text-[#100c09] transition-all active:scale-95 disabled:opacity-50"
              >
                {isTestingDrive ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>{isTestingDrive ? 'Testowanie połączenia...' : 'Zapisz i przetestuj Dysk Google'}</span>
              </button>
            </div>
          </form>
        </div>

        {/* CARD 8: Bezpośrednia wysyłka maili do klientów (jc.visualization.studio@gmail.com) */}
        <div className="lg:col-span-2 glass-panel border border-[#2b211a] rounded-3xl p-6 sm:p-7 shadow-xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#2e231c]">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-[#d99b5a]/15 text-[#d99b5a] border border-[#d99b5a]/30">
                <Mail className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#f5ede4]">
                  Wysyłka maili do klientów ({STUDIO_SENDER_EMAIL})
                </h3>
                <p className="text-[11px] text-[#8c7b6d]">
                  Wysyłaj ujęcia wstępne, korekty i finały 1 kliknięciem prosto ze swojego firmowego Gmaila — z ukrytym linkiem i stopką JC Studio
                </p>
              </div>
            </div>

            {clientGmailUrl ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#7ec29a]/15 text-[#7ec29a] border border-[#7ec29a]/30">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Skonfigurowano</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#d99b5a]/15 text-[#f1c38e] border border-[#d99b5a]/30">
                <span>Do podpięcia na {STUDIO_SENDER_EMAIL} (~1 min)</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="rounded-2xl bg-[#140f0c] border border-[#261d17] p-3.5 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#d99b5a]">Krok 1</div>
              <p className="text-[#e7ddd3] leading-relaxed">
                Otwórz{' '}
                <a
                  href="https://script.google.com/home/start"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#7ec29a] underline inline-flex items-center gap-0.5"
                >
                  script.google.com <ExternalLink className="w-3 h-3" />
                </a>{' '}
                jako <strong>{STUDIO_SENDER_EMAIL}</strong> i kliknij <strong>New project</strong>.
              </p>
            </div>
            <div className="rounded-2xl bg-[#140f0c] border border-[#261d17] p-3.5 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#d99b5a]">Krok 2</div>
              <p className="text-[#e7ddd3] leading-relaxed">
                Wklej krótki kod skryptu Gmail poniżej, zapisz i kliknij{' '}
                <strong>Deploy → New deployment → Web app</strong>.
              </p>
            </div>
            <div className="rounded-2xl bg-[#140f0c] border border-[#261d17] p-3.5 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#d99b5a]">Krok 3</div>
              <p className="text-[#e7ddd3] leading-relaxed">
                Ustaw <strong>Execute as: Me ({STUDIO_SENDER_EMAIL})</strong>, <strong>Who has access: Anyone</strong>, zatwierdź i wklej URL poniżej.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyClientGmailScript}
              className="px-4 py-2 rounded-xl bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold flex items-center gap-1.5 active:scale-95 shadow-sm"
            >
              {copiedClientGmailScript ? (
                <Check className="w-3.5 h-3.5 text-[#2d7a4f]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedClientGmailScript ? 'Skopiowano kod skryptu Gmail!' : 'Kopiuj gotowy kod skryptu Gmail'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowClientGmailScript((v) => !v)}
              className="px-3.5 py-2 rounded-xl bg-[#140f0c] hover:bg-[#1f1712] border border-[#2e231c] text-xs text-[#9e8f82] hover:text-[#f5ede4] flex items-center gap-1.5"
            >
              <Code2 className="w-3.5 h-3.5 text-[#d99b5a]" />
              <span>{showClientGmailScript ? 'Ukryj kod' : 'Podgląd kodu'}</span>
            </button>
          </div>

          {showClientGmailScript && (
            <pre className="p-4 rounded-2xl bg-[#0c0907] border border-[#2a2019] text-[11px] font-mono text-[#c4b5a5] overflow-x-auto max-h-60 overflow-y-auto leading-relaxed">
              {clientGmailScriptCode}
            </pre>
          )}

          <form onSubmit={handleSaveAndTestClientGmail} className="space-y-3">
            <div>
              <label className="block text-[11px] font-mono text-[#8c7b6d] uppercase mb-1">
                Adres Web App z konta {STUDIO_SENDER_EMAIL}:
              </label>
              <input
                type="url"
                value={clientGmailUrl}
                onChange={(e) => setClientGmailUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs font-mono text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
              />
            </div>

            {clientGmailStatus.message && (
              <div
                className={`p-3 rounded-xl text-xs flex items-start gap-2 ${
                  clientGmailStatus.type === 'success'
                    ? 'bg-[#142318] border border-[#7ec29a]/40 text-[#7ec29a]'
                    : 'bg-[#2b1212] border border-red-500/40 text-red-300'
                }`}
              >
                {clientGmailStatus.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{clientGmailStatus.message}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              {clientGmailUrl && (
                <button
                  type="button"
                  onClick={handleSendSampleClientGmailTest}
                  disabled={isSendingClientGmailTest || isTestingClientGmail}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold bg-[#251b14] hover:bg-[#33241b] text-[#f1c38e] border border-[#d99b5a]/40 transition-all active:scale-95 disabled:opacity-50"
                >
                  {isSendingClientGmailTest ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Mail className="w-3.5 h-3.5" />
                  )}
                  <span>Wyślij test ze stopką na {DEFAULT_TEST_RECIPIENT_EMAIL}</span>
                </button>
              )}
              <button
                type="submit"
                disabled={isTestingClientGmail}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-xs font-semibold bg-[#d99b5a] hover:bg-[#e5aa6c] text-[#100c09] transition-all active:scale-95 disabled:opacity-50"
              >
                {isTestingClientGmail ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>{isTestingClientGmail ? 'Testowanie...' : 'Zapisz i przetestuj Gmail'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* OSOBNA SEKCJA: BAZA KLIENTÓW CRM (ukryta z głównej nawigacji, dostępna z Ustawień) */}
      {onNavigateToClients && (
        <div className="glass-panel border border-[#382b20] rounded-3xl p-5 sm:p-6 shadow-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-[#7ec29a]/15 border border-[#7ec29a]/30 flex items-center justify-center text-[#7ec29a] shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-[#f5ede4]">
                  Baza Klientów (CRM)
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-[#241c16] text-[#c7b9ab] border border-[#32261e] text-[10px] font-mono">
                  {clientsCount} {clientsCount === 1 ? 'klient' : 'klientów'}
                </span>
              </div>
              <p className="text-xs text-[#9e8f82] font-light mt-1">
                Dane firmowe klientów (inFakt + MCP) powiązane z fakturami i zadaniami — ukryte z głównego paska nawigacji.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onNavigateToClients}
            className="px-4 py-2 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold shadow-md transition-all active:scale-95 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Users className="w-3.5 h-3.5" />
            <span>Otwórz Bazę Klientów →</span>
          </button>
        </div>
      )}

      {/* OSOBNA SEKCJA: AUTOMATYCZNE RAPORTY MIESIĘCZNE (przeniesione z Finansów) */}
      <div className="glass-panel border border-[#382b20] rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#2e231c]">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-[#d99b5a]/15 border border-[#d99b5a]/30 flex items-center justify-center text-[#d99b5a] shrink-0">
              <FileCheck2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-[#f5ede4]">
                  Automatyczne Raporty Miesięczne
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-[#7ec29a]/15 text-[#9ee2b9] border border-[#7ec29a]/30 text-[10px] font-mono">
                  Auto 23:59 PL
                </span>
              </div>
              <p className="text-xs text-[#9e8f82] font-light mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>Automatyczne zamykanie miesiąca na serwerze (ostatni dzień miesiąca)</span>
                <span className="text-[#55463c] hidden sm:inline">•</span>
                <span className="text-[11px] font-mono text-[#9e8f82]">
                  Najbliższy: <strong className="text-[#d99b5a]">{nextScheduledReportStr}</strong>
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleGeneratePreviewReport}
              className="px-4 py-2 rounded-full bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold shadow-md transition-all active:scale-95 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#d99b5a]" />
              <span>Podgląd bieżącego raportu</span>
            </button>
          </div>
        </div>

        <div>
          {reports.length === 0 ? (
            <div className="py-5 px-4 rounded-2xl bg-[#140f0c]/60 border border-[#2b211a] flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-3 text-center sm:text-left">
                <div className="w-9 h-9 rounded-full bg-[#251b14] border border-[#382b20] flex items-center justify-center text-[#7a6b5e] shrink-0 mx-auto sm:mx-0">
                  <FileText className="w-4 h-4 text-[#d99b5a]" />
                </div>
                <div>
                  <span className="font-medium text-[#f5ede4] block text-sm">
                    Brak zarchiwizowanych raportów
                  </span>
                  <span className="text-xs text-[#9e8f82] mt-0.5 block">
                    Raport wygeneruje się automatycznie <strong className="text-[#d99b5a] font-mono">{nextScheduledReportStr}</strong> lub możesz utworzyć podgląd teraz.
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={handleGeneratePreviewReport}
                className="px-4 py-2 rounded-full bg-[#251b14] hover:bg-[#322319] text-[#d99b5a] hover:text-[#f1c38e] border border-[#382b20] text-xs font-medium transition-all shrink-0 active:scale-95 whitespace-nowrap"
              >
                Wygeneruj teraz →
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {reports.map((rep) => (
                <div
                  key={rep.id}
                  onClick={() => handleOpenReport(rep)}
                  className="p-4 rounded-2xl bg-[#140f0c] border border-[#2e231c] hover:border-[#d99b5a]/40 transition-all cursor-pointer group flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-[#f5ede4] group-hover:text-[#f1c38e] transition-colors">
                          {rep.monthName}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#251b14] text-[10px] font-mono text-[#9e8f82] border border-[#382b20]">
                          {rep.period}
                        </span>
                      </div>
                      <span className="text-[10px] text-[#7a6b5e] font-mono mt-0.5 block">
                        {rep.isAutoGenerated ? (rep.closedBy === 'manual' ? '🔒 Zamknięty ręcznie' : '⏱️ Automatyczny (23:59 PL)') : '✨ Podgląd na żądanie'} • {new Date(rep.generatedAt).toLocaleDateString('pl-PL')}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => handleDeleteReport(rep.id, e)}
                      className="p-1.5 rounded-lg text-[#6d5e53] hover:text-[#e07a68] hover:bg-[#251b14] transition-colors opacity-0 group-hover:opacity-100"
                      title="Usuń raport z archiwum"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="mt-3 pt-3 border-t border-[#221813] flex items-center justify-between text-xs font-mono">
                    <div>
                      <span className="text-[10px] text-[#9e8f82] block">Przychód</span>
                      <span className="text-[#7ec29a] font-medium privacy-mask">
                        {rep.financials.paidRevenue.toLocaleString('pl-PL')} zł
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#9e8f82] block">Koszty</span>
                      <span className="text-[#e07a68] privacy-mask">
                        {rep.financials.totalCosts.toLocaleString('pl-PL')} zł
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#9e8f82] block">Zysk netto</span>
                      <span className={`font-semibold privacy-mask ${rep.financials.netProfit >= 0 ? 'text-[#7ec29a]' : 'text-[#e07a68]'}`}>
                        {rep.financials.netProfit >= 0 ? '+' : ''}{rep.financials.netProfit.toLocaleString('pl-PL')} zł
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-[10px] text-[#d99b5a] group-hover:underline flex items-center gap-1">
                        <Eye className="w-3 h-3" /> Zobacz →
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* OSOBNA SEKCJA: HARMONOGRAM POWIADOMIEŃ */}
      {onUpdateTask && onAddTask && (
        <div className="pt-6 border-t border-[#2e231c]/70 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#2a1e16] border border-[#d99b5a]/40 flex items-center justify-center text-[#d99b5a] shadow-sm">
              <Bell className="w-4 h-4" />
            </div>
            <h2 className="text-lg font-light text-[#f5ede4]">
              Harmonogram Powiadomień
            </h2>
          </div>

          <RemindersScheduleView
            tasks={tasks}
            fixedBills={fixedBills}
            monthlyBills={monthlyBills}
            onUpdateTask={onUpdateTask}
            onAddTask={onAddTask}
            onNavigateToPersonal={onNavigateToPersonal}
          />
        </div>
      )}

      <MonthlyReportModal
        isOpen={isReportModalOpen}
        onClose={() => setIsReportModalOpen(false)}
        report={activeReport}
      />
    </div>
  );
};
