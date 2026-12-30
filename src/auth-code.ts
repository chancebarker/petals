// Length of the sign-in code emailed to players. Amazon Cognito's passwordless
// EMAIL_OTP codes are 8 digits; the box's stand-in (DevAuth) matches.
// Shared by the browser and the API so they can't disagree.
export const CODE_LENGTH = 8;
