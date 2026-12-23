import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, BookOpen, CheckCircle2, FileSpreadsheet, Loader2, UserCheck, XCircle } from 'lucide-react';
import type {
  AttendancePolicy,
  AttendanceSession,
  ClassRoom,
  LiveAttendanceSession,
  MonthlyNotificationLog,
  NavSection,
  SelfAttendanceRecord,
  SemesterConfig,
  Student,
  StudentRegistration,
  TeacherRegistration,
} from '../../types/attendance';
import type { LiveSessionCreateInput, SemesterConfigInput } from '../../lib/dbService';
import { formatShortDate } from '../../lib/imageUtils';
import { formatDistance } from '../../lib/geoUtils';
import { TeacherSessionLauncher } from '../TeacherSessionLauncher';
import { TeacherSemesterConfigPanel } from '../TeacherSemesterConfigPanel';
import { MonthlyEmailNotifierPanel } from '../MonthlyEmailNotifierPanel';
import { AttendanceThresholdPanel } from '../AttendanceThresholdPanel';

interface TeacherDashboardProps {
  classes: ClassRoom[];
  students: Student[];
  sessions: AttendanceSession[];
  liveSessions: LiveAttendanceSession[];
  registrations: StudentRegistration[];
  selfAttendance: SelfAttendanceRecord[];
  semesterConfigs: SemesterConfig[];
  notificationLogs: MonthlyNotificationLog[];
  attendancePolicy: AttendancePolicy | null;
  teacherUid: string;
  teacherName: string;
  teacherEmail?: string;
  teacherProfile?: TeacherRegistration | null;
  isAdminPreview?: boolean;
  onCreateLiveSession: (input: LiveSessionCreateInput) => Promise<void>;
  onCloseLiveSession: (sessionId: string) => Promise<void>;
  onDeleteLiveSession: (sessionId: string) => Promise<void>;
  onSaveSemesterConfig: (input: SemesterConfigInput) => Promise<void>;
  onDeleteSemesterConfig: (configId: string) => Promise<void>;
  onSaveAttendancePolicy: (minAttendancePct: number, alertBufferPct: number) => Promise<void>;
  onNotificationsLogged: (logs: MonthlyNotificationLog[]) => void;
  onReviewRegistration: (
    studentUid: string,
    decision: 'confirmed' | 'rejected',
    rejectionNote?: string
  ) => Promise<void>;
  onNavigate: (section: NavSection) => void;
}

const CLASS_ACCENTS = [
  { top: 'from-teal-500 to-emerald-500', iconBg: 'bg-teal-50 text-teal-700', bar: 'from-teal-500 to-emerald-500', hex: '#0D9488' },
  { top: 'from-blue-500 to-indigo-500', iconBg: 'bg-blue-50 text-blue-700', bar: 'from-blue-500 to-indigo-500', hex: '#2563EB' },
  { top: 'from-amber-500 to-orange-500', iconBg: 'bg-amber-50 text-amber-700', bar: 'from-amber-500 to-orange-500', hex: '#F59E0B' },
  { top: 'from-sky-500 to-cyan-500', iconBg: 'bg-sky-50 text-sky-700', bar: 'from-sky-500 to-cyan-500', hex: '#0284C7' },
  { top: 'from-rose-500 to-pink-500', iconBg: 'bg-rose-50 text-rose-700', bar: 'from-rose-500 to-pink-500', hex: '#E11D48' },
];

export function TeacherDashboard({
  classes,
  students,
  sessions,
  liveSessions,
  registrations,
  selfAttendance,
  semesterConfigs,
  notificationLogs,
  attendancePolicy,
  teacherUid,
  teacherName,
  teacherEmail,
  teacherProfile,
  isAdminPreview = false,
  onCreateLiveSession,
  onCloseLiveSession,
  onDeleteLiveSession,
  onSaveSemesterConfig,
  onDeleteSemesterConfig,
  onSaveAttendancePolicy,
  onNotificationsLogged,
  onReviewRegistration,
  onNavigate,
}: TeacherDashboardProps) {
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [rejectingUid, setRejectingUid] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const pendingRegistrations = useMemo(
    () => registrations.filter((r) => r.status === 'pending'),
    [registrations]
  );

  const confirmedRegistrations = useMemo(
    () => registrations.filter((r) => r.status === 'confirmed'),
    [registrations]
  );

  const handleConfirm = async (studentUid: string) => {
    setActionError(null);
    setBusyUid(studentUid);
    try {
      await onReviewRegistration(studentUid, 'confirmed');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not confirm student.');
    } finally {
      setBusyUid(null);
    }
  };

  const handleRejectSubmit = async (studentUid: string) => {
    setActionError(null);
    setBusyUid(studentUid);
    try {
      await onReviewRegistration(studentUid, 'rejected', rejectionReason.trim());
      setRejectingUid(null);
      setRejectionReason('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not decline registration.');
    } finally {
      setBusyUid(null);
    }
  };

  const classSummaries = useMemo(() => {
    return classes.map((cls) => {
      const roster = students.filter((s) => s.classId === cls.id);
      const enrolledFaces = roster.filter((s) => s.faceEnrolled).length;
      const clsSessions = sessions.filter((s) => s.classId === cls.id);
      const totals = clsSessions.reduce(
        (acc, s) => {
          acc.attended += s.presentCount + s.lateCount;
          acc.total += s.totalCount;
          return acc;
        },
        { attended: 0, total: 0 }
      );
      const avgRate = totals.total > 0 ? Math.round((totals.attended / totals.total) * 100) : 0;
      return {
        id: cls.id,
        code: cls.code,
        name: cls.name,
        room: cls.room,
        schedule: cls.schedule,
        studentCount: roster.length,
        enrolledFaces,
        sessionCount: clsSessions.length,
        avgRate,
      };
    });
  }, [classes, students, sessions]);

  const missingPortraitStudents = useMemo(
    () => students.filter((s) => !s.faceEnrolled),
    [students]
  );

  const classMap = useMemo(
    () => new Map(classes.map((c) => [c.id, c])),
    [classes]
  );

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-6">
      {/* Vibrant Teal-Emerald Teacher Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-teal-600 via-emerald-600 to-cyan-600 p-6 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 className="text-2xl font-semibold font-display tracking-tight">
              {teacherProfile && !isAdminPreview ? teacherProfile.fullName : 'Teacher Workspace'}
            </h2>
            {teacherProfile && !isAdminPreview && (
              <span className="text-xs font-semibold uppercase tracking-wide text-teal-100 bg-white/15 px-2.5 py-0.5 rounded-md">
                {teacherProfile.designation === 'hod' ? 'HOD' : 'Professor'}
              </span>
            )}
          </div>
          <p className="text-sm text-teal-50">
            {isAdminPreview
              ? "Admin preview — viewing all teachers' assigned classes, students, and confirmations"
              : teacherProfile
                ? `${teacherProfile.subject} (${teacherProfile.subjectCode}) · Private database for ${teacherProfile.email}`
                : teacherEmail
                  ? `Private database for ${teacherEmail} — other teachers cannot see your data`
                  : 'Confirm newly registered student identities and track class readiness & reports'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="h-9 px-4 rounded-lg bg-white text-teal-700 text-xs font-semibold hover:bg-teal-50 flex items-center gap-1.5 transition-colors whitespace-nowrap self-start"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          Open reports
        </button>
      </div>

      {/* Colorful Teacher Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-5 flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-amber-800">Pending confirmations</div>
            <div className="text-3xl font-semibold font-mono tabular-nums text-amber-900 mt-1">
              {pendingRegistrations.length}
            </div>
          </div>
          <span className="w-10 h-10 rounded-xl bg-amber-200/70 text-amber-800 flex items-center justify-center">
            <UserCheck className="w-5 h-5" />
          </span>
        </div>

        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-emerald-800">Confirmed students</div>
            <div className="text-3xl font-semibold font-mono tabular-nums text-emerald-900 mt-1">
              {confirmedRegistrations.length}
            </div>
          </div>
          <span className="w-10 h-10 rounded-xl bg-emerald-200/70 text-emerald-800 flex items-center justify-center">
            <CheckCircle2 className="w-5 h-5" />
          </span>
        </div>

        <div className="rounded-2xl bg-sky-50 border border-sky-200 p-5 flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-sky-800">Present check-ins</div>
            <div className="flex items-baseline gap-2.5 mt-1">
              <span className="text-3xl font-semibold font-mono tabular-nums text-sky-900">
                {selfAttendance.filter((r) => r.status === 'present').length}
              </span>
              {selfAttendance.some((r) => r.status === 'absent') && (
                <span className="text-xs font-semibold font-mono text-rose-700">
                  {selfAttendance.filter((r) => r.status === 'absent').length} absent
                </span>
              )}
            </div>
          </div>
          <span className="w-10 h-10 rounded-xl bg-sky-200/70 text-sky-800 flex items-center justify-center">
            <BookOpen className="w-5 h-5" />
          </span>
        </div>
      </div>

      {/* GPS & Timed Attendance Session Launcher */}
      <TeacherSessionLauncher
        teacherUid={teacherUid}
        teacherEmail={teacherEmail || ''}
        teacherName={teacherName}
        teacherProfile={teacherProfile}
        liveSessions={liveSessions}
        selfAttendance={selfAttendance}
        registrations={registrations}
        onCreateLiveSession={onCreateLiveSession}
        onCloseLiveSession={onCloseLiveSession}
        onDeleteLiveSession={onDeleteLiveSession}
      />

      {/* Teacher-Defined Semester Date Ranges */}
      <TeacherSemesterConfigPanel
        teacherUid={teacherUid}
        teacherEmail={teacherEmail || ''}
        teacherProfile={teacherProfile}
        semesterConfigs={semesterConfigs}
        onSaveSemesterConfig={onSaveSemesterConfig}
        onDeleteSemesterConfig={onDeleteSemesterConfig}
      />

      {/* Minimum Attendance Rule & At-Risk Student Alerts */}
      <AttendanceThresholdPanel
        teacherUid={teacherUid}
        teacherEmail={teacherEmail || ''}
        teacherName={teacherName}
        teacherProfile={teacherProfile}
        policy={attendancePolicy}
        registrations={registrations}
        selfAttendance={selfAttendance}
        semesterConfigs={semesterConfigs}
        onSavePolicy={onSaveAttendancePolicy}
      />

      {/* Monthly Attendance Gmail Notifications */}
      <MonthlyEmailNotifierPanel
        teacherUid={teacherUid}
        teacherEmail={teacherEmail || ''}
        teacherName={teacherName}
        teacherProfile={teacherProfile}
        registrations={registrations}
        selfAttendance={selfAttendance}
        semesterConfigs={semesterConfigs}
        notificationLogs={notificationLogs}
        minAttendancePct={attendancePolicy?.minAttendancePct ?? 75}
        onNotificationsLogged={onNotificationsLogged}
      />

      {actionError && (
        <div className="px-4 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {actionError}
        </div>
      )}

      {/* Pending Student Registrations for Teacher Confirmation */}
      <section className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 bg-gradient-to-r from-amber-50 to-orange-50/70 border-b border-amber-200/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-amber-700" />
            <h2 className="text-sm font-semibold text-amber-950">
              Pending student confirmations ({pendingRegistrations.length})
            </h2>
          </div>
          <span className="text-xs text-amber-800">
            Confirmed students: <strong className="font-mono tabular-nums">{confirmedRegistrations.length}</strong>
          </span>
        </div>

        {pendingRegistrations.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-slate-500">
            No pending student registrations awaiting confirmation. When a student registers with their face photo, they will appear here for identity verification.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {pendingRegistrations.map((reg) => {
              const isBusy = busyUid === reg.uid;
              const isRejecting = rejectingUid === reg.uid;
              return (
                <div key={reg.uid} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-start gap-4 min-w-0">
                    <img
                      src={reg.facePhotoDataUrl}
                      alt={reg.fullName}
                      className="w-16 h-16 rounded-xl object-cover border border-amber-200 shrink-0"
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">
                          {reg.fullName}
                        </h3>
                        <span className="text-xs font-mono font-medium text-indigo-700">
                          {reg.usn}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600">
                        <span>Year {reg.year}</span>
                        <span aria-hidden="true">·</span>
                        <span>Sem {reg.sem}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{reg.phone}</span>
                      </div>
                      <div className="text-xs text-slate-500 truncate">{reg.email}</div>
                    </div>
                  </div>

                  <div className="flex flex-col items-stretch sm:items-end gap-2 shrink-0">
                    {isRejecting ? (
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <input
                          type="text"
                          value={rejectionReason}
                          onChange={(e) => setRejectionReason(e.target.value)}
                          placeholder="Reason (optional)"
                          maxLength={200}
                          className="h-8 px-2.5 rounded-md bg-slate-50 border border-slate-200 text-xs outline-none focus:border-slate-500"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRejectSubmit(reg.uid)}
                          className="h-8 px-3 rounded-md bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 disabled:opacity-60"
                        >
                          {isBusy ? 'Saving...' : 'Send decline'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingUid(null);
                            setRejectionReason('');
                          }}
                          className="h-8 px-2.5 rounded-md text-xs text-slate-600 hover:bg-slate-100"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleConfirm(reg.uid)}
                          className="h-9 px-3.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-60 flex items-center gap-1.5"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          Confirm identity
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setRejectingUid(reg.uid)}
                          className="h-9 px-3 rounded-lg bg-white border border-rose-200 text-rose-700 text-xs font-medium hover:bg-rose-50 disabled:opacity-60 flex items-center gap-1.5"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Decline
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Session Attendance Log (Face-verified Present & Auto-marked Absent) */}
      {selfAttendance.length > 0 && (
        <section className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 bg-gradient-to-r from-emerald-50 to-teal-50/70 border-b border-emerald-200/60 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-emerald-950">
              Recent session attendance ({selfAttendance.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Session</th>
                  <th className="py-2.5 px-4">Student</th>
                  <th className="py-2.5 px-4">USN</th>
                  <th className="py-2.5 px-4">Note / Method</th>
                  <th className="py-2.5 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {selfAttendance.slice(0, 20).map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600">
                      {formatShortDate(entry.date)}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-700">
                      {entry.sessionTitle || 'Daily check-in'}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">
                      {entry.studentName}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-indigo-700">
                      {entry.usn}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-500">
                      {entry.verification === 'auto_absent'
                        ? entry.note || 'Missed session'
                        : typeof entry.distanceMeters === 'number'
                          ? `Face (${entry.confidence}) · ${formatDistance(entry.distanceMeters)}`
                          : `Face matched (${entry.confidence})`}
                    </td>
                    <td
                      className={[
                        'py-2.5 px-4 text-xs font-semibold capitalize',
                        entry.status === 'absent' ? 'text-rose-700' : 'text-emerald-700',
                      ].join(' ')}
                    >
                      {entry.status === 'absent' ? 'Absent (auto)' : 'Present'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {classes.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2">
          <BookOpen className="w-6 h-6 mx-auto text-teal-600" />
          <h2 className="text-base font-semibold font-display text-slate-900">
            No classes assigned yet
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Once an Administrator creates classes and enrolls student rosters, your classroom attendance cards and summaries will appear here.
          </p>
        </div>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Classrooms ({classSummaries.length})
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {classSummaries.map((cls, idx) => {
                const accent = CLASS_ACCENTS[idx % CLASS_ACCENTS.length];
                const facePct =
                  cls.studentCount > 0
                    ? Math.round((cls.enrolledFaces / cls.studentCount) * 100)
                    : 0;
                return (
                  <div
                    key={cls.id}
                    className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden flex flex-col"
                  >
                    <div className={`h-1.5 w-full bg-gradient-to-r ${accent.top}`} />
                    <div className="p-5 flex flex-col gap-4 flex-1">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`px-2 py-0.5 rounded-md text-xs font-mono font-semibold ${accent.iconBg}`}>
                            {cls.code}
                          </span>
                          <span className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                            {cls.sessionCount > 0 ? `${cls.avgRate}% avg` : 'No sessions'}
                          </span>
                        </div>
                        <h3 className="text-base font-semibold font-display text-slate-900 pt-1">
                          {cls.name}
                        </h3>
                        <div className="text-xs text-slate-500">
                          {[cls.room, cls.schedule].filter(Boolean).join(' · ') || 'Schedule pending'}
                        </div>
                      </div>

                      <div className="space-y-1.5 pt-3 border-t border-slate-100 mt-auto">
                        <div className="flex items-center justify-between text-xs text-slate-600">
                          <span>Face readiness</span>
                          <span className="font-mono tabular-nums">
                            {cls.enrolledFaces}/{cls.studentCount} ({facePct}%)
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full bg-gradient-to-r ${accent.bar} rounded-full`}
                            style={{ width: `${facePct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-stretch">
            <div className="lg:col-span-3 bg-white border border-slate-200/80 rounded-2xl p-6 flex flex-col gap-4 min-h-[290px]">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Average attendance by class (%)
                </h3>
                <p className="text-xs text-slate-500">
                  Color-coded comparison across active sections
                </p>
              </div>
              <div className="flex-1 min-h-[200px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={classSummaries}
                    margin={{ top: 8, right: 8, left: -20, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="code" tick={{ fill: '#64748B', fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis domain={[0, 100]} tick={{ fill: '#64748B', fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        border: 'none',
                        borderRadius: '10px',
                        color: '#F8FAFC',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="avgRate" name="Attendance %" radius={[8, 8, 0, 0]}>
                      {classSummaries.map((entry, idx) => (
                        <Cell key={entry.id} fill={CLASS_ACCENTS[idx % CLASS_ACCENTS.length].hex} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-2 bg-white border border-slate-200/80 rounded-2xl p-6 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Missing face portraits
                </h3>
                <span className="text-xs font-mono tabular-nums font-semibold text-amber-700">
                  {missingPortraitStudents.length}
                </span>
              </div>

              {missingPortraitStudents.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 py-8">
                  <p className="text-sm font-semibold text-emerald-700">
                    All students enrolled
                  </p>
                  <p className="text-xs text-slate-500">
                    Every student in your classes has a reference portrait ready for face detection.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {missingPortraitStudents.slice(0, 6).map((s) => (
                    <div key={s.id} className="py-2.5 flex items-center justify-between gap-3 first:pt-0 last:pb-0">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">{s.name}</div>
                          <div className="text-xs text-slate-500 font-mono truncate">
                            {s.rollNumber} · {classMap.get(s.classId)?.code || '—'}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-medium text-amber-700 shrink-0">Pending</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
