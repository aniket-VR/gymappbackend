/**
 * Indian GSTIN: 2-digit state code, 10-character PAN, entity number, 'Z', check character.
 * The check character is a base-36 weighted checksum of the first 14 characters.
 */
const CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function gstinCheckCharacter(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const product = CHARSET.indexOf(first14.charAt(i)) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARSET.charAt((36 - (sum % 36)) % 36);
}

export function isValidGstin(value: string): boolean {
  return FORMAT.test(value) && gstinCheckCharacter(value.slice(0, 14)) === value.charAt(14);
}
