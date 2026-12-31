import { ago, toDate } from './ago';

describe('ago', () => {
  const now = Date.UTC(2026, 11, 31, 12, 0, 0);

  it('reads a time without a zone as UTC', () => {
    expect(toDate('2026-12-31T11:00:00')?.getTime()).toBe(now - 3600_000);
    expect(toDate('2026-12-31T12:00:00+01:00')?.getTime()).toBe(now - 3600_000);
    expect(toDate('')).toBeNull();
    expect(toDate('not a time')).toBeNull();
  });

  it('says how long ago in words', () => {
    expect(ago('2026-12-31T11:59:40', now)).toBe('just now');
    expect(ago('2026-12-31T11:15:00', now)).toBe('45 minutes ago');
    expect(ago('2026-12-30T12:00:00', now)).toBe('yesterday');
    expect(ago('2026-12-10T12:00:00', now)).toBe('3 weeks ago');
    expect(ago(null, now)).toBe('');
  });
});
