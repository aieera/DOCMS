import type { ReactNode } from 'react'
import { DirectionProvider } from '@radix-ui/react-direction'

import { useDirection } from '@/hooks/useDirection'

// Radix primitives read their reading direction from a DirectionProvider
// context and otherwise default to LTR -- they do NOT inherit it from the
// document. Mounting this once, above the router and the toaster, makes every
// Radix primitive that omits `dir` (Tabs, Select, DropdownMenu, Popover,
// Slider, ...) follow the active locale, and re-render when it flips.
// useDirection() is the same source the sidebar, DirectionalIcon and the
// Tabs wrapper read.
export function DirectionRoot({ children }: { children: ReactNode }) {
  return <DirectionProvider dir={useDirection()}>{children}</DirectionProvider>
}
