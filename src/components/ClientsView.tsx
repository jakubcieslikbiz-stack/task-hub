import React, { useMemo, useState } from 'react';
import type { ClientRecord, ClientReviewIndexItem, SalesInvoice, Task } from '../types';
import { isTaskPaid } from '../types';
import { getClientReviewPublicUrl } from '../lib/clientReview';
import {
  Users,
  Search,
  Plus,
  Archive,
  RotateCcw,
  Pencil,
  Check,
  X,
  FileText,
  FolderOpen,
  Eye,
  ExternalLink,
  Mail,
  Phone,
  MapPin,
  Building2,
  AlertCircle,
  GitMerge,
  Trash2,
  Sparkles,
  CheckCircle2,
  Clock,
} from 'lucide-react';

interface ClientsViewProps {
  clients: ClientRecord[];
  invoices: SalesInvoice[];
  tasks: Task[];
  clientReviewsIndex?: ClientReviewIndexItem[];
  onSaveClients: (nextClients: ClientRecord[]) => Promise<void> | void;
  onMergeClients: (sourceClientId: string, targetClientId: string) => Promise<void> | void;
  onToggleInvoicePaid?: (invoiceId: string) => Promise<void> | void;
}

type SortKey = 'lastInvoiceDate' | 'name' | 'totalGrossPln' | 'unpaidTotalPln' | 'overdueTotalPln' | 'invoicesCount';

interface ComputedClientStats {
  invoicesCount: number;
  cancelledInvoicesCount: number;
  firstInvoiceDate: string | null;
  lastInvoiceDate: string | null;
  totalGrossPln: number;
  paidTotalPln: number;
  unpaidTotalPln: number;
  overdueTotalPln: number;
  unpaidInvoicesCount: number;
  overdueInvoicesCount: number;
  lastInvoiceNumber: string | null;
  nearestUnpaidPaymentDueDate: string | null;
  tasksCount: number;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function normalizeTaxId(raw?: string | null): string {
  if (!raw) return '';
  return raw.trim().toUpperCase().replace(/^PL[\s\-_.:]*/i, '').replace(/[^0-9A-Z]/g, '');
}

function computeStats(
  client: ClientRecord,
  invoices: SalesInvoice[],
  tasks: Task[],
  todayStr: string
): ComputedClientStats {
  const linkedInvoices = invoices
    .filter((i) => i && i.clientId === client.id)
    .sort((a, b) => String(b.issueDate || b.createdAt || '').localeCompare(String(a.issueDate || a.createdAt || '')));
  const linkedTasks = tasks.filter((t) => t && t.category !== 'personal' && t.clientId === client.id);

  let invoicesCount = 0;
  let cancelledInvoicesCount = 0;
  let totalGrossPln = 0;
  let paidTotalPln = 0;
  let unpaidTotalPln = 0;
  let overdueTotalPln = 0;
  let unpaidInvoicesCount = 0;
  let overdueInvoicesCount = 0;
  let firstInvoiceDate: string | null = null;
  let lastInvoiceDate: string | null = null;
  let lastInvoiceNumber: string | null = null;
  let nearestUnpaidPaymentDueDate: string | null = null;

  for (const inv of linkedInvoices) {
    if (inv.status === 'cancelled') {
      cancelledInvoicesCount++;
      continue;
    }
    invoicesCount++;
    const invDate = inv.issueDate || (inv.createdAt ? inv.createdAt.slice(0, 10) : null);
    if (invDate) {
      if (!firstInvoiceDate || invDate < firstInvoiceDate) firstInvoiceDate = invDate;
      if (!lastInvoiceDate || invDate >= lastInvoiceDate) {
        lastInvoiceDate = invDate;
        lastInvoiceNumber = inv.invoiceNumber;
      }
    } else if (!lastInvoiceNumber) {
      lastInvoiceNumber = inv.invoiceNumber;
    }

    const gross = round2(inv.grossAmountPln || 0);
    const paid =
      inv.status === 'paid'
        ? round2(inv.paidAmountPln > 0 ? inv.paidAmountPln : gross)
        : round2(inv.paidAmountPln || 0);
    const remaining = inv.status === 'paid' ? 0 : round2(Math.max(0, gross - paid));

    totalGrossPln += gross;
    paidTotalPln += paid;

    if (inv.status !== 'paid' && remaining > 0) {
      unpaidInvoicesCount++;
      unpaidTotalPln += remaining;
      if (inv.paymentDueDate && (!nearestUnpaidPaymentDueDate || inv.paymentDueDate < nearestUnpaidPaymentDueDate)) {
        nearestUnpaidPaymentDueDate = inv.paymentDueDate;
      }
      if (inv.status === 'overdue' || (inv.paymentDueDate && inv.paymentDueDate < todayStr)) {
        overdueInvoicesCount++;
        overdueTotalPln += remaining;
      }
    }
  }

  return {
    invoicesCount,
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
    nearestUnpaidPaymentDueDate,
    tasksCount: linkedTasks.length,
  };
}

export const ClientsView: React.FC<ClientsViewProps> = ({
  clients,
  invoices,
  tasks,
  clientReviewsIndex = [],
  onSaveClients,
  onMergeClients,
  onToggleInvoicePaid,
}) => {
  const todayStr = new Date().toISOString().slice(0, 10);

  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [onlyReceivables, setOnlyReceivables] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>('lastInvoiceDate');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);

  // Add/Edit form state
  const [isCreating, setIsCreating] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [formName, setFormName] = useState('');
  const [formTaxId, setFormTaxId] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formAddress, setFormAddress] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Merge state
  const [isMergeOpen, setIsMergeOpen] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergeConfirmed, setMergeConfirmed] = useState(false);

  const enrichedClients = useMemo(() => {
    return clients.map((client) => ({
      client,
      stats: computeStats(client, invoices, tasks, todayStr),
    }));
  }, [clients, invoices, tasks, todayStr]);

  const filteredClients = useMemo(() => {
    let list = enrichedClients;
    if (!showArchived) list = list.filter((x) => !x.client.isArchived);
    if (onlyReceivables) list = list.filter((x) => x.stats.unpaidTotalPln > 0);
    if (query.trim()) {
      const q = query.trim().toLocaleLowerCase('pl-PL');
      const qTax = normalizeTaxId(query);
      list = list.filter(({ client }) => {
        const nameHit = (client.name || '').toLocaleLowerCase('pl-PL').includes(q);
        const emailHit = (client.email || '').toLowerCase().includes(q);
        const taxHit = qTax ? normalizeTaxId(client.taxId).includes(qTax) : (client.taxId || '').toLowerCase().includes(q);
        return nameHit || emailHit || taxHit;
      });
    }

    return [...list].sort((a, b) => {
      if (sortBy === 'name') return a.client.name.localeCompare(b.client.name, 'pl');
      if (sortBy === 'lastInvoiceDate') {
        return String(b.stats.lastInvoiceDate || '').localeCompare(String(a.stats.lastInvoiceDate || ''));
      }
      return (b.stats[sortBy] || 0) - (a.stats[sortBy] || 0);
    });
  }, [enrichedClients, showArchived, onlyReceivables, query, sortBy]);

  const kpis = useMemo(() => {
    const active = enrichedClients.filter((x) => !x.client.isArchived);
    return {
      activeCount: active.length,
      totalGross: round2(active.reduce((s, x) => s + x.stats.totalGrossPln, 0)),
      totalUnpaid: round2(active.reduce((s, x) => s + x.stats.unpaidTotalPln, 0)),
      totalOverdue: round2(active.reduce((s, x) => s + x.stats.overdueTotalPln, 0)),
    };
  }, [enrichedClients]);

  const selectedEntry = useMemo(
    () => enrichedClients.find((x) => x.client.id === selectedClientId) || null,
    [enrichedClients, selectedClientId]
  );

  const selectedInvoices = useMemo(() => {
    if (!selectedEntry) return [];
    return invoices
      .filter((i) => i.clientId === selectedEntry.client.id)
      .sort((a, b) => String(b.issueDate || b.createdAt || '').localeCompare(String(a.issueDate || a.createdAt || '')));
  }, [selectedEntry, invoices]);

  const selectedTasks = useMemo(() => {
    if (!selectedEntry) return [];
    return tasks
      .filter((t) => t.category !== 'personal' && t.clientId === selectedEntry.client.id)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }, [selectedEntry, tasks]);

  const openCreateForm = () => {
    setIsCreating(true);
    setIsEditing(false);
    setSelectedClientId(null);
    setFormName('');
    setFormTaxId('');
    setFormEmail('');
    setFormPhone('');
    setFormAddress('');
    setFormNotes('');
    setFormError(null);
  };

  const openEditForm = (client: ClientRecord) => {
    setIsCreating(false);
    setIsEditing(true);
    setFormName(client.name || '');
    setFormTaxId(client.taxId || '');
    setFormEmail(client.email || '');
    setFormPhone(client.phone || '');
    setFormAddress(client.address || '');
    setFormNotes(client.notes || '');
    setFormError(null);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmedName = formName.trim();
    if (!trimmedName) {
      setFormError('Podaj nazwę klienta lub firmy.');
      return;
    }

    const nowIso = new Date().toISOString();
    const normTax = normalizeTaxId(formTaxId);
    const normEmail = formEmail.trim().toLowerCase();

    const otherClients = clients.filter((c) => !isEditing || c.id !== selectedClientId);
    if (normTax && otherClients.some((c) => normalizeTaxId(c.taxId) === normTax)) {
      setFormError('Klient z takim NIP już istnieje w bazie — użyj opcji „Połącz duplikat”.');
      return;
    }
    if (normEmail && otherClients.some((c) => (c.email || '').trim().toLowerCase() === normEmail)) {
      setFormError('Klient z takim adresem e-mail już istnieje w bazie.');
      return;
    }

    if (isCreating) {
      const newClient: ClientRecord = {
        id: `cli-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: trimmedName,
        taxId: formTaxId.trim() || null,
        email: normEmail || null,
        phone: formPhone.trim() || null,
        address: formAddress.trim() || null,
        notes: formNotes.trim() || null,
        source: 'manual',
        isArchived: false,
        archivedAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await onSaveClients([newClient, ...clients]);
      setIsCreating(false);
      setSelectedClientId(newClient.id);
      return;
    }

    if (isEditing && selectedClientId) {
      const next = clients.map((c) =>
        c.id === selectedClientId
          ? {
              ...c,
              name: trimmedName,
              taxId: formTaxId.trim() || null,
              email: normEmail || null,
              phone: formPhone.trim() || null,
              address: formAddress.trim() || null,
              notes: formNotes.trim() || null,
              updatedAt: nowIso,
            }
          : c
      );
      await onSaveClients(next);
      setIsEditing(false);
    }
  };

  const handleToggleArchive = async (client: ClientRecord) => {
    const nowIso = new Date().toISOString();
    const nextArchived = !client.isArchived;
    const next = clients.map((c) =>
      c.id === client.id
        ? { ...c, isArchived: nextArchived, archivedAt: nextArchived ? nowIso : null, updatedAt: nowIso }
        : c
    );
    await onSaveClients(next);
  };

  const handleDeleteClient = async (client: ClientRecord, invCount: number, taskCount: number) => {
    if (invCount > 0 || taskCount > 0) return;
    if (!window.confirm(`Czy na pewno usunąć klienta „${client.name}”? (Brak faktur i zadań).`)) return;
    await onSaveClients(clients.filter((c) => c.id !== client.id));
    setSelectedClientId(null);
  };

  const handleConfirmMerge = async () => {
    if (!selectedEntry || !mergeTargetId || !mergeConfirmed) return;
    const sourceId = selectedEntry.client.id;
    await onMergeClients(sourceId, mergeTargetId);
    setIsMergeOpen(false);
    setMergeTargetId('');
    setMergeConfirmed(false);
    setSelectedClientId(mergeTargetId);
  };

  return (
    <div className="space-y-6 animate-slide-up">
      {/* KPI Header Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="glass-panel border border-[#2e231c] rounded-2xl p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-[#9e8f82]">Aktywni klienci</div>
          <div className="text-2xl font-light text-[#f5ede4] mt-1 font-mono">{kpis.activeCount}</div>
        </div>
        <div className="glass-panel border border-[#2e231c] rounded-2xl p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-[#9e8f82]">Faktury brutto</div>
          <div className="text-2xl font-light text-[#7ec29a] mt-1 font-mono privacy-mask">
            {kpis.totalGross.toLocaleString('pl-PL')} zł
          </div>
        </div>
        <div className="glass-panel border border-[#2e231c] rounded-2xl p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-[#9e8f82]">Do zapłaty</div>
          <div className="text-2xl font-light text-[#d99b5a] mt-1 font-mono privacy-mask">
            {kpis.totalUnpaid.toLocaleString('pl-PL')} zł
          </div>
        </div>
        <div className="glass-panel border border-[#2e231c] rounded-2xl p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-[#9e8f82]">Przeterminowane</div>
          <div className={`text-2xl font-light mt-1 font-mono privacy-mask ${kpis.totalOverdue > 0 ? 'text-[#e07a68]' : 'text-[#8a7c70]'}`}>
            {kpis.totalOverdue.toLocaleString('pl-PL')} zł
          </div>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="glass-panel border border-[#2e231c] rounded-2xl p-4 flex flex-wrap items-center gap-3 justify-between">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search className="w-4 h-4 text-[#8a7c70] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Szukaj po nazwie, NIP lub e-mailu..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] placeholder-[#6d5e53] focus:outline-none focus:border-[#d99b5a]"
            />
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="px-3 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#e5d9cc] focus:outline-none focus:border-[#d99b5a]"
          >
            <option value="lastInvoiceDate">Sortuj: Ostatnia faktura</option>
            <option value="unpaidTotalPln">Sortuj: Należności</option>
            <option value="overdueTotalPln">Sortuj: Przeterminowane</option>
            <option value="totalGrossPln">Sortuj: Suma faktur</option>
            <option value="invoicesCount">Sortuj: Liczba faktur</option>
            <option value="name">Sortuj: Nazwa A–Z</option>
          </select>

          <button
            type="button"
            onClick={() => setOnlyReceivables((v) => !v)}
            className={`px-3 py-2 rounded-xl text-xs border transition-colors ${
              onlyReceivables
                ? 'bg-[#2a1f16] text-[#d99b5a] border-[#d99b5a]/50'
                : 'bg-[#140f0c] text-[#9e8f82] border-[#2e231c] hover:text-[#f5ede4]'
            }`}
          >
            Tylko z należnościami
          </button>

          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className={`px-3 py-2 rounded-xl text-xs border transition-colors ${
              showArchived
                ? 'bg-[#251b14] text-[#f5ede4] border-[#4b3a2e]'
                : 'bg-[#140f0c] text-[#9e8f82] border-[#2e231c] hover:text-[#f5ede4]'
            }`}
          >
            {showArchived ? 'Ukryj archiwum' : 'Pokaż archiwum'}
          </button>
        </div>

        <button
          type="button"
          onClick={openCreateForm}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#f5ede4] hover:bg-white text-[#120e0a] text-xs font-semibold transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Nowy klient</span>
        </button>
      </div>

      {/* Main Grid: List + Detail Card */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Clients List */}
        <div className="xl:col-span-7 space-y-2.5">
          {filteredClients.length === 0 ? (
            <div className="glass-panel border border-[#2e231c] rounded-2xl p-8 text-center space-y-2">
              <Users className="w-8 h-8 text-[#6d5e53] mx-auto" />
              <div className="text-sm text-[#e5d9cc]">
                {clients.length === 0
                  ? 'Baza klientów jest jeszcze pusta'
                  : 'Brak klientów pasujących do filtrów'}
              </div>
              <p className="text-xs text-[#8a7c70] max-w-md mx-auto">
                Klienci będą tworzyć się automatycznie z każdej nowej faktury inFakt zapisanej przez Muse (`upsert_invoice`), a możesz też dodać klienta ręcznie.
              </p>
            </div>
          ) : (
            filteredClients.map(({ client, stats }) => {
              const isSelected = selectedClientId === client.id && !isCreating;
              return (
                <button
                  key={client.id}
                  type="button"
                  onClick={() => {
                    setSelectedClientId(client.id);
                    setIsCreating(false);
                    setIsEditing(false);
                    setIsMergeOpen(false);
                  }}
                  className={`w-full text-left p-4 rounded-2xl border transition-all ${
                    isSelected
                      ? 'bg-[#211812] border-[#d99b5a]/60 shadow-lg'
                      : 'bg-[#17120e] border-[#2b211a] hover:border-[#423328] hover:bg-[#1c1510]'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#f5ede4] truncate">{client.name}</span>
                        {client.isArchived && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#2a211b] text-[#9e8f82]">
                            Archiwum
                          </span>
                        )}
                        {stats.overdueTotalPln > 0 && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#2d1512] text-[#e07a68] border border-[#5a2923]">
                            Po terminie
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 mt-1 text-[11px] font-mono text-[#8a7c70]">
                        {client.taxId && <span>NIP: {client.taxId}</span>}
                        {client.email && <span>{client.email}</span>}
                      </div>
                    </div>

                    <div className="text-right font-mono shrink-0">
                      <div className="text-xs font-semibold text-[#f5ede4] privacy-mask">
                        {stats.totalGrossPln.toLocaleString('pl-PL')} zł
                      </div>
                      <div className="text-[10px] text-[#8a7c70]">
                        {stats.invoicesCount} fakt. • {stats.tasksCount} zad.
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-[#251c16] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className={stats.unpaidTotalPln > 0 ? 'text-[#d99b5a]' : 'text-[#7ec29a]'}>
                        Do zapłaty: <strong className="privacy-mask">{stats.unpaidTotalPln.toLocaleString('pl-PL')} zł</strong>
                      </span>
                      {stats.overdueTotalPln > 0 && (
                        <span className="text-[#e07a68]">
                          Zaległe: <strong className="privacy-mask">{stats.overdueTotalPln.toLocaleString('pl-PL')} zł</strong>
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[#8a7c70]">
                      {stats.lastInvoiceDate && <span>Ost. faktura: {stats.lastInvoiceDate}</span>}
                      {stats.nearestUnpaidPaymentDueDate && (
                        <span className="text-[#d9cbbd]">Termin pł.: {stats.nearestUnpaidPaymentDueDate}</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Right Column: Client Detail Card OR Create/Edit Form */}
        <div className="xl:col-span-5">
          {isCreating || (isEditing && selectedEntry) ? (
            <form
              onSubmit={handleSaveForm}
              className="glass-panel border border-[#3a2c22] rounded-2xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between pb-3 border-b border-[#2b211a]">
                <h3 className="text-sm font-semibold text-[#f5ede4]">
                  {isCreating ? 'Nowy klient' : `Edycja: ${selectedEntry?.client.name}`}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setIsCreating(false);
                    setIsEditing(false);
                  }}
                  className="p-1.5 rounded-lg text-[#8a7c70] hover:text-[#f5ede4] hover:bg-[#251b14]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {formError && (
                <div className="p-3 rounded-xl bg-[#2a1513] border border-[#5a2923] text-xs text-[#ff9c8a] flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-mono uppercase text-[#9e8f82] mb-1">Nazwa firmy / Imię i nazwisko *</label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-mono uppercase text-[#9e8f82] mb-1">NIP</label>
                    <input
                      type="text"
                      value={formTaxId}
                      onChange={(e) => setFormTaxId(e.target.value)}
                      placeholder="np. 1234567890"
                      className="w-full px-3 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs font-mono text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-mono uppercase text-[#9e8f82] mb-1">Telefon</label>
                    <input
                      type="text"
                      value={formPhone}
                      onChange={(e) => setFormPhone(e.target.value)}
                      placeholder="np. 600 123 456"
                      className="w-full px-3 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs font-mono text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase text-[#9e8f82] mb-1">E-mail główny</label>
                  <input
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="klient@firma.pl"
                    className="w-full px-3 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs font-mono text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase text-[#9e8f82] mb-1">Adres z faktury</label>
                  <input
                    type="text"
                    value={formAddress}
                    onChange={(e) => setFormAddress(e.target.value)}
                    placeholder="ul. Przykładowa 1, 50-001 Wrocław"
                    className="w-full px-3 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-mono uppercase text-[#9e8f82] mb-1">Notatki</label>
                  <textarea
                    rows={3}
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder="Preferencje, ustalenia, warunki współpracy..."
                    className="w-full px-3 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4] focus:outline-none focus:border-[#d99b5a]"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsCreating(false);
                    setIsEditing(false);
                  }}
                  className="px-3.5 py-2 rounded-xl text-xs bg-[#241c16] text-[#c7b9ab] border border-[#32261e]"
                >
                  Anuluj
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#7ec29a] text-[#120e0a] hover:bg-[#93d4ae]"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Zapisz</span>
                </button>
              </div>
            </form>
          ) : selectedEntry ? (
            <div className="glass-panel border border-[#2e231c] rounded-2xl p-5 space-y-5">
              {/* Header + Actions */}
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#281f18]">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-medium text-[#f5ede4]">{selectedEntry.client.name}</h3>
                    {selectedEntry.client.isArchived && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#2a211b] text-[#9e8f82]">
                        Zarchiwizowany
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-[#8a7c70] mt-1 space-y-1">
                    {selectedEntry.client.taxId && (
                      <div className="flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-[#d99b5a]" />
                        <span>NIP: {selectedEntry.client.taxId}</span>
                      </div>
                    )}
                    {selectedEntry.client.email && (
                      <div className="flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-[#7ec29a]" />
                        <span>{selectedEntry.client.email}</span>
                      </div>
                    )}
                    {selectedEntry.client.phone && (
                      <div className="flex items-center gap-1.5">
                        <Phone className="w-3.5 h-3.5 text-[#9e8f82]" />
                        <span>{selectedEntry.client.phone}</span>
                      </div>
                    )}
                    {selectedEntry.client.address && (
                      <div className="flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#9e8f82]" />
                        <span>{selectedEntry.client.address}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditForm(selectedEntry.client)}
                    className="p-2 rounded-xl bg-[#221914] hover:bg-[#2d221a] text-[#d9cbbd] border border-[#32261e]"
                    title="Edytuj dane klienta"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  {clients.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsMergeOpen((v) => !v);
                        setMergeConfirmed(false);
                        setMergeTargetId('');
                      }}
                      className="p-2 rounded-xl bg-[#221914] hover:bg-[#2d221a] text-[#d99b5a] border border-[#32261e]"
                      title="Połącz duplikat z innym klientem"
                    >
                      <GitMerge className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleToggleArchive(selectedEntry.client)}
                    className="p-2 rounded-xl bg-[#221914] hover:bg-[#2d221a] text-[#9e8f82] hover:text-[#f5ede4] border border-[#32261e]"
                    title={selectedEntry.client.isArchived ? 'Przywróć z archiwum' : 'Archiwizuj klienta'}
                  >
                    {selectedEntry.client.isArchived ? (
                      <RotateCcw className="w-3.5 h-3.5" />
                    ) : (
                      <Archive className="w-3.5 h-3.5" />
                    )}
                  </button>
                  {selectedInvoices.length === 0 && selectedTasks.length === 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        handleDeleteClient(selectedEntry.client, selectedInvoices.length, selectedTasks.length)
                      }
                      className="p-2 rounded-xl bg-[#2a1513] hover:bg-[#3a1c19] text-[#e07a68] border border-[#5a2923]"
                      title="Usuń klienta (brak historii)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Merge Duplicate Panel */}
              {isMergeOpen && (
                <div className="p-3.5 rounded-xl bg-[#1f1610] border border-[#d99b5a]/40 space-y-2.5">
                  <div className="text-xs font-semibold text-[#d99b5a] flex items-center gap-1.5">
                    <GitMerge className="w-3.5 h-3.5" />
                    <span>Połącz „{selectedEntry.client.name}” w inny rekord docelowy</span>
                  </div>
                  <p className="text-[11px] text-[#a79789]">
                    Wszystkie faktury i zadania zostaną przeniesione do wybranego klienta docelowego, statystyki przeliczą się automatycznie, a stary rekord zostanie zapisany w śladzie audytowym.
                  </p>
                  <select
                    value={mergeTargetId}
                    onChange={(e) => setMergeTargetId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#140f0c] border border-[#2e231c] text-xs text-[#f5ede4]"
                  >
                    <option value="">Wybierz klienta docelowego...</option>
                    {clients
                      .filter((c) => c.id !== selectedEntry.client.id)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {c.taxId ? `(NIP: ${c.taxId})` : c.email ? `(${c.email})` : ''}
                        </option>
                      ))}
                  </select>
                  <label className="flex items-center gap-2 text-[11px] text-[#c7b9ab] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mergeConfirmed}
                      onChange={(e) => setMergeConfirmed(e.target.checked)}
                    />
                    <span>Potwierdzam połączenie rekordów</span>
                  </label>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setIsMergeOpen(false)}
                      className="px-3 py-1.5 rounded-lg text-[11px] bg-[#241c16] text-[#9e8f82]"
                    >
                      Anuluj
                    </button>
                    <button
                      type="button"
                      disabled={!mergeTargetId || !mergeConfirmed}
                      onClick={handleConfirmMerge}
                      className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-[#d99b5a] text-[#120e0a] disabled:opacity-40"
                    >
                      Połącz duplikaty
                    </button>
                  </div>
                </div>
              )}

              {/* Notes */}
              {selectedEntry.client.notes && (
                <div className="p-3 rounded-xl bg-[#140f0c] border border-[#261d17] text-xs text-[#d9cbbd] whitespace-pre-wrap">
                  <div className="text-[10px] font-mono uppercase text-[#8a7c70] mb-1">Notatki</div>
                  {selectedEntry.client.notes}
                </div>
              )}

              {/* Stats Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs font-mono">
                <div className="p-2.5 rounded-xl bg-[#140f0c] border border-[#261d17]">
                  <div className="text-[10px] text-[#8a7c70]">Brutto łącznie</div>
                  <div className="text-[#f5ede4] font-semibold mt-0.5 privacy-mask">
                    {selectedEntry.stats.totalGrossPln.toLocaleString('pl-PL')} zł
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#140f0c] border border-[#261d17]">
                  <div className="text-[10px] text-[#8a7c70]">Opłacone</div>
                  <div className="text-[#7ec29a] font-semibold mt-0.5 privacy-mask">
                    {selectedEntry.stats.paidTotalPln.toLocaleString('pl-PL')} zł
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#140f0c] border border-[#261d17]">
                  <div className="text-[10px] text-[#8a7c70]">Nieopłacone</div>
                  <div className="text-[#d99b5a] font-semibold mt-0.5 privacy-mask">
                    {selectedEntry.stats.unpaidTotalPln.toLocaleString('pl-PL')} zł
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#140f0c] border border-[#261d17]">
                  <div className="text-[10px] text-[#8a7c70]">Przeterminowane</div>
                  <div className={`font-semibold mt-0.5 privacy-mask ${selectedEntry.stats.overdueTotalPln > 0 ? 'text-[#e07a68]' : 'text-[#8a7c70]'}`}>
                    {selectedEntry.stats.overdueTotalPln.toLocaleString('pl-PL')} zł
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#140f0c] border border-[#261d17]">
                  <div className="text-[10px] text-[#8a7c70]">Pierwsza / Ost.</div>
                  <div className="text-[#d9cbbd] mt-0.5 text-[11px]">
                    {selectedEntry.stats.firstInvoiceDate || '—'} / {selectedEntry.stats.lastInvoiceDate || '—'}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#140f0c] border border-[#261d17]">
                  <div className="text-[10px] text-[#8a7c70]">Najbliższy termin</div>
                  <div className="text-[#d9cbbd] mt-0.5 text-[11px]">
                    {selectedEntry.stats.nearestUnpaidPaymentDueDate || 'Brak zaległości'}
                  </div>
                </div>
              </div>

              {/* Invoices History */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-[#d99b5a] flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" />
                    <span>Faktury ({selectedInvoices.length})</span>
                  </span>
                </div>
                {selectedInvoices.length === 0 ? (
                  <div className="text-xs text-[#7a6b5e] bg-[#140f0c] border border-[#261d17] rounded-xl p-3">
                    Brak powiązanych faktur.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {selectedInvoices.map((inv) => {
                      const linkedTask = inv.taskId ? tasks.find((t) => t.id === inv.taskId) : null;
                      const isPaid = inv.status === 'paid';
                      const isOverdue =
                        !isPaid && inv.status !== 'cancelled' && (inv.status === 'overdue' || inv.paymentDueDate < todayStr);
                      return (
                        <div
                          key={inv.id}
                          className="p-3 rounded-xl bg-[#140f0c] border border-[#261d17] flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-mono font-semibold text-[#f5ede4]">{inv.invoiceNumber}</div>
                            <div className="text-[11px] font-mono text-[#8a7c70] flex flex-wrap gap-2 mt-0.5">
                              {inv.issueDate && <span>Wyst.: {inv.issueDate}</span>}
                              <span className={isOverdue ? 'text-[#e07a68]' : 'text-[#c7b9ab]'}>
                                Płatność: {inv.paymentDueDate}
                              </span>
                              {linkedTask && <span>• {linkedTask.title}</span>}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 font-mono">
                            <div className="text-right">
                              <div className="text-xs font-semibold text-[#f5ede4] privacy-mask">
                                {inv.grossAmountPln.toLocaleString('pl-PL')} {inv.currency || 'PLN'}
                              </div>
                              <div className={`text-[10px] uppercase ${isPaid ? 'text-[#7ec29a]' : isOverdue ? 'text-[#e07a68]' : 'text-[#d99b5a]'}`}>
                                {isPaid ? 'Opłacona' : isOverdue ? 'Po terminie' : inv.status === 'partially_paid' ? `Częściowo (${inv.paidAmountPln} zł)` : inv.status === 'cancelled' ? 'Anulowana' : 'Wystawiona'}
                              </div>
                            </div>
                            {onToggleInvoicePaid && inv.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => onToggleInvoicePaid(inv.id)}
                                className={`px-2 py-1 rounded-lg text-[10px] border ${
                                  isPaid
                                    ? 'bg-[#17281e] text-[#7ec29a] border-[#2d4e3b]'
                                    : 'bg-[#241c16] text-[#d9cbbd] border-[#382b22] hover:border-[#7ec29a]'
                                }`}
                              >
                                {isPaid ? '✓' : 'Opłać'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Tasks History with Direct Links */}
              <div className="space-y-2">
                <span className="text-[11px] font-mono uppercase tracking-wider text-[#7ec29a] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Zadania i projekty ({selectedTasks.length})</span>
                </span>
                {selectedTasks.length === 0 ? (
                  <div className="text-xs text-[#7a6b5e] bg-[#140f0c] border border-[#261d17] rounded-xl p-3">
                    Brak powiązanych zadań.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {selectedTasks.map((t) => {
                      const reviewEntry = clientReviewsIndex.find((r) => r.taskId === t.id);
                      const reviewUrl = reviewEntry ? getClientReviewPublicUrl(reviewEntry.token) : null;
                      const finalsUrl = t.driveSubfolders?.ujeciaFinalne || null;
                      const paid = isTaskPaid(t);
                      return (
                        <div key={t.id} className="p-3 rounded-xl bg-[#140f0c] border border-[#261d17] space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-[#f5ede4]">{t.title}</div>
                              <div className="text-[11px] font-mono text-[#8a7c70] flex flex-wrap gap-2 mt-0.5">
                                <span>{t.status === 'done' ? 'Zakończone' : t.status === 'in_progress' ? 'W toku' : 'Do zrobienia'}</span>
                                {t.dueDate && (
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="w-3 h-3" /> {t.dueDate}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="text-right font-mono shrink-0">
                              {typeof t.price === 'number' && (
                                <div className="text-xs text-[#f5ede4] privacy-mask">{t.price.toLocaleString('pl-PL')} zł</div>
                              )}
                              <div className={`text-[10px] inline-flex items-center gap-1 ${paid ? 'text-[#7ec29a]' : 'text-[#d99b5a]'}`}>
                                {paid ? <CheckCircle2 className="w-3 h-3" /> : null}
                                {paid ? 'Opłacone' : 'Nieopłacone'}
                              </div>
                            </div>
                          </div>

                          {(reviewUrl || t.driveFolderUrl || finalsUrl) && (
                            <div className="flex flex-wrap gap-2 pt-1 border-t border-[#221914] text-[11px]">
                              {reviewUrl && (
                                <a
                                  href={reviewUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1d1611] text-[#d99b5a] border border-[#35281e] hover:border-[#d99b5a]"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>Panel Korekt</span>
                                </a>
                              )}
                              {t.driveFolderUrl && (
                                <a
                                  href={t.driveFolderUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1d1611] text-[#7ec29a] border border-[#35281e] hover:border-[#7ec29a]"
                                >
                                  <FolderOpen className="w-3 h-3" />
                                  <span>Dysk Google</span>
                                </a>
                              )}
                              {finalsUrl && (
                                <a
                                  href={finalsUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1d1611] text-[#e5d9cc] border border-[#35281e] hover:border-[#f5ede4]"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Finały 4K</span>
                                </a>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {selectedEntry.client.mergedFromIds && selectedEntry.client.mergedFromIds.length > 0 && (
                <div className="text-[10px] font-mono text-[#6d5e53] pt-2 border-t border-[#221914]">
                  Ślad audytowy połączonych duplikatów: {selectedEntry.client.mergedFromIds.join(', ')}
                </div>
              )}
            </div>
          ) : (
            <div className="glass-panel border border-[#2e231c] rounded-2xl p-8 text-center text-xs text-[#8a7c70]">
              Kliknij klienta na liście po lewej, aby zobaczyć kartę klienta, historię faktur, zadań oraz linki projektowe.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
