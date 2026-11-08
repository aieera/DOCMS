// A stand-in for the router Link, shared by the clause detail tests (not a test itself).
import { forwardRef } from 'react'

type MockLinkProps = React.ComponentPropsWithoutRef<'a'> & { to?: string; params?: Record<string, string> }

/** The router Link as a plain anchor whose href has the `$param` segments filled in. */
export const MockLink = forwardRef<HTMLAnchorElement, MockLinkProps>(({ children, to, params, ...rest }, ref) => (
  <a ref={ref} href={(to ?? '').replace(/\$(\w+)/g, (_m, key: string) => params?.[key] ?? '')} {...rest}>
    {children}
  </a>
))
MockLink.displayName = 'MockLink'
