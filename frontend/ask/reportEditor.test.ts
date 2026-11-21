// What the editor tells a person after saving: what the citation check took out of the text they saved.
import { describe, expect, it } from 'vitest';
import { savedMessage } from './ReportEditor';

describe('savedMessage', () => {
  it('says plainly when nothing was taken out', () => {
    expect(savedMessage({ removed: 0, misplaced: 0 })).toBe('Report saved.');
  });
  it('says what was taken out, in the singular and the plural', () => {
    expect(savedMessage({ removed: 1, misplaced: 0 })).toBe(
      'Report saved. Taken out: 1 citation of sources this run never found.',
    );
    expect(savedMessage({ removed: 3, misplaced: 0 })).toBe(
      'Report saved. Taken out: 3 citations of sources this run never found.',
    );
    expect(savedMessage({ removed: 0, misplaced: 1 })).toBe(
      'Report saved. Taken out: 1 mark for what people wrote outside “What people are saying”.',
    );
    expect(savedMessage({ removed: 2, misplaced: 2 })).toBe(
      'Report saved. Taken out: 2 citations of sources this run never found and 2 marks for what people wrote outside “What people are saying”.',
    );
  });
});
