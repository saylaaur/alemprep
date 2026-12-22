import { defineRouting } from 'next-intl/routing';
import { createNavigation } from 'next-intl/navigation';
import { defaultLocale, locales } from './locales';

export const routing = defineRouting({
  locales,
  defaultLocale,
  localePrefix: 'always',
  pathnames: {
    '/': '/',
    '/login': '/login',
    '/onboarding': '/onboarding',
    '/dashboard': '/dashboard',
    '/practice': '/practice',
    '/materials': '/materials',
    '/videos': '/videos',
    '/videos/[lesson]': '/videos/[lesson]',
    '/library': '/library',
    '/library/[book]': '/library/[book]',
    '/problems': '/problems',
    '/problems/[topic]': '/problems/[topic]',
    '/review': '/review',
    '/subjects': '/subjects',
    '/subjects/[subject]': '/subjects/[subject]',
    '/practice/topic/[topic]': '/practice/topic/[topic]',
    '/full-practice': '/full-practice',
    '/diagnostic': '/diagnostic',
    '/weekly': '/weekly',
    '/progress': '/progress',
    '/settings': '/settings',
    '/teacher': '/teacher',
    '/tutoring': '/tutoring',
    '/tutoring/groups/[groupId]/homework': '/tutoring/groups/[groupId]/homework',
    '/tutoring/groups/[groupId]/progress': '/tutoring/groups/[groupId]/progress',
    '/tutoring/groups/[groupId]/boards': '/tutoring/groups/[groupId]/boards',
    '/tutoring/groups/[groupId]/recordings': '/tutoring/groups/[groupId]/recordings',
    '/tutoring/groups/[groupId]/attendance': '/tutoring/groups/[groupId]/attendance',
    '/tutoring/lessons/[lessonId]/board': '/tutoring/lessons/[lessonId]/board',
    '/tutoring/lessons/[lessonId]/board/present': '/tutoring/lessons/[lessonId]/board/present',
    '/tutoring/lessons/[lessonId]/recording': '/tutoring/lessons/[lessonId]/recording',
    '/tutoring/lessons/[lessonId]/attendance': '/tutoring/lessons/[lessonId]/attendance',
    '/tutoring/homework/[workId]': '/tutoring/homework/[workId]',
    '/teacher/groups/[groupId]': '/teacher/groups/[groupId]',
    '/join-class': '/join-class',
    '/join': '/join',
    '/visualization': '/visualization',
  },
});

export type Locale = (typeof routing.locales)[number];

export const { Link, redirect, usePathname, useRouter, getPathname } =
  createNavigation(routing);
