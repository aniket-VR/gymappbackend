import { describe, expect, it } from 'vitest';
import {
  defaultGroup,
  isoWeekday,
  MAX_REPORT_RANGE_DAYS,
  periodBounds,
  periodKey,
  periodsBetween,
  rangeProblem,
  ratio,
  resolveRange,
  saleType,
  snapshotDay,
} from '../../src/modules/reports/reports.rules.js';
import { addDays } from '../../src/utils/dates.js';
import { paiseToRupees, textCell, toCsv } from '../../src/utils/csv.js';

describe('report periods', () => {
  it('numbers weekdays Monday 1 to Sunday 7', () => {
    expect(isoWeekday('2026-11-02')).toBe(1);
    expect(isoWeekday('2026-11-08')).toBe(7);
    expect(isoWeekday('2027-01-01')).toBe(5);
  });

  it('buckets dates by day, ISO week (Monday) and month', () => {
    expect(periodKey('2026-11-05', 'day')).toBe('2026-11-05');
    expect(periodKey('2026-11-02', 'week')).toBe('2026-11-02');
    expect(periodKey('2026-11-08', 'week')).toBe('2026-11-02');
    expect(periodKey('2026-11-01', 'week')).toBe('2026-10-26');
    // A week across the new year belongs to its Monday.
    expect(periodKey('2027-01-01', 'week')).toBe('2026-12-28');
    expect(periodKey('2026-11-30', 'month')).toBe('2026-11');
  });

  it('gives each bucket its first and last day', () => {
    expect(periodBounds('2026-11-02', 'week')).toEqual({ from: '2026-11-02', to: '2026-11-08' });
    expect(periodBounds('2028-02', 'month')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(periodBounds('2026-11-05', 'day')).toEqual({ from: '2026-11-05', to: '2026-11-05' });
  });

  it('lists every bucket touching the range, empty ones included', () => {
    expect(periodsBetween({ from: '2026-11-29', to: '2026-12-02' }, 'day')).toEqual([
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
    ]);
    expect(periodsBetween({ from: '2026-11-01', to: '2026-11-16' }, 'week')).toEqual([
      '2026-10-26',
      '2026-11-02',
      '2026-11-09',
      '2026-11-16',
    ]);
    expect(periodsBetween({ from: '2026-11-15', to: '2027-02-01' }, 'month')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    const year = periodsBetween({ from: '2026-01-01', to: '2026-12-31' }, 'day');
    expect(year).toHaveLength(365);
    expect(new Set(year).size).toBe(365);
  });

  it('agrees with periodKey for every day of a range', () => {
    const range = { from: '2026-10-20', to: '2027-02-10' };
    for (const group of ['day', 'week', 'month'] as const) {
      const keys = periodsBetween(range, group);
      for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
        expect(keys).toContain(periodKey(day, group));
      }
    }
  });

  it('picks a period size from the range length', () => {
    expect(defaultGroup({ from: '2026-11-01', to: '2026-12-01' })).toBe('day');
    expect(defaultGroup({ from: '2026-11-01', to: '2026-12-02' })).toBe('week');
    expect(defaultGroup({ from: '2026-11-01', to: '2027-01-31' })).toBe('week');
    expect(defaultGroup({ from: '2026-11-01', to: '2027-02-01' })).toBe('month');
  });
});

describe('report ranges', () => {
  it('defaults to the month so far, and fills in the missing end', () => {
    expect(resolveRange({}, '2026-11-17')).toEqual({ from: '2026-11-01', to: '2026-11-17' });
    expect(resolveRange({ to: '2026-10-20' }, '2026-11-17')).toEqual({
      from: '2026-10-01',
      to: '2026-10-20',
    });
    expect(resolveRange({ from: '2026-09-05' }, '2026-11-17')).toEqual({
      from: '2026-09-05',
      to: '2026-11-17',
    });
    // A from-date after today stays a valid (one-day) range.
    expect(resolveRange({ from: '2026-12-01' }, '2026-11-17')).toEqual({
      from: '2026-12-01',
      to: '2026-12-01',
    });
  });

  it(`allows at most ${MAX_REPORT_RANGE_DAYS} days, in order`, () => {
    expect(rangeProblem('2026-01-01', '2027-01-01')).toBeNull(); // 366 days
    expect(rangeProblem('2026-01-01', '2027-01-02')).toMatch(/at most/);
    expect(rangeProblem('2026-11-02', '2026-11-01')).toMatch(/before/);
    expect(rangeProblem(undefined, '2026-11-01')).toBeNull();
  });

  it("counts members on a bucket's last day, or today while it runs", () => {
    expect(snapshotDay('2026-10', 'month', '2026-11-17')).toBe('2026-10-31');
    expect(snapshotDay('2026-11', 'month', '2026-11-17')).toBe('2026-11-17');
    expect(snapshotDay('2026-12', 'month', '2026-11-17')).toBeNull();
  });
});

describe('report figures', () => {
  it('divides safely', () => {
    expect(ratio(1, 4)).toBe(0.25);
    expect(ratio(2, 3)).toBe(0.6667);
    expect(ratio(0, 0)).toBeNull();
  });

  it('classifies sales as new, renewal or returning', () => {
    expect(saleType('2026-11-01', null, 30)).toBe('NEW');
    expect(saleType('2026-11-01', '2026-10-31', 30)).toBe('RENEWAL');
    expect(saleType('2026-11-01', '2026-10-31', 0)).toBe('RENEWAL');
    expect(saleType('2026-11-02', '2026-10-31', 0)).toBe('RETURNING');
    // A gap of 30 days (1-30 November) is still a renewal with 30 grace days.
    expect(saleType('2026-12-01', '2026-10-31', 30)).toBe('RENEWAL');
    expect(saleType('2026-12-02', '2026-10-31', 30)).toBe('RETURNING');
    // Bought in advance: starts before the previous one ends.
    expect(saleType('2026-10-15', '2026-10-31', 0)).toBe('RENEWAL');
  });
});

describe('CSV export', () => {
  it('writes rupees from paise without floating-point error', () => {
    expect(paiseToRupees(0)).toBe('0.00');
    expect(paiseToRupees(5)).toBe('0.05');
    expect(paiseToRupees(123450)).toBe('1234.50');
    expect(paiseToRupees(-2001)).toBe('-20.01');
    expect(paiseToRupees(Number.MAX_SAFE_INTEGER)).toBe('90071992547409.91');
    expect(() => paiseToRupees(1.5)).toThrow(RangeError);
  });

  it('neutralises cells a spreadsheet would run as formulas', () => {
    for (const evil of ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\t=1', '\r=1']) {
      expect(textCell(evil).startsWith(`"'`)).toBe(true);
    }
    expect(textCell('Asha Patil')).toBe('"Asha Patil"');
    expect(textCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(textCell('+919800000001')).toBe(`"'+919800000001"`);
  });

  it('builds a BOM-prefixed CRLF document with typed cells', () => {
    const csv = toCsv(
      [
        {
          header: 'name',
          value: (r: { name: string; n: number | null; paise: number; ok: boolean }) => r.name,
        },
        { header: 'n', value: (r) => r.n },
        { header: 'amount_inr', value: (r) => r.paise, money: true },
        { header: 'ok', value: (r) => r.ok },
      ],
      [
        { name: '=cmd', n: -3, paise: 150050, ok: true },
        { name: 'line\nbreak', n: null, paise: -100, ok: false },
      ],
    );
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split('\r\n')).toEqual([
      '"name","n","amount_inr","ok"',
      `"'=cmd",-3,1500.50,true`,
      '"line\nbreak",,-1.00,false',
      '',
    ]);
  });
});
