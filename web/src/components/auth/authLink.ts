// The one inline-link style of the signed-out pages ("Forgot password?", "Sign in" in a sentence, the
// terms and privacy links): underlined, because in a sentence colour alone would not show it. Each use
// adds its own colour and size. A `.ts` file, so the components that use it stay components only.
export const AUTH_LINK =
  'rounded-sm underline underline-offset-[3px] hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo'
