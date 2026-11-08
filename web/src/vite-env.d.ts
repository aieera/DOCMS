/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The tenant the sign-in form starts on when neither a link nor this device names one. */
  readonly VITE_DEFAULT_TENANT?: string
  /** Footer links on the sign-in pages: each line is omitted while its URL is unset. */
  readonly VITE_TERMS_URL?: string
  readonly VITE_PRIVACY_URL?: string
}
