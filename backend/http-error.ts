/** Base for every error that should reach the client with its own status and message. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Extra machine-readable fields merged into the JSON error body. */
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}
