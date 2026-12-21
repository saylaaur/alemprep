import { z } from 'zod';
import { getRequestAuth } from '@/lib/supabase/request-auth';
import { isTemporaryAuthError } from '@/lib/supabase/auth-errors';
import { isTutorPilotEnabled } from '@/lib/tutoring/access';
import { meetUrl } from '@/lib/tutoring/contracts';

const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0', 'Referrer-Policy': 'no-referrer' };

export async function GET(_request: Request, { params }: { params: Promise<{ lessonId: string }> }) {
  const { lessonId } = await params;
  if (!isTutorPilotEnabled() || !z.uuid().safeParse(lessonId).success) {
    return new Response(null, { status: 404, headers: privateHeaders });
  }
  const { client, user, error: authError } = await getRequestAuth();
  if (isTemporaryAuthError(authError)) return new Response(null, { status: 503, headers: privateHeaders });
  if (!user) return new Response(null, { status: 401, headers: privateHeaders });
  const { data, error } = await client.rpc('tutor_meet_link_v1', { target_lesson: lessonId });
  if (error) return new Response(null, { status: 503, headers: privateHeaders });
  const target = meetUrl.safeParse(data);
  if (!target.success) return new Response(null, { status: 404, headers: privateHeaders });
  return new Response(null, { status: 303, headers: { ...privateHeaders, Location: target.data } });
}
