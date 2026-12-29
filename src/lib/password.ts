// Password rules — should mirror Supabase Auth (Authentication → Sign In /
// Providers → Email): minst 8 tecken, "Letters and digits" (a–z/A–Z + 0–9,
// same character classes as Supabase). Supabase rejects weaker passwords anyway;
// this check gives a clear error right in the form.
export const PASSWORD_MIN_LENGTH = 8;

export function isPasswordValid(password: string): boolean {
  return (
    password.length >= PASSWORD_MIN_LENGTH &&
    /[A-Za-z]/.test(password) &&
    /\d/.test(password)
  );
}
