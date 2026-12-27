import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useAppContext } from '@/context/AppContext';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { formatRs, formatDate, MONTHS } from '@/data/students';
import {
  API_BASE_URL, ApiFee, ApiPayment, FeeRow, NETWORK_ERROR,
  apiErrorMessage, authHeaders, formatBalance, isAbortError, readJson, toFeeRow,
} from '@/lib/api';
import { Plus, Receipt, DollarSign, TrendingUp, AlertTriangle, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, X, CheckCircle, Search, RotateCcw, History } from 'lucide-react';

type ClassOption = {
  id: string;
  name: string;
  monthlyFee: number;
};

type FeesPagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
};

type FeesSummary = {
  records: number;
  monthlyFees: number;
  collected: number;
  unpaidTotalDue: number;
  partialBalance: number;
  advanceCredit: number;
  statusCounts: Record<'Paid' | 'Partial' | 'Unpaid' | 'Advance', number>;
};

type FeesListResponse = {
  data?: ApiFee[];
  pagination?: Partial<FeesPagination>;
  summary?: Partial<FeesSummary>;
  error?: string;
};

type FeeMutationResponse = { fee?: ApiFee; replay?: boolean; error?: string; code?: string };

type ApiClass = { id: number | string; name?: string; monthly_fee?: string | number };

const PAGE_SIZE = 20;

const EMPTY_PAGINATION: FeesPagination = { page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1, hasNextPage: false, hasPrevPage: false };
const EMPTY_SUMMARY: FeesSummary = {
  records: 0, monthlyFees: 0, collected: 0, unpaidTotalDue: 0, partialBalance: 0, advanceCredit: 0,
  statusCounts: { Paid: 0, Partial: 0, Unpaid: 0, Advance: 0 },
};

const MONTH_TO_NUM: Record<string, number> = {
  'January': 1, 'February': 2, 'March': 3, 'April': 4, 'May': 5, 'June': 6,
  'July': 7, 'August': 8, 'September': 9, 'October': 10, 'November': 11, 'December': 12,
};

const YEAR_OPTIONS = (() => {
  const now = new Date().getFullYear();
  return Array.from({ length: 5 }, (_, i) => now - 3 + i);
})();

const newIdempotencyKey = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const FeeCollection: React.FC = () => {
  const { students, userRole, authToken } = useAppContext();
  const activeStudents = useMemo(() => students.filter(s => s.status === 'Active'), [students]);
  const isTeacher = userRole === 'teacher';
  const isAdmin = userRole === 'admin';

  const [selectedMonth, setSelectedMonth] = useState(() => MONTHS[new Date().getMonth()]);
  const [selectedYear, setSelectedYear] = useState(() => new Date().getFullYear());
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showFeeStructure, setShowFeeStructure] = useState(false);
  const [paymentStudentId, setPaymentStudentId] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().split('T')[0]);
  const [paymentNotes, setPaymentNotes] = useState('');
  const [paymentMonth, setPaymentMonth] = useState(() => MONTHS[new Date().getMonth()]);
  const [paymentYear, setPaymentYear] = useState(() => new Date().getFullYear());
  const [paymentAdditionalCharges, setPaymentAdditionalCharges] = useState<number | string>(0);
  const [showReceipt, setShowReceipt] = useState(false);
  const [lastReceipt, setLastReceipt] = useState({ name: '', amount: 0, balance: 0, receipt: '' });
  const [isBalancePayment, setIsBalancePayment] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  // One key per payment form: a retried or double-clicked save is recorded only once.
  const idempotencyKeyRef = useRef<string>(newIdempotencyKey());

  // Filters (applied on the server)
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebouncedValue(searchQuery.trim(), 300);
  const [classFilterId, setClassFilterId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState('All Status');

  // Paged table data
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<FeeRow[]>([]);
  const [pagination, setPagination] = useState<FeesPagination>(EMPTY_PAGINATION);
  const [summary, setSummary] = useState<FeesSummary>(EMPTY_SUMMARY);
  const [isFeesLoading, setIsFeesLoading] = useState(false);
  const [feesError, setFeesError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Payment modal filters
  const [paymentClassId, setPaymentClassId] = useState<string>('');
  const [paymentSearchQuery, setPaymentSearchQuery] = useState('');

  // The selected student's record for the payment month (looked up on the server, so it is
  // found even when it is not on the current page or the payment month differs).
  const [existingRecord, setExistingRecord] = useState<FeeRow | null>(null);
  const [isExistingLoading, setIsExistingLoading] = useState(false);

  const [classes, setClasses] = useState<ClassOption[]>([]);
  const classNameById = useMemo(() => new Map(classes.map(c => [c.id, c.name] as const)), [classes]);

  useEffect(() => {
    const controller = new AbortController();

    const loadClasses = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/classes`, { signal: controller.signal, headers: authHeaders(authToken) });
        if (!response.ok) {
          setClasses([]);
          return;
        }

        const data = await readJson<ApiClass[] | { data?: ApiClass[] }>(response);
        const list = Array.isArray(data) ? data : data.data ?? [];
        setClasses(list
          .filter(item => item?.id != null)
          .map(item => ({ id: String(item.id), name: item.name ?? `Class ${item.id}`, monthlyFee: Number(item.monthly_fee) || 0 })));
      } catch (err) {
        if (isAbortError(err)) return;
        setClasses([]);
      }
    };

    loadClasses();
    return () => controller.abort();
  }, [authToken]);

  // Any filter change starts again from page 1.
  useEffect(() => {
    setPage(1);
  }, [selectedMonth, selectedYear, debouncedSearch, classFilterId, statusFilter]);

  useEffect(() => {
    const controller = new AbortController();

    const loadFeesPage = async () => {
      try {
        setIsFeesLoading(true);
        setFeesError(null);
        const params = new URLSearchParams({
          month: String(MONTH_TO_NUM[selectedMonth] ?? new Date().getMonth() + 1),
          year: String(selectedYear),
          page: String(page),
          limit: String(PAGE_SIZE),
        });
        if (debouncedSearch) params.set('search', debouncedSearch);
        if (classFilterId) params.set('classId', classFilterId);
        if (statusFilter !== 'All Status') params.set('status', statusFilter);

        const response = await fetch(`${API_BASE_URL}/fees?${params.toString()}`, {
          signal: controller.signal,
          headers: authHeaders(authToken),
        });
        const data = await readJson<FeesListResponse>(response);
        if (!response.ok) {
          setFeesError(data.error || 'Could not load fee records.');
          return;
        }

        setRows((data.data ?? []).map(toFeeRow).filter((r): r is FeeRow => r !== null));
        setPagination({ ...EMPTY_PAGINATION, ...data.pagination });
        setSummary({ ...EMPTY_SUMMARY, ...data.summary, statusCounts: { ...EMPTY_SUMMARY.statusCounts, ...data.summary?.statusCounts } });
      } catch (err) {
        if (isAbortError(err)) return;
        setFeesError('Could not reach the server to load fee records.');
      } finally {
        if (!controller.signal.aborted) setIsFeesLoading(false);
      }
    };

    loadFeesPage();
    return () => controller.abort();
  }, [page, selectedMonth, selectedYear, debouncedSearch, classFilterId, statusFilter, authToken, reloadKey]);

  useEffect(() => {
    if (!showPaymentModal || !paymentStudentId) {
      setExistingRecord(null);
      return;
    }
    const controller = new AbortController();

    const lookup = async () => {
      try {
        setIsExistingLoading(true);
        const params = new URLSearchParams({
          studentId: paymentStudentId,
          month: String(MONTH_TO_NUM[paymentMonth]),
          year: String(paymentYear),
        });
        const response = await fetch(`${API_BASE_URL}/fees?${params.toString()}`, { signal: controller.signal, headers: authHeaders(authToken) });
        const data = await readJson<FeesListResponse>(response);
        const record = response.ok ? toFeeRow(data.data?.[0]) : null;
        setExistingRecord(record);
        if (record) setPaymentAdditionalCharges(record.additionalCharges ?? 0);
      } catch (err) {
        if (isAbortError(err)) return;
        setExistingRecord(null);
      } finally {
        if (!controller.signal.aborted) setIsExistingLoading(false);
      }
    };

    lookup();
    return () => controller.abort();
  }, [showPaymentModal, paymentStudentId, paymentMonth, paymentYear, authToken]);

  const stats = {
    expected: summary.monthlyFees,
    collected: summary.collected,
    outstanding: summary.unpaidTotalDue,
    pending: summary.partialBalance,
  };

  const hasActiveFilters = !!searchQuery || !!classFilterId || statusFilter !== 'All Status';

  const resetFilters = () => {
    setSearchQuery('');
    setClassFilterId('');
    setStatusFilter('All Status');
  };

  const selectedStudent = students.find(s => s.id === paymentStudentId);
  const payingNow = Number(paymentAmount) || 0;
  const enteredAdditional = Number(paymentAdditionalCharges) || 0;
  // Existing record: server total, adjusted if the additional charges are being changed.
  // New record: the server adds any balance carried from earlier months when it is saved.
  const totalDue = existingRecord
    ? existingRecord.totalDue - (existingRecord.additionalCharges ?? 0) + enteredAdditional
    : selectedStudent
      ? selectedStudent.discountedFee + enteredAdditional
      : 0;
  const alreadyPaid = existingRecord ? existingRecord.paidAmount || 0 : 0;
  const balanceAfter = totalDue - (alreadyPaid + payingNow);

  const filteredPaymentStudents = useMemo(() => {
    return activeStudents.filter(s => {
      if (paymentClassId && String(s.class_id) !== String(paymentClassId)) return false;
      if (paymentSearchQuery) {
        const q = paymentSearchQuery.toLowerCase();
        if (!s.fullName.toLowerCase().includes(q) && !s.fatherName.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [activeStudents, paymentClassId, paymentSearchQuery]);

  const openPayment = (row?: FeeRow, balance?: boolean) => {
    idempotencyKeyRef.current = newIdempotencyKey();
    setPaymentError(null);
    setPaymentStudentId(row?.studentId || '');
    setPaymentAmount(balance && row ? String(Math.max(0, row.balanceRemaining)) : '');
    setPaymentMethod('Cash');
    setPaymentDate(new Date().toISOString().split('T')[0]);
    setPaymentNotes('');
    setPaymentMonth(row?.month || selectedMonth);
    setPaymentYear(row?.year || selectedYear);
    setIsBalancePayment(!!balance);
    setPaymentClassId('');
    setPaymentSearchQuery('');
    setPaymentAdditionalCharges(row?.additionalCharges ?? 0);
    setShowPaymentModal(true);
  };

  // Sends the payment. Returns the server's JSON on success; throws an Error with the
  // server's message otherwise. Nothing is shown as recorded unless the server confirms it.
  const submitPayment = async (confirmDuplicate: boolean): Promise<FeeMutationResponse> => {
    const headers = authHeaders(authToken, { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKeyRef.current });
    const common = {
      paidAmount: payingNow,
      paymentDate,
      paymentMethod,
      ...(paymentNotes ? { notes: paymentNotes } : {}),
      ...(confirmDuplicate ? { confirmDuplicate: true } : {}),
    };

    const request = existingRecord
      ? fetch(`${API_BASE_URL}/fees/${existingRecord.id}`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({
            ...common,
            // Only send charges when changed, so a payment never wipes existing charges.
            ...(enteredAdditional !== (existingRecord.additionalCharges ?? 0) ? { additionalCharges: enteredAdditional } : {}),
          }),
        })
      : fetch(`${API_BASE_URL}/fees`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ...common,
            studentId: paymentStudentId,
            month: MONTH_TO_NUM[paymentMonth],
            year: paymentYear,
            additionalCharges: enteredAdditional,
          }),
        });

    const response = await request;
    const data = await readJson<FeeMutationResponse>(response);
    if (response.ok) return data;

    if (response.status === 409 && data.code === 'DUPLICATE_PAYMENT' && !confirmDuplicate) {
      const recordAnyway = window.confirm(
        `${data.error}\n\nPress OK only if this is a separate payment that should be recorded again.`
      );
      if (recordAnyway) return submitPayment(true);
      throw new Error('Payment not recorded (possible duplicate).');
    }
    throw new Error(data.error || `Payment not recorded (server error ${response.status}).`);
  };

  const savePayment = async () => {
    if (isTeacher || isSaving) return;
    if (!paymentStudentId || payingNow <= 0) return;
    const student = students.find(s => s.id === paymentStudentId);

    setIsSaving(true);
    setPaymentError(null);
    try {
      const data = await submitPayment(false);
      const saved = toFeeRow(data.fee);

      setLastReceipt({
        name: student?.fullName ?? saved?.studentName ?? '',
        amount: payingNow,
        balance: saved?.balanceRemaining ?? 0,
        receipt: saved?.receiptNumber ?? '',
      });
      setShowPaymentModal(false);
      setShowReceipt(true);
      setReloadKey(k => k + 1); // later months may have changed too: refetch the page
    } catch (err) {
      setPaymentError(
        err instanceof TypeError
          // The form keeps its idempotency key, so pressing Save again can never record it twice.
          ? 'Could not get a reply from the server. Check the connection and press Save again — the payment will not be recorded twice.'
          : (err as Error).message
      );
    } finally {
      setIsSaving(false);
    }
  };

  // ---- Payment history / void / delete (admin & accountant view; admin acts) ----
  const [historyRow, setHistoryRow] = useState<FeeRow | null>(null);
  const [payments, setPayments] = useState<ApiPayment[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [voidTarget, setVoidTarget] = useState<ApiPayment | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [isHistoryBusy, setIsHistoryBusy] = useState(false);

  const loadPayments = async (row: FeeRow) => {
    setIsHistoryLoading(true);
    setHistoryError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/fees/${row.id}/payments`, { headers: authHeaders(authToken) });
      if (!response.ok) {
        setHistoryError(await apiErrorMessage(response, 'Could not load payments'));
        setPayments([]);
        return;
      }
      const data = await readJson<{ data?: ApiPayment[] }>(response);
      setPayments(data.data ?? []);
    } catch {
      setHistoryError('Could not reach the server to load payments.');
    } finally {
      setIsHistoryLoading(false);
    }
  };

  const openHistory = (row: FeeRow) => {
    setHistoryRow(row);
    setVoidTarget(null);
    setVoidReason('');
    setPayments([]);
    loadPayments(row);
  };

  const confirmVoid = async () => {
    if (!historyRow || !voidTarget || !voidReason.trim() || isHistoryBusy) return;
    setIsHistoryBusy(true);
    setHistoryError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/fees/${historyRow.id}/payments/${voidTarget.id}/void`, {
        method: 'POST',
        headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ reason: voidReason.trim() }),
      });
      if (!response.ok) {
        setHistoryError(await apiErrorMessage(response, 'Could not void the payment'));
        return;
      }
      const data = await readJson<FeeMutationResponse>(response);
      const updated = toFeeRow(data.fee);
      if (updated) setHistoryRow(prev => (prev ? { ...prev, ...updated } : updated));
      setVoidTarget(null);
      setVoidReason('');
      await loadPayments(historyRow);
      setReloadKey(k => k + 1); // later months were recalculated too
    } catch {
      setHistoryError(NETWORK_ERROR);
    } finally {
      setIsHistoryBusy(false);
    }
  };

  const activePayments = payments.filter(p => !p.voided_at);

  const deleteFeeRecord = async () => {
    if (!historyRow || isHistoryBusy) return;
    if (!window.confirm(`Delete the ${historyRow.month} ${historyRow.year} fee record for ${historyRow.studentName ?? 'this student'}? Later months will be recalculated.`)) return;
    setIsHistoryBusy(true);
    setHistoryError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/fees/${historyRow.id}`, { method: 'DELETE', headers: authHeaders(authToken) });
      if (!response.ok) {
        setHistoryError(await apiErrorMessage(response, 'Could not delete the fee record'));
        return;
      }
      setHistoryRow(null);
      setReloadKey(k => k + 1);
    } catch {
      setHistoryError(NETWORK_ERROR);
    } finally {
      setIsHistoryBusy(false);
    }
  };

  // Class fee structure from the classes table and active students (no hardcoded figures).
  const feeStructure = useMemo(() => {
    return classes.map(c => {
      const inClass = activeStudents.filter(s => String(s.class_id) === c.id);
      const total = inClass.reduce((sum, s) => sum + (Number(s.discountedFee) || 0), 0);
      return { id: c.id, name: c.name, stdFee: c.monthlyFee, students: inClass.length, total, avgFee: inClass.length ? Math.round(total / inClass.length) : 0 };
    });
  }, [classes, activeStudents]);
  const feeStructureTotals = useMemo(() => ({
    students: feeStructure.reduce((s, r) => s + r.students, 0),
    expected: feeStructure.reduce((s, r) => s + r.total, 0),
  }), [feeStructure]);

  const statCards = [
    { label: 'Expected This Month', value: stats.expected, icon: DollarSign, color: 'bg-primary/10 text-primary' },
    { label: 'Collected', value: stats.collected, icon: TrendingUp, color: 'bg-success/10 text-success' },
    { label: 'Outstanding', value: stats.outstanding, icon: AlertTriangle, color: 'bg-destructive/10 text-destructive' },
    { label: 'Pending Balances', value: stats.pending, icon: Receipt, color: 'bg-warning/10 text-warning' },
  ];

  const statusBadge = (status: string) => {
    const styles: Record<string, string> = {
      Paid: 'bg-success/10 text-success', Partial: 'bg-warning/10 text-warning',
      Unpaid: 'bg-destructive/10 text-destructive', Advance: 'bg-primary/10 text-primary',
    };
    return <span className={`px-2 py-1 rounded-full text-xs font-medium ${styles[status] || ''}`}>{status}</span>;
  };

  const firstRowNumber = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const lastRowNumber = Math.min(pagination.page * pagination.limit, pagination.total);
  const counts = summary.statusCounts;

  return (
    <div className="max-w-7xl mx-auto">
      {/* Teacher info banner */}
      {isTeacher && (
        <div className="bg-muted border border-border rounded-lg px-4 py-2.5 mb-4 flex items-center gap-2">
          <span className="text-muted-foreground text-sm">ℹ️ You have view-only access to fee records</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <h1 className="text-xl font-bold text-foreground">Fee Collection</h1>
        <div className="flex flex-wrap gap-2">
          <select value={selectedMonth} onChange={e => setSelectedMonth(e.target.value)} className="px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none">
            {MONTHS.map(m => <option key={m}>{m}</option>)}
          </select>
          <select value={selectedYear} onChange={e => setSelectedYear(parseInt(e.target.value))} className="px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none">
            {YEAR_OPTIONS.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          {!isTeacher && (
            <button onClick={() => openPayment()} className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors">
              <Plus size={16} /> Record Payment
            </button>
          )}
        </div>
      </div>

      {/* Stats (whole month, not just the current page) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {statCards.map(s => (
          <div key={s.label} className="bg-card rounded-xl border border-border p-4 flex items-center gap-3">
            <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${s.color}`}>
              <s.icon size={20} />
            </div>
            <div>
              <p className="text-xl font-bold text-foreground">{formatRs(s.value)}</p>
              <p className="text-xs text-muted-foreground">{s.label}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-card rounded-xl border border-border p-4 mb-4">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none"
              placeholder="Search student name, father name or admission no..."
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <select value={classFilterId} onChange={e => setClassFilterId(e.target.value)} className="px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none">
              <option value="">All Classes</option>
              {classes.map(c => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none">
              <option>All Status</option>
              <option>Paid</option>
              <option>Partial</option>
              <option>Unpaid</option>
              <option>Advance</option>
            </select>
            {hasActiveFilters && (
              <button onClick={resetFilters} className="flex items-center gap-1.5 px-3 py-2 bg-muted text-muted-foreground rounded-lg text-sm hover:bg-muted/80 transition-colors">
                <RotateCcw size={14} /> Reset Filters
              </button>
            )}
          </div>
        </div>
        <p className="text-xs text-muted-foreground mt-3">
          {pagination.total} of {summary.records} records this month — {counts.Paid} Paid, {counts.Partial} Partial, {counts.Unpaid} Unpaid{counts.Advance ? `, ${counts.Advance} Advance` : ''}
          {summary.advanceCredit > 0 && ` · ${formatRs(summary.advanceCredit)} advance credit`}
        </p>
        {isFeesLoading && <p className="text-[11px] text-muted-foreground mt-1">Loading...</p>}
        {feesError && <p className="text-[11px] text-destructive mt-1">{feesError}</p>}
      </div>

      {/* Fee Table */}
      <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden mb-6">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/50 border-b border-border">
                {['#', 'Student', 'Father', 'Monthly Fee', 'Prev Balance', 'Additional Charges', 'Total Due', 'Paid', 'Balance', 'Status', 'Action'].map(h => (
                  <th key={h} className="text-left px-3 py-3 font-medium text-muted-foreground whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && !isFeesLoading ? (
                <tr>
                  <td colSpan={11} className="px-3 py-12 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center">
                        <Search size={24} className="text-muted-foreground" />
                      </div>
                      <p className="text-sm font-medium text-foreground">{hasActiveFilters ? 'No records match your search' : 'No fee records for this month'}</p>
                      {hasActiveFilters && <p className="text-xs text-muted-foreground">Try adjusting your filters or search term</p>}
                      {hasActiveFilters && (
                        <button onClick={resetFilters} className="mt-1 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-xs font-medium hover:bg-primary/90 transition-colors">
                          Reset Filters
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : rows.map((r, i) => {
                const student = students.find(s => s.id === r.studentId);
                const name = r.studentName ?? student?.fullName ?? 'Unknown student';
                const father = r.fatherName ?? student?.fatherName ?? '';
                const className = r.className ?? (r.classId ? classNameById.get(r.classId) : undefined) ?? student?.studentClass ?? '';
                return (
                  <tr key={r.id} className="border-b border-border hover:bg-muted/30 transition-colors">
                    <td className="px-3 py-3 text-muted-foreground">{firstRowNumber + i}</td>
                    <td className="px-3 py-3">
                      <span className="font-medium text-foreground">{name}</span>
                      <br /><span className="text-xs text-muted-foreground">{className}</span>
                    </td>
                    <td className="px-3 py-3 text-foreground">{father}</td>
                    <td className="px-3 py-3 font-medium text-primary">{formatRs(r.monthlyFee)}</td>
                    <td className="px-3 py-3"><span className={r.prevBalance > 0 ? 'text-warning font-medium' : r.prevBalance < 0 ? 'text-primary font-medium' : 'text-muted-foreground'}>{formatBalance(r.prevBalance)}</span></td>
                    <td className="px-3 py-3"><span className={r.additionalCharges > 0 ? 'text-warning font-medium' : 'text-muted-foreground'}>{formatRs(r.additionalCharges)}</span></td>
                    <td className="px-3 py-3 font-medium text-foreground">{formatRs(r.totalDue)}</td>
                    <td className="px-3 py-3 text-foreground">{formatRs(r.paidAmount)}</td>
                    <td className="px-3 py-3">
                      <span className={r.balanceRemaining > 0 ? 'text-destructive font-bold' : r.balanceRemaining < 0 ? 'text-primary font-medium' : 'text-muted-foreground'}>
                        {formatBalance(r.balanceRemaining)}
                      </span>
                    </td>
                    <td className="px-3 py-3">{statusBadge(r.status)}</td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1">
                        {!isTeacher && r.status === 'Unpaid' && (
                          <button onClick={() => openPayment(r)} className="px-2 py-1 bg-primary text-primary-foreground rounded text-xs hover:bg-primary/90 transition-colors">Collect Fee</button>
                        )}
                        {!isTeacher && r.status === 'Partial' && (
                          <button onClick={() => openPayment(r, true)} className="px-2 py-1 bg-warning text-warning-foreground rounded text-xs hover:bg-warning/90 transition-colors">Pay Balance</button>
                        )}
                        {!isTeacher && (
                          <button onClick={() => openHistory(r)} title="Payment history" className="flex items-center gap-1 px-2 py-1 bg-muted text-muted-foreground rounded text-xs hover:bg-muted/80 transition-colors">
                            <History size={12} /> History
                          </button>
                        )}
                        {r.receiptNumber && (
                          <span className="px-2 py-1 text-muted-foreground text-xs" title="Receipt number">{r.receiptNumber}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-border">
          <p className="text-sm text-muted-foreground">
            Showing {firstRowNumber}-{lastRowNumber} of {pagination.total} records
            {pagination.totalPages > 1 && ` · Page ${pagination.page} of ${pagination.totalPages}`}
          </p>
          <div className="flex items-center gap-2">
            <button aria-label="Previous page" disabled={!pagination.hasPrevPage || isFeesLoading} onClick={() => setPage(p => Math.max(1, p - 1))} className="p-1.5 border border-input rounded-lg hover:bg-muted disabled:opacity-40 transition-colors"><ChevronLeft size={16} /></button>
            <button aria-label="Next page" disabled={!pagination.hasNextPage || isFeesLoading} onClick={() => setPage(p => p + 1)} className="p-1.5 border border-input rounded-lg hover:bg-muted disabled:opacity-40 transition-colors"><ChevronRight size={16} /></button>
          </div>
        </div>
      </div>

      {/* Fee Structure Collapsible (from the classes table and active students) */}
      {!isTeacher && (
      <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
        <button onClick={() => setShowFeeStructure(!showFeeStructure)} className="w-full flex items-center justify-between px-4 py-3 text-sm font-semibold text-foreground hover:bg-muted/30 transition-colors">
          Class Fee Structure
          {showFeeStructure ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>
        {showFeeStructure && (
          <div className="px-4 pb-4">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-border">
                <th className="text-left py-2 font-medium text-muted-foreground">Class</th>
                <th className="text-right py-2 font-medium text-muted-foreground">Active Students</th>
                <th className="text-right py-2 font-medium text-muted-foreground">Std Fee</th>
                <th className="text-right py-2 font-medium text-muted-foreground">Avg After Discount</th>
              </tr></thead>
              <tbody>
                {feeStructure.map(f => (
                  <tr key={f.id} className="border-b border-border"><td className="py-2 text-foreground">{f.name}</td><td className="py-2 text-right text-foreground">{f.students}</td><td className="py-2 text-right text-foreground">{formatRs(f.stdFee)}</td><td className="py-2 text-right text-primary font-medium">{f.students ? formatRs(f.avgFee) : '—'}</td></tr>
                ))}
                <tr className="font-bold"><td className="py-2 text-foreground">Total</td><td className="py-2 text-right text-foreground">{feeStructureTotals.students}</td><td colSpan={2} className="py-2 text-right text-primary">Expected: {formatRs(feeStructureTotals.expected)}/month</td></tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {/* Payment History Modal */}
      {historyRow && (
        <div className="fixed inset-0 bg-foreground/50 flex items-center justify-center z-50 p-4">
          <div className="bg-card rounded-xl shadow-xl max-w-xl w-full p-6 animate-fade-in max-h-[90vh] overflow-auto">
            <div className="flex items-center justify-between mb-1">
              <h3 className="text-lg font-bold text-foreground">Payment History</h3>
              <button onClick={() => setHistoryRow(null)} className="p-1 hover:bg-muted rounded-lg"><X size={20} /></button>
            </div>
            <p className="text-sm text-muted-foreground mb-4">
              {historyRow.studentName ?? ''} — {historyRow.month} {historyRow.year} · Total due {formatRs(historyRow.totalDue)} · Paid {formatRs(historyRow.paidAmount)} · Balance {formatBalance(historyRow.balanceRemaining)}
            </p>

            {historyError && (
              <div role="alert" className="bg-destructive/10 border border-destructive/30 text-destructive rounded-lg px-3 py-2 text-sm mb-3">{historyError}</div>
            )}

            {isHistoryLoading ? (
              <p className="text-sm text-muted-foreground py-6 text-center">Loading payments...</p>
            ) : payments.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">No payments recorded for this month.</p>
            ) : (
              <div className="space-y-2">
                {payments.map(p => (
                  <div key={p.id} className={`rounded-lg border p-3 text-sm ${p.voided_at ? 'border-border bg-muted/40 opacity-70' : 'border-border'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className={`font-semibold ${p.voided_at ? 'line-through text-muted-foreground' : 'text-foreground'}`}>{formatRs(Number(p.amount) || 0)}</span>
                      <span className="text-xs text-muted-foreground">{formatDate(p.paid_on)}{p.payment_method ? ` · ${p.payment_method}` : ''}</span>
                    </div>
                    {p.recorded_by_name && <p className="text-xs text-muted-foreground mt-1">Recorded by {p.recorded_by_name}</p>}
                    {p.notes && <p className="text-xs text-muted-foreground">{p.notes}</p>}
                    {p.voided_at ? (
                      <p className="text-xs text-destructive mt-1">Voided {formatDate(p.voided_at)}{p.void_reason ? ` — ${p.void_reason}` : ''}</p>
                    ) : isAdmin && voidTarget?.id !== p.id && (
                      <button onClick={() => { setVoidTarget(p); setVoidReason(''); }} className="mt-2 px-2 py-1 text-xs rounded bg-destructive/10 text-destructive hover:bg-destructive/20 transition-colors">Void payment</button>
                    )}
                    {voidTarget?.id === p.id && (
                      <div className="mt-2 space-y-2">
                        <input
                          value={voidReason}
                          onChange={e => setVoidReason(e.target.value)}
                          placeholder="Reason (required), e.g. entered twice by mistake"
                          className="w-full px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none"
                        />
                        <div className="flex gap-2">
                          <button onClick={() => setVoidTarget(null)} className="px-3 py-1.5 text-xs rounded bg-muted text-foreground hover:bg-muted/80">Cancel</button>
                          <button onClick={confirmVoid} disabled={!voidReason.trim() || isHistoryBusy} className="px-3 py-1.5 text-xs rounded bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:opacity-40">
                            {isHistoryBusy ? 'Voiding...' : 'Confirm void'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <p className="text-xs text-muted-foreground mt-4">
              Voided payments stay in the history. Voiding or deleting recalculates this student's later months automatically.
            </p>

            {isAdmin && (
              <div className="mt-4 pt-4 border-t border-border flex items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  {activePayments.length > 0 ? 'To delete this fee record, void its payments first.' : 'This record has no active payments and can be deleted.'}
                </p>
                <button
                  onClick={deleteFeeRecord}
                  disabled={activePayments.length > 0 || isHistoryBusy || isHistoryLoading}
                  className="px-3 py-1.5 text-xs rounded bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:opacity-40 whitespace-nowrap"
                >
                  Delete record
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Payment Modal */}
      {showPaymentModal && (
        <div className="fixed inset-0 bg-foreground/50 flex items-center justify-center z-50 p-4">
          <div className="bg-card rounded-xl shadow-xl max-w-lg w-full p-6 animate-fade-in max-h-[90vh] overflow-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-foreground">{isBalancePayment ? `Collect Remaining Balance` : 'Record Fee Payment'}</h3>
              <button onClick={() => setShowPaymentModal(false)} className="p-1 hover:bg-muted rounded-lg"><X size={20} /></button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="text-sm font-medium text-foreground">Filter by Class</label>
                <select
                  value={paymentClassId}
                  onChange={e => {
                    setPaymentClassId(e.target.value);
                    setPaymentStudentId('');
                  }}
                  className="w-full px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none mt-1"
                >
                  <option value="">All Classes</option>
                  {classes.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-sm font-medium text-foreground">Search by Name</label>
                <div className="relative mt-1">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <input type="text" value={paymentSearchQuery} onChange={e => { setPaymentSearchQuery(e.target.value); setPaymentStudentId(''); }} placeholder="Student or father name..." className="w-full pl-8 pr-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none" />
                </div>
              </div>
              <div>
                <label className="text-sm font-medium text-foreground">Student <span className="text-muted-foreground font-normal">({filteredPaymentStudents.length} found)</span></label>
                <select value={paymentStudentId} onChange={e => setPaymentStudentId(e.target.value)} className="w-full px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none mt-1">
                  <option value="">Select Student</option>
                  {filteredPaymentStudents.map(s => <option key={s.id} value={s.id}>{s.fullName} — {classNameById.get(String(s.class_id)) || s.studentClass}</option>)}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium text-foreground">Month</label>
                  <select value={paymentMonth} onChange={e => setPaymentMonth(e.target.value)} className="w-full px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none mt-1">
                    {MONTHS.map(m => <option key={m}>{m}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground">Year</label>
                  <select value={paymentYear} onChange={e => setPaymentYear(parseInt(e.target.value))} className="w-full px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none mt-1">
                    {YEAR_OPTIONS.map(y => <option key={y} value={y}>{y}</option>)}
                  </select>
                </div>
              </div>

              {selectedStudent && (
                <div className="bg-primary/5 border border-primary/20 rounded-lg p-4 text-sm space-y-1">
                  <p className="font-semibold text-foreground">{selectedStudent.fullName} — {classNameById.get(String(selectedStudent.class_id)) || selectedStudent.studentClass}</p>
                  <p className="text-muted-foreground">Father: {selectedStudent.fatherName}</p>
                  {isExistingLoading ? (
                    <p className="text-muted-foreground">Loading {paymentMonth} record...</p>
                  ) : existingRecord ? (
                    <>
                      <p className="text-muted-foreground">Monthly Fee: <span className="text-primary font-medium">{formatRs(existingRecord.monthlyFee)}</span></p>
                      <p className="text-muted-foreground">Previous Balance: <span className={existingRecord.prevBalance > 0 ? 'text-warning font-medium' : existingRecord.prevBalance < 0 ? 'text-primary font-medium' : ''}>{formatBalance(existingRecord.prevBalance)}</span></p>
                      <p className="text-muted-foreground">Already Paid: {formatRs(alreadyPaid)}</p>
                      <p className="font-medium text-foreground">Total Due: {formatRs(totalDue)}</p>
                    </>
                  ) : (
                    <>
                      <p className="text-muted-foreground">Monthly Fee: <span className="text-primary font-medium">{formatRs(selectedStudent.discountedFee)}</span></p>
                      <p className="text-muted-foreground">No {paymentMonth} {paymentYear} record yet — any balance from earlier months is added when saved.</p>
                    </>
                  )}
                </div>
              )}

              <div>
                <label className="text-sm font-medium text-foreground">Additional Charges (Rs.)</label>
                <input
                  type="number"
                  value={paymentAdditionalCharges}
                  onChange={e => setPaymentAdditionalCharges(e.target.value === '' ? '' : Number(e.target.value))}
                  className="w-full px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none mt-1"
                  placeholder="0"
                />
              </div>

              <div>
                <label className="text-sm font-medium text-foreground">Amount Receiving (Rs.)</label>
                <input type="number" value={paymentAmount} onChange={e => setPaymentAmount(e.target.value)} className="w-full px-3 py-3 border border-input rounded-lg text-lg font-bold bg-card focus:ring-2 focus:ring-primary outline-none mt-1" placeholder="0" />
              </div>

              {selectedStudent && payingNow > 0 && (
                <div className="bg-muted rounded-lg p-4 text-sm space-y-1">
                  <div className="flex justify-between"><span className="text-muted-foreground">Total Due:</span><span className="text-foreground">{formatRs(totalDue)}</span></div>
                  {alreadyPaid > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Already Paid:</span><span className="text-foreground">{formatRs(alreadyPaid)}</span></div>}
                  <div className="flex justify-between"><span className="text-muted-foreground">Paying Now:</span><span className="text-foreground font-medium">{formatRs(payingNow)}</span></div>
                  <div className="flex justify-between border-t border-border pt-1 mt-1">
                    <span className="text-muted-foreground">{balanceAfter < 0 ? 'Advance Credit:' : 'Balance After:'}</span>
                    <span className={`font-bold ${balanceAfter > 0 ? 'text-destructive' : balanceAfter < 0 ? 'text-primary' : 'text-success'}`}>
                      {balanceAfter > 0 ? formatRs(balanceAfter) : balanceAfter < 0 ? formatRs(Math.abs(balanceAfter)) : `${formatRs(0)} — Fully Paid`}
                    </span>
                  </div>
                  <p className={`text-xs font-medium ${balanceAfter > 0 ? 'text-warning' : balanceAfter < 0 ? 'text-primary' : 'text-success'}`}>
                    {balanceAfter > 0 ? 'Partial Payment' : balanceAfter < 0 ? 'Advance Payment — credit carries to next month' : 'Full Payment'}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium text-foreground">Payment Date</label>
                  <input type="date" value={paymentDate} onChange={e => setPaymentDate(e.target.value)} className="w-full px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none mt-1" />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground">Payment Method</label>
                  <select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} className="w-full px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none mt-1">
                    <option>Cash</option><option>Bank Transfer</option><option>Online</option><option>Cheque</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-sm font-medium text-foreground">Notes</label>
                <textarea value={paymentNotes} onChange={e => setPaymentNotes(e.target.value)} className="w-full px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none mt-1 resize-none" rows={2} placeholder="e.g. Will pay remaining next week" />
              </div>

              {paymentError && (
                <div role="alert" className="bg-destructive/10 border border-destructive/30 text-destructive rounded-lg px-3 py-2 text-sm">
                  {paymentError}
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button onClick={() => setShowPaymentModal(false)} className="flex-1 px-4 py-2.5 bg-muted text-foreground rounded-lg text-sm hover:bg-muted/80 transition-colors">Cancel</button>
                <button onClick={savePayment} disabled={!paymentStudentId || payingNow <= 0 || isSaving || isExistingLoading} className="flex-1 px-4 py-2.5 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-40">
                  {isSaving ? 'Saving...' : 'Save Payment'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Receipt Modal */}
      {showReceipt && (
        <div className="fixed inset-0 bg-foreground/50 flex items-center justify-center z-50 p-4">
          <div className="bg-card rounded-xl shadow-xl max-w-sm w-full p-6 animate-fade-in">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 bg-success/10 rounded-full flex items-center justify-center"><CheckCircle className="text-success" size={24} /></div>
              <h3 className="text-lg font-bold text-foreground">Payment Recorded ✓</h3>
            </div>
            <div className="bg-muted rounded-lg p-4 text-sm space-y-2 mb-4">
              <p><span className="text-muted-foreground">Student:</span> <span className="font-medium text-foreground">{lastReceipt.name}</span></p>
              <p><span className="text-muted-foreground">Amount Paid:</span> <span className="font-bold text-primary">{formatRs(lastReceipt.amount)}</span></p>
              <p><span className="text-muted-foreground">{lastReceipt.balance < 0 ? 'Advance Credit:' : 'Balance Due:'}</span> <span className={`font-medium ${lastReceipt.balance > 0 ? 'text-destructive' : lastReceipt.balance < 0 ? 'text-primary' : 'text-success'}`}>{formatRs(Math.abs(lastReceipt.balance))}</span></p>
              {lastReceipt.receipt && <p><span className="text-muted-foreground">Receipt:</span> <span className="font-medium text-foreground">{lastReceipt.receipt}</span></p>}
            </div>
            <div className="flex gap-3">
              <button className="flex-1 px-4 py-2.5 bg-muted text-foreground rounded-lg text-sm hover:bg-muted/80 transition-colors">Print Receipt</button>
              <button onClick={() => setShowReceipt(false)} className="flex-1 px-4 py-2.5 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors">Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FeeCollection;
