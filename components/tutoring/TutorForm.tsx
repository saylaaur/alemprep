'use client';

import { useActionState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { TutorFormResult } from '@/lib/tutoring/contracts';

export function TutorForm({ action, children, label, secondary }: {
  action: (state: TutorFormResult | null, form: FormData) => Promise<TutorFormResult>;
  children?: ReactNode;
  label: string;
  secondary?: boolean;
}) {
  const t = useTranslations('tutoring');
  const [result, submit, pending] = useActionState(action, null);
  return (
    <form action={submit} className="grid min-w-0 gap-3">
      {children}
      <Button type="submit" className="w-fit" variant={secondary ? 'outline' : 'default'} disabled={pending}>
        {pending ? t('saving') : label}
      </Button>
      {result && <p role={result === 'saved' ? 'status' : 'alert'} className="text-sm">{t(`result.${result}`)}</p>}
    </form>
  );
}
