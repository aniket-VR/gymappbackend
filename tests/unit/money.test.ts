import { describe, expect, it } from 'vitest';
import { BASIS_POINTS, splitInclusiveGst } from '../../src/utils/money.js';

describe('splitInclusiveGst', () => {
  it('splits a GST-inclusive price into taxable value and GST', () => {
    expect(splitInclusiveGst(11800, 1800)).toEqual({ basePaise: 10000, gstPaise: 1800 });
    // Rs 4,999 at 18%: 4999 / 1.18 = 4236.4407 -> Rs 4,236.44 + Rs 762.56
    expect(splitInclusiveGst(499900, 1800)).toEqual({ basePaise: 423644, gstPaise: 76256 });
    expect(splitInclusiveGst(105000, 500)).toEqual({ basePaise: 100000, gstPaise: 5000 });
  });

  it('charges no GST at a zero rate or on a zero amount', () => {
    expect(splitInclusiveGst(499900, 0)).toEqual({ basePaise: 499900, gstPaise: 0 });
    expect(splitInclusiveGst(0, 1800)).toEqual({ basePaise: 0, gstPaise: 0 });
  });

  it('rounds the taxable value half up', () => {
    // 1 paisa at 100%: exactly 0.5 -> 1.
    expect(splitInclusiveGst(1, 10000)).toEqual({ basePaise: 1, gstPaise: 0 });
  });

  it('always adds back up exactly and rounds to the nearest paisa', () => {
    for (const rate of [0, 1, 250, 500, 1200, 1800, 2800, 4000]) {
      for (let total = 0; total <= 5000; total += 7) {
        const { basePaise, gstPaise } = splitInclusiveGst(total, rate);
        expect(basePaise + gstPaise).toBe(total);
        expect(gstPaise).toBeGreaterThanOrEqual(0);
        // |base - exact| <= 0.5, compared in integers: |base * (B + rate) - total * B| <= (B + rate) / 2
        const denominator = BASIS_POINTS + rate;
        expect(2 * Math.abs(basePaise * denominator - total * BASIS_POINTS)).toBeLessThanOrEqual(
          denominator,
        );
      }
    }
    const largest = splitInclusiveGst(100_000_000, 4000);
    expect(largest.basePaise + largest.gstPaise).toBe(100_000_000);
  });

  it('rejects amounts and rates that are not whole, non-negative numbers', () => {
    expect(() => splitInclusiveGst(-1, 1800)).toThrow(RangeError);
    expect(() => splitInclusiveGst(10.5, 1800)).toThrow(RangeError);
    expect(() => splitInclusiveGst(100, 18.5)).toThrow(RangeError);
    expect(() => splitInclusiveGst(100, BASIS_POINTS + 1)).toThrow(RangeError);
  });
});
