import 'server-only';

import { z } from 'zod';
import type { Profile } from '@/types/db';
import { getGamification, type Gamification } from '../queries';
import { getRequestAuth } from '../request-auth';

export type TodayActivity = Pick<Gamification,
  'solvedToday' | 'activeDates' | 'currentStreak' | 'longestStreak' | 'streakFreezes'>;

const activitySchema = z.array(z.object({
  activity_date: z.iso.date(),
  attempt_count: z.number().int().positive(),
})).max(7);

export async function getTodayActivity(profile: Profile, today: string): Promise<TodayActivity | null> {
  const { client, user, error: authError } = await getRequestAuth();
  if (authError || user?.id !== profile.id) return null;

  const { data, error } = await client.rpc('dashboard_weekly_activity_v1', { activity_day: today });
  if (error?.code === 'PGRST202') return getGamification(user.id);
  const parsed = activitySchema.safeParse(data);
  if (error || !parsed.success) throw new Error('Could not load daily practice activity');

  return {
    solvedToday: parsed.data.find((day) => day.activity_date === today)?.attempt_count ?? 0,
    activeDates: parsed.data.map((day) => day.activity_date),
    currentStreak: profile.current_streak ?? 0,
    longestStreak: profile.longest_streak ?? 0,
    streakFreezes: profile.streak_freezes ?? 0,
  };
}
