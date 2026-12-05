import { describe, expect, it } from 'vitest';
import { ageOn, creditStatus, sessionDateProblem } from '../../src/modules/pt/pt.rules.js';

const credit = {
  startDate: '2026-03-01',
  endDate: '2026-03-30',
  cancelled: false,
  sessionsTotal: 10,
  sessionsUsed: 3,
};

describe('creditStatus', () => {
  it('follows dates and remaining sessions', () => {
    expect(creditStatus(credit, '2026-02-28')).toBe('UPCOMING');
    expect(creditStatus(credit, '2026-03-01')).toBe('ACTIVE');
    expect(creditStatus(credit, '2026-03-30')).toBe('ACTIVE');
    expect(creditStatus(credit, '2026-03-31')).toBe('EXPIRED');
    expect(creditStatus({ ...credit, sessionsUsed: 10 }, '2026-03-10')).toBe('USED_UP');
    expect(creditStatus({ ...credit, cancelled: true }, '2026-03-10')).toBe('CANCELLED');
  });
});

describe('sessionDateProblem', () => {
  const check = (date: string, frozen: { startDate: string; endDate: string }[] = []) =>
    sessionDateProblem(credit, date, '2026-03-20', '2026-03-13', frozen);

  it('accepts today and the last 7 days within the validity', () => {
    expect(check('2026-03-20')).toBeNull();
    expect(check('2026-03-13')).toBeNull();
  });

  it('refuses future, too-old, out-of-validity and frozen dates', () => {
    expect(check('2026-03-21')).toMatch(/in advance/);
    expect(check('2026-03-12')).toMatch(/7 days/);
    expect(sessionDateProblem(credit, '2026-03-31', '2026-04-02', '2026-03-26', [])).toMatch(
      /validity/,
    );
    expect(check('2026-03-15', [{ startDate: '2026-03-15', endDate: '2026-03-16' }])).toMatch(
      /frozen/,
    );
  });
});

describe('ageOn', () => {
  it('counts whole years, birthdays included', () => {
    expect(ageOn('1995-08-21', '2026-08-20')).toBe(30);
    expect(ageOn('1995-08-21', '2026-08-21')).toBe(31);
    expect(ageOn('2000-02-29', '2026-02-28')).toBe(25);
  });
});
