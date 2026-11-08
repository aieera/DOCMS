import { useTranslation } from 'react-i18next'

import { useTheme, type ThemeMode } from '@/components/layout/theme-provider'
import { THEME_MODES } from '@/components/layout/themeCycle'
import { cn } from '@/lib/cn'

// The preview of each mode in fixed colours (SP6 spec 5.4: background, bar, lines). They show what
// the mode looks like, so they do not follow the theme the page is in.
const PREVIEW: Readonly<Record<ThemeMode, { bg: string; bar: string; line: string }>> = {
  light: { bg: '#ffffff', bar: '#171717', line: '#e5e5e5' },
  dark: { bg: '#0a0a0a', bar: '#e5e5e5', line: '#404040' },
  system: { bg: '#f5f5f5', bar: '#525252', line: '#d4d4d4' },
}

// "Match system" is this card's word for the mode the header menu calls "System" (PF-38).
const LABEL_KEYS: Readonly<Record<ThemeMode, string>> = {
  light: 'theme.light',
  dark: 'theme.dark',
  system: 'settings.prefs.theme_system',
}

/**
 * The theme as three cards (SP6 spec 5.4): a group of `aria-pressed` buttons, the stored mode
 * pressed. A choice applies at once through `setMode` and never joins the page's draft: it is an
 * action on this device, not a value to save.
 *
 * `labelledBy` is the id of the row's label, which names the group.
 */
export function ThemeCards({ labelledBy }: { labelledBy: string }) {
  const { t } = useTranslation('common')
  const { mode, setMode } = useTheme()
  return (
    <div role="group" aria-labelledby={labelledBy} className="flex gap-3">
      {THEME_MODES.map((m) => {
        const pressed = mode === m
        const { bg, bar, line } = PREVIEW[m]
        return (
          <button
            key={m}
            type="button"
            aria-pressed={pressed}
            onClick={() => setMode(m)}
            className={cn(
              'flex min-w-0 flex-1 flex-col gap-2 rounded-[10px] border bg-card p-2 text-start text-[13px] font-medium leading-4 text-foreground',
              'transition-colors motion-reduce:transition-none hover:bg-accent',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:shadow-focus-halo',
              pressed ? 'border-foreground ring-1 ring-foreground' : 'border-border',
            )}
          >
            <span
              aria-hidden
              className="flex h-14 w-full flex-col justify-center gap-1.5 rounded-sm border border-border px-2.5"
              style={{ background: bg }}
            >
              <span className="h-1.5 rounded-sm" style={{ width: '60%', background: bar }} />
              <span className="h-1 rounded-sm" style={{ width: '85%', background: line }} />
              <span className="h-1 rounded-sm" style={{ width: '70%', background: line }} />
            </span>
            <span className="[overflow-wrap:anywhere]">{t(LABEL_KEYS[m])}</span>
          </button>
        )
      })}
    </div>
  )
}
