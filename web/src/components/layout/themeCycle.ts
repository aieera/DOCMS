// The theme modes, shared by the header's ThemeToggle menu and by the submenu that carries them
// in another menu (ThemeMenuSub: the document viewer's More menu when the viewer is narrow). A
// `.ts` file so the maps can be shared without a react-refresh warning.
import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react'

import type { ThemeMode } from './theme-provider'

/** The modes in the order the header's menu lists them. */
export const THEME_MODES: readonly ThemeMode[] = ['light', 'dark', 'system']

/** Each mode's name, a `common` key. */
export const THEME_MODE_LABEL: Readonly<Record<ThemeMode, string>> = {
  light: 'theme.light',
  dark: 'theme.dark',
  system: 'theme.system',
}

// The icon shows the stored MODE, not the resolved theme: "system" on a dark OS renders the dark
// colours, and an icon that followed them would hide that the OS is in charge.
export const THEME_MODE_ICON: Readonly<Record<ThemeMode, LucideIcon>> = {
  light: Sun,
  dark: Moon,
  system: Monitor,
}
