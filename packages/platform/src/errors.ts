export class AppError extends Error {
  readonly code: string;

  constructor(code: string, options: r<ErrorOptions>) {
    super(code, options);
    this.name = "AppError";
    this.code = code;
  }
}

export function errorFields(error: unknown): {
  errorClass: string;
  code?: string;
} {
  if (error instanceof AppError)
    return { errorClass: error.name, code: error.code };
  return { errorClass: error instanceof Error ? error.name : "UnknownError" };
}
