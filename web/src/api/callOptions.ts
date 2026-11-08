import type { AxiosRequestConfig } from 'axios'

/** What a caller may ask of a request: silence, when it reports the failure itself (PF-18). */
export type CallOptions = { suppressErrorToast?: boolean }

/**
 * The silence of every auth and settings call: the page reports the one failure itself. Typed for both
 * ends, an API function's `opts` and the axios config the shared client reads it from.
 */
export const SILENT: CallOptions & AxiosRequestConfig = { suppressErrorToast: true }
