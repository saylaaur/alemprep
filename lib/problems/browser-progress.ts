import { parseProgress, type LessonProgress } from '@/lib/lessons/progress';

export type LegacyBankAnswer = {
  id: string;
  previousId: string;
  options: readonly number[];
  multi?: boolean;
};

type ReadableStorage = Pick<Storage, 'getItem' | 'key' | 'length'>;

export function bankProgressKey(topicKey: string): string {
  return `${topicKey}:v2`;
}

function translateAnswer(value: number, { options, multi }: LegacyBankAnswer): number | undefined {
  if (!multi) {
    const option = options[value];
    return option !== undefined && option >= 0 ? option : undefined;
  }

  if (value <= 0 || value >= 1 << options.length) return undefined;
  let mask = 0;
  for (const [oldIndex, newIndex] of options.entries()) {
    if ((value & (1 << oldIndex)) === 0) continue;
    if (newIndex < 0) return undefined;
    mask |= 1 << newIndex;
  }
  return mask;
}

/** Read the topic-wide progress, importing only verified V1 option mappings. */
export function loadBankProgress(storage: ReadableStorage, topicKey: string, legacy: LegacyBankAnswer[]): LessonProgress {
  const current = parseProgress(storage.getItem(bankProgressKey(topicKey)));
  const pending = legacy.filter(({ id }) => current.answers[id] === undefined);
  if (pending.length === 0) return current;

  const prefix = `${topicKey}:set`;
  const previousAnswers = new Map<string, number | null>();
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix) || !/^\d+:v1$/.test(key.slice(prefix.length))) continue;
    const progress = parseProgress(storage.getItem(key));
    for (const [id, answer] of Object.entries(progress.answers)) {
      const existing = previousAnswers.get(id);
      previousAnswers.set(id, existing === undefined || existing === answer ? answer : null);
    }
  }

  const answers = { ...current.answers };
  for (const mapping of pending) {
    const saved = previousAnswers.get(mapping.previousId);
    if (typeof saved !== 'number') continue;
    const translated = translateAnswer(saved, mapping);
    if (translated !== undefined) answers[mapping.id] = translated;
  }
  return { ...current, answers };
}
