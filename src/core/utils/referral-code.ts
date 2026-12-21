// Preserve the unique database keys so previously shared codes and earned rewards stay valid.
export function displayReferralCode(storedCode: string): string {
  return storedCode.replace(/^TUKI/, 'LOOK');
}

export function storedReferralCode(input: string): string {
  return input.trim().toUpperCase().replace(/^LOOK/, 'TUKI');
}
