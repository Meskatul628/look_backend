import { BadRequestError } from '../errors/app-error';

/**
 * Parses a DOB string in `dd/MM/yyyy` (with optional spaces) or ISO format
 * and enforces minimum age requirement (18+).
 */
export function parseAdultDob(dobStr: string): Date {
  const ddmmyyyy = /^(\d{2})\s*\/\s*(\d{2})\s*\/\s*(\d{4})$/.exec(dobStr.trim());
  let parsed: Date;
  if (ddmmyyyy) {
    const day = Number(ddmmyyyy[1]);
    const month = Number(ddmmyyyy[2]);
    const year = Number(ddmmyyyy[3]);
    parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      throw new BadRequestError('Invalid date of birth.');
    }
  } else {
    parsed = new Date(dobStr);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestError('Invalid date of birth format.');
    }
  }

  const now = new Date();
  const minAgeCutoff = new Date(
    Date.UTC(now.getUTCFullYear() - 18, now.getUTCMonth(), now.getUTCDate()),
  );
  if (parsed > minAgeCutoff) {
    throw new BadRequestError('You must be at least 18 years old.');
  }
  return parsed;
}
