-- Read only the caller's profile and whether their school navigation is available.
CREATE FUNCTION public.app_shell_context_v1()
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'profile', (SELECT to_jsonb(profile) FROM public.profiles profile WHERE profile.id = actor.id),
    'isTeacher', EXISTS (
      SELECT 1
      FROM public.school_memberships membership
      JOIN public.schools school ON school.id = membership.school_id AND school.status = 'active'
      WHERE membership.user_id = actor.id AND membership.ended_at IS NULL
        AND (
          (membership.role = 'coordinator' AND EXISTS (
            SELECT 1 FROM public.school_groups class
            WHERE class.school_id = school.id AND class.status = 'active'
          ))
          OR (membership.role = 'teacher' AND EXISTS (
            SELECT 1
            FROM public.group_teachers assigned
            JOIN public.school_groups class ON class.id = assigned.group_id AND class.school_id = assigned.school_id
            WHERE assigned.school_membership_id = membership.id AND assigned.school_id = school.id
              AND assigned.ended_at IS NULL AND class.status = 'active'
          ))
        )
    )
  )
  FROM (SELECT auth.uid() AS id) actor
  WHERE actor.id IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.app_shell_context_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_shell_context_v1() TO authenticated;
NOTIFY pgrst, 'reload schema';
