import storedMappings from './legacy-bank-progress.json';
import type { LegacyBankAnswer } from './browser-progress';

// V1 used displayed option positions from the old bank, saved under per-set keys.
const mappings: Record<string, Omit<LegacyBankAnswer, 'id'>> = storedMappings;

export function legacyAnswersForSet(problems: { id: string }[]): LegacyBankAnswer[] {
  return problems.flatMap(({ id }) => {
    const mapping = mappings[id];
    return mapping ? [{ id, ...mapping }] : [];
  });
}
