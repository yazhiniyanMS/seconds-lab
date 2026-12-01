/** Typed error with a stable machine-readable code, surfaced by CLI, API and MCP. */
export class BrainError extends Error {
  code: string;
  details?: unknown;
  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'BrainError';
    this.code = code;
    this.details = details;
  }
}

export const err = (code: string, message: string, details?: unknown) => new BrainError(code, message, details);
