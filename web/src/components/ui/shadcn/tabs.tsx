import {
  createContext,
  forwardRef,
  useContext,
  useMemo,
  type ComponentPropsWithoutRef,
  type ElementRef,
} from 'react'
import * as TabsPrimitive from '@radix-ui/react-tabs'
import { cn } from '@/lib/cn'
import { useDirection } from '@/hooks/useDirection'

// Radix's Tabs.Root defaults to dir="ltr" when the prop is omitted -- it
// does NOT inherit from the document -- and it stamps that onto a wrapper
// div around the whole tab set. So every tab panel in the app (18 files
// import this) laid itself out LTR inside the Arabic UI: headings hugged
// the wrong edge and panel grids never mirrored.
//
// This also made the RTL geometry check useless on tabbed pages. It reports
// what RTL breaks that LTR holds, and the answer was "nothing" -- not
// because the layout was sound, but because RTL was rendering byte-identical
// to LTR. A clean differential is not the same as a correct page.
//
// useDirection() is the same source app-sidebar and DirectionalIcon read.
// An explicit dir prop still wins, for the rare genuinely-physical tab set.
const Tabs = forwardRef<
  ElementRef<typeof TabsPrimitive.Root>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.Root>
>(({ dir, ...props }, ref) => {
  const direction = useDirection()
  return <TabsPrimitive.Root ref={ref} dir={dir ?? direction} {...props} />
})
Tabs.displayName = TabsPrimitive.Root.displayName

// The segmented look (the redesign's only tab style): a 36px track of 30px
// segments, the active one on the --tab-active-bg pill. What a list is told
// about its layout (`fill`, `dense`, `columns`) the triggers need too, so it
// travels by context rather than by a prop on every trigger.
type TabsListLayout = {
  /** Equal-width columns (`fill`, `columns`): labels truncate instead of widening the trigger. */
  equal: boolean
  fill: boolean
  dense: boolean
}
const TabsListContext = createContext<TabsListLayout>({ equal: false, fill: false, dense: false })

type TabsListProps = ComponentPropsWithoutRef<typeof TabsPrimitive.List> & {
  /** Triggers share the row's width equally. */
  fill?: boolean
  /** 13px labels with 4px side padding, for a narrow pane. */
  dense?: boolean
  /** A wrapping grid of this many equal columns (wins over `fill`). */
  columns?: number
}

const TabsList = forwardRef<ElementRef<typeof TabsPrimitive.List>, TabsListProps>(
  ({ className, style, fill = false, dense = false, columns, ...props }, ref) => {
    const cols = columns !== undefined && columns >= 1 ? Math.floor(columns) : undefined
    const layout = useMemo<TabsListLayout>(
      () => ({ equal: fill || cols !== undefined, fill: fill && cols === undefined, dense }),
      [fill, cols, dense],
    )
    return (
      <TabsListContext.Provider value={layout}>
        <TabsPrimitive.List
          ref={ref}
          className={cn(
            'inline-flex h-9 items-center gap-0.5 rounded-[10px] bg-muted p-[3px]',
            fill && cols === undefined && 'flex w-full',
            cols !== undefined && 'grid h-auto w-full',
            // Triggers are whitespace-nowrap, so a four- or five-tab set simply
            // ran off the side of a phone and those tabs could not be reached
            // at all. Cap the list at its container and let it scroll instead;
            // the scrollbar itself is hidden so the pill still reads as a pill.
            'max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
            className,
          )}
          style={
            cols === undefined
              ? style
              : { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, ...style }
          }
          {...props}
        />
      </TabsListContext.Provider>
    )
  },
)
TabsList.displayName = TabsPrimitive.List.displayName

const TabsTrigger = forwardRef<
  ElementRef<typeof TabsPrimitive.Trigger>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, children, title, ...props }, ref) => {
  const { equal, fill, dense } = useContext(TabsListContext)
  const label = typeof children === 'string' ? children : undefined
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      title={title ?? (equal ? label : undefined)}
      className={cn(
        'inline-flex h-[30px] items-center justify-center whitespace-nowrap rounded-[7px] px-2.5 text-sm font-medium text-muted-foreground hover:text-foreground',
        'transition-colors duration-150 motion-reduce:transition-none',
        'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
        'disabled:pointer-events-none disabled:opacity-50',
        'data-[state=active]:bg-tab-active data-[state=active]:text-foreground data-[state=active]:shadow-xs',
        dense && 'px-1 text-[13px]',
        equal && 'min-w-0',
        fill && 'flex-1',
        className,
      )}
      {...props}
    >
      {equal && label !== undefined ? <span className="truncate">{label}</span> : children}
    </TabsPrimitive.Trigger>
  )
})
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName

const TabsContent = forwardRef<
  ElementRef<typeof TabsPrimitive.Content>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn(
      'mt-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-focus-halo',
      className,
    )}
    {...props}
  />
))
TabsContent.displayName = TabsPrimitive.Content.displayName

export { Tabs, TabsList, TabsTrigger, TabsContent }
