import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ElementRef,
} from 'react'
import * as SwitchPrimitive from '@radix-ui/react-switch'
import { cn } from '@/lib/cn'

// Canonical shadcn Switch on the redesign's form-control surface: a 34x20
// pill track (neutral off, primary on) with a 16px thumb that slides 14px
// toward the inline end (so it reverses under `rtl:`). `peer` lets a sibling
// <Label> pick up the disabled state. Give the switch an accessible name: a
// <Label htmlFor> with a matching `id`, or `aria-label`.

const Switch = forwardRef<
  ElementRef<typeof SwitchPrimitive.Root>,
  ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    className={cn(
      'peer inline-flex h-5 w-[34px] shrink-0 items-center rounded-full p-0.5',
      'data-[state=unchecked]:bg-input data-[state=checked]:bg-primary',
      'transition-colors duration-150 motion-reduce:transition-none',
      'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
      'disabled:pointer-events-none disabled:opacity-50',
      className,
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        'pointer-events-none block h-4 w-4 rounded-full bg-background shadow-xs',
        'dark:bg-foreground dark:data-[state=checked]:bg-primary-foreground',
        'transition-transform motion-reduce:transition-none',
        'data-[state=checked]:translate-x-3.5 rtl:data-[state=checked]:-translate-x-3.5',
      )}
    />
  </SwitchPrimitive.Root>
))
Switch.displayName = SwitchPrimitive.Root.displayName

export { Switch }
