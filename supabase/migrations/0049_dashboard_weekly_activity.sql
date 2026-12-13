-- "Today" needs daily counts for the current week, not the attempts themselves.
CREATE FUNCTION public.dashboard_weekly_activity_v1(activity_day DATE)
RETURNS TABLE (activity_date DATE, attempt_count INTEGER)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT pg_catalog.timezone('Asia/Almaty', attempt.attempted_at)::date,
         count(*)::integer
  FROM public.attempts AS attempt
  WHERE attempt.user_id = (SELECT auth.uid())
    AND attempt.attempted_at >= pg_catalog.timezone(
      'Asia/Almaty', pg_catalog.date_trunc('week', activity_day::timestamp)
    )
    AND attempt.attempted_at < pg_catalog.timezone('Asia/Almaty', (activity_day + 1)::timestamp)
  GROUP BY 1
  ORDER BY 1;
$$;

REVOKE ALL ON FUNCTION public.dashboard_weekly_activity_v1(DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dashboard_weekly_activity_v1(DATE) TO authenticated;
NOTIFY pgrst, 'reload schema';
