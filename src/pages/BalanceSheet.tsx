import React, { useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Printer } from 'lucide-react';
import { useAppContext } from '@/context/AppContext';
import { formatRs, MONTHS } from '@/data/students';
import { API_BASE_URL, apiErrorMessage, authHeaders, isAbortError, readJson } from '@/lib/api';

/** GET /reports/balance-sheet. All figures are computed by the server from one snapshot. */
type BalanceSheetReport = {
  month: string;
  year: number;
  income: {
    records: number;
    billedThisMonth: number;
    monthlyFees: number;
    additionalCharges: number;
    carriedForward: number;
    totalExpected: number;
    totalCollected: number;
    totalDue: number;
    advanceCredit: number;
    cashReceived: number;
    paymentsCount: number;
    byClassGroup: Array<{
      label: string;
      count: number;
      billed: number;
      expected: number;
      collected: number;
      due: number;
      advance: number;
      cashReceived: number;
    }>;
  };
  expenses: {
    salariesTotal: number;
    salariesPaid: number;
    salariesPending: number;
    salariesPaidInMonth: number;
    otherExpenses: number;
    salaryCategoryExpensesExcluded: number;
    byCategory: Array<{ category: string; entries: number; total: number }>;
  };
  cashFlow: { in: number; out: number; net: number };
  netBalance: number;
};

const YEAR_OPTIONS = (() => {
  const now = new Date().getFullYear();
  return Array.from({ length: 5 }, (_, i) => now - 3 + i);
})();

const signedRs = (n: number) => `${n < 0 ? '-' : ''}${formatRs(Math.abs(n))}`;

const BalanceSheet = () => {
  const { staff, salaryRecords, authToken } = useAppContext();
  const [selectedMonth, setSelectedMonth] = useState(() => MONTHS[new Date().getMonth()]);
  const [selectedYear, setSelectedYear] = useState(() => new Date().getFullYear());

  const [report, setReport] = useState<BalanceSheetReport | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [isReportLoading, setIsReportLoading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        setIsReportLoading(true);
        setReportError(null);
        const params = new URLSearchParams({ month: selectedMonth, year: String(selectedYear) });
        const response = await fetch(`${API_BASE_URL}/reports/balance-sheet?${params.toString()}`, {
          headers: authHeaders(authToken),
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!response.ok) {
          setReportError(await apiErrorMessage(response, 'Failed to load the balance sheet'));
          setReport(null);
          return;
        }
        const data = await readJson<BalanceSheetReport>(response);
        if (!data?.income || !data?.expenses || !data?.cashFlow) {
          setReportError('The server returned an unexpected balance sheet. Make sure the backend is up to date.');
          setReport(null);
          return;
        }
        setReport(data);
      } catch (err) {
        if (isAbortError(err)) return;
        setReportError('Unable to connect to the server.');
        setReport(null);
      } finally {
        if (!controller.signal.aborted) setIsReportLoading(false);
      }
    })();
    return () => controller.abort();
  }, [selectedMonth, selectedYear, authToken, reloadKey]);

  // Per-staff detail for the month: everyone with a salary record for the month (including
  // staff who have since become inactive) plus active staff with no record yet.
  const salaryRows = useMemo(() => {
    const monthRecords = salaryRecords.filter(r => r.month === selectedMonth && r.year === selectedYear);
    const staffById = new Map(staff.map(s => [s.id, s] as const));
    const rows = monthRecords.map(r => {
      const member = staffById.get(r.staffId);
      return {
        key: r.id,
        name: member?.fullName ?? 'Former staff member',
        role: member?.role ?? '—',
        amount: r.amount,
        status: (r.status ?? 'Paid') as 'Paid' | 'Payable',
        paymentDate: r.paymentDate,
      };
    });
    const withRecord = new Set(monthRecords.map(r => r.staffId));
    staff
      .filter(s => s.status === 'Active' && !withRecord.has(s.id))
      .forEach(s => rows.push({ key: `none-${s.id}`, name: s.fullName, role: s.role, amount: s.monthlySalary, status: 'Payable', paymentDate: '' }));
    return rows;
  }, [staff, salaryRecords, selectedMonth, selectedYear]);

  const income = report?.income;
  const expenses = report?.expenses;
  const cash = report?.cashFlow;
  const totalStudents = income?.byClassGroup.reduce((s, d) => s + d.count, 0) ?? 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-xl font-bold text-foreground">Balance Sheet — {selectedMonth} {selectedYear}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <Select value={selectedMonth} onValueChange={setSelectedMonth}>
            <SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger>
            <SelectContent>{MONTHS.map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={String(selectedYear)} onValueChange={v => setSelectedYear(Number(v))}>
            <SelectTrigger className="w-[100px]"><SelectValue /></SelectTrigger>
            <SelectContent>{YEAR_OPTIONS.map(y => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
          </Select>
          {isReportLoading && <Badge className="bg-muted text-muted-foreground">Loading…</Badge>}
          <Button variant="outline" onClick={() => window.print()}><Printer size={16} className="mr-1" />Print</Button>
        </div>
      </div>

      {reportError && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-destructive/5 border border-destructive/30 rounded-md px-3 py-2">
          <p className="text-sm text-destructive">{reportError}</p>
          <Button size="sm" variant="outline" onClick={() => setReloadKey(k => k + 1)} disabled={isReportLoading}>Retry</Button>
        </div>
      )}

      {!report ? (
        !reportError && <p className="text-sm text-muted-foreground">Loading balance sheet…</p>
      ) : (
        <>
          {/* Cash summary: money actually received and paid out during the month */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="bg-success text-success-foreground border-0">
              <CardContent className="p-6 text-center">
                <p className="text-sm opacity-80">CASH IN</p>
                <p className="text-3xl font-bold">{formatRs(cash!.in)}</p>
                <p className="text-sm opacity-80">{income!.paymentsCount} fee payment(s) received in {selectedMonth}</p>
              </CardContent>
            </Card>
            <Card className="bg-destructive text-destructive-foreground border-0">
              <CardContent className="p-6 text-center">
                <p className="text-sm opacity-80">CASH OUT</p>
                <p className="text-3xl font-bold">{formatRs(cash!.out)}</p>
                <p className="text-sm opacity-80">Salaries {formatRs(expenses!.salariesPaidInMonth)} + Other {formatRs(expenses!.otherExpenses)}</p>
              </CardContent>
            </Card>
            <Card className={`border-0 ${cash!.net >= 0 ? 'bg-success text-success-foreground' : 'bg-destructive text-destructive-foreground'}`}>
              <CardContent className="p-6 text-center">
                <p className="text-sm opacity-80">NET BALANCE</p>
                <p className="text-3xl font-bold">{formatRs(Math.abs(cash!.net))}</p>
                <p className="text-sm opacity-80">{cash!.net >= 0 ? 'Surplus' : 'Deficit'} (cash in − cash out)</p>
              </CardContent>
            </Card>
          </div>

          {/* Fee billing for the month */}
          <Card>
            <CardHeader className="border-l-4 border-l-teal">
              <CardTitle className="text-lg">Fee Billing — {selectedMonth} {selectedYear}</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Class</TableHead>
                    <TableHead>Students Billed</TableHead>
                    <TableHead>Billed This Month</TableHead>
                    <TableHead>Expected (incl. carried)</TableHead>
                    <TableHead>Collected</TableHead>
                    <TableHead>Balance Due</TableHead>
                    <TableHead>Advance Credit</TableHead>
                    <TableHead>Cash Received in Month</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {income!.byClassGroup.length === 0 && (
                    <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">No fee records for this month.</TableCell></TableRow>
                  )}
                  {income!.byClassGroup.map(d => (
                    <TableRow key={d.label}>
                      <TableCell className="font-medium">{d.label}</TableCell>
                      <TableCell>{d.count}</TableCell>
                      <TableCell>{formatRs(d.billed)}</TableCell>
                      <TableCell>{formatRs(d.expected)}</TableCell>
                      <TableCell className="text-success font-semibold">{formatRs(d.collected)}</TableCell>
                      <TableCell className={d.due > 0 ? 'text-destructive font-semibold' : ''}>{formatRs(d.due)}</TableCell>
                      <TableCell className={d.advance > 0 ? 'text-primary' : ''}>{formatRs(d.advance)}</TableCell>
                      <TableCell>{formatRs(d.cashReceived)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow className="bg-muted/50 font-bold">
                    <TableCell>Totals</TableCell>
                    <TableCell>{totalStudents}</TableCell>
                    <TableCell>{formatRs(income!.billedThisMonth)}</TableCell>
                    <TableCell>{formatRs(income!.totalExpected)}</TableCell>
                    <TableCell className="text-success">{formatRs(income!.totalCollected)}</TableCell>
                    <TableCell className="text-destructive">{formatRs(income!.totalDue)}</TableCell>
                    <TableCell className="text-primary">{formatRs(income!.advanceCredit)}</TableCell>
                    <TableCell>{formatRs(income!.cashReceived)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                <div className="bg-muted/40 rounded-lg px-4 py-2">
                  <p className="text-muted-foreground">Billed this month</p>
                  <p className="font-semibold">{formatRs(income!.monthlyFees)} fees + {formatRs(income!.additionalCharges)} charges</p>
                </div>
                <div className="bg-muted/40 rounded-lg px-4 py-2">
                  <p className="text-muted-foreground">Carried from earlier months</p>
                  <p className="font-semibold">{signedRs(income!.carriedForward)} <span className="text-xs text-muted-foreground">(arrears − credits)</span></p>
                </div>
                <div className="bg-muted/40 rounded-lg px-4 py-2">
                  <p className="text-muted-foreground">Check</p>
                  <p className="font-semibold">Collected + Due − Credit = {formatRs(income!.totalCollected + income!.totalDue - income!.advanceCredit)}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Expenses */}
          <Card>
            <CardHeader className="border-l-4 border-l-destructive">
              <CardTitle className="text-lg">Expenses</CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div>
                <h4 className="font-semibold text-foreground mb-3">Staff Salaries — {selectedMonth} payroll</h4>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Staff Name</TableHead><TableHead>Role</TableHead><TableHead>Salary</TableHead><TableHead>Status</TableHead><TableHead>Paid On</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {salaryRows.map(s => (
                      <TableRow key={s.key}>
                        <TableCell className="font-medium">{s.name}</TableCell>
                        <TableCell>{s.role}</TableCell>
                        <TableCell>{formatRs(s.amount)}</TableCell>
                        <TableCell><Badge className={s.status === 'Paid' ? 'bg-success text-success-foreground' : 'bg-warning text-warning-foreground'}>{s.status === 'Paid' ? 'Paid' : 'Pending'}</Badge></TableCell>
                        <TableCell>{s.status === 'Paid' && s.paymentDate ? s.paymentDate.slice(0, 10) : '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                  <div className="bg-muted/40 rounded-lg px-4 py-2"><p className="text-muted-foreground">Payroll total</p><p className="font-bold">{formatRs(expenses!.salariesTotal)}</p></div>
                  <div className="bg-success/10 rounded-lg px-4 py-2"><p className="text-muted-foreground">Paid</p><p className="font-bold text-success">{formatRs(expenses!.salariesPaid)}</p></div>
                  <div className="bg-warning/10 rounded-lg px-4 py-2"><p className="text-muted-foreground">Pending</p><p className="font-bold text-warning">{formatRs(expenses!.salariesPending)}</p></div>
                  <div className="bg-muted/40 rounded-lg px-4 py-2"><p className="text-muted-foreground">Salary cash paid in {selectedMonth}</p><p className="font-bold">{formatRs(expenses!.salariesPaidInMonth)}</p></div>
                </div>
                <p className="text-xs text-muted-foreground mt-2">Payroll figures come from salary records. "Salary cash paid" counts salaries by payment date, so a salary paid late appears in the month it was paid.</p>
              </div>

              <div>
                <h4 className="font-semibold text-foreground mb-3">Other Expenses</h4>
                <Table>
                  <TableHeader>
                    <TableRow><TableHead>Category</TableHead><TableHead>Entries</TableHead><TableHead>Total Amount</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {expenses!.byCategory.map(d => (
                      <TableRow key={d.category}>
                        <TableCell className="font-medium">{d.category}</TableCell>
                        <TableCell>{d.entries}</TableCell>
                        <TableCell>{formatRs(d.total)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-muted/50 font-bold">
                      <TableCell>Total</TableCell>
                      <TableCell>{expenses!.byCategory.reduce((s, d) => s + d.entries, 0)}</TableCell>
                      <TableCell>{formatRs(expenses!.otherExpenses)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
                {expenses!.salaryCategoryExpensesExcluded > 0 && (
                  <p className="text-xs text-warning mt-2">
                    {formatRs(expenses!.salaryCategoryExpensesExcluded)} of expenses filed under "Salary" are not counted here, because salaries are already counted from salary records. Record salaries on the Staff & Salary page instead.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Monthly summary */}
          <Card className="bg-muted/30">
            <CardHeader><CardTitle className="text-lg">Monthly Summary</CardTitle></CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <h4 className="font-semibold text-foreground">Fees ({selectedMonth} bills)</h4>
                  <div className="flex justify-between text-sm"><span>Total expected:</span><span className="font-semibold">{formatRs(income!.totalExpected)}</span></div>
                  <div className="flex justify-between text-sm"><span>Collected against these bills:</span><span className="font-semibold text-success">{formatRs(income!.totalCollected)}</span></div>
                  <div className="flex justify-between text-sm"><span>Still due:</span><span className="font-semibold text-destructive">{formatRs(income!.totalDue)}</span></div>
                  <div className="flex justify-between text-sm"><span>Advance credit held:</span><span className="font-semibold text-primary">{formatRs(income!.advanceCredit)}</span></div>
                </div>
                <div className="space-y-2">
                  <h4 className="font-semibold text-foreground">Cash during {selectedMonth}</h4>
                  <div className="flex justify-between text-sm"><span>Fee payments received:</span><span className="font-semibold">{formatRs(cash!.in)}</span></div>
                  <div className="flex justify-between text-sm"><span>Salaries paid:</span><span className="font-semibold">{formatRs(expenses!.salariesPaidInMonth)}</span></div>
                  <div className="flex justify-between text-sm"><span>Other expenses:</span><span className="font-semibold">{formatRs(expenses!.otherExpenses)}</span></div>
                  <div className="border-t border-border pt-2 flex justify-between text-sm font-bold"><span>Total paid out:</span><span>{formatRs(cash!.out)}</span></div>
                </div>
              </div>
              <div className={`mt-6 p-4 rounded-lg text-center ${cash!.net >= 0 ? 'bg-success/10 border border-success/20' : 'bg-destructive/10 border border-destructive/20'}`}>
                <p className="text-sm text-muted-foreground">Net cash position for {selectedMonth} (received − paid out)</p>
                <p className={`text-2xl font-bold ${cash!.net >= 0 ? 'text-success' : 'text-destructive'}`}>{signedRs(cash!.net)}</p>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
};

export default BalanceSheet;
