const uuid = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const LONGEST_USER_ID_LENGTH = 59;
const LONGEST_USER_ID = "u".repeat(LONGEST_USER_ID_LENGTH);
const UUID_LENGTH = 36;

// The database and subjectSchema must agree on every one of these.
export const acceptedSubjects = [`key:${uuid}`, "user:1", "user:auth0|a.b@example.com", `user:${LONGEST_USER_ID}`];

export const refusedSubjects = [
  "",
  "key:",
  "key:abc",
  `key:${uuid.toUpperCase()}`,
  `key:${"-".repeat(UUID_LENGTH)}`,
  `key:${uuid}\n`,
  `key:${uuid}x`,
  "user:",
  "user: ",
  "user:a b",
  "user:1\n",
  "user:a\nb",
  "user:\u007f",
  "user:\u00e9",
  `user:${LONGEST_USER_ID}u`,
  "group:a",
  " user:1",
  "USER:1"
];
