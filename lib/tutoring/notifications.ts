import { z } from 'zod';

export const notificationKind = z.enum(['lesson', 'newHomework', 'deadline']);

export const notificationKey = z.object({
  id: z.uuid(),
  kind: notificationKind,
});

export const tutorNotifications = z.array(notificationKey.extend({
  title: z.string(),
  groupName: z.string(),
  eventAt: z.iso.datetime({ offset: true }),
})).max(20);

export type TutorNotification = z.infer<typeof tutorNotifications>[number];
