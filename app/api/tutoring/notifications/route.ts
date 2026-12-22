import { NextResponse } from 'next/server';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { isTutorPilotEnabled } from '@/lib/tutoring/access';
import { tutorNotifications } from '@/lib/tutoring/notifications';

const headers = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function GET() {
  if (!isTutorPilotEnabled()) return new Response(null, { status: 404, headers });
  const { client, user, error: authError } = await getRequestAuth();
  if (isTemporaryAuthError(authError)) return new Response(null, { status: 503, headers });
  if (!user) return new Response(null, { status: 401, headers });

  const { data, error } = await client.rpc('tutor_notifications_v1');
  const notices = tutorNotifications.safeParse(data);
  if (error || !notices.success) return new Response(null, { status: 503, headers });
  return NextResponse.json(notices.data, { headers });
}
