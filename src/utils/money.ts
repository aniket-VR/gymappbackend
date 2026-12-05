// Money is always an integer number of paise (1 rupee = 100 paise). Never use floats for amounts.

/** GST rates are stored in basis points: 1800 = 18%. */
export const BASIS_POINTS = 10_000;

export interface GstSplit {
  /** Taxable value. */
  basePaise: number;
  /** GST portion (CGST + SGST, or IGST). */
  gstPaise: number;
}

/**
 * Splits a GST-inclusive amount into its taxable value and GST, rounding the taxable value to
 * the nearest paisa. The parts always add back up to the original amount exactly.
 */
export function splitInclusiveGst(totalPaise: number, rateBps: number): GstSplit {
  if (!Number.isSafeInteger(totalPaise) || totalPaise < 0) {
    throw new RangeError(`totalPaise must be a non-negative integer, got ${totalPaise}`);
  }
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > BASIS_POINTS) {
    throw new RangeError(
      `rateBps must be an integer between 0 and ${BASIS_POINTS}, got ${rateBps}`,
    );
  }
  // Integer arithmetic: base = round(total * 10000 / (10000 + rate)), ties rounded up.
  const denominator = BASIS_POINTS + rateBps;
  const basePaise = Math.floor((2 * totalPaise * BASIS_POINTS + denominator) / (2 * denominator));
  return { basePaise, gstPaise: totalPaise - basePaise };
}
