export function parseInvitePracticeTopic(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 160 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
    ? value
    : null;
}

export function classInvitePath(locale: string, code: string, practiceTopic?: string | null): string {
  const query = new URLSearchParams();
  if (code) query.set('code', code);
  if (practiceTopic) query.set('topic', practiceTopic);
  const encoded = query.toString();
  return `/${locale}/join${encoded ? `?${encoded}` : ''}`;
}
