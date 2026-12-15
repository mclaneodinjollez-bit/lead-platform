// Phone numbers are stored as digits only (country code + number, no "+").
// WhatsApp providers accept this form and it avoids duplicate leads when one
// side writes "+234 801..." and the other writes "234801...".
export function normalizePhone(raw: string | null | undefined): string {
  return String(raw || '').replace(/[^0-9]/g, '');
}

// Build a human-friendly number for provider APIs that expect a leading "+".
export function toE164(raw: string | null | undefined): string {
  const digits = normalizePhone(raw);
  return digits ? `+${digits}` : '';
}

export default normalizePhone;
