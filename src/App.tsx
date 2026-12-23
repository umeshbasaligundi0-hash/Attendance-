import { useCallback, useEffect, useState } from 'react';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { APIProvider } from '@vis.gl/react-google-maps';
import { Clock3, Loader2, LogOut, MailCheck, Menu, RefreshCw, ScanFace } from 'lucide-react';
import { auth, googleProvider } from './lib/firebase';
import {
  autoMarkMissedSessionsForStudent,
  autoMarkMissedSessionsForTeacher,
  clearAllStudentData,
  closeLiveSession,
  createClass,
  createLiveSession,
  createStudent,
  deleteClass,
  deleteLiveSession,
  deleteSemesterConfig,
  deleteStudent,
  fetchAllSelfAttendance,
  fetchAllStudentRegistrations,
  fetchAttendancePolicy,
  fetchClasses,
  fetchLiveSessions,
  fetchMonthlyNotifications,
  fetchMySelfAttendance,
  fetchMyStudentRegistration,
  fetchMyTeacherRegistration,
  fetchSemesterConfigs,
  fetchSessionRecords,
  fetchSessions,
  fetchStudentPortalData,
  fetchStudents,
  normalizeEmail,
  resolveUserProfile,
  resubmitStudentRegistration,
  reviewStudentRegistration,
  saveAttendancePolicy,
  saveAttendanceSession,
  saveSemesterConfig,
  seedSampleClass,
  submitStudentRegistration,
  submitTeacherRegistration,
  updateClassTeacher,
  updateStudent,
  type LiveSessionCreateInput,
  type SaveRecordInput,
  type SemesterConfigInput,
  type StudentRegistrationInput,
  type TeacherRegistrationInput,
} from './lib/dbService';
import type {
  AttendancePolicy,
  AttendanceRecord,
  AttendanceSession,
  ClassRoom,
  LiveAttendanceSession,
  MonthlyNotificationLog,
  NavSection,
  SelfAttendanceRecord,
  SemesterConfig,
  SessionMethod,
  Student,
  StudentRegistration,
  TeacherRegistration,
  UserProfile,
  UserRole,
} from './types/attendance';
import { SignInScreen } from './components/SignInScreen';
import { Sidebar } from './components/Sidebar';
import { AdminDashboard } from './components/dashboards/AdminDashboard';
import { TeacherDashboard } from './components/dashboards/TeacherDashboard';
import { FaceScanView } from './components/FaceScanView';
import { ClassesView } from './components/ClassesView';
import { StudentsView } from './components/StudentsView';
import { ReportsView } from './components/ReportsView';
import { UsersRolesView } from './components/UsersRolesView';
import { StudentPortalView } from './components/StudentPortalView';
import { StudentRegistrationForm } from './components/StudentRegistrationForm';

const ROLE_STORAGE_KEY = 'presence.selectedLoginRole';

function getStoredLoginRole(): UserRole {
  try {
    const val = localStorage.getItem(ROLE_STORAGE_KEY);
    if (val === 'admin' || val === 'teacher' || val === 'student') return val;
  } catch {
    // ignore storage errors
  }
  return 'admin';
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [pendingApproval, setPendingApproval] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [emailVerifiedFlag, setEmailVerifiedFlag] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const [selectedLoginRole, setSelectedLoginRole] = useState<UserRole>(getStoredLoginRole);
  const [activeViewRole, setActiveViewRole] = useState<UserRole>('admin');

  const [section, setSection] = useState<NavSection>('overview');
  const [scanClassId, setScanClassId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [classes, setClasses] = useState<ClassRoom[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [studentEnrollments, setStudentEnrollments] = useState<Student[]>([]);
  const [studentRecords, setStudentRecords] = useState<AttendanceRecord[]>([]);
  const [myRegistration, setMyRegistration] = useState<StudentRegistration | null>(null);
  const [myTeacherRegistration, setMyTeacherRegistration] = useState<TeacherRegistration | null>(null);
  const [mySelfAttendance, setMySelfAttendance] = useState<SelfAttendanceRecord[]>([]);
  const [liveSessions, setLiveSessions] = useState<LiveAttendanceSession[]>([]);
  const [semesterConfigs, setSemesterConfigs] = useState<SemesterConfig[]>([]);
  const [notificationLogs, setNotificationLogs] = useState<MonthlyNotificationLog[]>([]);
  const [attendancePolicy, setAttendancePolicy] = useState<AttendancePolicy | null>(null);
  const [allRegistrations, setAllRegistrations] = useState<StudentRegistration[]>([]);
  const [allSelfAttendance, setAllSelfAttendance] = useState<SelfAttendanceRecord[]>([]);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [clearingData, setClearingData] = useState(false);
  const [appError, setAppError] = useState<string | null>(null);
  const [appNotice, setAppNotice] = useState<string | null>(null);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setEmailVerifiedFlag(Boolean(currentUser?.emailVerified));
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const loadWorkspace = useCallback(async (uid: string, resolvedProfile: UserProfile) => {
    setLoadingData(true);
    setAppError(null);
    try {
      if (resolvedProfile.role === 'student') {
        const email = resolvedProfile.email || '';
        const [data, reg, selfAtt] = await Promise.all([
          fetchStudentPortalData(email),
          fetchMyStudentRegistration(uid),
          fetchMySelfAttendance(uid).catch(() => [] as SelfAttendanceRecord[]),
        ]);
        const [teacherLiveSessions, studentSemConfigs, studentNotifs, studentPolicy] =
          await Promise.all([
            reg?.teacherEmail
              ? fetchLiveSessions('student', reg.teacherEmail).catch(
                  () => [] as LiveAttendanceSession[]
                )
              : Promise.resolve([] as LiveAttendanceSession[]),
            reg?.teacherEmail
              ? fetchSemesterConfigs('student', reg.teacherEmail).catch(
                  () => [] as SemesterConfig[]
                )
              : Promise.resolve([] as SemesterConfig[]),
            fetchMonthlyNotifications('student', uid).catch(
              () => [] as MonthlyNotificationLog[]
            ),
            reg?.teacherEmail
              ? fetchAttendancePolicy('student', reg.teacherEmail).catch(() => null)
              : Promise.resolve(null),
          ]);
        const autoAbsents =
          reg && teacherLiveSessions.length > 0
            ? await autoMarkMissedSessionsForStudent(reg, teacherLiveSessions, selfAtt).catch(
                () => [] as SelfAttendanceRecord[]
              )
            : [];
        const mergedSelfAtt =
          autoAbsents.length > 0
            ? [...autoAbsents, ...selfAtt.filter((r) => !autoAbsents.some((a) => a.id === r.id))]
            : selfAtt;
        setStudentEnrollments(data.enrollments);
        setStudentRecords(data.records);
        setMyRegistration(reg);
        setMySelfAttendance(mergedSelfAtt);
        setLiveSessions(teacherLiveSessions);
        setSemesterConfigs(studentSemConfigs);
        setNotificationLogs(studentNotifs);
        setAttendancePolicy(studentPolicy);
        setClasses([]);
        setStudents([]);
        setSessions([]);
        setAllRegistrations([]);
        setAllSelfAttendance([]);
      } else if (resolvedProfile.role === 'admin' || resolvedProfile.role === 'teacher') {
        const teacherEmail = resolvedProfile.email || '';
        const [
          clsList,
          stuList,
          sesList,
          liveSesList,
          semCfgList,
          notifList,
          regList,
          selfAttList,
          myTeacherReg,
          loadedPolicy,
        ] = await Promise.all([
          fetchClasses(uid, resolvedProfile.role, teacherEmail),
          fetchStudents(uid, resolvedProfile.role, teacherEmail),
          fetchSessions(uid, resolvedProfile.role, teacherEmail),
          fetchLiveSessions(resolvedProfile.role, teacherEmail).catch(
            () => [] as LiveAttendanceSession[]
          ),
          fetchSemesterConfigs(resolvedProfile.role, teacherEmail).catch(
            () => [] as SemesterConfig[]
          ),
          fetchMonthlyNotifications(resolvedProfile.role, uid, teacherEmail).catch(
            () => [] as MonthlyNotificationLog[]
          ),
          fetchAllStudentRegistrations(resolvedProfile.role, teacherEmail).catch(
            () => [] as StudentRegistration[]
          ),
          fetchAllSelfAttendance(resolvedProfile.role, teacherEmail).catch(
            () => [] as SelfAttendanceRecord[]
          ),
          resolvedProfile.role === 'teacher'
            ? fetchMyTeacherRegistration(uid).catch(() => null)
            : Promise.resolve(null),
          fetchAttendancePolicy(resolvedProfile.role, teacherEmail).catch(() => null),
        ]);
        const autoAbsents = await autoMarkMissedSessionsForTeacher(
          liveSesList,
          regList,
          selfAttList
        ).catch(() => [] as SelfAttendanceRecord[]);
        const mergedSelfAttList =
          autoAbsents.length > 0
            ? [...autoAbsents, ...selfAttList.filter((r) => !autoAbsents.some((a) => a.id === r.id))]
            : selfAttList;
        setClasses(clsList);
        setStudents(stuList);
        setSessions(sesList);
        setLiveSessions(liveSesList);
        setSemesterConfigs(semCfgList);
        setNotificationLogs(notifList);
        setAttendancePolicy(loadedPolicy);
        setAllRegistrations(regList);
        setAllSelfAttendance(mergedSelfAttList);
        setMyTeacherRegistration(myTeacherReg);
        setMyRegistration(null);
        setMySelfAttendance([]);
      } else {
        setClasses([]);
        setStudents([]);
        setSessions([]);
        setLiveSessions([]);
        setSemesterConfigs([]);
        setNotificationLogs([]);
        setAttendancePolicy(null);
        setAllRegistrations([]);
        setAllSelfAttendance([]);
        setMyRegistration(null);
        setMySelfAttendance([]);
      }
    } catch (error) {
      setAppError(error instanceof Error ? error.message : 'Could not load attendance data.');
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      setProfile(null);
      setPendingApproval(false);
      setClasses([]);
      setStudents([]);
      setSessions([]);
      setLiveSessions([]);
      setSemesterConfigs([]);
      setNotificationLogs([]);
      setAttendancePolicy(null);
      setStudentEnrollments([]);
      setStudentRecords([]);
      setMyRegistration(null);
      setMyTeacherRegistration(null);
      setMySelfAttendance([]);
      setAllRegistrations([]);
      setAllSelfAttendance([]);
      return;
    }

    if (!emailVerifiedFlag) {
      setProfile(null);
      setPendingApproval(false);
      setLoadingData(false);
      return;
    }

    let cancelled = false;
    setLoadingData(true);
    resolveUserProfile(user)
      .then((res) => {
        if (cancelled) return;
        setProfile(res.profile);
        setPendingApproval(res.pendingApproval);
        if (res.profile) {
          const initialRole =
            res.profile.role === 'admin' ? getStoredLoginRole() : res.profile.role;
          setActiveViewRole(initialRole);
          setSection(initialRole === 'student' ? 'student_home' : 'overview');
          loadWorkspace(user.uid, res.profile);
        } else {
          setLoadingData(false);
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setLoadingData(false);
        setAppError(error instanceof Error ? error.message : 'Could not verify your role.');
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user, emailVerifiedFlag, loadWorkspace]);

  // Periodically check if any open attendance session has ended and auto-mark non-attendees Absent.
  useEffect(() => {
    if (!profile || liveSessions.length === 0) return;
    const interval = window.setInterval(() => {
      if (profile.role === 'student' && myRegistration?.status === 'confirmed') {
        autoMarkMissedSessionsForStudent(myRegistration, liveSessions, mySelfAttendance)
          .then((created) => {
            if (created.length > 0) {
              setMySelfAttendance((prev) => [
                ...created,
                ...prev.filter((r) => !created.some((c) => c.id === r.id)),
              ]);
            }
          })
          .catch(() => {});
      } else if (profile.role === 'teacher' || profile.role === 'admin') {
        autoMarkMissedSessionsForTeacher(liveSessions, allRegistrations, allSelfAttendance)
          .then((created) => {
            if (created.length > 0) {
              setAllSelfAttendance((prev) => [
                ...created,
                ...prev.filter((r) => !created.some((c) => c.id === r.id)),
              ]);
            }
          })
          .catch(() => {});
      }
    }, 20_000);
    return () => window.clearInterval(interval);
  }, [profile, liveSessions, myRegistration, mySelfAttendance, allRegistrations, allSelfAttendance]);

  const handleSelectLoginRole = (role: UserRole) => {
    setSelectedLoginRole(role);
    try {
      localStorage.setItem(ROLE_STORAGE_KEY, role);
    } catch {
      // ignore storage errors
    }
  };

  const formatAuthError = (error: unknown): string => {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
    switch (code) {
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found':
        return 'Incorrect email or password. If this is your first time, choose First-time setup to create your password.';
      case 'auth/email-already-in-use':
        return 'This email already has a password registered. Switch to Sign in, or use Forgot password.';
      case 'auth/weak-password':
        return 'Please choose a stronger password (at least 8 characters).';
      case 'auth/invalid-email':
        return 'Please enter a valid email address.';
      case 'auth/operation-not-allowed':
        return 'Email/Password sign-in is not enabled yet. Ask your Admin to enable Email/Password under Firebase Console → Authentication → Sign-in method.';
      case 'auth/too-many-requests':
        return 'Too many attempts. Please wait a moment and try again.';
      case 'auth/popup-closed-by-user':
        return 'Google sign-in popup was closed before finishing.';
      default:
        return error instanceof Error ? error.message : 'Sign-in failed. Please try again.';
    }
  };

  const handleClearAuthMessages = useCallback(() => {
    setAuthError(null);
    setAuthNotice(null);
  }, []);

  const handleSignIn = async (role: UserRole) => {
    setAuthError(null);
    setAuthNotice(null);
    handleSelectLoginRole(role);
    try {
      await setPersistence(auth, browserLocalPersistence);
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      setAuthError(formatAuthError(error));
    }
  };

  const handleEmailSignIn = async (
    role: UserRole,
    email: string,
    password: string,
    rememberMe: boolean
  ): Promise<boolean> => {
    setAuthError(null);
    setAuthNotice(null);
    handleSelectLoginRole(role);
    try {
      await setPersistence(
        auth,
        rememberMe ? browserLocalPersistence : browserSessionPersistence
      );
      await signInWithEmailAndPassword(auth, email, password);
      return true;
    } catch (error) {
      setAuthError(formatAuthError(error));
      return false;
    }
  };

  const handleEmailRegister = async (
    role: UserRole,
    email: string,
    password: string,
    rememberMe: boolean
  ): Promise<boolean> => {
    setAuthError(null);
    setAuthNotice(null);
    handleSelectLoginRole(role);
    try {
      await setPersistence(
        auth,
        rememberMe ? browserLocalPersistence : browserSessionPersistence
      );
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      try {
        await sendEmailVerification(cred.user);
        setVerifyNotice(`We sent a verification link to ${email}.`);
      } catch {
        setVerifyNotice(null);
      }
      return true;
    } catch (error) {
      setAuthError(formatAuthError(error));
      return false;
    }
  };

  const handleTeacherRegister = async (
    data: TeacherRegistrationInput,
    password: string,
    rememberMe: boolean
  ): Promise<boolean> => {
    setAuthError(null);
    setAuthNotice(null);
    handleSelectLoginRole('teacher');
    try {
      await setPersistence(
        auth,
        rememberMe ? browserLocalPersistence : browserSessionPersistence
      );
      const cred = await createUserWithEmailAndPassword(auth, data.email, password);
      const savedReg = await submitTeacherRegistration(cred.user.uid, data);
      setMyTeacherRegistration(savedReg);
      try {
        await sendEmailVerification(cred.user);
        setVerifyNotice(
          `Registered as ${data.designation === 'hod' ? 'HOD' : 'Professor'} (${data.subjectCode}). We sent a verification link to ${data.email}.`
        );
      } catch {
        setVerifyNotice(
          `Registered as ${data.designation === 'hod' ? 'HOD' : 'Professor'} (${data.subjectCode}).`
        );
      }
      return true;
    } catch (error) {
      setAuthError(formatAuthError(error));
      return false;
    }
  };

  const handleStudentRegister = async (
    data: StudentRegistrationInput,
    password: string,
    rememberMe: boolean
  ): Promise<boolean> => {
    setAuthError(null);
    setAuthNotice(null);
    handleSelectLoginRole('student');
    try {
      await setPersistence(
        auth,
        rememberMe ? browserLocalPersistence : browserSessionPersistence
      );
      const cred = await createUserWithEmailAndPassword(auth, data.email, password);
      const savedReg = await submitStudentRegistration(cred.user.uid, data);
      setMyRegistration(savedReg);
      try {
        await sendEmailVerification(cred.user);
        setVerifyNotice(
          `Registration sent to your teacher! We also emailed a verification link to ${data.email}.`
        );
      } catch {
        setVerifyNotice('Registration sent to your teacher for identity confirmation.');
      }
      return true;
    } catch (error) {
      setAuthError(formatAuthError(error));
      return false;
    }
  };

  const handleResubmitRegistration = async (
    data: StudentRegistrationInput
  ): Promise<boolean> => {
    if (!user) return false;
    try {
      const updated = await resubmitStudentRegistration(user.uid, data);
      setMyRegistration(updated);
      setAppError(null);
      return true;
    } catch (error) {
      setAppError(error instanceof Error ? error.message : 'Failed to resubmit registration.');
      return false;
    }
  };

  const handleRefreshRegistrationStatus = async () => {
    if (!user) return;
    setRefreshingStatus(true);
    try {
      const reg = await fetchMyStudentRegistration(user.uid);
      setMyRegistration(reg);
      if (reg?.status === 'confirmed' && profile) {
        await loadWorkspace(user.uid, profile);
      }
    } catch (error) {
      setAppError(error instanceof Error ? error.message : 'Could not refresh status.');
    } finally {
      setRefreshingStatus(false);
    }
  };

  const handleReviewRegistration = async (
    studentUid: string,
    decision: 'confirmed' | 'rejected',
    rejectionNote = ''
  ) => {
    if (!user || !profile || (profile.role !== 'teacher' && profile.role !== 'admin')) {
      return;
    }
    await reviewStudentRegistration(
      studentUid,
      user.uid,
      profile.displayName,
      decision,
      rejectionNote
    );
    setAllRegistrations((prev) =>
      prev.map((reg) =>
        reg.uid === studentUid
          ? {
              ...reg,
              status: decision,
              confirmedBy: user.uid,
              confirmedByName: profile.displayName,
              rejectionNote: decision === 'rejected' ? rejectionNote : '',
            }
          : reg
      )
    );
  };

  const handleCreateLiveSession = async (input: LiveSessionCreateInput) => {
    if (!user || !profile || (profile.role !== 'teacher' && profile.role !== 'admin')) {
      throw new Error('Only teachers or administrators can launch attendance sessions.');
    }
    const created = await createLiveSession(input);
    setLiveSessions((prev) => [created, ...prev]);
    setAppNotice(`Launched "${created.title}" (${created.startTime}–${created.endTime}, ${created.radiusMeters}m radius).`);
  };

  const handleCloseLiveSession = async (sessionId: string) => {
    if (!user || !profile || (profile.role !== 'teacher' && profile.role !== 'admin')) return;
    await closeLiveSession(sessionId);
    const updatedSessions = liveSessions.map((s) =>
      s.id === sessionId ? { ...s, status: 'closed' as const } : s
    );
    setLiveSessions(updatedSessions);
    const autoAbsents = await autoMarkMissedSessionsForTeacher(
      updatedSessions,
      allRegistrations,
      allSelfAttendance
    ).catch(() => [] as SelfAttendanceRecord[]);
    if (autoAbsents.length > 0) {
      setAllSelfAttendance((prev) => [
        ...autoAbsents,
        ...prev.filter((r) => !autoAbsents.some((a) => a.id === r.id)),
      ]);
      setAppNotice(
        `Session closed. ${autoAbsents.length} non-attending student${autoAbsents.length === 1 ? ' was' : 's were'} automatically marked Absent.`
      );
    } else {
      setAppNotice('Attendance session closed.');
    }
  };

  const handleDeleteLiveSession = async (sessionId: string) => {
    if (!user || !profile || (profile.role !== 'teacher' && profile.role !== 'admin')) return;
    await deleteLiveSession(sessionId);
    setLiveSessions((prev) => prev.filter((s) => s.id !== sessionId));
    setAppNotice('Attendance session deleted.');
  };

  const handleSaveSemesterConfig = async (input: SemesterConfigInput) => {
    if (!user || !profile || (profile.role !== 'teacher' && profile.role !== 'admin')) {
      throw new Error('Only teachers or administrators can set semester dates.');
    }
    const saved = await saveSemesterConfig(input);
    setSemesterConfigs((prev) => {
      const filtered = prev.filter((c) => c.id !== saved.id);
      return [...filtered, saved].sort(
        (a, b) => a.sem - b.sem || b.startDate.localeCompare(a.startDate)
      );
    });
    setAppNotice(`Saved ${saved.label} (${saved.startDate} to ${saved.endDate}).`);
  };

  const handleDeleteSemesterConfig = async (configId: string) => {
    if (!user || !profile || (profile.role !== 'teacher' && profile.role !== 'admin')) return;
    await deleteSemesterConfig(configId);
    setSemesterConfigs((prev) => prev.filter((c) => c.id !== configId));
    setAppNotice('Semester date range deleted.');
  };

  const handleSaveAttendancePolicy = async (
    minAttendancePct: number,
    alertBufferPct: number
  ) => {
    if (!user || !profile || (profile.role !== 'teacher' && profile.role !== 'admin')) {
      throw new Error('Only teachers or administrators can update attendance thresholds.');
    }
    const saved = await saveAttendancePolicy(
      user.uid,
      profile.email || user.email || '',
      minAttendancePct,
      alertBufferPct
    );
    setAttendancePolicy(saved);
    setAppNotice(
      `Minimum attendance set to ${saved.minAttendancePct}% (alerts trigger at ${saved.minAttendancePct + saved.alertBufferPct}% or below).`
    );
  };

  const handleNotificationsLogged = (logs: MonthlyNotificationLog[]) => {
    setNotificationLogs((prev) => [
      ...logs,
      ...prev.filter((item) => !logs.some((l) => l.id === item.id)),
    ]);
  };

  const handlePasswordReset = async (email: string): Promise<boolean> => {
    setAuthError(null);
    setAuthNotice(null);
    try {
      await sendPasswordResetEmail(auth, email);
      setAuthNotice(`Password reset link sent to ${email}. Check your inbox or spam folder.`);
      return true;
    } catch (error) {
      setAuthError(formatAuthError(error));
      return false;
    }
  };

  const handleRecheckVerification = async () => {
    if (!auth.currentUser) return;
    setVerifyBusy(true);
    setVerifyNotice(null);
    try {
      await reload(auth.currentUser);
      await auth.currentUser.getIdToken(true);
      if (auth.currentUser.emailVerified) {
        setEmailVerifiedFlag(true);
      } else {
        setVerifyNotice('Your email is not verified yet. Open the link in your Gmail inbox and try again.');
      }
    } catch (error) {
      setVerifyNotice(error instanceof Error ? error.message : 'Could not refresh verification status.');
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleResendVerification = async () => {
    if (!auth.currentUser) return;
    setVerifyBusy(true);
    try {
      await sendEmailVerification(auth.currentUser);
      setVerifyNotice(`Verification email resent to ${auth.currentUser.email}.`);
    } catch (error) {
      setVerifyNotice(formatAuthError(error));
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setVerifyNotice(null);
    setSection('overview');
  };

  const handleSwitchViewRole = (nextRole: UserRole) => {
    if (profile?.role !== 'admin') return;
    setActiveViewRole(nextRole);
    if (nextRole === 'student') {
      setSection('student_home');
    } else if (nextRole === 'teacher' && (section === 'users' || section === 'scan' || section === 'student_home')) {
      setSection('overview');
    } else if (nextRole === 'admin' && section === 'student_home') {
      setSection('overview');
    }
  };

  const handleSeedSample = async () => {
    if (!user || !profile || profile.role !== 'admin') return;
    setSeeding(true);
    setAppError(null);
    setAppNotice(null);
    try {
      await seedSampleClass(user.uid);
      await loadWorkspace(user.uid, profile);
    } catch (error) {
      setAppError(error instanceof Error ? error.message : 'Failed to load sample class.');
    } finally {
      setSeeding(false);
    }
  };

  const handleClearAllStudentData = async () => {
    if (!user || !profile || profile.role !== 'admin') return;
    setClearingData(true);
    setAppError(null);
    setAppNotice(null);
    try {
      await clearAllStudentData();
      setStudents([]);
      setSessions([]);
      setAllRegistrations([]);
      setAllSelfAttendance([]);
      setStudentEnrollments([]);
      setStudentRecords([]);
      setClasses((prev) => prev.map((c) => ({ ...c, studentCount: 0 })));
      setAppNotice('All student profiles, registrations, and attendance records have been cleared to zero.');
    } catch (error) {
      setAppError(error instanceof Error ? error.message : 'Failed to clear student data.');
    } finally {
      setClearingData(false);
    }
  };

  const handleCreateClass = async (payload: {
    name: string;
    code: string;
    room: string;
    schedule: string;
    teacherEmail?: string;
  }) => {
    if (!user || profile?.role !== 'admin') return;
    const created = await createClass(user.uid, payload);
    setClasses((prev) =>
      [...prev, created].sort((a, b) => a.code.localeCompare(b.code))
    );
  };

  const handleUpdateClassTeacher = async (classId: string, teacherEmail: string) => {
    if (profile?.role !== 'admin') return;
    const normalized = await updateClassTeacher(classId, teacherEmail);
    setClasses((prev) =>
      prev.map((c) => (c.id === classId ? { ...c, teacherEmail: normalized } : c))
    );
    setStudents((prev) =>
      prev.map((s) => (s.classId === classId ? { ...s, teacherEmail: normalized } : s))
    );
    setAppNotice(
      normalized
        ? `Assigned class and its enrolled students to ${normalized}.`
        : 'Cleared teacher assignment on this class.'
    );
  };

  const handleDeleteClass = async (classId: string) => {
    if (profile?.role !== 'admin') return;
    await deleteClass(classId);
    setClasses((prev) => prev.filter((c) => c.id !== classId));
    setStudents((prev) => prev.filter((s) => s.classId !== classId));
  };

  const handleCreateStudent = async (payload: {
    classId: string;
    name: string;
    rollNumber: string;
    department: string;
    studentEmail?: string;
    facePhotoDataUrl: string;
  }) => {
    if (!user || profile?.role !== 'admin') return;
    const parentClass = classes.find((c) => c.id === payload.classId);
    const created = await createStudent(user.uid, {
      ...payload,
      teacherEmail: parentClass?.teacherEmail,
    });
    setStudents((prev) =>
      [...prev, created].sort((a, b) => a.rollNumber.localeCompare(b.rollNumber))
    );
    setClasses((prev) =>
      prev.map((c) =>
        c.id === payload.classId ? { ...c, studentCount: c.studentCount + 1 } : c
      )
    );
  };

  const handleUpdateStudent = async (
    studentId: string,
    payload: {
      name: string;
      rollNumber: string;
      department: string;
      studentEmail?: string;
      facePhotoDataUrl: string;
    }
  ) => {
    if (profile?.role !== 'admin') return;
    await updateStudent(studentId, payload);
    const normalizedEmail = payload.studentEmail ? normalizeEmail(payload.studentEmail) : undefined;
    setStudents((prev) =>
      prev
        .map((s) =>
          s.id === studentId
            ? {
                ...s,
                name: payload.name.trim(),
                rollNumber: payload.rollNumber.trim(),
                department: payload.department.trim(),
                studentEmail: normalizedEmail,
                facePhotoDataUrl: payload.facePhotoDataUrl,
                faceEnrolled: payload.facePhotoDataUrl.startsWith('data:image/'),
              }
            : s
        )
        .sort((a, b) => a.rollNumber.localeCompare(b.rollNumber))
    );
  };

  const handleDeleteStudent = async (student: Student) => {
    if (profile?.role !== 'admin') return;
    await deleteStudent(student);
    setStudents((prev) => prev.filter((s) => s.id !== student.id));
    setClasses((prev) =>
      prev.map((c) =>
        c.id === student.classId
          ? { ...c, studentCount: Math.max(0, c.studentCount - 1) }
          : c
      )
    );
  };

  const handleSaveSession = async (
    targetClass: ClassRoom,
    date: string,
    method: SessionMethod,
    records: SaveRecordInput[],
    finalize: boolean
  ) => {
    if (!user || profile?.role !== 'admin') {
      throw new Error('Only Administrators can save attendance sessions.');
    }
    const created = await saveAttendanceSession(
      user.uid,
      targetClass,
      date,
      method,
      records,
      finalize
    );
    setSessions((prev) =>
      [created, ...prev].sort((a, b) => b.date.localeCompare(a.date))
    );
    return created;
  };

  const handleLoadRecords = async (sessionId: string) => {
    if (!user || !profile) return [];
    return fetchSessionRecords(user.uid, profile.role, sessionId, profile.email);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-slate-500" />
      </div>
    );
  }

  if (!user) {
    return (
      <SignInScreen
        selectedRole={selectedLoginRole}
        onSelectRole={handleSelectLoginRole}
        onSignIn={handleSignIn}
        onEmailSignIn={handleEmailSignIn}
        onEmailRegister={handleEmailRegister}
        onTeacherRegister={handleTeacherRegister}
        onStudentRegister={handleStudentRegister}
        onPasswordReset={handlePasswordReset}
        error={authError}
        notice={authNotice}
        onClearMessages={handleClearAuthMessages}
      />
    );
  }

  if (!emailVerifiedFlag) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 space-y-5">
          <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-800 flex items-center justify-center">
            <MailCheck className="w-5 h-5" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-semibold font-display text-slate-900">
              Verify your email
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Before opening your portal, click the verification link sent to{' '}
              <span className="font-mono text-slate-900">{user.email}</span>. Your personal password is saved securely for next time.
            </p>
          </div>
          {verifyNotice && (
            <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 leading-relaxed">
              {verifyNotice}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={verifyBusy}
              onClick={handleRecheckVerification}
              className="h-9 px-4 rounded-md bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60"
            >
              {verifyBusy ? 'Checking...' : "I've verified — continue"}
            </button>
            <button
              type="button"
              disabled={verifyBusy}
              onClick={handleResendVerification}
              className="h-9 px-3.5 rounded-md bg-white border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 disabled:opacity-60"
            >
              Resend link
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="h-9 px-3 rounded-md text-slate-600 text-sm font-medium hover:bg-slate-100 flex items-center gap-1.5"
            >
              <LogOut className="w-4 h-4" />
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (pendingApproval) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 space-y-5">
          <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-800 flex items-center justify-center">
            <ScanFace className="w-5 h-5" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-semibold font-display text-slate-900">
              Role assignment required
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              You signed in as <span className="font-mono text-slate-900">{user.email}</span>, which does not currently have an active Admin, Teacher, or Student role. Sign in with the Administrator account (<span className="font-mono text-slate-900">shreekhadaki@gmail.com</span>) or ask your Administrator to assign this email inside <strong>Users &amp; Roles</strong>.
            </p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="h-9 px-4 rounded-md bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 flex items-center gap-2"
          >
            <LogOut className="w-4 h-4" />
            Sign out &amp; switch account
          </button>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        Verifying account permissions...
      </div>
    );
  }

  const canEdit = profile.role === 'admin' && activeViewRole === 'admin';

  const headerTitle =
    section === 'overview'
      ? activeViewRole === 'teacher'
        ? 'Teacher Dashboard'
        : 'Admin Dashboard'
      : section === 'student_home'
        ? 'Student Dashboard'
        : section === 'scan'
          ? 'Face Scan Attendance'
          : section === 'classes'
            ? 'Classes'
            : section === 'students'
              ? 'Students'
              : section === 'users'
                ? 'Users & Roles'
                : 'Attendance Reports';

  return (
    <APIProvider apiKey={import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''}>
    <div className="min-h-screen h-screen flex flex-col bg-gradient-to-br from-slate-50 via-blue-50/45 to-emerald-50/35 text-slate-900 overflow-hidden">
      {mapsQuotaExceeded && (
        <div
          role="alert"
          className="sticky top-0 z-50 bg-amber-100 border-b border-amber-300 px-4 py-2 text-xs text-amber-950 flex flex-wrap items-center justify-center gap-2 shrink-0"
        >
          <span>
            Google Maps demo key quota reached or unavailable. Maps may be temporarily disabled.
          </span>
          <a
            href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline hover:text-amber-800"
          >
            Learn how to resolve
          </a>
        </div>
      )}
      <div className="flex flex-1 min-h-0 overflow-hidden">
      <Sidebar
        active={section}
        onSelect={setSection}
        user={user}
        actualRole={profile.role}
        activeViewRole={activeViewRole}
        onSwitchViewRole={handleSwitchViewRole}
        onSignOut={handleSignOut}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <header className="h-16 px-4 sm:px-6 bg-white/85 backdrop-blur-sm border-b border-slate-200/80 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden w-9 h-9 rounded-md flex items-center justify-center text-slate-600 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-lg font-semibold tracking-tight font-display text-slate-900 truncate whitespace-nowrap">
              {headerTitle}
            </h1>
          </div>

          {canEdit && section !== 'scan' && (
            <button
              type="button"
              onClick={() => setSection('scan')}
              className="h-9 px-4 rounded-lg bg-gradient-to-r from-indigo-600 to-blue-600 text-white text-xs font-medium hover:from-indigo-500 hover:to-blue-500 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 shadow-xs"
            >
              <ScanFace className="w-3.5 h-3.5" />
              <span>Start Face Scan</span>
            </button>
          )}
        </header>

        {appNotice && (
          <div className="px-6 py-2.5 bg-emerald-50 border-b border-emerald-200 text-xs text-emerald-800 flex items-center justify-between gap-4 shrink-0">
            <span className="truncate">{appNotice}</span>
            <button
              type="button"
              onClick={() => setAppNotice(null)}
              className="font-medium underline-offset-2 hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {appError && (
          <div className="px-6 py-2.5 bg-rose-50 border-b border-rose-200 text-xs text-rose-700 flex items-center justify-between gap-4 shrink-0">
            <span className="truncate">{appError}</span>
            <button
              type="button"
              onClick={() => setAppError(null)}
              className="font-medium underline-offset-2 hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        <main className="flex-1 overflow-y-auto thin-scroll">
          {loadingData ? (
            <div className="h-full flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading workspace...
            </div>
          ) : activeViewRole === 'student' || section === 'student_home' ? (
            profile.role === 'student' && myRegistration && myRegistration.status === 'pending' ? (
              <div className="max-w-lg mx-auto px-6 py-12">
                <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-5">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                      <Clock3 className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-lg font-semibold font-display text-slate-900">
                        Waiting for teacher confirmation
                      </h2>
                      <p className="text-xs text-slate-500">
                        Your registration and face photo have been sent to your teacher.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <img
                      src={myRegistration.facePhotoDataUrl}
                      alt={myRegistration.fullName}
                      className="w-16 h-16 rounded-xl object-cover border border-slate-200 shrink-0"
                    />
                    <div className="min-w-0 space-y-0.5 text-xs">
                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {myRegistration.fullName}
                      </div>
                      <div className="font-mono text-slate-600">{myRegistration.usn}</div>
                      <div className="text-slate-600">
                        Year {myRegistration.year} · Sem {myRegistration.sem} · {myRegistration.phone}
                      </div>
                      <div className="text-slate-500 truncate">{myRegistration.email}</div>
                      {myRegistration.teacherEmail && (
                        <div className="text-teal-700 truncate">
                          Teacher: <span className="font-mono">{myRegistration.teacherEmail}</span>
                        </div>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Once your teacher confirms your identity in the Teacher Portal, you will be able to mark your daily attendance with face verification.
                  </p>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      disabled={refreshingStatus}
                      onClick={handleRefreshRegistrationStatus}
                      className="h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-60 flex items-center gap-1.5"
                    >
                      <RefreshCw className={refreshingStatus ? 'w-3.5 h-3.5 animate-spin' : 'w-3.5 h-3.5'} />
                      {refreshingStatus ? 'Checking...' : 'Check status'}
                    </button>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Sign out
                    </button>
                  </div>
                </div>
              </div>
            ) : profile.role === 'student' && myRegistration && myRegistration.status === 'rejected' ? (
              <div className="max-w-lg mx-auto px-6 py-8">
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-lg font-semibold font-display text-slate-900">
                      Update your registration
                    </h2>
                    <p className="text-xs text-slate-500">
                      Your teacher asked for a clearer registration. Update your details or retake your face photo below.
                    </p>
                  </div>
                  <StudentRegistrationForm
                    mode="resubmit"
                    initialEmail={myRegistration.email}
                    initialValues={{
                      fullName: myRegistration.fullName,
                      usn: myRegistration.usn,
                      year: myRegistration.year,
                      sem: myRegistration.sem,
                      phone: myRegistration.phone,
                      email: myRegistration.email,
                      teacherEmail: myRegistration.teacherEmail || '',
                    }}
                    rejectionNote={myRegistration.rejectionNote}
                    rememberMe={true}
                    onSubmitRegistration={(data) => handleResubmitRegistration(data)}
                    error={appError}
                  />
                </div>
              </div>
            ) : (
              <StudentPortalView
                enrollments={studentEnrollments}
                records={studentRecords}
                classes={classes}
                registration={profile.role === 'student' ? myRegistration : null}
                liveSessions={profile.role === 'student' ? liveSessions : []}
                selfAttendance={profile.role === 'student' ? mySelfAttendance : []}
                semesterConfigs={profile.role === 'student' ? semesterConfigs : []}
                notificationLogs={profile.role === 'student' ? notificationLogs : []}
                attendancePolicy={profile.role === 'student' ? attendancePolicy : null}
                onSelfAttendanceMarked={(rec) =>
                  setMySelfAttendance((prev) => [rec, ...prev.filter((r) => r.id !== rec.id)])
                }
                isAdminPreview={profile.role === 'admin'}
                allStudents={students}
                studentEmail={profile.email || user.email || undefined}
              />
            )
          ) : section === 'users' && canEdit ? (
            <UsersRolesView adminUid={user.uid} />
          ) : section === 'overview' ? (
            activeViewRole === 'teacher' ? (
              <TeacherDashboard
                classes={classes}
                students={students}
                sessions={sessions}
                liveSessions={liveSessions}
                registrations={allRegistrations}
                selfAttendance={allSelfAttendance}
                semesterConfigs={semesterConfigs}
                notificationLogs={notificationLogs}
                attendancePolicy={attendancePolicy}
                teacherUid={user.uid}
                teacherName={myTeacherRegistration?.fullName || profile.displayName}
                teacherEmail={profile.email || user.email || undefined}
                teacherProfile={myTeacherRegistration}
                isAdminPreview={profile.role === 'admin'}
                onCreateLiveSession={handleCreateLiveSession}
                onCloseLiveSession={handleCloseLiveSession}
                onDeleteLiveSession={handleDeleteLiveSession}
                onSaveSemesterConfig={handleSaveSemesterConfig}
                onDeleteSemesterConfig={handleDeleteSemesterConfig}
                onSaveAttendancePolicy={handleSaveAttendancePolicy}
                onNotificationsLogged={handleNotificationsLogged}
                onReviewRegistration={handleReviewRegistration}
                onNavigate={setSection}
              />
            ) : (
              <AdminDashboard
                classes={classes}
                students={students}
                sessions={sessions}
                registrationCount={allRegistrations.length}
                selfAttendanceCount={allSelfAttendance.length}
                seeding={seeding}
                clearingData={clearingData}
                onSeedSample={handleSeedSample}
                onClearAllStudentData={handleClearAllStudentData}
                onNavigate={setSection}
              />
            )
          ) : section === 'scan' && canEdit ? (
            <FaceScanView
              classes={classes}
              students={students}
              initialClassId={scanClassId}
              onSaveSession={handleSaveSession}
              onGoToStudents={() => setSection('students')}
              onSessionSaved={() => setSection('reports')}
            />
          ) : section === 'classes' ? (
            <ClassesView
              classes={classes}
              canEdit={canEdit}
              onCreateClass={handleCreateClass}
              onUpdateClassTeacher={handleUpdateClassTeacher}
              onDeleteClass={handleDeleteClass}
              onStartScanForClass={(cid) => {
                setScanClassId(cid);
                setSection('scan');
              }}
            />
          ) : section === 'students' ? (
            <StudentsView
              classes={classes}
              students={students}
              canEdit={canEdit}
              onCreateStudent={handleCreateStudent}
              onUpdateStudent={handleUpdateStudent}
              onDeleteStudent={handleDeleteStudent}
            />
          ) : (
            <ReportsView
              classes={classes}
              sessions={sessions}
              onLoadRecords={handleLoadRecords}
            />
          )}
        </main>
      </div>
      </div>
    </div>
    </APIProvider>
  );
}
