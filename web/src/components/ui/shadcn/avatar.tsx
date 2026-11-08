import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react'
import * as AvatarPrimitive from '@radix-ui/react-avatar'
import { cn } from '@/lib/cn'
import { initialsOf } from '@/lib/initials'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'

// Canonical shadcn Avatar surface (Avatar / AvatarImage / AvatarFallback)
// + a sugar `name` + `size` shorthand to mirror the bespoke ./Avatar
// API so the strangler import-swap stays mechanical.

// Pixel sizes and the initials font that goes with each (spec 6.16); sm / md /
// lg stay as aliases for 24 / 32 / 40. 40 has no font in the spec, so it keeps
// the 14px lg always had. Classes are written out in full so the compiler
// finds them; a caller's className (h-16 w-16 text-xl) still wins through cn.
export type AvatarSize = 22 | 24 | 28 | 30 | 32 | 36 | 56 | 'sm' | 'md' | 'lg'

const SIZE_CLASSES: Record<AvatarSize, string> = {
  22: 'h-[22px] w-[22px] text-[11px]',
  24: 'h-6 w-6 text-[10px]',
  28: 'h-7 w-7 text-[11px]',
  30: 'h-[30px] w-[30px] text-[12px]',
  32: 'h-8 w-8 text-[12px]',
  36: 'h-9 w-9 text-[12px]',
  56: 'h-14 w-14 text-[20px]',
  sm: 'h-6 w-6 text-[10px]',
  md: 'h-8 w-8 text-[12px]',
  lg: 'h-10 w-10 text-[14px]',
}

const AvatarRoot = forwardRef<
  ElementRef<typeof AvatarPrimitive.Root>,
  ComponentPropsWithoutRef<typeof AvatarPrimitive.Root> & { size?: AvatarSize }
>(({ className, size = 'md', ...props }, ref) => (
  <AvatarPrimitive.Root
    ref={ref}
    className={cn(
      'relative flex shrink-0 overflow-hidden rounded-full bg-muted font-semibold text-foreground',
      SIZE_CLASSES[size],
      className,
    )}
    {...props}
  />
))
AvatarRoot.displayName = AvatarPrimitive.Root.displayName

const AvatarImage = forwardRef<
  ElementRef<typeof AvatarPrimitive.Image>,
  ComponentPropsWithoutRef<typeof AvatarPrimitive.Image>
>(({ className, ...props }, ref) => (
  <AvatarPrimitive.Image ref={ref} className={cn('aspect-square h-full w-full object-cover', className)} {...props} />
))
AvatarImage.displayName = AvatarPrimitive.Image.displayName

const AvatarFallback = forwardRef<
  ElementRef<typeof AvatarPrimitive.Fallback>,
  ComponentPropsWithoutRef<typeof AvatarPrimitive.Fallback>
>(({ className, ...props }, ref) => (
  <AvatarPrimitive.Fallback
    ref={ref}
    className={cn('flex h-full w-full items-center justify-center rounded-full bg-muted text-muted-foreground font-medium', className)}
    {...props}
  />
))
AvatarFallback.displayName = AvatarPrimitive.Fallback.displayName

// Convenience wrapper preserving the bespoke API. Use the raw
// AvatarRoot + AvatarImage + AvatarFallback for richer cases
// (multiple fallbacks, status dots, etc).
//
// Next to a visible name the avatar is decorative, so it is aria-hidden by
// default. A lone avatar (no name beside it) passes `standalone`: it becomes
// an image named after the person, with the name in a tooltip too.
interface ShortAvatarProps {
  src?: string
  name: string
  size?: AvatarSize
  className?: string
  standalone?: boolean
}

function Avatar({ src, name, size, className, standalone = false }: ShortAvatarProps) {
  const avatar = (
    <AvatarRoot
      size={size}
      className={className}
      {...(standalone ? { role: 'img', 'aria-label': name } : { 'aria-hidden': true })}
    >
      {src && <AvatarImage src={src} alt={name} />}
      <AvatarFallback className="font-semibold text-foreground">{initialsOf(name)}</AvatarFallback>
    </AvatarRoot>
  )
  if (!standalone) return avatar
  return (
    <Tooltip>
      <TooltipTrigger asChild>{avatar}</TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  )
}

export { Avatar, AvatarRoot, AvatarImage, AvatarFallback }
