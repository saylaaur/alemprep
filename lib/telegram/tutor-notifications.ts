import { z } from 'zod';
import { tutorLocale } from '@/lib/tutoring/contracts';
import { notificationKey } from '@/lib/tutoring/notifications';
import { escapeHtml } from './messages';

export const tutorTelegramDeliveries = z.array(notificationKey.extend({
  claimId: z.uuid(),
  chatId: z.number().int().positive(),
  locale: tutorLocale,
  title: z.string(),
  eventAt: z.iso.datetime({ offset: true }),
})).max(60);

type Delivery = z.infer<typeof tutorTelegramDeliveries>[number];

const copy = {
  ru: {
    lesson: 'Урок скоро начнётся',
    newHomework: 'Новая домашняя работа',
    deadline: 'Приближается срок сдачи',
    lessonTime: 'Начало',
    dueTime: 'Сдать до',
    openLesson: 'Подключиться к уроку',
    openHomework: 'Открыть задание',
  },
  kk: {
    lesson: 'Сабақ жақында басталады',
    newHomework: 'Жаңа үй тапсырмасы',
    deadline: 'Тапсыру мерзімі жақындады',
    lessonTime: 'Басталу уақыты',
    dueTime: 'Тапсыру мерзімі',
    openLesson: 'Сабаққа қосылу',
    openHomework: 'Тапсырманы ашу',
  },
} as const;

export function tutorTelegramMessage(delivery: Delivery, origin: string) {
  const labels = copy[delivery.locale];
  const lesson = delivery.kind === 'lesson';
  const target = lesson ? `lessons/${delivery.id}/meet` : `homework/${delivery.id}`;
  const when = new Intl.DateTimeFormat(delivery.locale, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Almaty',
  }).format(new Date(delivery.eventAt));

  return {
    text: `<b>${labels[delivery.kind]}</b>\n${escapeHtml(delivery.title)}\n${lesson ? labels.lessonTime : labels.dueTime} · ${when}`,
    button: {
      text: lesson ? labels.openLesson : labels.openHomework,
      url: new URL(`/${delivery.locale}/tutoring/${target}`, origin).href,
    },
  };
}
