import { describe, expect, it } from 'vitest';
import { describeOverSizeGroups, overSizeGroups, type Signup } from '../src/contract';

const seat = (id: string, group: number | null, more: Partial<Signup> = {}) =>
  ({ id, group, roster: 'rostered', status: 'accepted', ...more }) as Signup;

describe('overSizeGroups (#410)', () => {
  it('lists groups with more than five rostered, lowest first', () => {
    const signups = [
      ...Array.from({ length: 7 }, (_, i) => seat(`a${i}`, 5)),
      ...Array.from({ length: 6 }, (_, i) => seat(`b${i}`, 2)),
      ...Array.from({ length: 5 }, (_, i) => seat(`c${i}`, 1)),
    ];
    expect(overSizeGroups(signups)).toEqual([
      { group: 2, count: 6 },
      { group: 5, count: 7 },
    ]);
  });

  it('ignores declined, benched, pending, and unassigned signups', () => {
    const signups = [
      ...Array.from({ length: 5 }, (_, i) => seat(`a${i}`, 1)),
      seat('declined', 1, { status: 'declined' }),
      seat('benched', 1, { roster: 'benched' }),
      seat('pending', 1, { roster: 'pending' }),
      seat('nogroup', null),
    ];
    expect(overSizeGroups(signups)).toEqual([]);
  });

  it('says which groups are over in plain words', () => {
    expect(describeOverSizeGroups([{ group: 3, count: 6 }])).toBe('Group 3 has 6');
    expect(
      describeOverSizeGroups([
        { group: 2, count: 6 },
        { group: 5, count: 7 },
      ]),
    ).toBe('Groups 2 and 5 have 6 and 7');
    expect(
      describeOverSizeGroups([
        { group: 1, count: 6 },
        { group: 2, count: 6 },
        { group: 3, count: 8 },
      ]),
    ).toBe('Groups 1, 2 and 3 have 6, 6 and 8');
  });
});
