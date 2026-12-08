import { describe, expect, it } from 'vitest';
import { bankProgressKey, loadBankProgress } from './browser-progress';

const topicKey = 'alemprep:topic:pupil:topic';

function localStorage(entries: Record<string, Record<string, number>>) {
  const keys = Object.keys(entries);
  return {
    length: keys.length,
    key: (index: number) => keys[index] ?? null,
    getItem: (key: string) => entries[key] === undefined ? null : JSON.stringify({ answers: entries[key] }),
  };
}

describe('problem bank progress', () => {
  it('preserves new answers, migrates matching V1 answers across sets, and isolates accounts', () => {
    const storage = localStorage({
      [bankProgressKey(topicKey)]: { current: 0 },
      [topicKey + ':set1:v1']: { current: 2, old: 1, mask: 5 },
      'alemprep:topic:other:topic:set1:v1': { fromOther: 1 },
    });
    expect(loadBankProgress(storage, topicKey, [
      { id: 'current', previousId: 'current', options: [0, 1, 2, 3] },
      { id: 'moved', previousId: 'old', options: [-1, 3, 0, 2] },
      { id: 'mask', previousId: 'mask', options: [2, 0, 1, -1], multi: true },
      { id: 'other', previousId: 'fromOther', options: [0, 1, 2, 3] },
    ]).answers).toEqual({ current: 0, moved: 3, mask: 6 });
  });

  it('avoids regrading removed choices, unknown questions, and conflicting legacy answers', () => {
    const storage = localStorage({
      [topicKey + ':set0:v1']: { removed: 0, changed: 1, duplicate: 0, mask: 9 },
      [topicKey + ':set1:v1']: { duplicate: 1 },
    });
    expect(loadBankProgress(storage, topicKey, [
      { id: 'removed', previousId: 'removed', options: [-1, 0, 1, 2] },
      { id: 'duplicate', previousId: 'duplicate', options: [0, 1, 2, 3] },
      { id: 'mask', previousId: 'mask', options: [0, 1, 2, -1], multi: true },
    ]).answers).toEqual({});
  });
});
