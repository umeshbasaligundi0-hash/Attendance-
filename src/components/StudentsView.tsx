import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ClassRoom, Student } from '../types/attendance';
import {
  compressElementToThumbnail,
  compressFileToThumbnail,
} from '../lib/imageUtils';

interface StudentsViewProps {
  classes: ClassRoom[];
  students: Student[];
  canEdit: boolean;
  onCreateStudent: (payload: {
    classId: string;
    name: string;
    rollNumber: string;
    department: string;
    studentEmail?: string;
    facePhotoDataUrl: string;
  }) => Promise<void>;
  onUpdateStudent: (
    studentId: string,
    payload: {
      name: string;
      rollNumber: string;
      department: string;
      studentEmail?: string;
      facePhotoDataUrl: string;
    }
  ) => Promise<void>;
  onDeleteStudent: (student: Student) => Promise<void>;
}

export function StudentsView({
  classes,
  students,
  canEdit,
  onCreateStudent,
  onUpdateStudent,
  onDeleteStudent,
}: StudentsViewProps) {
  const [filterClassId, setFilterClassId] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);

  const [classId, setClassId] = useState(classes[0]?.id || '');
  const [name, setName] = useState('');
  const [rollNumber, setRollNumber] = useState('');
  const [department, setDepartment] = useState('');
  const [studentEmail, setStudentEmail] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [webcamOn, setWebcamOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const stopWebcam = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setWebcamOn(false);
  };

  useEffect(() => () => stopWebcam(), []);

  const classMap = useMemo(
    () => new Map(classes.map((c) => [c.id, c])),
    [classes]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((s) => {
      if (filterClassId !== 'all' && s.classId !== filterClassId) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.rollNumber.toLowerCase().includes(q) ||
        s.department.toLowerCase().includes(q)
      );
    });
  }, [students, filterClassId, search]);

  const openAdd = () => {
    setEditing(null);
    setClassId(filterClassId !== 'all' ? filterClassId : classes[0]?.id || '');
    setName('');
    setRollNumber('');
    setDepartment('');
    setStudentEmail('');
    setPhotoDataUrl('');
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (student: Student) => {
    setEditing(student);
    setClassId(student.classId);
    setName(student.name);
    setRollNumber(student.rollNumber);
    setDepartment(student.department);
    setStudentEmail(student.studentEmail || '');
    setPhotoDataUrl(student.facePhotoDataUrl);
    setError(null);
    setModalOpen(true);
  };

  const closeModal = () => {
    stopWebcam();
    setModalOpen(false);
  };

  const startWebcam = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } },
        audio: false,
      });
      streamRef.current = stream;
      setWebcamOn(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 20);
    } catch {
      setError('Camera permission denied. You can upload a portrait photo instead.');
    }
  };

  const capturePortrait = () => {
    if (!videoRef.current) return;
    try {
      const thumb = compressElementToThumbnail(videoRef.current);
      setPhotoDataUrl(thumb);
      stopWebcam();
    } catch {
      setError('Failed to capture portrait.');
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    stopWebcam();
    try {
      const thumb = await compressFileToThumbnail(file);
      setPhotoDataUrl(thumb);
    } catch {
      setError('Could not process selected photo.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !rollNumber.trim()) return;
    if (!editing && !classId) {
      setError('Create a class before enrolling students.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      if (editing) {
        await onUpdateStudent(editing.id, {
          name,
          rollNumber,
          department,
          studentEmail,
          facePhotoDataUrl: photoDataUrl,
        });
      } else {
        await onCreateStudent({
          classId,
          name,
          rollNumber,
          department,
          studentEmail,
          facePhotoDataUrl: photoDataUrl,
        });
      }
      closeModal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save student.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 h-9 px-3 rounded-md bg-white border border-slate-200 w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or roll ID"
              className="flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400"
            />
          </div>
          <select
            value={filterClassId}
            onChange={(e) => setFilterClassId(e.target.value)}
            aria-label="Filter by class"
            className="h-9 px-3 rounded-md bg-white border border-slate-200 text-sm text-slate-700 outline-none focus:border-slate-500"
          >
            <option value="all">All classes</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.name}
              </option>
            ))}
          </select>
        </div>

        {canEdit ? (
          <button
            type="button"
            onClick={openAdd}
            disabled={classes.length === 0}
            className="h-9 px-3.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 flex items-center gap-1.5 transition-colors whitespace-nowrap self-start"
          >
            <Plus className="w-3.5 h-3.5" />
            Enroll student
          </button>
        ) : (
          <span className="text-xs text-slate-500">Read-only roster</span>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <p className="text-sm font-medium text-slate-800">
            {classes.length === 0
              ? 'Create a class first to enroll students'
              : 'No students match this filter'}
          </p>
          <p className="text-xs text-slate-500">
            Enroll a student with a clear front-facing portrait for face recognition.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Student</th>
                <th className="py-3 px-4">Roll ID</th>
                <th className="py-3 px-4">Class</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Face profile</th>
                {canEdit && <th className="py-3 px-4 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((s) => {
                const cls = classMap.get(s.classId);
                return (
                  <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-3">
                        {s.faceEnrolled && s.facePhotoDataUrl ? (
                          <img
                            src={s.facePhotoDataUrl}
                            alt={s.name}
                            className="w-8 h-8 rounded-md object-cover border border-slate-200 shrink-0"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-md bg-slate-100 text-slate-600 text-xs font-semibold flex items-center justify-center shrink-0">
                            {s.name.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <span className="font-medium text-slate-900 whitespace-nowrap">
                          {s.name}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                      {s.rollNumber}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                      {cls ? cls.code : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                      {s.department || '—'}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span
                        className={[
                          'text-xs font-medium',
                          s.faceEnrolled ? 'text-emerald-700' : 'text-amber-700',
                        ].join(' ')}
                      >
                        {s.faceEnrolled ? 'Enrolled' : 'Photo needed'}
                      </span>
                    </td>
                    {canEdit && (
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(s)}
                            aria-label={`Edit ${s.name}`}
                            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteStudent(s)}
                            aria-label={`Delete ${s.name}`}
                            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-slate-100 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canEdit && modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold font-display text-slate-900">
                {editing ? 'Edit student profile' : 'Enroll student'}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close dialog"
                className="w-8 h-8 rounded-md flex items-center justify-center text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-4">
              <div className="flex flex-col sm:flex-row gap-4 items-center">
                <div className="w-28 h-28 rounded-xl bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                  {webcamOn ? (
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                  ) : photoDataUrl ? (
                    <img
                      src={photoDataUrl}
                      alt="Face preview"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-xs text-slate-400 px-2 text-center">
                      No portrait
                    </span>
                  )}
                </div>

                <div className="space-y-2 flex-1">
                  <div className="text-xs font-medium text-slate-700">
                    Face reference portrait
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Use a clear, front-facing headshot. Images are automatically resized to stay lightweight.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/*"
                      onChange={handleUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="h-8 px-2.5 rounded-md border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Upload
                    </button>
                    {!webcamOn ? (
                      <button
                        type="button"
                        onClick={startWebcam}
                        className="h-8 px-2.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 flex items-center gap-1.5"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        Use camera
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={capturePortrait}
                          className="h-8 px-2.5 rounded-md bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
                        >
                          Capture
                        </button>
                        <button
                          type="button"
                          onClick={stopWebcam}
                          className="h-8 px-2.5 rounded-md border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1"
                        >
                          <CameraOff className="w-3.5 h-3.5" />
                          Stop
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-xs font-medium text-slate-600">Full name</span>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Maya Lin"
                    maxLength={100}
                    required
                    className="w-full h-9 px-3 rounded-md bg-slate-50 border border-slate-200 text-sm outline-none focus:border-slate-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-xs font-medium text-slate-600">Roll number</span>
                  <input
                    type="text"
                    value={rollNumber}
                    onChange={(e) => setRollNumber(e.target.value)}
                    placeholder="CS201-05"
                    maxLength={32}
                    required
                    className="w-full h-9 px-3 rounded-md bg-slate-50 border border-slate-200 text-sm font-mono outline-none focus:border-slate-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-xs font-medium text-slate-600">Department</span>
                  <input
                    type="text"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder="Computer Science"
                    maxLength={80}
                    className="w-full h-9 px-3 rounded-md bg-slate-50 border border-slate-200 text-sm outline-none focus:border-slate-500"
                  />
                </label>

                <label className="space-y-1 sm:col-span-2">
                  <span className="text-xs font-medium text-slate-600">
                    Student Google email (links Student Login portal)
                  </span>
                  <input
                    type="email"
                    value={studentEmail}
                    onChange={(e) => setStudentEmail(e.target.value)}
                    placeholder="student@school.edu"
                    maxLength={128}
                    className="w-full h-9 px-3 rounded-md bg-slate-50 border border-slate-200 text-sm outline-none focus:border-slate-500"
                  />
                </label>

                {!editing && (
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-slate-600">Class</span>
                    <select
                      value={classId}
                      onChange={(e) => setClassId(e.target.value)}
                      required
                      className="w-full h-9 px-3 rounded-md bg-slate-50 border border-slate-200 text-sm outline-none focus:border-slate-500"
                    >
                      {classes.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code} — {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {error && <p className="text-xs text-rose-600">{error}</p>}

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="h-9 px-4 rounded-md border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="h-9 px-4 rounded-md bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60"
                >
                  {busy ? 'Saving...' : editing ? 'Save changes' : 'Enroll student'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
