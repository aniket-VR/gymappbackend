import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, planEndDate, todayIn } from '../../src/utils/dates.js';

describe('calendar dates', () => {
  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(daysBetween('2026-01-01', '2026-12-31')).toBe(364);
    expect(daysBetween('2026-03-10', '2026-03-01')).toBe(-9);
  });

  it("returns today's date in the given time zone", () => {
    const instant = new Date('2026-06-30T20:00:00Z'); // 01:30 on 1 July in India
    expect(todayIn('Asia/Kolkata', instant)).toBe('2026-07-01');
    expect(todayIn('UTC', instant)).toBe('2026-06-30');
    expect(todayIn('America/Los_Angeles', instant)).toBe('2026-06-30');
  });
});

describe('planEndDate', () => {
  it('ends day plans on day n (a 1-day pass ends the same day)', () => {
    expect(planEndDate('2026-01-10', 1, 'DAY')).toBe('2026-01-10');
    expect(planEndDate('2026-01-10', 30, 'DAY')).toBe('2026-02-08');
  });

  it('ends month plans the day before the same date n months later', () => {
    expect(planEndDate('2026-01-15', 1, 'MONTH')).toBe('2026-02-14');
    expect(planEndDate('2026-01-01', 12, 'MONTH')).toBe('2026-12-31');
    expect(planEndDate('2026-11-20', 3, 'MONTH')).toBe('2027-02-19');
  });

  it('ends on the last day of a short month instead of losing days', () => {
    expect(planEndDate('2026-01-31', 1, 'MONTH')).toBe('2026-02-28');
    expect(planEndDate('2028-01-31', 1, 'MONTH')).toBe('2028-02-29');
    expect(planEndDate('2026-03-31', 1, 'MONTH')).toBe('2026-04-30');
    expect(planEndDate('2026-01-29', 1, 'MONTH')).toBe('2026-02-28');
    expect(planEndDate('2026-01-28', 1, 'MONTH')).toBe('2026-02-27');
  });

  it('back-to-back month plans leave no gap and no overlap', () => {
    let start = '2026-01-31';
    for (let i = 0; i < 24; i++) {
      const end = planEndDate(start, 1, 'MONTH');
      expect(end >= start).toBe(true);
      start = addDays(end, 1);
    }
    expect(start.startsWith('2028-')).toBe(true);
  });
});
