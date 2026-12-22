'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { attendanceStatus, type AttendanceSaveResult, type AttendanceStatus, type AttendanceStudent } from '@/lib/tutoring/attendance';
import { saveTutorAttendance } from '@/lib/tutoring/attendance-actions';

export function AttendanceEditor({ lessonId, revision, students }: { lessonId: string; revision: number; students: AttendanceStudent[] }) {
  const t = useTranslations('tutoring.attendance');
  const [base, setBase] = useState(() => ({
    revision,
    marks: Object.fromEntries(students.map((student) => [student.id, student.status])),
  }));
  const [marks, setMarks] = useState<Record<string, AttendanceStatus>>(base.marks);
  const [result, setResult] = useState<AttendanceSaveResult['status'] | null>(null);
  const [busy, startTransition] = useTransition();
  const changes = students.flatMap((student) => marks[student.id] !== base.marks[student.id]
    ? [{ id: student.id, status: marks[student.id] }] : []);

  function save() {
    if (changes.length === 0) return;
    startTransition(async () => {
      try {
        const next = await saveTutorAttendance({ lessonId, revision: base.revision, marks: changes });
        setResult(next.status);
        if (next.status === 'saved') setBase({ revision: next.revision, marks });
      } catch {
        setResult('unavailable');
      }
    });
  }

  if (students.length === 0) return <p className="rounded-2xl border bg-card p-5">{t('emptyRoster')}</p>;
  return <section className="grid gap-4 rounded-2xl border bg-card p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="font-semibold">{t('roster')}</h2>
        <p className="text-sm text-muted-foreground">{t('manualHelp')}</p>
      </div>
      <Button type="button" variant="outline" size="sm" disabled={busy || result === 'conflict'} onClick={() => {
        setMarks(Object.fromEntries(students.map((student) => [student.id, 'present'])));
        setResult(null);
      }}>{t('allPresent')}</Button>
    </div>
    <fieldset disabled={busy || result === 'conflict'}>
      <legend className="sr-only">{t('roster')}</legend>
      {students.map((student) => <label key={student.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-3 text-sm">
        <span className="min-w-0 break-words font-medium">{student.name || t('studentFallback', { id: student.id.slice(0, 8) })}</span>
        <select className="rounded-xl border bg-background px-3 py-2" value={marks[student.id] ?? student.status}
          onChange={(event) => {
            const next = attendanceStatus.parse(event.target.value);
            setMarks((previous) => ({ ...previous, [student.id]: next }));
            setResult(null);
          }}>
          {attendanceStatus.options.map((status) => <option key={status} value={status}>{t(`status.${status}`)}</option>)}
        </select>
      </label>)}
    </fieldset>
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" disabled={busy || changes.length === 0 || result === 'conflict'} onClick={save}>
        {busy ? t('saving') : t('save')}
      </Button>
      {result && <p role={result === 'saved' ? 'status' : 'alert'} className="text-sm">{t(`result.${result}`)}</p>}
      {result === 'conflict' && <Button type="button" variant="outline" onClick={() => window.location.reload()}>
        {t('discardAndReload')}
      </Button>}
    </div>
  </section>;
}
