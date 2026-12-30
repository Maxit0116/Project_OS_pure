export class AtlasError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "AtlasError";
  }
}

export class NotFoundError extends AtlasError {
  constructor(message: string) {
    super("not_found", message);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends AtlasError {
  constructor(message: string) {
    super("conflict", message);
    this.name = "ConflictError";
  }
}

export class CancelledError extends AtlasError {
  constructor(message = "operation cancelled") {
    super("cancelled", message);
    this.name = "CancelledError";
  }
}
