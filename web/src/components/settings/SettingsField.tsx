import type { ReactNode } from 'react'

import { cn } from '@/lib/cn'

interface SettingsFieldProps {
  label: ReactNode
  /** The id of the row's one input: the label becomes a real `<label>` for it. */
  labelFor?: string
  /** An id on the label, for a control that names itself with `aria-labelledby`. */
  labelId?: string
  help?: ReactNode
  /** An id on the help, for the control's `aria-describedby`. */
  helpId?: string
  children: ReactNode
  id?: string
  /** `center` lines a one-line control up with the label and help beside it, as the canvas's Security rows do. */
  align?: 'start' | 'center'
}

const LABEL = 'block text-sm font-medium leading-[14px] text-foreground'

// One column at 800px and under, and in a narrow form column (container: SettingsPageView). The
// viewport alone can't tell: from 801px the rail and the section list take 540px, which at 820 would
// leave a two-column row an 8px control. 480 keeps two columns from a 208px control up.
const ROW =
  'grid scroll-mt-6 grid-cols-[200px_minmax(0,1fr)] items-start gap-6 border-t px-6 py-[18px] ' +
  'max-[800px]:grid-cols-1 max-[800px]:gap-2.5 max-[800px]:px-4 ' +
  '[@container_(max-width:479px)]:grid-cols-1 [@container_(max-width:479px)]:gap-2.5 [@container_(max-width:479px)]:px-4'

/**
 * A row of a `SettingsCard`: label column and control column, one column at 800px and under.
 *
 * As on the canvas, the help follows the kind of row. Beside an input (`labelFor`) the label is
 * nudged down to the input's text and the help sits under the input. Any other control (a switch,
 * a list, a group of buttons) has the help under the label.
 */
export function SettingsField({ label, labelFor, labelId, help, helpId, children, id, align = 'start' }: SettingsFieldProps) {
  const helpEl = help ? (
    // <div>, not <p>: the slot takes any node.
    <div id={helpId} className="mt-1.5 text-xs leading-4 text-muted-foreground">
      {help}
    </div>
  ) : null

  return (
    <div id={id} className={cn(ROW, align === 'center' && 'items-center')}>
      {labelFor ? (
        <label id={labelId} htmlFor={labelFor} className={cn(LABEL, 'pt-2.5 max-[800px]:pt-0 [@container_(max-width:479px)]:pt-0')}>
          {label}
        </label>
      ) : (
        <div className="min-w-0">
          <div id={labelId} className={LABEL}>
            {label}
          </div>
          {helpEl}
        </div>
      )}
      <div className="min-w-0">
        {children}
        {labelFor && helpEl}
      </div>
    </div>
  )
}
