/** Checks on what people type for their account. The database does the rest. */

export function cleanNickname(value) {
  return String(value ?? '').trim().toLowerCase();
}

/** Codes are shown in capitals, but people may type spaces, dashes or small letters. */
export function cleanCode(value) {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function nicknameProblem(nickname) {
  return /^[a-z0-9]{3,20}$/.test(nickname) ? null : 'A nickname needs 3 to 20 letters or numbers, with no spaces';
}

export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < 8) return 'Use at least 8 characters for the password';
  // bcrypt ignores everything after 72 bytes.
  if (new TextEncoder().encode(password).length > 72) return 'That password is too long';
  return null;
}
