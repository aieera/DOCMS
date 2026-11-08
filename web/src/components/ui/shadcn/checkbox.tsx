import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ElementRef,
} from 'react'
import * as CheckboxPrimitive from '@radix-ui/react-checkbox'
import { Check, Minus } from 'lucide-react'
import { cn } from '@/lib/cn'

// Canonical shadcn Checkbox on the redesign's form-control surface: a 16px box
// (18px at `size="lg"`), 4px radius, the outline fill and the xs shadow; it
// fills with the primary colour once checked or indeterminate. Pass
// `checked="indeterminate"` for the mixed state (aria-checked="mixed", Minus
// icon); `name` inside a <form> posts through Radix's hidden input.
//
// `peer` lets a sibling <Label> pick up the disabled state (Label's
// `peer-disabled:` hooks). Give the box an accessible name: a <Label htmlFor>
// with a matching `id`, or `aria-label`.

type CheckboxSize = 'md' | 'lg'

const BOX_SIZE: Record<CheckboxSize, string> = {
  md: 'h-4 w-4',
  lg: 'h-[18px] w-[18px]',
}

const ICON_SIZE: Record<CheckboxSize, string> = {
  md: 'h-3 w-3',
  lg: 'h-3.5 w-3.5',
}

// `hitArea` (QA #18): the control itself is 24x24, the size a pointer hits and a target-size check
// measures, with the same box drawn in its middle (a named group, `cb`, carries the state and the
// focus to it). For a checkbox with no label beside it to share its target: a table's row boxes.
const HitAreaCheckbox = forwardRef<
  ElementRef<typeof CheckboxPrimitive.Root>,
  ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root> & { size: CheckboxSize }
>(({ className, size, checked, ...props }, ref) => (
  <CheckboxPrimitive.Root
    ref={ref}
    checked={checked}
    className={cn(
      'group/cb peer grid size-6 shrink-0 place-items-center rounded-md',
      'focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50',
      className,
    )}
    {...props}
  >
    <span
      aria-hidden="true"
      className={cn(
        'grid place-items-center rounded-[4px] border border-input bg-outline-bg shadow-xs',
        BOX_SIZE[size],
        'transition-colors duration-150 motion-reduce:transition-none',
        'group-data-[state=checked]/cb:border-primary group-data-[state=checked]/cb:bg-primary group-data-[state=checked]/cb:text-primary-foreground',
        'group-data-[state=indeterminate]/cb:border-primary group-data-[state=indeterminate]/cb:bg-primary group-data-[state=indeterminate]/cb:text-primary-foreground',
        'group-focus-visible/cb:ring-1 group-focus-visible/cb:ring-ring group-focus-visible/cb:shadow-focus-halo',
      )}
    >
      <CheckboxPrimitive.Indicator className="flex items-center justify-center text-current">
        {checked === 'indeterminate' ? <Minus className={ICON_SIZE[size]} /> : <Check className={ICON_SIZE[size]} />}
      </CheckboxPrimitive.Indicator>
    </span>
  </CheckboxPrimitive.Root>
))
HitAreaCheckbox.displayName = 'HitAreaCheckbox'

const Checkbox = forwardRef<
  ElementRef<typeof CheckboxPrimitive.Root>,
  ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root> & { size?: CheckboxSize; hitArea?: boolean }
>(({ className, size = 'md', checked, hitArea = false, ...props }, ref) => hitArea ? (
  <HitAreaCheckbox ref={ref} size={size} checked={checked} className={className} {...props} />
) : (
  <CheckboxPrimitive.Root
    ref={ref}
    checked={checked}
    className={cn(
      'peer shrink-0 rounded-[4px] border border-input bg-outline-bg shadow-xs',
      BOX_SIZE[size],
      'transition-colors duration-150 motion-reduce:transition-none',
      'data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground',
      'data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground',
      'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
      'disabled:pointer-events-none disabled:opacity-50',
      className,
    )}
    {...props}
  >
    <CheckboxPrimitive.Indicator className="flex items-center justify-center text-current">
      {checked === 'indeterminate' ? (
        <Minus className={ICON_SIZE[size]} />
      ) : (
        <Check className={ICON_SIZE[size]} />
      )}
    </CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
))
Checkbox.displayName = CheckboxPrimitive.Root.displayName

export { Checkbox }
