/**
 * The shortest a new password can be: for a new user, a changed password and the first user of the setup wizard.
 * The server has the same rule (`MIN_NEW_PASSWORD_LENGTH` in `src/core/auth/auth.dto.ts`) - keep the two the same.
 * The login form does not use it: a shorter password from before the rule keeps working.
 */
export const MIN_NEW_PASSWORD_LENGTH = 8
