import { formatRs, MONTHS, FeeRecord } from '@/data/students';

export const API_BASE_URL = import.meta.env.VITE_API_URL;

export const authHeaders = (token: string | null | undefined, extra: Record<string, string> = {}): HeadersInit => ({
  ...extra,
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

/** Parses a JSON body, tolerating empty or non-JSON responses. */
export const readJson = async <T,>(response: Response): Promise<T> =>
  (await response.json().catch(() => ({}))) as T;

export const isAbortError = (err: unknown) => (err as { name?: string } | null)?.name === 'AbortError';

/** The server's error message for a failed response, or `fallback`. */
export const apiErrorMessage = async (response: Response, fallback: string): Promise<string> => {
  const data = await readJson<{ error?: unknown; message?: unknown }>(response);
  if (typeof data.error === 'string') return data.error;
  if (typeof data.message === 'string') return data.message;
  return `${fallback} (server error ${response.status})`;
};

export const NETWORK_ERROR = 'Could not reach the server. Nothing was saved. Check the connection and try again.';

/** Fee record as returned by the /fees endpoints (snake_case; numerics may be strings). */
export type ApiFee = {
  id: string;
  student_id: string;
  month: number;
  year: number;
  monthly_fee: string | number;
  prev_balance: string | number;
  additional_charges?: string | number;
  total_due: string | number;
  paid_amount: string | number;
  balance_remaining: string | number;
  status: FeeRecord['status'];
  payment_date?: string | null;
  payment_method?: string | null;
  receipt_number?: string | null;
  notes?: string | null;
  student_name?: string;
  father_name?: string;
  class_name?: string | null;
  class_id?: number | string | null;
  admission_no?: string;
};

/** A fee record plus the student details the list endpoint returns with it. */
export type FeeRow = FeeRecord & {
  studentName?: string;
  fatherName?: string;
  className?: string;
  classId?: string;
  admissionNo?: string;
};

/** One entry of a fee record's payment ledger (GET /fees/:id/payments). */
export type ApiPayment = {
  id: string;
  amount: string | number;
  paid_on: string;
  payment_method?: string | null;
  notes?: string | null;
  recorded_by_name?: string | null;
  created_at: string;
  voided_at?: string | null;
  void_reason?: string | null;
};

const MONTHS_LOWER = MONTHS.map(m => m.toLowerCase());

export const toFeeRow = (item: ApiFee | null | undefined): FeeRow | null => {
  if (!item?.id || !item.student_id) return null;

  const monthName = typeof item.month === 'number'
    ? MONTHS[item.month - 1] ?? String(item.month)
    : MONTHS[MONTHS_LOWER.indexOf(String(item.month).toLowerCase())] ?? String(item.month);

  return {
    id: String(item.id),
    studentId: String(item.student_id),
    month: monthName,
    year: Number(item.year),
    monthlyFee: Number(item.monthly_fee) || 0,
    additionalCharges: Number(item.additional_charges) || 0,
    prevBalance: Number(item.prev_balance) || 0,
    totalDue: Number(item.total_due) || 0,
    paidAmount: Number(item.paid_amount) || 0,
    balanceRemaining: Number(item.balance_remaining) || 0,
    status: item.status ?? 'Unpaid',
    paymentDate: item.payment_date ?? undefined,
    paymentMethod: item.payment_method ?? undefined,
    receiptNumber: item.receipt_number ?? undefined,
    notes: item.notes ?? undefined,
    studentName: item.student_name,
    fatherName: item.father_name,
    className: item.class_name ?? undefined,
    classId: item.class_id != null ? String(item.class_id) : undefined,
    admissionNo: item.admission_no,
  };
};

/**
 * Balances carry forward month to month, so a student's current position is the balance of
 * their latest fee record (not the sum of every month). Negative = advance credit.
 */
export const latestBalance = (rows: FeeRow[]): number => {
  if (rows.length === 0) return 0;
  const latest = rows.reduce((a, b) => (b.year * 12 + MONTHS.indexOf(b.month) > a.year * 12 + MONTHS.indexOf(a.month) ? b : a));
  return latest.balanceRemaining;
};

/** Negative balances are advance credit: show them as "Rs.200 credit", not "Rs.-200". */
export const formatBalance = (amount: number) => (amount < 0 ? `${formatRs(Math.abs(amount))} credit` : formatRs(amount));
