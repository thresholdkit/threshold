/** The statuses a success is answered with. A `noContent` answer (204) has no body. */
export const successStatuses = { accepted: 202, created: 201, noContent: 204, ok: 200 } as const;

/** The statuses a failure is answered with, so that a failure is never answered as a success. */
export const failureStatuses = {
  badRequest: 400,
  conflict: 409,
  forbidden: 403,
  gone: 410,
  notFound: 404,
  paymentRequired: 402,
  tooManyRequests: 429,
  unprocessableContent: 422
} as const;
