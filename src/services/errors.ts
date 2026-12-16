import type { ApiErrorInfo } from '../types/api.ts'

/**
 * Structured error returned by Bling HTTP/validation services.
 * Intentionally carries machine-readable `status` and `code` only; user-facing
 * localized copy is resolved in `presentation/errors.ts`.
 */
export class BlingApiError extends Error implements ApiErrorInfo {
  readonly isBlingApiError = true as const
  readonly status: number
  readonly code: string
  readonly parameter?: string
  readonly title?: string

  constructor(status: number, code: string, options: { parameter?: string, title?: string } = {}) {
    super(code)
    this.name = 'BlingApiError'
    this.status = status
    this.code = code
    this.parameter = options.parameter
    this.title = options.title
  }
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: string, code?: string }
  return e.name === 'AbortError' || e.code === 'ABORT_ERR'
}
