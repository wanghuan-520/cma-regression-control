export class ValidationError extends Error {
  constructor(message, details = undefined) {
    super(message);
    this.name = "ValidationError";
    this.details = details;
  }
}

export function assert(condition, message, details = undefined) {
  if (!condition) {
    throw new ValidationError(message, details);
  }
}
