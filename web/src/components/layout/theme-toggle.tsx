import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react'
import { useTranslation } from 'react-i18next'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { Check } from 'lucide-react'

import { useTheme, type ThemeMode } from './theme-provider'
import { THEME_MODE_ICON, THEME_MODE_LABEL, THEME_MODES } from './themeCycle'
import { Button } from '@/components/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu'
import { useDirection } from '@/hooks/useDirection'
import { cn } from '@/lib/cn'

/**
 * The header's theme control: a menu of Light, Dark and System, the current mode checked
 * (QA 2026-11-04 #17.4: a one-button cycle gave no hint of the next step). The button shows the
 * stored mode's icon and names it ("Theme: System").
 */
export function ThemeToggle() {
  const { mode } = useTheme()
  const Icon = THEME_MODE_ICON[mode]
  const label = useThemeLabel()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} title={label}>
          <Icon className="h-4 w-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        <ThemeModes />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The same choice as an item of another menu (the document viewer's More menu, where a narrow
 * viewer has no room for the header button): "Theme: <mode>" opens the three modes as a submenu
 * (QA review X Minor 8; it was one item that stepped to the next mode).
 */
export function ThemeMenuSub({ 'data-testid': testId }: { 'data-testid'?: string }) {
  const { mode } = useTheme()
  const Icon = THEME_MODE_ICON[mode]
  const label = useThemeLabel()
  // In Arabic the submenu opens to the inline start (Radix reads the direction), so the trailing
  // chevron the primitive draws (a ChevronRight) is mirrored to point that way, as DirectionalIcon
  // does (ADR 0108).
  const rtl = useDirection() === 'rtl'
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid={testId} className={cn(rtl && '[&>svg:last-child]:-scale-x-100')}>
        <Icon aria-hidden />
        {label}
      </DropdownMenuSubTrigger>
      {/* Portalled: the parent menu's content clips (overflow-hidden) and animates (a transform). */}
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="min-w-40">
          <ThemeModes />
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  )
}

// "Theme: System": one interpolated string, not two translations joined.
function useThemeLabel(): string {
  const { t } = useTranslation('common')
  const { mode } = useTheme()
  return t('theme.toggle_with_mode', { mode: t(THEME_MODE_LABEL[mode]) })
}

// Light, Dark and System as a radio group, the stored mode checked.
function ThemeModes() {
  const { t } = useTranslation('common')
  const { mode, setMode } = useTheme()
  return (
    <DropdownMenuRadioGroup value={mode} onValueChange={(v) => setMode(v as ThemeMode)}>
      {THEME_MODES.map((m) => {
        const ItemIcon = THEME_MODE_ICON[m]
        return (
          <ThemeItem key={m} value={m}>
            <ItemIcon aria-hidden />
            {t(THEME_MODE_LABEL[m])}
          </ThemeItem>
        )
      })}
    </DropdownMenuRadioGroup>
  )
}

// A radio item with a check at the inline end (the shared RadioItem marks the choice with a dot
// at the start, where this menu shows each mode's icon). Same geometry as DropdownMenuItem.
const ThemeItem = forwardRef<
  ElementRef<typeof DropdownMenuPrimitive.RadioItem>,
  ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.RadioItem>
>(({ className, children, ...props }, ref) => (
  <DropdownMenuPrimitive.RadioItem
    ref={ref}
    className={cn(
      'relative flex min-h-8 cursor-default select-none items-center gap-2 rounded-[6px] py-1.5 ps-2 pe-8 text-sm outline-none transition-colors',
      'focus:bg-accent focus:text-accent-foreground',
      '[&_svg]:pointer-events-none [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0',
      className,
    )}
    {...props}
  >
    {children}
    <span className="absolute end-2 flex h-4 w-4 items-center justify-center">
      <DropdownMenuPrimitive.ItemIndicator>
        <Check aria-hidden />
      </DropdownMenuPrimitive.ItemIndicator>
    </span>
  </DropdownMenuPrimitive.RadioItem>
))
ThemeItem.displayName = 'ThemeItem'
