/** Error type that maps directly to an HTTP response. */
export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const badRequest = (message, fieldErrors, extra = {}) =>
  new HttpError(400, 'VALIDATION_ERROR', message, { ...extra, ...(fieldErrors ? { fieldErrors } : {}) });
export const unauthorized = (message = 'Authentication required.') =>
  new HttpError(401, 'UNAUTHENTICATED', message);
export const forbidden = (message = 'You do not have permission for this action.', code = 'FORBIDDEN') =>
  new HttpError(403, code, message);
export const notFound = (message = 'Record not found.') => new HttpError(404, 'NOT_FOUND', message);
export const conflict = (code, message, extra = {}) => new HttpError(409, code, message, extra);

/**
 * Collects field-specific validation errors (REQ-UI-04) and throws them together.
 */
export class FieldErrors {
  constructor() {
    this.errors = {};
  }
  add(field, message) {
    if (!this.errors[field]) this.errors[field] = message;
    return this;
  }
  get empty() {
    return Object.keys(this.errors).length === 0;
  }
  throwIfAny(message = 'Please correct the highlighted fields.') {
    if (!this.empty) throw badRequest(message, this.errors);
  }
}

/** Wraps an async route handler so rejections reach the error middleware. */
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
