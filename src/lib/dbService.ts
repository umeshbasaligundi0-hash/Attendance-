import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { OperationType, db, handleFirestoreError } from './firebase';
import type {
  AttendancePolicy,
  AttendanceRecord,
  AttendanceSession,
  AttendanceStatus,
  ClassRoom,
  ConfidenceLevel,
  LiveAttendanceSession,
  MonthlyNotificationLog,
  RoleInvite,
  SelfAttendanceRecord,
  SemesterConfig,
  SessionMethod,
  Student,
  StudentRegistration,
  TeacherDesignation,
  TeacherRegistration,
  UserProfile,
  UserRole,
  VerificationType,
} from '../types/attendance';
import { BLUEPRINT_LIMITS, SAMPLE_STUDENT_PORTRAITS } from '../types/attendance';
import { compressUrlToThumbnail, todayIsoDate } from './imageUtils';
import { getLiveSessionPhase, toMillis } from './geoUtils';

export const BOOTSTRAP_ADMIN_EMAIL = 'shreekhadaki@gmail.com';

function safeDocId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function clampText(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase().slice(0, 128);
}

function isValidRole(value: unknown): value is UserRole {
  return value === 'admin' || value === 'teacher' || value === 'student';
}

export async function resolveUserProfile(user: User): Promise<{
  profile: UserProfile | null;
  pendingApproval: boolean;
}> {
  const emailLower = user.email ? normalizeEmail(user.email) : '';
  const profileRef = doc(db, 'users', user.uid);

  try {
    const existingSnap = await getDoc(profileRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as Partial<UserProfile>;
      const nextName = clampText(
        user.displayName || existingData.displayName || emailLower.split('@')[0] || 'User',
        120
      );

      if (user.emailVerified && emailLower === BOOTSTRAP_ADMIN_EMAIL) {
        return {
          profile: {
            uid: user.uid,
            displayName: nextName,
            email: emailLower,
            photoUrl: user.photoURL ?? existingData.photoUrl,
            role: 'admin',
            linkedRollNumber: existingData.linkedRollNumber,
          },
          pendingApproval: false,
        };
      }

      if (!isValidRole(existingData.role)) {
        return { profile: null, pendingApproval: true };
      }

      return {
        profile: {
          uid: user.uid,
          displayName: nextName,
          email: existingData.email || emailLower || undefined,
          photoUrl: user.photoURL ?? existingData.photoUrl,
          role: existingData.role,
          linkedRollNumber: existingData.linkedRollNumber,
        },
        pendingApproval: false,
      };
    }

    // No profile exists yet — determine trusted role from bootstrapped admin or roleInvites.
    let resolvedRole: UserRole | null = null;
    let linkedRollNumber = '';

    if (user.emailVerified && emailLower === BOOTSTRAP_ADMIN_EMAIL) {
      resolvedRole = 'admin';
    } else if (user.emailVerified && emailLower) {
      const inviteSnap = await getDoc(doc(db, 'roleInvites', emailLower));
      if (inviteSnap.exists()) {
        const invite = inviteSnap.data() as RoleInvite;
        if (invite.role === 'admin' || invite.role === 'teacher' || invite.role === 'student') {
          resolvedRole = invite.role;
          linkedRollNumber = invite.linkedRollNumber || '';
        }
      }
      if (!resolvedRole) {
        const teacherRegSnap = await getDoc(doc(db, 'teacherRegistrations', user.uid));
        if (teacherRegSnap.exists()) {
          resolvedRole = 'teacher';
        }
      }
      if (!resolvedRole) {
        const regSnap = await getDoc(doc(db, 'studentRegistrations', user.uid));
        if (regSnap.exists()) {
          const reg = regSnap.data() as StudentRegistration;
          resolvedRole = 'student';
          linkedRollNumber = reg.usn || '';
        }
      }
    }

    if (!resolvedRole) {
      return { profile: null, pendingApproval: true };
    }

    let teacherDisplayName = '';
    if (resolvedRole === 'teacher') {
      try {
        const teacherRegSnap = await getDoc(doc(db, 'teacherRegistrations', user.uid));
        if (teacherRegSnap.exists()) {
          teacherDisplayName = (teacherRegSnap.data() as TeacherRegistration).fullName || '';
        }
      } catch {
        teacherDisplayName = '';
      }
    }

    const displayName = clampText(
      user.displayName || teacherDisplayName || emailLower.split('@')[0] || 'Educator',
      120
    );

    const newProfile = {
      uid: user.uid,
      displayName,
      ...(emailLower ? { email: emailLower } : {}),
      ...(user.photoURL ? { photoUrl: user.photoURL.slice(0, 500) } : {}),
      role: resolvedRole,
      ...(linkedRollNumber ? { linkedRollNumber: clampText(linkedRollNumber, 32) } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(profileRef, newProfile);

    return {
      profile: {
        uid: user.uid,
        displayName,
        email: emailLower,
        photoUrl: user.photoURL ?? undefined,
        role: resolvedRole,
        linkedRollNumber,
      },
      pendingApproval: false,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
  }
}

export async function fetchAllUsers(): Promise<UserProfile[]> {
  const path = 'users';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ uid: d.id, ...(d.data() as Omit<UserProfile, 'uid'>) }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateUserRoleByAdmin(
  uid: string,
  payload: { displayName: string; role: UserRole; linkedRollNumber: string }
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: clampText(payload.displayName || 'User', 120),
      role: payload.role,
      linkedRollNumber: clampText(payload.linkedRollNumber, 32),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchRoleInvites(): Promise<RoleInvite[]> {
  const path = 'roleInvites';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<RoleInvite, 'id'>) }))
      .sort((a, b) => a.email.localeCompare(b.email));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveRoleInvite(
  adminUid: string,
  payload: {
    email: string;
    displayName: string;
    role: UserRole;
    linkedRollNumber: string;
  }
): Promise<RoleInvite> {
  const emailId = normalizeEmail(payload.email);
  const path = `roleInvites/${emailId}`;
  const ref = doc(db, 'roleInvites', emailId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        displayName: clampText(payload.displayName, 120),
        role: payload.role,
        linkedRollNumber: clampText(payload.linkedRollNumber, 32),
        updatedAt: serverTimestamp(),
      });
      return {
        id: emailId,
        email: emailId,
        displayName: clampText(payload.displayName, 120),
        role: payload.role,
        linkedRollNumber: clampText(payload.linkedRollNumber, 32),
        invitedBy: (existing.data() as RoleInvite).invitedBy,
      };
    }

    await setDoc(ref, {
      email: emailId,
      displayName: clampText(payload.displayName, 120),
      role: payload.role,
      linkedRollNumber: clampText(payload.linkedRollNumber, 32),
      invitedBy: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return {
      id: emailId,
      email: emailId,
      displayName: clampText(payload.displayName, 120),
      role: payload.role,
      linkedRollNumber: clampText(payload.linkedRollNumber, 32),
      invitedBy: adminUid,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteRoleInvite(emailId: string): Promise<void> {
  const path = `roleInvites/${emailId}`;
  try {
    await deleteDoc(doc(db, 'roleInvites', emailId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchClasses(
  _uid: string,
  role: UserRole,
  userEmail?: string
): Promise<ClassRoom[]> {
  const path = 'classes';
  try {
    let q;
    if (role === 'teacher') {
      const emailLower = userEmail ? normalizeEmail(userEmail) : '';
      if (!emailLower) return [];
      q = query(collection(db, path), where('teacherEmail', '==', emailLower), limit(100));
    } else {
      q = query(collection(db, path), limit(100));
    }
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ClassRoom, 'id'>) }))
      .sort((a, b) => a.code.localeCompare(b.code));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createClass(
  uid: string,
  payload: { name: string; code: string; room: string; schedule: string; teacherEmail?: string }
): Promise<ClassRoom> {
  const id = safeDocId('cls');
  const path = `classes/${id}`;
  const teacherEmail = payload.teacherEmail ? normalizeEmail(payload.teacherEmail) : '';
  const data = {
    ownerId: uid,
    ...(teacherEmail ? { teacherEmail } : {}),
    name: clampText(payload.name, BLUEPRINT_LIMITS.classNameMax),
    code: clampText(payload.code, BLUEPRINT_LIMITS.classCodeMax),
    room: clampText(payload.room, BLUEPRINT_LIMITS.roomMax),
    schedule: clampText(payload.schedule, BLUEPRINT_LIMITS.scheduleMax),
    studentCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'classes', id), data);
    return {
      id,
      ownerId: uid,
      ...(teacherEmail ? { teacherEmail } : {}),
      name: data.name,
      code: data.code,
      room: data.room,
      schedule: data.schedule,
      studentCount: 0,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateClassTeacher(
  classId: string,
  teacherEmail: string
): Promise<string> {
  const normalized = normalizeEmail(teacherEmail);
  const path = `classes/${classId}`;
  try {
    const stuSnap = await getDocs(
      query(collection(db, 'students'), where('classId', '==', classId), limit(500))
    );
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [
      (b) =>
        b.update(doc(db, 'classes', classId), {
          teacherEmail: normalized,
          updatedAt: serverTimestamp(),
        }),
    ];
    for (const sDoc of stuSnap.docs) {
      ops.push((b) =>
        b.update(sDoc.ref, {
          teacherEmail: normalized,
          updatedAt: serverTimestamp(),
        })
      );
    }
    const CHUNK_SIZE = 400;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const applyOp of ops.slice(i, i + CHUNK_SIZE)) {
        applyOp(batch);
      }
      await batch.commit();
    }
    return normalized;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteClass(classId: string): Promise<void> {
  const path = `classes/${classId}`;
  try {
    await deleteDoc(doc(db, 'classes', classId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchStudents(
  _uid: string,
  role: UserRole,
  userEmail?: string
): Promise<Student[]> {
  const path = 'students';
  try {
    let q;
    if (role === 'teacher') {
      const emailLower = userEmail ? normalizeEmail(userEmail) : '';
      if (!emailLower) return [];
      q = query(collection(db, path), where('teacherEmail', '==', emailLower), limit(250));
    } else {
      q = query(collection(db, path), limit(250));
    }
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Student, 'id'>) }))
      .sort((a, b) => a.rollNumber.localeCompare(b.rollNumber));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createStudent(
  uid: string,
  payload: {
    classId: string;
    teacherEmail?: string;
    name: string;
    rollNumber: string;
    department: string;
    studentEmail?: string;
    facePhotoDataUrl: string;
  }
): Promise<Student> {
  const id = safeDocId('stu');
  const photo = payload.facePhotoDataUrl.slice(0, BLUEPRINT_LIMITS.faceDataUrlMax);
  const faceEnrolled = photo.startsWith('data:image/');
  const emailNorm = payload.studentEmail ? normalizeEmail(payload.studentEmail) : '';
  const teacherEmailNorm = payload.teacherEmail ? normalizeEmail(payload.teacherEmail) : '';
  const path = `students/${id}`;
  const data = {
    ownerId: uid,
    ...(teacherEmailNorm ? { teacherEmail: teacherEmailNorm } : {}),
    classId: payload.classId,
    name: clampText(payload.name, BLUEPRINT_LIMITS.studentNameMax),
    rollNumber: clampText(payload.rollNumber, BLUEPRINT_LIMITS.rollNumberMax),
    department: clampText(payload.department, BLUEPRINT_LIMITS.departmentMax),
    ...(emailNorm ? { studentEmail: emailNorm } : {}),
    facePhotoDataUrl: photo,
    faceEnrolled,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'students', id), data);
    batch.update(doc(db, 'classes', payload.classId), {
      studentCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return {
      id,
      ownerId: uid,
      ...(teacherEmailNorm ? { teacherEmail: teacherEmailNorm } : {}),
      classId: data.classId,
      name: data.name,
      rollNumber: data.rollNumber,
      department: data.department,
      studentEmail: emailNorm || undefined,
      facePhotoDataUrl: photo,
      faceEnrolled,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStudent(
  studentId: string,
  payload: {
    name: string;
    rollNumber: string;
    department: string;
    studentEmail?: string;
    facePhotoDataUrl: string;
  }
): Promise<void> {
  const path = `students/${studentId}`;
  const photo = payload.facePhotoDataUrl.slice(0, BLUEPRINT_LIMITS.faceDataUrlMax);
  const emailNorm = payload.studentEmail ? normalizeEmail(payload.studentEmail) : '';
  try {
    await updateDoc(doc(db, 'students', studentId), {
      name: clampText(payload.name, BLUEPRINT_LIMITS.studentNameMax),
      rollNumber: clampText(payload.rollNumber, BLUEPRINT_LIMITS.rollNumberMax),
      department: clampText(payload.department, BLUEPRINT_LIMITS.departmentMax),
      studentEmail: emailNorm,
      facePhotoDataUrl: photo,
      faceEnrolled: photo.startsWith('data:image/'),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStudent(student: Student): Promise<void> {
  const path = `students/${student.id}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'students', student.id));
    batch.update(doc(db, 'classes', student.classId), {
      studentCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchSessions(
  _uid: string,
  role: UserRole,
  userEmail?: string
): Promise<AttendanceSession[]> {
  const path = 'sessions';
  try {
    let q;
    if (role === 'teacher') {
      const emailLower = userEmail ? normalizeEmail(userEmail) : '';
      if (!emailLower) return [];
      q = query(collection(db, path), where('teacherEmail', '==', emailLower), limit(150));
    } else {
      q = query(collection(db, path), limit(150));
    }
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceSession, 'id'>) }))
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchSessionRecords(
  _uid: string,
  role: UserRole,
  sessionId: string,
  userEmail?: string
): Promise<AttendanceRecord[]> {
  const path = `sessions/${sessionId}/records`;
  try {
    let q;
    if (role === 'teacher') {
      const emailLower = userEmail ? normalizeEmail(userEmail) : '';
      if (!emailLower) return [];
      q = query(
        collection(db, 'sessions', sessionId, 'records'),
        where('teacherEmail', '==', emailLower),
        limit(200)
      );
    } else {
      q = query(collection(db, 'sessions', sessionId, 'records'), limit(200));
    }
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }))
      .sort((a, b) => a.rollNumber.localeCompare(b.rollNumber));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchStudentPortalData(studentEmail: string): Promise<{
  enrollments: Student[];
  records: AttendanceRecord[];
}> {
  const emailLower = normalizeEmail(studentEmail);
  if (!emailLower) return { enrollments: [], records: [] };

  let enrollments: Student[] = [];
  let records: AttendanceRecord[] = [];

  try {
    const eq = query(
      collection(db, 'students'),
      where('studentEmail', '==', emailLower),
      limit(20)
    );
    const esnap = await getDocs(eq);
    enrollments = esnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<Student, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'students');
  }

  try {
    const rq = query(
      collectionGroup(db, 'records'),
      where('studentEmail', '==', emailLower),
      limit(100)
    );
    const rsnap = await getDocs(rq);
    records = rsnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }))
      .sort((a, b) => (b.sessionDate || '').localeCompare(a.sessionDate || ''));
  } catch (error) {
    // Gracefully surface empty records if collectionGroup index is still warming up.
    console.warn('Could not load student attendance records:', error);
    records = [];
  }

  return { enrollments, records };
}

export interface SaveRecordInput {
  student: Student;
  status: AttendanceStatus;
  verification: VerificationType;
  confidence: ConfidenceLevel;
}

export async function saveAttendanceSession(
  uid: string,
  targetClass: ClassRoom,
  date: string,
  method: SessionMethod,
  records: SaveRecordInput[],
  finalize: boolean
): Promise<AttendanceSession> {
  const sessionId = safeDocId('ses');
  const sessionPath = `sessions/${sessionId}`;
  const teacherEmail = targetClass.teacherEmail ? normalizeEmail(targetClass.teacherEmail) : '';

  const presentCount = records.filter((r) => r.status === 'present').length;
  const lateCount = records.filter((r) => r.status === 'late').length;
  const absentCount = records.filter((r) => r.status === 'absent').length;
  const totalCount = records.length;

  try {
    await setDoc(doc(db, 'sessions', sessionId), {
      ownerId: uid,
      ...(teacherEmail ? { teacherEmail } : {}),
      classId: targetClass.id,
      className: clampText(targetClass.name, BLUEPRINT_LIMITS.classNameMax),
      date,
      method,
      status: 'open',
      presentCount,
      lateCount,
      absentCount,
      totalCount,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const batch = writeBatch(db);
    for (const entry of records) {
      const recRef = doc(db, 'sessions', sessionId, 'records', entry.student.id);
      batch.set(recRef, {
        ownerId: uid,
        ...(teacherEmail ? { teacherEmail } : {}),
        sessionId,
        classId: targetClass.id,
        className: clampText(targetClass.name, BLUEPRINT_LIMITS.classNameMax),
        sessionDate: date,
        studentId: entry.student.id,
        studentName: clampText(entry.student.name, BLUEPRINT_LIMITS.studentNameMax),
        rollNumber: clampText(entry.student.rollNumber, BLUEPRINT_LIMITS.rollNumberMax),
        ...(entry.student.studentEmail
          ? { studentEmail: normalizeEmail(entry.student.studentEmail) }
          : {}),
        status: entry.status,
        verification: entry.verification,
        confidence: entry.confidence,
        markedAt: serverTimestamp(),
      });
    }
    await batch.commit();

    if (finalize) {
      await updateDoc(doc(db, 'sessions', sessionId), {
        status: 'completed',
        method,
        presentCount,
        lateCount,
        absentCount,
        totalCount,
        updatedAt: serverTimestamp(),
      });
    }

    return {
      id: sessionId,
      ownerId: uid,
      ...(teacherEmail ? { teacherEmail } : {}),
      classId: targetClass.id,
      className: targetClass.name,
      date,
      method,
      status: finalize ? 'completed' : 'open',
      presentCount,
      lateCount,
      absentCount,
      totalCount,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, sessionPath);
  }
}

export async function seedSampleClass(uid: string): Promise<void> {
  const cls = await createClass(uid, {
    name: 'Computer Science 201',
    code: 'CS-201',
    room: 'Hall B · 204',
    schedule: 'Mon / Wed / Fri · 09:30',
  });

  const sampleDefs = [
    {
      name: 'Aarav Patel',
      rollNumber: 'CS201-01',
      department: 'Computer Science',
      studentEmail: 'aarav.patel@example.edu',
      portrait: SAMPLE_STUDENT_PORTRAITS.aarav,
    },
    {
      name: 'Maya Lin',
      rollNumber: 'CS201-02',
      department: 'Computer Science',
      studentEmail: 'maya.lin@example.edu',
      portrait: SAMPLE_STUDENT_PORTRAITS.maya,
    },
    {
      name: 'Lucas Morales',
      rollNumber: 'CS201-03',
      department: 'Software Engineering',
      studentEmail: 'lucas.morales@example.edu',
      portrait: SAMPLE_STUDENT_PORTRAITS.lucas,
    },
    {
      name: 'Amara Okafor',
      rollNumber: 'CS201-04',
      department: 'Data Science',
      studentEmail: 'amara.okafor@example.edu',
      portrait: SAMPLE_STUDENT_PORTRAITS.amara,
    },
  ];

  const createdStudents: Student[] = [];
  for (const s of sampleDefs) {
    let thumb = '';
    try {
      thumb = await compressUrlToThumbnail(s.portrait);
    } catch {
      thumb = '';
    }
    const created = await createStudent(uid, {
      classId: cls.id,
      name: s.name,
      rollNumber: s.rollNumber,
      department: s.department,
      studentEmail: s.studentEmail,
      facePhotoDataUrl: thumb,
    });
    createdStudents.push(created);
  }

  const today = new Date();
  const daysAgo = (n: number) => {
    const dt = new Date(today.getTime() - n * 86400000);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  };

  await saveAttendanceSession(
    uid,
    cls,
    daysAgo(4) || todayIsoDate(),
    'face_scan',
    createdStudents.map((st, idx) => ({
      student: st,
      status: idx === 2 ? 'late' : 'present',
      verification: 'face_auto',
      confidence: 'high',
    })),
    true
  );

  await saveAttendanceSession(
    uid,
    cls,
    daysAgo(2) || todayIsoDate(),
    'mixed',
    createdStudents.map((st, idx) => ({
      student: st,
      status: idx === 3 ? 'absent' : 'present',
      verification: idx === 3 ? 'manual' : 'face_auto',
      confidence: idx === 3 ? 'none' : 'high',
    })),
    true
  );
}

export interface TeacherRegistrationInput {
  fullName: string;
  subject: string;
  subjectCode: string;
  designation: TeacherDesignation;
  email: string;
}

export async function submitTeacherRegistration(
  uid: string,
  input: TeacherRegistrationInput
): Promise<TeacherRegistration> {
  const path = `teacherRegistrations/${uid}`;
  const cleanEmail = normalizeEmail(input.email);
  const cleanName = clampText(input.fullName, BLUEPRINT_LIMITS.studentNameMax);
  const cleanSubject = clampText(input.subject, 100);
  const cleanSubjectCode = clampText(input.subjectCode.toUpperCase(), 24);
  const designation: TeacherDesignation = input.designation === 'hod' ? 'hod' : 'professor';

  try {
    await setDoc(doc(db, 'teacherRegistrations', uid), {
      uid,
      fullName: cleanName,
      subject: cleanSubject,
      subjectCode: cleanSubjectCode,
      designation,
      email: cleanEmail,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      uid,
      fullName: cleanName,
      subject: cleanSubject,
      subjectCode: cleanSubjectCode,
      designation,
      email: cleanEmail,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchMyTeacherRegistration(
  uid: string
): Promise<TeacherRegistration | null> {
  const path = `teacherRegistrations/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'teacherRegistrations', uid));
    if (!snap.exists()) return null;
    return snap.data() as TeacherRegistration;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchAllTeacherRegistrations(): Promise<TeacherRegistration[]> {
  const path = 'teacherRegistrations';
  try {
    const snap = await getDocs(query(collection(db, path), limit(200)));
    return snap.docs
      .map((d) => d.data() as TeacherRegistration)
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface StudentRegistrationInput {
  fullName: string;
  usn: string;
  year: 1 | 2 | 3 | 4;
  sem: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  phone: string;
  email: string;
  teacherEmail: string;
  facePhotoDataUrl: string;
}

export async function submitStudentRegistration(
  uid: string,
  input: StudentRegistrationInput
): Promise<StudentRegistration> {
  const path = `studentRegistrations/${uid}`;
  const cleanEmail = normalizeEmail(input.email);
  const cleanTeacherEmail = normalizeEmail(input.teacherEmail);
  const cleanName = clampText(input.fullName, BLUEPRINT_LIMITS.studentNameMax);
  const cleanUsn = clampText(input.usn.toUpperCase(), BLUEPRINT_LIMITS.usnMax);
  const cleanPhone = clampText(input.phone, BLUEPRINT_LIMITS.phoneMax);
  const cleanPhoto = input.facePhotoDataUrl.slice(0, BLUEPRINT_LIMITS.faceDataUrlMax);
  const year = Math.min(4, Math.max(1, Math.round(input.year))) as 1 | 2 | 3 | 4;
  const sem = Math.min(8, Math.max(1, Math.round(input.sem))) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

  const ref = doc(db, 'studentRegistrations', uid);
  try {
    await setDoc(ref, {
      uid,
      fullName: cleanName,
      usn: cleanUsn,
      year,
      sem,
      phone: cleanPhone,
      email: cleanEmail,
      teacherEmail: cleanTeacherEmail,
      facePhotoDataUrl: cleanPhoto,
      status: 'pending',
      confirmedBy: '',
      confirmedByName: '',
      rejectionNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      uid,
      fullName: cleanName,
      usn: cleanUsn,
      year,
      sem,
      phone: cleanPhone,
      email: cleanEmail,
      teacherEmail: cleanTeacherEmail,
      facePhotoDataUrl: cleanPhoto,
      status: 'pending',
      confirmedBy: '',
      confirmedByName: '',
      rejectionNote: '',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function resubmitStudentRegistration(
  uid: string,
  input: StudentRegistrationInput
): Promise<StudentRegistration> {
  const path = `studentRegistrations/${uid}`;
  const cleanTeacherEmail = normalizeEmail(input.teacherEmail);
  const cleanName = clampText(input.fullName, BLUEPRINT_LIMITS.studentNameMax);
  const cleanUsn = clampText(input.usn.toUpperCase(), BLUEPRINT_LIMITS.usnMax);
  const cleanPhone = clampText(input.phone, BLUEPRINT_LIMITS.phoneMax);
  const cleanPhoto = input.facePhotoDataUrl.slice(0, BLUEPRINT_LIMITS.faceDataUrlMax);
  const year = Math.min(4, Math.max(1, Math.round(input.year))) as 1 | 2 | 3 | 4;
  const sem = Math.min(8, Math.max(1, Math.round(input.sem))) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

  try {
    await updateDoc(doc(db, 'studentRegistrations', uid), {
      fullName: cleanName,
      usn: cleanUsn,
      year,
      sem,
      phone: cleanPhone,
      teacherEmail: cleanTeacherEmail,
      facePhotoDataUrl: cleanPhoto,
      status: 'pending',
      confirmedBy: '',
      confirmedByName: '',
      rejectionNote: '',
      updatedAt: serverTimestamp(),
    });
    return {
      uid,
      fullName: cleanName,
      usn: cleanUsn,
      year,
      sem,
      phone: cleanPhone,
      email: normalizeEmail(input.email),
      teacherEmail: cleanTeacherEmail,
      facePhotoDataUrl: cleanPhoto,
      status: 'pending',
      confirmedBy: '',
      confirmedByName: '',
      rejectionNote: '',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchMyStudentRegistration(
  uid: string
): Promise<StudentRegistration | null> {
  const path = `studentRegistrations/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'studentRegistrations', uid));
    if (!snap.exists()) return null;
    return snap.data() as StudentRegistration;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchAllStudentRegistrations(
  role: UserRole = 'admin',
  teacherEmail?: string
): Promise<StudentRegistration[]> {
  const path = 'studentRegistrations';
  try {
    let q;
    if (role === 'teacher') {
      const emailLower = teacherEmail ? normalizeEmail(teacherEmail) : '';
      if (!emailLower) return [];
      q = query(collection(db, path), where('teacherEmail', '==', emailLower), limit(200));
    } else {
      q = query(collection(db, path), limit(200));
    }
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as StudentRegistration)
      .sort((a, b) => {
        const order = { pending: 0, confirmed: 1, rejected: 2 };
        const diff = order[a.status] - order[b.status];
        return diff !== 0 ? diff : a.fullName.localeCompare(b.fullName);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function reviewStudentRegistration(
  studentUid: string,
  reviewerUid: string,
  reviewerName: string,
  decision: 'confirmed' | 'rejected',
  rejectionNote = ''
): Promise<void> {
  const path = `studentRegistrations/${studentUid}`;
  try {
    await updateDoc(doc(db, 'studentRegistrations', studentUid), {
      status: decision,
      confirmedBy: reviewerUid,
      confirmedByName: clampText(reviewerName || 'Teacher', 120),
      rejectionNote: decision === 'rejected'
        ? clampText(rejectionNote || 'Identity could not be verified. Please re-register with a clear portrait.', BLUEPRINT_LIMITS.rejectionNoteMax)
        : '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface LiveSessionCreateInput {
  teacherUid: string;
  teacherEmail: string;
  teacherName: string;
  subject: string;
  subjectCode: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
}

export async function createLiveSession(
  input: LiveSessionCreateInput
): Promise<LiveAttendanceSession> {
  const id = safeDocId('lses');
  const path = `liveSessions/${id}`;
  const cleanTeacherEmail = normalizeEmail(input.teacherEmail);
  const startMs = new Date(`${input.date}T${input.startTime}:00`).getTime();
  const endMs = new Date(`${input.date}T${input.endTime}:00`).getTime();

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new Error('End time must be after start time.');
  }

  const radius = Math.min(5000, Math.max(10, Math.round(input.radiusMeters)));
  const title = clampText(input.title, 120);
  const subject = clampText(input.subject, 100);
  const subjectCode = clampText(input.subjectCode.toUpperCase(), 24);
  const teacherName = clampText(input.teacherName || 'Teacher', 120);
  const startAtTs = Timestamp.fromMillis(startMs);
  const endAtTs = Timestamp.fromMillis(endMs);

  try {
    await setDoc(doc(db, 'liveSessions', id), {
      teacherUid: input.teacherUid,
      teacherEmail: cleanTeacherEmail,
      teacherName,
      subject,
      subjectCode,
      title,
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      startAt: startAtTs,
      endAt: endAtTs,
      centerLat: Number(input.centerLat.toFixed(6)),
      centerLng: Number(input.centerLng.toFixed(6)),
      radiusMeters: radius,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id,
      teacherUid: input.teacherUid,
      teacherEmail: cleanTeacherEmail,
      teacherName,
      subject,
      subjectCode,
      title,
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      startAt: startAtTs,
      endAt: endAtTs,
      startAtMs: startMs,
      endAtMs: endMs,
      centerLat: Number(input.centerLat.toFixed(6)),
      centerLng: Number(input.centerLng.toFixed(6)),
      radiusMeters: radius,
      status: 'active',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchLiveSessions(
  role: UserRole,
  teacherEmail?: string
): Promise<LiveAttendanceSession[]> {
  const path = 'liveSessions';
  try {
    let q;
    if (role === 'admin') {
      q = query(collection(db, path), limit(150));
    } else {
      const emailLower = teacherEmail ? normalizeEmail(teacherEmail) : '';
      if (!emailLower) return [];
      q = query(collection(db, path), where('teacherEmail', '==', emailLower), limit(100));
    }
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const raw = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          teacherUid: String(raw.teacherUid || ''),
          teacherEmail: String(raw.teacherEmail || ''),
          teacherName: String(raw.teacherName || ''),
          subject: String(raw.subject || ''),
          subjectCode: String(raw.subjectCode || ''),
          title: String(raw.title || ''),
          date: String(raw.date || ''),
          startTime: String(raw.startTime || ''),
          endTime: String(raw.endTime || ''),
          startAt: raw.startAt,
          endAt: raw.endAt,
          startAtMs: toMillis(raw.startAt),
          endAtMs: toMillis(raw.endAt),
          centerLat: Number(raw.centerLat || 0),
          centerLng: Number(raw.centerLng || 0),
          radiusMeters: Number(raw.radiusMeters || 100),
          status: raw.status === 'closed' ? 'closed' : 'active',
          createdAt: raw.createdAt,
          updatedAt: raw.updatedAt,
        } as LiveAttendanceSession;
      })
      .sort((a, b) => b.startAtMs - a.startAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function closeLiveSession(sessionId: string): Promise<void> {
  const path = `liveSessions/${sessionId}`;
  try {
    await updateDoc(doc(db, 'liveSessions', sessionId), {
      status: 'closed',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLiveSession(sessionId: string): Promise<void> {
  const path = `liveSessions/${sessionId}`;
  try {
    await deleteDoc(doc(db, 'liveSessions', sessionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function markStudentSelfAttendance(
  registration: StudentRegistration,
  confidence: 'high' | 'medium',
  date = todayIsoDate(),
  sessionContext?: {
    sessionId: string;
    sessionTitle: string;
    subject?: string;
    subjectCode?: string;
    studentLat?: number;
    studentLng?: number;
    distanceMeters?: number;
  }
): Promise<SelfAttendanceRecord> {
  const recordId = sessionContext
    ? `${registration.uid}_${sessionContext.sessionId}`
    : `${registration.uid}_${date}`;
  const path = `selfAttendance/${recordId}`;
  const teacherEmail = registration.teacherEmail ? normalizeEmail(registration.teacherEmail) : '';
  const hasGps =
    sessionContext &&
    typeof sessionContext.studentLat === 'number' &&
    typeof sessionContext.studentLng === 'number' &&
    typeof sessionContext.distanceMeters === 'number';
  const payload = {
    studentUid: registration.uid,
    ...(teacherEmail ? { teacherEmail } : {}),
    ...(sessionContext
      ? {
          sessionId: sessionContext.sessionId,
          sessionTitle: clampText(sessionContext.sessionTitle, 120),
          ...(sessionContext.subject ? { subject: clampText(sessionContext.subject, 100) } : {}),
          ...(sessionContext.subjectCode
            ? { subjectCode: clampText(sessionContext.subjectCode.toUpperCase(), 24) }
            : {}),
          ...(hasGps
            ? {
                studentLat: Number(sessionContext.studentLat!.toFixed(6)),
                studentLng: Number(sessionContext.studentLng!.toFixed(6)),
                distanceMeters: Math.round(sessionContext.distanceMeters!),
              }
            : {}),
        }
      : {}),
    studentName: clampText(registration.fullName, BLUEPRINT_LIMITS.studentNameMax),
    usn: clampText(registration.usn, BLUEPRINT_LIMITS.usnMax),
    year: registration.year,
    sem: registration.sem,
    studentEmail: normalizeEmail(registration.email),
    date,
    status: 'present' as const,
    verification: 'face_match' as const,
    confidence,
    markedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, 'selfAttendance', recordId), payload);
    return {
      id: recordId,
      studentUid: registration.uid,
      ...(teacherEmail ? { teacherEmail } : {}),
      ...(sessionContext
        ? {
            sessionId: sessionContext.sessionId,
            sessionTitle: payload.sessionTitle,
            ...(payload.subject ? { subject: payload.subject } : {}),
            ...(payload.subjectCode ? { subjectCode: payload.subjectCode } : {}),
            ...(hasGps
              ? {
                  studentLat: payload.studentLat,
                  studentLng: payload.studentLng,
                  distanceMeters: payload.distanceMeters,
                }
              : {}),
          }
        : {}),
      studentName: registration.fullName,
      usn: registration.usn,
      year: registration.year,
      sem: registration.sem,
      studentEmail: registration.email,
      date,
      status: 'present',
      verification: 'face_match',
      confidence,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

async function writeAutoAbsentRecord(
  registration: StudentRegistration,
  session: LiveAttendanceSession
): Promise<SelfAttendanceRecord | null> {
  const recordId = `${registration.uid}_${session.id}`;
  const teacherEmail = normalizeEmail(session.teacherEmail || registration.teacherEmail || '');
  if (!teacherEmail) return null;

  const note = 'Did not attend before session ended';
  const payload = {
    studentUid: registration.uid,
    teacherEmail,
    sessionId: session.id,
    sessionTitle: clampText(session.title, 120),
    ...(session.subject ? { subject: clampText(session.subject, 100) } : {}),
    ...(session.subjectCode
      ? { subjectCode: clampText(session.subjectCode.toUpperCase(), 24) }
      : {}),
    studentName: clampText(registration.fullName, BLUEPRINT_LIMITS.studentNameMax),
    usn: clampText(registration.usn, BLUEPRINT_LIMITS.usnMax),
    year: registration.year,
    sem: registration.sem,
    studentEmail: normalizeEmail(registration.email),
    date: session.date,
    status: 'absent' as const,
    verification: 'auto_absent' as const,
    confidence: 'none' as const,
    note,
    markedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'selfAttendance', recordId), payload);
    return {
      id: recordId,
      studentUid: registration.uid,
      teacherEmail,
      sessionId: session.id,
      sessionTitle: payload.sessionTitle,
      ...(payload.subject ? { subject: payload.subject } : {}),
      ...(payload.subjectCode ? { subjectCode: payload.subjectCode } : {}),
      studentName: registration.fullName,
      usn: registration.usn,
      year: registration.year,
      sem: registration.sem,
      studentEmail: registration.email,
      date: session.date,
      status: 'absent',
      verification: 'auto_absent',
      confidence: 'none',
      note,
    };
  } catch {
    // Gracefully skip if already created concurrently or server clock hasn't passed endAt yet.
    return null;
  }
}

export async function autoMarkMissedSessionsForStudent(
  registration: StudentRegistration,
  liveSessions: LiveAttendanceSession[],
  existingRecords: SelfAttendanceRecord[],
  nowMs = Date.now()
): Promise<SelfAttendanceRecord[]> {
  if (registration.status !== 'confirmed') return [];
  const regTeacher = normalizeEmail(registration.teacherEmail || '');
  const existingSessionIds = new Set(
    existingRecords
      .filter((r) => r.studentUid === registration.uid && r.sessionId)
      .map((r) => r.sessionId as string)
  );

  const missedSessions = liveSessions.filter((ses) => {
    if (normalizeEmail(ses.teacherEmail) !== regTeacher) return false;
    if (existingSessionIds.has(ses.id)) return false;
    const phase = getLiveSessionPhase(ses.status, ses.startAtMs, ses.endAtMs, nowMs);
    return phase === 'ended' || phase === 'closed';
  });

  if (missedSessions.length === 0) return [];
  const results = await Promise.all(
    missedSessions.map((ses) => writeAutoAbsentRecord(registration, ses))
  );
  return results.filter((item): item is SelfAttendanceRecord => item !== null);
}

export async function autoMarkMissedSessionsForTeacher(
  liveSessions: LiveAttendanceSession[],
  registrations: StudentRegistration[],
  existingRecords: SelfAttendanceRecord[],
  nowMs = Date.now()
): Promise<SelfAttendanceRecord[]> {
  const confirmed = registrations.filter((r) => r.status === 'confirmed');
  if (confirmed.length === 0 || liveSessions.length === 0) return [];

  const existingKeys = new Set(
    existingRecords
      .filter((r) => r.sessionId)
      .map((r) => `${r.studentUid}_${r.sessionId}`)
  );

  const pendingWrites: Array<{ reg: StudentRegistration; ses: LiveAttendanceSession }> = [];
  for (const ses of liveSessions) {
    const phase = getLiveSessionPhase(ses.status, ses.startAtMs, ses.endAtMs, nowMs);
    if (phase !== 'ended' && phase !== 'closed') continue;
    const sesTeacher = normalizeEmail(ses.teacherEmail);
    for (const reg of confirmed) {
      if (normalizeEmail(reg.teacherEmail || '') !== sesTeacher) continue;
      if (existingKeys.has(`${reg.uid}_${ses.id}`)) continue;
      pendingWrites.push({ reg, ses });
    }
  }

  if (pendingWrites.length === 0) return [];
  const created: SelfAttendanceRecord[] = [];
  for (const item of pendingWrites.slice(0, 60)) {
    const saved = await writeAutoAbsentRecord(item.reg, item.ses);
    if (saved) created.push(saved);
  }
  return created;
}

export async function fetchMySelfAttendance(
  studentUid: string
): Promise<SelfAttendanceRecord[]> {
  const path = 'selfAttendance';
  try {
    const q = query(
      collection(db, path),
      where('studentUid', '==', studentUid),
      limit(120)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SelfAttendanceRecord, 'id'>) }))
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllSelfAttendance(
  role: UserRole = 'admin',
  teacherEmail?: string
): Promise<SelfAttendanceRecord[]> {
  const path = 'selfAttendance';
  try {
    let q;
    if (role === 'teacher') {
      const emailLower = teacherEmail ? normalizeEmail(teacherEmail) : '';
      if (!emailLower) return [];
      q = query(collection(db, path), where('teacherEmail', '==', emailLower), limit(200));
    } else {
      q = query(collection(db, path), limit(200));
    }
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SelfAttendanceRecord, 'id'>) }))
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function clearAllStudentData(): Promise<{
  deletedStudents: number;
  deletedRegistrations: number;
  deletedSelfAttendance: number;
  deletedSessions: number;
  deletedRecords: number;
}> {
  try {
    const [studentsSnap, regsSnap, selfAttSnap, sessionsSnap, classesSnap] = await Promise.all([
      getDocs(query(collection(db, 'students'), limit(500))),
      getDocs(query(collection(db, 'studentRegistrations'), limit(500))),
      getDocs(query(collection(db, 'selfAttendance'), limit(500))),
      getDocs(query(collection(db, 'sessions'), limit(500))),
      getDocs(query(collection(db, 'classes'), limit(500))),
    ]);

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    let deletedRecords = 0;

    for (const sDoc of studentsSnap.docs) {
      ops.push((b) => b.delete(sDoc.ref));
    }
    for (const rDoc of regsSnap.docs) {
      ops.push((b) => b.delete(rDoc.ref));
    }
    for (const aDoc of selfAttSnap.docs) {
      ops.push((b) => b.delete(aDoc.ref));
    }

    for (const sesDoc of sessionsSnap.docs) {
      const recSnap = await getDocs(
        query(collection(db, 'sessions', sesDoc.id, 'records'), limit(500))
      );
      for (const recDoc of recSnap.docs) {
        ops.push((b) => b.delete(recDoc.ref));
        deletedRecords += 1;
      }
      ops.push((b) => b.delete(sesDoc.ref));
    }

    for (const cDoc of classesSnap.docs) {
      ops.push((b) =>
        b.update(cDoc.ref, {
          studentCount: 0,
          updatedAt: serverTimestamp(),
        })
      );
    }

    const CHUNK_SIZE = 400;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const batch = writeBatch(db);
      for (const applyOp of ops.slice(i, i + CHUNK_SIZE)) {
        applyOp(batch);
      }
      await batch.commit();
    }

    return {
      deletedStudents: studentsSnap.size,
      deletedRegistrations: regsSnap.size,
      deletedSelfAttendance: selfAttSnap.size,
      deletedSessions: sessionsSnap.size,
      deletedRecords,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'students');
  }
}

export interface SemesterConfigInput {
  id?: string;
  teacherUid: string;
  teacherEmail: string;
  subject: string;
  subjectCode: string;
  sem: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  label: string;
  startDate: string;
  endDate: string;
}

export async function saveSemesterConfig(
  input: SemesterConfigInput
): Promise<SemesterConfig> {
  if (!input.startDate || !input.endDate || input.endDate <= input.startDate) {
    throw new Error('Semester end date must be after the start date.');
  }
  const cleanTeacherEmail = normalizeEmail(input.teacherEmail);
  const id = input.id || safeDocId('sem');
  const path = `semesterConfigs/${id}`;
  const sem = Math.min(8, Math.max(1, Math.round(input.sem))) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  const label = clampText(input.label || `Semester ${sem}`, 80);
  const subject = clampText(input.subject || 'General', 100);
  const subjectCode = clampText((input.subjectCode || 'SUB').toUpperCase(), 24);

  try {
    if (input.id) {
      await updateDoc(doc(db, 'semesterConfigs', id), {
        sem,
        label,
        subject,
        subjectCode,
        startDate: input.startDate,
        endDate: input.endDate,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'semesterConfigs', id), {
        teacherUid: input.teacherUid,
        teacherEmail: cleanTeacherEmail,
        subject,
        subjectCode,
        sem,
        label,
        startDate: input.startDate,
        endDate: input.endDate,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return {
      id,
      teacherUid: input.teacherUid,
      teacherEmail: cleanTeacherEmail,
      subject,
      subjectCode,
      sem,
      label,
      startDate: input.startDate,
      endDate: input.endDate,
    };
  } catch (error) {
    handleFirestoreError(error, input.id ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function fetchSemesterConfigs(
  role: UserRole,
  teacherEmail?: string
): Promise<SemesterConfig[]> {
  const path = 'semesterConfigs';
  try {
    let q;
    if (role === 'admin') {
      q = query(collection(db, path), limit(150));
    } else {
      const emailLower = teacherEmail ? normalizeEmail(teacherEmail) : '';
      if (!emailLower) return [];
      q = query(collection(db, path), where('teacherEmail', '==', emailLower), limit(50));
    }
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SemesterConfig, 'id'>) }))
      .sort((a, b) => a.sem - b.sem || b.startDate.localeCompare(a.startDate));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteSemesterConfig(configId: string): Promise<void> {
  const path = `semesterConfigs/${configId}`;
  try {
    await deleteDoc(doc(db, 'semesterConfigs', configId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function logMonthlyNotification(
  input: Omit<MonthlyNotificationLog, 'id' | 'sentAt'>
): Promise<MonthlyNotificationLog> {
  const id = safeDocId('notif');
  const path = `monthlyNotifications/${id}`;
  const cleanTeacherEmail = normalizeEmail(input.teacherEmail);
  const cleanStudentEmail = normalizeEmail(input.studentEmail);
  const payload = {
    teacherUid: input.teacherUid,
    teacherEmail: cleanTeacherEmail,
    studentUid: input.studentUid,
    studentEmail: cleanStudentEmail,
    studentName: clampText(input.studentName, 100),
    usn: clampText(input.usn, 32),
    month: input.month,
    subject: clampText(input.subject || 'General', 100),
    subjectCode: clampText((input.subjectCode || 'SUB').toUpperCase(), 24),
    presentCount: Math.max(0, Math.round(input.presentCount)),
    absentCount: Math.max(0, Math.round(input.absentCount)),
    totalCount: Math.max(0, Math.round(input.totalCount)),
    attendanceRate: Math.min(100, Math.max(0, Number(input.attendanceRate.toFixed(1)))),
    sentByEmail: normalizeEmail(input.sentByEmail),
    sentAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'monthlyNotifications', id), payload);
    return {
      id,
      ...payload,
      sentAt: new Date(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchMonthlyNotifications(
  role: UserRole,
  uid: string,
  teacherEmail?: string
): Promise<MonthlyNotificationLog[]> {
  const path = 'monthlyNotifications';
  try {
    let q;
    if (role === 'admin') {
      q = query(collection(db, path), limit(200));
    } else if (role === 'student') {
      q = query(collection(db, path), where('studentUid', '==', uid), limit(100));
    } else {
      const emailLower = teacherEmail ? normalizeEmail(teacherEmail) : '';
      if (!emailLower) return [];
      q = query(collection(db, path), where('teacherEmail', '==', emailLower), limit(200));
    }
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<MonthlyNotificationLog, 'id'>) }))
      .sort((a, b) => b.month.localeCompare(a.month));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveAttendancePolicy(
  teacherUid: string,
  teacherEmail: string,
  minAttendancePct: number,
  alertBufferPct: number
): Promise<AttendancePolicy> {
  const path = `attendancePolicies/${teacherUid}`;
  const cleanEmail = normalizeEmail(teacherEmail);
  const cleanMin = Math.min(100, Math.max(1, Math.round(minAttendancePct)));
  const cleanBuffer = Math.min(25, Math.max(1, Math.round(alertBufferPct)));
  try {
    await setDoc(doc(db, 'attendancePolicies', teacherUid), {
      teacherUid,
      teacherEmail: cleanEmail,
      minAttendancePct: cleanMin,
      alertBufferPct: cleanBuffer,
      updatedAt: serverTimestamp(),
    });
    return {
      id: teacherUid,
      teacherUid,
      teacherEmail: cleanEmail,
      minAttendancePct: cleanMin,
      alertBufferPct: cleanBuffer,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchAttendancePolicy(
  role: UserRole,
  teacherEmail?: string
): Promise<AttendancePolicy | null> {
  const path = 'attendancePolicies';
  try {
    if (role === 'admin') {
      const snap = await getDocs(query(collection(db, path), limit(1)));
      if (snap.empty) return null;
      return { id: snap.docs[0].id, ...(snap.docs[0].data() as Omit<AttendancePolicy, 'id'>) };
    }
    const emailLower = teacherEmail ? normalizeEmail(teacherEmail) : '';
    if (!emailLower) return null;
    const snap = await getDocs(
      query(collection(db, path), where('teacherEmail', '==', emailLower), limit(1))
    );
    if (snap.empty) return null;
    return { id: snap.docs[0].id, ...(snap.docs[0].data() as Omit<AttendancePolicy, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
