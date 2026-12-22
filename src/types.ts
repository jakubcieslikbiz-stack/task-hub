export type Priority = 'low' | 'medium' | 'high' | 'urgent';

export type Status = 'todo' | 'in_progress' | 'done' | 'paid';

export type StickyNoteColor = 'honey' | 'mint' | 'lavender' | 'coral' | 'azure' | 'coffee';

export type TaskRecurrence = 'daily' | 'weekly' | 'monthly';

export interface FixedBillItem {
  id: string;
  title: string;
  dueDayDescription: string;
  reminderDayDescription: string;
  dueDay: number; // 1-31, lub -1 dla ostatniego dnia miesiąca
  reminderDay: number; // 1-31, lub -1 dla ostatniego dnia miesiąca
  category: 'home' | 'utilities' | 'business' | 'finance' | 'other';
  iconName: 'Home' | 'Zap' | 'Receipt' | 'TrendingDown' | 'Landmark' | 'FileText' | 'PiggyBank';
  accountNumber?: string;
  defaultAmount?: number;
  notes?: string;
}

export interface MonthlyBillEntry {
  amount: number;
  paid: boolean;
  paidAt?: string;
  notes?: string;
  updatedAt?: string;
}

export type MonthlyBillsData = Record<string, Record<string, MonthlyBillEntry>>;

export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  price?: number;        // Kwota zlecenia w PLN
  startDate?: string;    // Data rozpoczęcia (YYYY-MM-DD)
  dueDate?: string;      // Termin / Deadline (YYYY-MM-DD)
  dueTime?: string;      // Godzina (np. "14:00")
  reminderTime?: string; // Czas przypomnienia (np. "godzinę przed")
  category: string;
  priority: Priority;
  status: Status;        // todo | in_progress | done | paid
  isPaid?: boolean;      // Czy zlecenie zostało opłacone przez klienta (niezależne od statusu realizacji!)
  paidAt?: string;       // Data i czas opłacenia zlecenia
  isWaitingForFeedback?: boolean; // Czekam na uwagi od klienta (leci na dół listy w toku)
  notes?: string;        // Uwagi do projektu
  remindByEmail?: boolean; // Czy wysłać/oznaczyć przypomnienie e-mail
  emailReminderSentAt?: string; // Data i czas faktycznego wysłania przypomnienia
  emailReminderScheduledAt?: string; // Data i czas ZAPLANOWANEGO wysłania (ISO)
  emailReminderId?: string; // Identyfikator zaplanowanego maila w Resend
  previewReminderSentAt?: string; // Data i czas wysłania powiadomienia o ujęciach wstępnych (ostatni 3/4 dzień roboczy)
  subtasks: Subtask[];
  createdAt: string;
  completedAt?: string;
  stickyColor?: StickyNoteColor; // Kolor karteczki samoprzylepnej dla spraw osobistych
  recurrence?: TaskRecurrence; // Cykliczność karteczki (codziennie / co tydzień / co miesiąc)
  isCarriedOver?: boolean; // Czy zlecenie przeszło automatycznie z poprzedniego miesiąca
  carriedOverFromMonth?: string; // np. "2026-11" (miesiąc bazowy, z którego zlecenie przeszło)
  originalDueDate?: string; // Pierwotny deadline przed automatycznym przeniesieniem
  needsDetails?: boolean; // Zadanie utworzone z materiałów klienta / maila — wymaga uzupełnienia ceny/terminu (np. głosowo)
  clientId?: string | null; // Powiązany klient z bazy Klienci
  clientName?: string; // Nazwa klienta (np. z formularza lub Gmaila przez MCP)
  clientEmail?: string; // Adres e-mail klienta z formularza materiałów
  driveFolderUrl?: string; // Link do folderu klienta na Dysku Google
  driveSubfolders?: ClientUploadDriveSubfolders; // Linki do 4 podfolderów
  sourceKey?: string; // Unikalny klucz źródła (np. gmail:<accountEmail>:<threadId>) do idempotencji MCP
  sourceMeta?: {
    system: string;
    accountEmail?: string | null;
    threadId: string;
    messageId: string;
    subject?: string | null;
  };
}

export function isTaskPaid(task: Task): boolean {
  return Boolean(task.isPaid || task.status === 'paid');
}

export type ViewMode =
  | 'today'
  | 'all'
  | 'personal'
  | 'mortgage'
  | 'reminders'
  | 'pomodoro'
  | 'timeline'
  | 'finances'
  | 'clients'
  | 'converter'
  | 'dwg_converter'
  | 'offers'
  | 'portfolio_manager'
  | 'settings';

export interface MortgagePaymentRecord {
  id: string;
  date: string; // YYYY-MM-DD
  regularInstallment: number; // Rata podstawowa
  overpayment: number; // Kwota nadpłaty kapitału
  totalPaid?: number; // Suma
  notes?: string;
  createdAt?: string;
}

export interface MortgageConfig {
  loanName: string;
  originalAmount: number; // Kwota zaciągniętego kredytu
  currentRemainingCapital?: number; // Pozostały kapitał do spłaty
  interestRate: number; // Oprocentowanie roczne (np. 7.5%)
  regularInstallment: number; // Standardowa rata bankowa
  targetMonthlyOverpayment: number; // Bazowy pułap nadpłaty (np. 3000 zł)
  startDate: string; // YYYY-MM-DD
  loanTermMonths: number; // Okres trwania kredytu w miesiącach (np. 300)
  accountNumber?: string; // Subkonto do spłaty/nadpłaty
  targetPayoffDate?: string; // Docelowy termin całkowitej spłaty (np. "2033-10")
}

export interface PortfolioProject {
  id: string;
  title: string;
  category: string;
  categoryLabel: string;
  description: string;
  imageUrl: string;
  client?: string;
  year?: string;
  tags: string[];
  featured?: boolean;
  transparent?: boolean;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  updatedAt: string;
}

export interface CostItem {
  id: string;
  name: string;
  cost: number;
  type: 'business' | 'private';
  date: string;
}

export interface MonthlyCosts {
  zus: number;
  tax: number;
}

export interface MonthlyReportOrder {
  id: string;
  title: string;
  price: number;
  status: Status;
  isPaid?: boolean;
  category: string;
  dueDate?: string;
  completedAt?: string;
}

export interface MonthlyReport {
  id: string; // np. "report-2026-11"
  year: number;
  month: number; // 1-12
  monthName: string; // np. "Listopad 2026"
  period: string; // np. "01.11.2026 – 30.11.2026"
  generatedAt: string; // ISO string
  isAutoGenerated: boolean;
  financials: {
    paidRevenue: number;
    pendingRevenue: number;
    totalValue: number;
    zus: number;
    tax: number;
    totalCosts: number;
    netProfit: number;
    profitMargin: number;
  };
  metrics: {
    totalTasks: number;
    paidCount: number;
    doneCount: number;
    inProgressCount: number;
    completionRate: number;
    carriedOverCount?: number;
    carriedOverValue?: number;
  };
  orders: MonthlyReportOrder[];
  executiveNotes?: string;
}

export type YearlyGoalCategory = 'business' | 'finance' | 'health' | 'personal' | 'travel';

export interface YearlyGoal {
  id: string;
  title: string;
  category?: YearlyGoalCategory;
  targetQuarter?: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  notes?: string;
  completed: boolean;
  createdAt: string;
  completedAt?: string;
}

export interface Goals2027Tracker {
  ikeCheckedMonths: string[]; // 'YYYY-MM' keys (1 szt. ETFSP500 each)
  cushionCheckedMonths: string[]; // 'YYYY-MM' keys (150 zł each)
  ikeUnits?: number; // liczba jednostek ETFSP500 na IKE (start: 2)
  ikeInvestedCost?: number; // łączna cena zakupu jednostek w PLN (start: 590 zł)
  ikeLastPrice?: number; // ostatni znany kurs ETFSP500.WA w PLN (start: 311.60 zł)
  ikeLastUpdatedAt?: string; // ISO timestamp ostatniej aktualizacji kursu
  ikeMonthPrices?: Record<string, number>; // zapamiętany kurs zakupu dla odhaczonego miesiąca
}

export type ClientReviewStatus = 'draft' | 'waiting_client' | 'changes_requested' | 'approved';

export type ClientReviewShotStatus = 'pending' | 'approved' | 'changes_requested';

export interface ReviewDrawingStroke {
  kind: 'freehand' | 'arrow' | 'cross' | 'line';
  color: string;
  width?: number;
  points: { x: number; y: number }[]; // normalized 0..100%
}

export interface ReviewAnnotationBox {
  x: number; // 0..100%
  y: number; // 0..100%
  w: number; // 0..100%
  h: number; // 0..100%
  color?: string;
}

export interface ClientReviewComment {
  id: string;
  author: 'client' | 'studio';
  authorName?: string;
  text: string;
  createdAt: string;
  resolved?: boolean;
  /** Optional click-to-pin coordinates on the render (0..100%) */
  pinX?: number;
  pinY?: number;
  /** Optional Google Drive-style highlighted area box (0..100%) */
  box?: ReviewAnnotationBox;
  /** Optional freehand / arrow / cross-out strokes drawn on the render */
  strokes?: ReviewDrawingStroke[];
}

export interface ClientReviewShot {
  id: string;
  title: string;
  round: number;
  /** External image URL (optional if stored in Supabase via imageKey) */
  imageUrl?: string;
  /** Supabase taskhub_state key (`client_review_img:<shotId>`) for uploaded renders */
  imageKey?: string;
  /** Lightweight compressed thumbnail data URL for instant gallery rendering */
  thumbDataUrl?: string;
  /** Optional Google Drive file ID when synced directly from Drive Ujęcia wstępne / Korekty */
  driveFileId?: string;
  width?: number;
  height?: number;
  status: ClientReviewShotStatus;
  comments: ClientReviewComment[];
  createdAt: string;
}

export interface ClientReview {
  token: string;
  taskId: string;
  projectTitle: string;
  clientName?: string;
  studioIntro?: string;
  currentRound: number;
  status: ClientReviewStatus;
  shots: ClientReviewShot[];
  generalNote?: string;
  approvedAt?: string;
  approvedBy?: string;
  notifyEmail?: string;
  createdAt: string;
  updatedAt: string;
  lastClientActivityAt?: string;
}

export interface ClientReviewIndexItem {
  token: string;
  taskId: string;
  projectTitle: string;
  clientName?: string;
  currentRound: number;
  status: ClientReviewStatus;
  shotsCount: number;
  approvedShotsCount: number;
  openCommentsCount: number;
  updatedAt: string;
  lastClientActivityAt?: string;
}

export type ClientUploadStatus = 'waiting_client' | 'received';

export interface ClientUploadedFile {
  id: string;
  name: string;
  size: number;
  mimeType?: string;
  driveFileId?: string;
  driveFileUrl?: string;
  uploadedAt: string;
}

export interface ClientUploadDriveSubfolders {
  dokumentacja?: string;
  ujeciaWstepne?: string;
  ujeciaFinalne?: string;
  korekty?: string;
}

export interface ClientUploadRequest {
  token: string;
  taskId?: string;
  projectTitle: string;
  clientName?: string;
  clientEmail?: string;
  studioInstructions?: string;
  status: ClientUploadStatus;
  driveFolderId?: string;
  driveFolderUrl?: string;
  driveFolderName?: string;
  driveSubfolders?: ClientUploadDriveSubfolders;
  files: ClientUploadedFile[];
  clientNotes?: string;
  externalLink?: string;
  createdAt: string;
  updatedAt: string;
  lastUploadAt?: string;
}

export interface ClientUploadIndexItem {
  token: string;
  taskId?: string;
  projectTitle: string;
  clientName?: string;
  status: ClientUploadStatus;
  filesCount: number;
  totalBytes: number;
  driveFolderUrl?: string;
  updatedAt: string;
  lastUploadAt?: string;
}

export type InvoiceStatus = 'issued' | 'partially_paid' | 'paid' | 'overdue' | 'cancelled';

export type InvoiceSource = 'infakt_api' | 'infakt_email' | 'manual';

export type ClientSource = 'infakt_invoice' | 'task' | 'manual';

export interface ClientRecord {
  id: string;
  name: string;
  taxId?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  notes?: string | null;
  source: ClientSource;
  isArchived?: boolean;
  archivedAt?: string | null;
  mergedFromIds?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SalesInvoice {
  id: string;
  taskId?: string | null;
  clientId?: string | null;
  needsClientAssignment?: boolean;
  invoiceNumber: string;
  source: InvoiceSource;
  sourceExternalId?: string | null;
  sourceMessageId?: string | null;
  sourceThreadId?: string | null;
  paymentSyncSource?: 'infakt_api' | 'manual' | null;
  clientName?: string | null;
  clientEmail?: string | null;
  clientTaxId?: string | null;
  clientPhone?: string | null;
  clientAddress?: string | null;
  issueDate?: string | null;
  saleDate?: string | null;
  paymentDueDate: string;
  netAmountPln?: number | null;
  vatAmountPln?: number | null;
  grossAmountPln: number;
  currency: string;
  status: InvoiceStatus;
  paidAmountPln: number;
  paidAt?: string | null;
  pdfUrl?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DriveBridgeSettings {
  webAppUrl: string;
  secret: string;
  rootFolderName: string;
  updatedAt?: string;
}
