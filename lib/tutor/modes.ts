/** Режимы ИИ-репетитора и ограничения — без серверных зависимостей, можно импортировать в браузерный код. */
export const TUTOR_MODES = ['hint', 'explain', 'simpler', 'ask'] as const;
export type TutorMode = (typeof TUTOR_MODES)[number];
export type TutorLocale = 'ru' | 'kk';
export const TUTOR_MAX_QUESTION_LENGTH = 300;
