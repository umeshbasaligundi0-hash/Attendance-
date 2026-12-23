import { useState } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import type { TeacherDesignation } from '../types/attendance';
import type { TeacherRegistrationInput } from '../lib/dbService';

interface TeacherRegistrationFormProps {
  initialEmail?: string;
  rememberMe: boolean;
  onChangeRememberMe: (val: boolean) => void;
  onSubmitRegistration: (
    data: TeacherRegistrationInput,
    password: string,
    rememberMe: boolean
  ) => Promise<boolean>;
  error: string | null;
}

export function TeacherRegistrationForm({
  initialEmail = '',
  rememberMe,
  onChangeRememberMe,
  onSubmitRegistration,
  error,
}: TeacherRegistrationFormProps) {
  const [fullName, setFullName] = useState('');
  const [subject, setSubject] = useState('');
  const [subjectCode, setSubjectCode] = useState('');
  const [designation, setDesignation] = useState<TeacherDesignation>('professor');
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const cleanName = fullName.trim();
    const cleanSubject = subject.trim();
    const cleanCode = subjectCode.trim().toUpperCase();
    const cleanEmail = email.trim().toLowerCase();

    if (cleanName.length < 2) {
      setLocalError('Enter your full name.');
      return;
    }
    if (cleanSubject.length < 2) {
      setLocalError('Enter the subject you teach.');
      return;
    }
    if (cleanCode.length < 2) {
      setLocalError('Enter the subject code.');
      return;
    }
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(cleanEmail)) {
      setLocalError('Enter a valid Gmail / email address.');
      return;
    }
    if (password.length < 8) {
      setLocalError('Choose a personal password of at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setLocalError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const ok = await onSubmitRegistration(
        {
          fullName: cleanName,
          subject: cleanSubject,
          subjectCode: cleanCode,
          designation,
          email: cleanEmail,
        },
        password,
        rememberMe
      );
      if (ok) {
        setPassword('');
        setConfirmPassword('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const displayError = localError || error;

  return (
    <form onSubmit={handleSubmit} className="space-y-3" autoComplete="on">
      <div className="space-y-1">
        <span className="text-xs font-medium text-slate-700">Role</span>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Teacher role">
          <button
            type="button"
            role="radio"
            aria-checked={designation === 'hod'}
            onClick={() => setDesignation('hod')}
            className={[
              'h-9 rounded-lg border text-xs font-semibold transition-colors',
              designation === 'hod'
                ? 'bg-teal-600 border-teal-600 text-white'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100',
            ].join(' ')}
          >
            HOD
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={designation === 'professor'}
            onClick={() => setDesignation('professor')}
            className={[
              'h-9 rounded-lg border text-xs font-semibold transition-colors',
              designation === 'professor'
                ? 'bg-teal-600 border-teal-600 text-white'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100',
            ].join(' ')}
          >
            Professor
          </button>
        </div>
      </div>

      <label className="block space-y-1">
        <span className="text-xs font-medium text-slate-700">Full name</span>
        <input
          type="text"
          required
          maxLength={100}
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          placeholder="e.g. Dr. Kavitha Rao"
          className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-sm outline-none focus:border-teal-600 focus:bg-white"
        />
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-700">Subject</span>
          <input
            type="text"
            required
            maxLength={100}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. Data Structures"
            className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-sm outline-none focus:border-teal-600 focus:bg-white"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-700">Subject code</span>
          <input
            type="text"
            required
            maxLength={24}
            value={subjectCode}
            onChange={(e) => setSubjectCode(e.target.value.toUpperCase())}
            placeholder="e.g. CS201"
            className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-sm font-mono uppercase outline-none focus:border-teal-600 focus:bg-white"
          />
        </label>
      </div>

      <label className="block space-y-1">
        <span className="text-xs font-medium text-slate-700">Gmail / email address</span>
        <input
          type="email"
          name="email"
          autoComplete="username"
          required
          maxLength={128}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="teacher@gmail.com"
          className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-sm outline-none focus:border-teal-600 focus:bg-white"
        />
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-700">Personal password</span>
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              name="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min. 8 characters"
              className="w-full h-9 pl-3 pr-9 rounded-lg bg-slate-50 border border-slate-200 text-sm outline-none focus:border-teal-600 focus:bg-white"
            />
            <button
              type="button"
              onClick={() => setShowPassword((p) => !p)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="w-7 h-7 absolute right-1 top-1 rounded flex items-center justify-center text-slate-400 hover:text-slate-700"
            >
              {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
        </label>

        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-700">Confirm password</span>
          <input
            type={showPassword ? 'text' : 'password'}
            name="confirmPassword"
            autoComplete="new-password"
            required
            minLength={8}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter password"
            className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-sm outline-none focus:border-teal-600 focus:bg-white"
          />
        </label>
      </div>

      <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={rememberMe}
          onChange={(e) => onChangeRememberMe(e.target.checked)}
          className="w-3.5 h-3.5 rounded border-slate-300 text-teal-600"
        />
        <span>Keep me signed in on this device</span>
      </label>

      {displayError && (
        <p className="text-xs text-rose-600 leading-relaxed">{displayError}</p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full h-10 px-4 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 text-white text-sm font-medium hover:from-teal-500 hover:to-emerald-500 disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
      >
        {submitting ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Creating teacher account...</span>
          </>
        ) : (
          `Register as ${designation === 'hod' ? 'HOD' : 'Professor'}`
        )}
      </button>
    </form>
  );
}
