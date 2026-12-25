/**
 * Customer addresses are stored as { line1, line2, landmark, pincode }, though
 * some records may hold a plain string. React throws if handed the object
 * directly, so always format before rendering or searching.
 */
export function formatAddress(address) {
  if (!address) return '';
  if (typeof address === 'string') return address;
  return [address.line1, address.line2, address.landmark, address.pincode].filter(Boolean).join(', ');
}
