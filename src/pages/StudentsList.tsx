import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppContext } from '@/context/AppContext';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { API_BASE_URL as API_URL, ApiFee, FeeRow, NETWORK_ERROR, apiErrorMessage, authHeaders, formatBalance, latestBalance, readJson, toFeeRow } from '@/lib/api';
import { Student, formatRs, formatDate } from '@/data/students';
import { Eye, Pencil, Trash2, Search, Plus, X, ChevronLeft, ChevronRight, Users, UserCheck, UserX, UserPlus } from 'lucide-react';

const ITEMS_PER_PAGE = 10;
const API_BASE_URL = import.meta.env.VITE_API_URL;

type ClassOption = {
  id: string;
  name: string;
};

type StudentsPagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
};

function mapApiStudentToStudent(item: any, index: number): Student {
  const id = String(item.id ?? item._id ?? index + 1);

  const baseMonthlyFee = Number(item.monthly_fee ?? item.monthlyFee ?? 0) || 0;
  const discountLabel = typeof item.discount === 'string' ? item.discount : 'No Discount';
  let discountedFee = baseMonthlyFee;
  if (typeof item.discounted_fee === 'number') {
    discountedFee = item.discounted_fee;
  } else if (typeof item.discountedFee === 'number') {
    discountedFee = item.discountedFee;
  } else if (discountLabel !== 'No Discount') {
    const pct = parseInt(discountLabel);
    if (!Number.isNaN(pct)) {
      discountedFee = Math.round(baseMonthlyFee * (1 - pct / 100));
    }
  }

  const rawStatus: string = item.status ?? 'Active';
  const status: 'Active' | 'Left' = rawStatus === 'Left' ? 'Left' : 'Active';

  return {
    id,
    fullName: item.full_name ?? item.fullName ?? '',
    fatherName: item.father_name ?? item.fatherName ?? '',
    dateOfBirth: item.date_of_birth ?? item.dateOfBirth ?? '',
    gender: item.gender ?? '',
    religion: item.religion ?? 'Islam',
    nationality: item.nationality ?? 'Pakistani',
    placeOfBirth: item.place_of_birth ?? item.placeOfBirth ?? '',
    motherTongue: item.mother_tongue ?? item.motherTongue ?? '',
    studentPhone: item.student_phone ?? item.studentPhone ?? '',
    fatherPhone: item.father_phone ?? item.fatherPhone ?? '',
    motherName: item.mother_name ?? item.motherName ?? '',
    motherPhone: item.mother_phone ?? item.motherPhone ?? '',
    emergencyContactName: item.emergency_contact_name ?? item.emergencyContactName ?? '',
    emergencyContactPhone: item.emergency_contact_phone ?? item.emergencyContactPhone ?? '',
    homeAddress: item.home_address ?? item.homeAddress ?? '',
    district: item.district ?? '',
    tehsil: item.tehsil ?? '',
    admissionDate: item.admission_date ?? item.admissionDate ?? '',
    studentClass:
      item.student_class ??
      item.studentClass ??
      item.class_name ??
      item.className ??
      item.class?.name ??
      item.class?.class_name ??
      item.class?.title ??
      item.class?.label ??
      (item.class_id ? `Class ${item.class_id}` : ''),
    class_id: item.class_id ? String(item.class_id) : undefined,
    section: item.section ?? '',
    rollNumber:
      typeof item.roll_number === 'number'
        ? item.roll_number
        : typeof item.rollNumber === 'number'
        ? item.rollNumber
        : null,
    previousSchool: item.previous_school ?? item.previousSchool ?? '',
    previousClass: item.previous_class ?? item.previousClass ?? '',
    previousResult: item.previous_result ?? item.previousResult ?? 'N/A',
    monthlyFee: baseMonthlyFee,
    discount: discountLabel || 'No Discount',
    discountedFee,
    discountReason: item.discount_reason ?? item.discountReason ?? '',
    bFormNumber: item.b_form_number ?? item.bFormNumber ?? '',
    fatherCnic: item.father_cnic ?? item.fatherCnic ?? '',
    previousTcNumber: item.previous_tc_number ?? item.previousTcNumber ?? '',
    medicalCondition: item.medical_condition ?? item.medicalCondition ?? '',
    notes: item.notes ?? '',
    status,
    leavingDate: item.leaving_date ?? item.leavingDate,
    leavingReason: item.leaving_reason ?? item.leavingReason,
  };
}

const StudentsList: React.FC = () => {
  const { setStudents, userRole, authToken } = useAppContext();
  const navigate = useNavigate();
  const isAdmin = userRole === 'admin';
  const isAccountant = userRole === 'accountant';
  const isTeacher = userRole === 'teacher';
  const [search, setSearch] = useState('');
  const [classFilterId, setClassFilterId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [page, setPage] = useState(1);
  const [viewStudent, setViewStudent] = useState<Student | null>(null);
  const [viewTab, setViewTab] = useState('personal');
  const [deleteTarget, setDeleteTarget] = useState<Student | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [leaveForm, setLeaveForm] = useState({ date: new Date().toISOString().split('T')[0], reason: '' });
  // Fee history of the student open in the drawer, loaded from the server.
  const [feeHistory, setFeeHistory] = useState<FeeRow[]>([]);
  const [isFeeHistoryLoading, setIsFeeHistoryLoading] = useState(false);
  const [feeHistoryError, setFeeHistoryError] = useState<string | null>(null);
  const [classes, setClasses] = useState<ClassOption[]>([]);

  const [rows, setRows] = useState<Student[]>([]);
  const [pagination, setPagination] = useState<StudentsPagination>({
    page: 1,
    limit: ITEMS_PER_PAGE,
    total: 0,
    totalPages: 1,
    hasNextPage: false,
    hasPrevPage: false,
  });
  const [isStudentsLoading, setIsStudentsLoading] = useState(false);
  const [studentsError, setStudentsError] = useState<string | null>(null);

  const debouncedSearch = useDebouncedValue(search, 300);

  useEffect(() => {
    const controller = new AbortController();

    const loadClasses = async () => {
      try {
        const headers: HeadersInit = {};
        if (authToken) headers['Authorization'] = `Bearer ${authToken}`;

        const response = await fetch(`${API_BASE_URL}/classes`, { signal: controller.signal, headers });
        if (!response.ok) {
          setClasses([]);
          return;
        }

        const data = await response.json();
        const list = Array.isArray(data)
          ? data
          : Array.isArray((data as any)?.classes)
          ? (data as any).classes
          : Array.isArray((data as any)?.data)
          ? (data as any).data
          : [];

        const mapped: ClassOption[] = (Array.isArray(list) ? list : [])
          .map((item: any) => {
            const rawId = item?.id ?? item?._id ?? item?.class_id ?? item?.value;
            if (rawId == null) return null;

            const id = String(rawId);
            const name =
              item?.name ??
              item?.class_name ??
              item?.title ??
              item?.label ??
              (typeof item?.class_number === 'number' ? `Class ${item.class_number}` : undefined) ??
              (typeof item?.class === 'string' ? item.class : undefined) ??
              `Class ${id}`;

            return { id, name: String(name) };
          })
          .filter(Boolean) as ClassOption[];

        setClasses(mapped);
      } catch (err) {
        if ((err as any)?.name === 'AbortError') return;
        setClasses([]);
      }
    };

    loadClasses();
    return () => controller.abort();
  }, [authToken]);

  const classNameById = useMemo(() => new Map(classes.map(c => [c.id, c.name] as const)), [classes]);

  const getClassDisplayName = (studentClass: string) => {
    const rawValue = studentClass?.trim();
    if (!rawValue) return 'Unknown';

    const exactMatch = classNameById.get(rawValue);
    if (exactMatch) return exactMatch;

    const numericMatch = rawValue.match(/\b(\d+)\b/);
    if (numericMatch) {
      const mappedName = classNameById.get(numericMatch[1]);
      if (mappedName) return mappedName;
    }

    return rawValue;
  };

  useEffect(() => {
    const controller = new AbortController();

    const fetchStudentsPage = async () => {
      try {
        setIsStudentsLoading(true);
        setStudentsError(null);

        const params = new URLSearchParams();
        params.set('page', String(page));
        params.set('limit', String(ITEMS_PER_PAGE));

        if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim());
        if (classFilterId) params.set('class_id', classFilterId);
        if (statusFilter !== 'All') params.set('status', statusFilter);

        const headers: HeadersInit = {};
        if (authToken) headers['Authorization'] = `Bearer ${authToken}`;

        const res = await fetch(`${API_BASE_URL}/students?${params.toString()}`, {
          signal: controller.signal,
          headers,
        });

        if (!res.ok) {
          setRows([]);
          setPagination(p => ({ ...p, total: 0, totalPages: 1, hasNextPage: false, hasPrevPage: false }));
          setStudentsError('Unable to load students from server.');
          return;
        }

        const json = await res.json();
        const list = Array.isArray(json?.data) ? json.data : [];
        const pg = json?.pagination;

        const mappedRows: Student[] = list.map(mapApiStudentToStudent);
        setRows(mappedRows);

        if (pg && typeof pg === 'object') {
          setPagination({
            page: Number((pg as any).page || 1),
            limit: Number((pg as any).limit || ITEMS_PER_PAGE),
            total: Number((pg as any).total || 0),
            totalPages: Number((pg as any).totalPages || 1),
            hasNextPage: Boolean((pg as any).hasNextPage),
            hasPrevPage: Boolean((pg as any).hasPrevPage),
          });
        } else {
          setPagination({
            page,
            limit: ITEMS_PER_PAGE,
            total: mappedRows.length,
            totalPages: 1,
            hasNextPage: false,
            hasPrevPage: false,
          });
        }
      } catch (e: any) {
        if (e?.name === 'AbortError') return;
        setRows([]);
        setStudentsError('Unable to load students from server.');
      } finally {
        setIsStudentsLoading(false);
      }
    };

    fetchStudentsPage();
    return () => controller.abort();
  }, [page, debouncedSearch, classFilterId, statusFilter, authToken]);

  const paged = rows;
  const totalPages = pagination.totalPages;
  const total = pagination.total;

  const stats = useMemo(() => ({
    total,
    active: paged.filter(s => s.status === 'Active').length,
    left: paged.filter(s => s.status === 'Left').length,
    newThisMonth: paged.filter(s => { const d = new Date(s.admissionDate); const now = new Date(); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); }).length,
  }), [paged, total]);

  const handleDelete = async (student: Student) => {
    if (!student) return;
    setDeleteError(null);
    setIsDeleting(true);

    try {

      const response = await fetch(`${API_URL}/students/${student.id}`, {
        method: 'DELETE', // the server marks the student as Left; fee history is kept
        headers: authHeaders(authToken, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ leaving_date: leaveForm.date || undefined, leaving_reason: leaveForm.reason.trim() || undefined }),
      });

      if (!response.ok) {
        setDeleteError(await apiErrorMessage(response, 'Failed to update student status'));
        return;
      }

      const data = await readJson<{ student?: { leaving_date?: string; leaving_reason?: string } }>(response);
      const markLeft = (s: Student): Student => s.id === student.id
        ? { ...s, status: 'Left', leavingDate: data.student?.leaving_date ?? leaveForm.date, leavingReason: data.student?.leaving_reason ?? leaveForm.reason }
        : s;
      setStudents(prev => prev.map(markLeft));
      setRows(prev => (statusFilter === 'Active' ? prev.filter(s => s.id !== student.id) : prev.map(markLeft)));
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(NETWORK_ERROR);
    } finally {
      setIsDeleting(false);
    }
  };

  useEffect(() => {
    if (!viewStudent) {
      setFeeHistory([]);
      return;
    }
    const controller = new AbortController();
    (async () => {
      setIsFeeHistoryLoading(true);
      setFeeHistoryError(null);
      try {
        const response = await fetch(`${API_URL}/fees?studentId=${encodeURIComponent(viewStudent.id)}`, {
          signal: controller.signal,
          headers: authHeaders(authToken),
        });
        if (!response.ok) {
          setFeeHistoryError(await apiErrorMessage(response, 'Could not load fee history'));
          setFeeHistory([]);
          return;
        }
        const data = await readJson<{ data?: ApiFee[] }>(response);
        setFeeHistory((data.data ?? []).map(toFeeRow).filter((r): r is FeeRow => r !== null));
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setFeeHistoryError('Could not reach the server to load fee history.');
      } finally {
        if (!controller.signal.aborted) setIsFeeHistoryLoading(false);
      }
    })();
    return () => controller.abort();
  }, [viewStudent, authToken]);

  const currentYear = new Date().getFullYear();
  const paidThisYear = feeHistory.filter(r => r.year === currentYear).reduce((sum, r) => sum + r.paidAmount, 0);
  // Balances carry forward, so the current position is the latest month's balance.
  const currentBalance = latestBalance(feeHistory);
  const openLeaveDialog = (s: Student) => {
    setDeleteError(null);
    setLeaveForm({ date: new Date().toISOString().split('T')[0], reason: '' });
    setDeleteTarget(s);
  };

  const statCards = [
    { label: 'Total Students', value: stats.total, icon: Users, color: 'bg-primary/10 text-primary' },
    { label: 'Active Students', value: stats.active, icon: UserCheck, color: 'bg-success/10 text-success' },
    { label: 'Left Students', value: stats.left, icon: UserX, color: 'bg-destructive/10 text-destructive' },
    { label: 'New This Month', value: stats.newThisMonth, icon: UserPlus, color: 'bg-info/10 text-info' },
  ];

  return (
    <div className="max-w-7xl mx-auto">
      {/* Teacher info banner */}
      {isTeacher && (
        <div className="bg-muted border border-border rounded-lg px-4 py-2.5 mb-4 flex items-center gap-2">
          <span className="text-muted-foreground text-sm">ℹ️ You have view-only access to student records</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-bold text-foreground">Students</h1>
          <span className="px-2.5 py-0.5 bg-muted text-muted-foreground text-xs rounded-full font-medium">{total} Students{isStudentsLoading ? ' (loading…)': ''}</span>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} className="pl-9 pr-3 py-2 border border-input rounded-lg text-sm w-full sm:w-64 focus:ring-2 focus:ring-primary focus:border-primary outline-none bg-card" placeholder="Search by name, class or father name" />
          </div>
          <select
            value={classFilterId}
            onChange={e => { setClassFilterId(e.target.value); setPage(1); }}
            className="px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none"
          >
            <option value="">All Classes</option>
            {classes.map(c => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }} className="px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none">
            <option>All</option>
            <option>Active</option>
            <option>Left</option>
          </select>
          {(isAdmin || isAccountant) && (
            <button onClick={() => navigate('/admission')} className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors whitespace-nowrap">
              <Plus size={16} /> New Admission
            </button>
          )}
        </div>
      </div>

      {studentsError && (
        <p className="mb-3 text-xs text-destructive bg-destructive/5 border border-destructive/30 rounded-md px-3 py-1.5">
          {studentsError}
        </p>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {statCards.map(s => (
          <div key={s.label} className="bg-card rounded-xl border border-border p-4 flex items-center gap-3">
            <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${s.color}`}>
              <s.icon size={20} />
            </div>
            <div>
              <p className="text-2xl font-bold text-foreground">{s.value}</p>
              <p className="text-xs text-muted-foreground">{s.label}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Table */}
      <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/50 border-b border-border">
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">#</th>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Student Name</th>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Father Name</th>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Class</th>
                {!isTeacher && <th className="text-left px-4 py-3 font-medium text-muted-foreground">Monthly Fee</th>}
                {!isTeacher && <th className="text-left px-4 py-3 font-medium text-muted-foreground">Discount</th>}
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Contact</th>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Address</th>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Status</th>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Actions</th>
              </tr>
            </thead>
            <tbody>
              {paged.length === 0 ? (
                <tr>
                  <td colSpan={isTeacher ? 8 : 10} className="px-4 py-12 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center">
                        <Search size={24} className="text-muted-foreground" />
                      </div>
                      <p className="text-sm font-medium text-foreground">No records match your search</p>
                      <p className="text-xs text-muted-foreground">Try adjusting your filters or search term</p>
                      {(search || classFilterId || statusFilter !== 'All') && (
                        <button onClick={() => { setSearch(''); setClassFilterId(''); setStatusFilter('All'); setPage(1); }} className="mt-1 px-4 py-2 bg-primary text-primary-foreground rounded-lg text-xs font-medium hover:bg-primary/90 transition-colors">
                          Reset Filters
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : paged.map((s, i) => (
                <tr key={s.id} className="border-b border-border hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-3 text-muted-foreground">{(page - 1) * ITEMS_PER_PAGE + i + 1}</td>
                  <td className="px-4 py-3 font-medium text-foreground">{s.fullName}</td>
                  <td className="px-4 py-3 text-foreground">{s.fatherName}</td>
                  <td className="px-4 py-3 text-foreground">{getClassDisplayName(s.studentClass)}</td>
                  {!isTeacher && <td className="px-4 py-3">
                    {s.discount !== 'No Discount' ? (
                      <div>
                        <span className="line-through text-muted-foreground text-xs">{formatRs(s.monthlyFee)}</span>
                        <br />
                        <span className="font-bold text-primary">{formatRs(s.discountedFee)}</span>
                        <span className="text-xs text-muted-foreground ml-1">({s.discount} off)</span>
                      </div>
                    ) : (
                      <span className="text-foreground">{formatRs(s.monthlyFee)}</span>
                    )}
                  </td>}
                  {!isTeacher && <td className="px-4 py-3 text-foreground">{s.discount === 'No Discount' ? 'None' : s.discount}</td>}
                  <td className="px-4 py-3 text-foreground whitespace-nowrap">{s.fatherPhone || '—'}</td>
                  <td className="px-4 py-3 text-foreground">{s.homeAddress || '—'}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 rounded-full text-xs font-medium ${s.status === 'Active' ? 'bg-success/10 text-success' : 'bg-destructive/10 text-destructive'}`}>
                      {s.status}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1">
                      <button onClick={() => { setViewStudent(s); setViewTab('personal'); }} className="p-1.5 text-primary hover:bg-primary/10 rounded-lg transition-colors" title="View"><Eye size={16} /></button>
                      {(isAdmin || isAccountant) && (
                        <>
                          <button onClick={() => navigate(`/edit/${s.id}`)} className="p-1.5 text-primary hover:bg-primary/10 rounded-lg transition-colors" title="Edit"><Pencil size={16} /></button>
                          {isAdmin && s.status === 'Active' && (
                            <button onClick={() => openLeaveDialog(s)} className="p-1.5 text-destructive hover:bg-destructive/10 rounded-lg transition-colors" title="Mark as Left"><Trash2 size={16} /></button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-border">
          <p className="text-sm text-muted-foreground">Showing {total === 0 ? 0 : (page - 1) * ITEMS_PER_PAGE + 1}-{Math.min(page * ITEMS_PER_PAGE, total)} of {total} students</p>
          <div className="flex items-center gap-2">
            <button disabled={!pagination.hasPrevPage || isStudentsLoading} onClick={() => setPage(p => Math.max(1, p - 1))} className="p-1.5 border border-input rounded-lg hover:bg-muted disabled:opacity-40 transition-colors"><ChevronLeft size={16} /></button>
            <button disabled={!pagination.hasNextPage || isStudentsLoading} onClick={() => setPage(p => p + 1)} className="p-1.5 border border-input rounded-lg hover:bg-muted disabled:opacity-40 transition-colors"><ChevronRight size={16} /></button>
          </div>
        </div>
      </div>

      {/* View Student Drawer */}
      {viewStudent && (
        <>
          <div className="fixed inset-0 bg-foreground/50 z-40" onClick={() => setViewStudent(null)} />
          <div className="fixed inset-y-0 right-0 w-full max-w-lg bg-card shadow-xl z-50 animate-slide-in-right overflow-auto">
            <div className="p-6">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2 className="text-xl font-bold text-foreground">{viewStudent.fullName}</h2>
                  <p className="text-sm text-muted-foreground">{viewStudent.fatherName} • {getClassDisplayName(viewStudent.studentClass)}</p>
                </div>
                <button onClick={() => setViewStudent(null)} className="p-1 hover:bg-muted rounded-lg"><X size={20} /></button>
              </div>

              {/* Tabs */}
              <div className="flex border-b border-border mb-4">
                {(isTeacher ? ['personal', 'academic', 'history'] : ['personal', 'academic', 'fee', 'history']).map(tab => (
                  <button key={tab} onClick={() => setViewTab(tab)} className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors capitalize ${viewTab === tab ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
                    {tab === 'fee' ? 'Fee Info' : tab}
                  </button>
                ))}
              </div>

              {viewTab === 'personal' && (
                <div className="space-y-3">
                  {[
                    ['Full Name', viewStudent.fullName], ['Father Name', viewStudent.fatherName],
                    ['Date of Birth', formatDate(viewStudent.dateOfBirth)], ['Gender', viewStudent.gender],
                    ['Religion', viewStudent.religion], ['Nationality', viewStudent.nationality],
                    ['Place of Birth', viewStudent.placeOfBirth], ['Mother Tongue', viewStudent.motherTongue],
                    ['Phone', viewStudent.studentPhone || '—'], ['Father Phone', viewStudent.fatherPhone],
                    ['Mother Name', viewStudent.motherName || '—'], ['Address', viewStudent.homeAddress],
                    ['District', viewStudent.district || '—'], ['Tehsil', viewStudent.tehsil || '—'],
                  ].map(([label, val]) => (
                    <div key={label} className="flex justify-between py-2 border-b border-border last:border-0">
                      <span className="text-sm text-muted-foreground">{label}</span>
                      <span className="text-sm font-medium text-foreground text-right max-w-[60%]">{val}</span>
                    </div>
                  ))}
                </div>
              )}

              {viewTab === 'academic' && (
                <div className="space-y-3">
                  {[
                    ['Class', getClassDisplayName(viewStudent.studentClass)], ['Section', viewStudent.section || '—'],
                    ['Roll Number', viewStudent.rollNumber?.toString() || '—'],
                    ['Admission Date', formatDate(viewStudent.admissionDate)],
                    ['Previous School', viewStudent.previousSchool || '—'],
                    ['Previous Class', viewStudent.previousClass || '—'],
                    ['Previous Result', viewStudent.previousResult],
                    ['Status', viewStudent.status],
                    ...(viewStudent.status === 'Left'
                      ? [['Leaving Date', viewStudent.leavingDate ? formatDate(viewStudent.leavingDate) : '—'], ['Leaving Reason', viewStudent.leavingReason || '—']]
                      : []),
                  ].map(([label, val]) => (
                    <div key={label} className="flex justify-between py-2 border-b border-border last:border-0">
                      <span className="text-sm text-muted-foreground">{label}</span>
                      <span className="text-sm font-medium text-foreground">{val}</span>
                    </div>
                  ))}
                </div>
              )}

              {viewTab === 'fee' && !isTeacher && (
                <div className="space-y-3">
                  {[
                    ['Monthly Fee', formatRs(viewStudent.monthlyFee)],
                    ['Discount', viewStudent.discount === 'No Discount' ? 'None' : `${viewStudent.discount} — ${formatRs(viewStudent.monthlyFee - viewStudent.discountedFee)} off`],
                    ['Final Fee', formatRs(viewStudent.discountedFee) + '/month'],
                    ['Reason', viewStudent.discountReason || '—'],
                    [`Total Paid (${currentYear})`, isFeeHistoryLoading ? '…' : formatRs(paidThisYear)],
                    [currentBalance < 0 ? 'Advance Credit' : 'Balance Due', isFeeHistoryLoading ? '…' : formatBalance(currentBalance)],
                  ].map(([label, val]) => (
                    <div key={label} className="flex justify-between py-2 border-b border-border last:border-0">
                      <span className="text-sm text-muted-foreground">{label}</span>
                      <span className={`text-sm font-medium ${label === 'Final Fee' ? 'text-primary' : 'text-foreground'}`}>{val}</span>
                    </div>
                  ))}
                </div>
              )}

              {viewTab === 'history' && (
                <div className="space-y-2">
                  {feeHistoryError && <p className="text-xs text-destructive">{feeHistoryError}</p>}
                  {isFeeHistoryLoading ? (
                    <p className="text-sm text-muted-foreground py-4 text-center">Loading fee history...</p>
                  ) : feeHistory.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-4 text-center">No fee records found</p>
                  ) : (
                    feeHistory.map(r => (
                      <div key={r.id} className="bg-muted/50 rounded-lg p-3 text-sm">
                        <div className="flex justify-between">
                          <span className="font-medium text-foreground">{r.month} {r.year}</span>
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                            r.status === 'Paid' ? 'bg-success/10 text-success' :
                            r.status === 'Partial' ? 'bg-warning/10 text-warning' :
                            r.status === 'Advance' ? 'bg-primary/10 text-primary' :
                            'bg-destructive/10 text-destructive'
                          }`}>{r.status}</span>
                        </div>
                        <p className="text-muted-foreground mt-1">Paid: {formatRs(r.paidAmount)} / {formatRs(r.totalDue)} · Balance {formatBalance(r.balanceRemaining)}</p>
                        {r.receiptNumber && <p className="text-muted-foreground text-xs">{r.receiptNumber} • {formatDate(r.paymentDate || '')}</p>}
                        {r.additionalCharges !== 0 && (
                          <p className="text-xs text-muted-foreground">
                            {r.additionalCharges > 0
                              ? `+${formatRs(r.additionalCharges)} additional charges`
                              : `${formatRs(r.additionalCharges)} deduction`}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Delete Confirmation */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-foreground/50 flex items-center justify-center z-50 p-4">
          <div className="bg-card rounded-xl shadow-xl max-w-sm w-full p-6 animate-fade-in">
            <h3 className="text-lg font-bold text-foreground mb-2">Mark Student as Left?</h3>
            <p className="text-sm text-muted-foreground mb-4"><span className="font-medium text-foreground">{deleteTarget.fullName}</span> will be marked as Left. Their fee history is kept, and no new monthly fees will be generated for them.</p>
            <div className="space-y-3 mb-4">
              <div>
                <label className="text-sm font-medium text-foreground">Leaving date</label>
                <input type="date" value={leaveForm.date} onChange={e => setLeaveForm(f => ({ ...f, date: e.target.value }))} className="w-full px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none mt-1" />
              </div>
              <div>
                <label className="text-sm font-medium text-foreground">Reason (optional)</label>
                <input value={leaveForm.reason} onChange={e => setLeaveForm(f => ({ ...f, reason: e.target.value }))} placeholder="e.g. Moved to another city" className="w-full px-3 py-2 border border-input rounded-lg text-sm bg-card focus:ring-2 focus:ring-primary outline-none mt-1" />
              </div>
            </div>
            {deleteError && (
              <p className="text-xs text-destructive mb-3 bg-destructive/5 border border-destructive/30 rounded-md px-2 py-1.5">{deleteError}</p>
            )}
            <div className="flex gap-3">
              <button onClick={() => setDeleteTarget(null)} className="flex-1 px-4 py-2.5 bg-muted text-foreground rounded-lg text-sm hover:bg-muted/80 transition-colors">Cancel</button>
              <button
                onClick={() => handleDelete(deleteTarget)}
                disabled={isDeleting}
                className="flex-1 px-4 py-2.5 bg-destructive text-destructive-foreground rounded-lg text-sm font-medium hover:bg-destructive/90 transition-colors disabled:opacity-70 disabled:cursor-not-allowed"
              >
                {isDeleting ? 'Saving...' : 'Mark as Left'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default StudentsList;
