import { Fragment, forwardRef, useId, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { AlignLeft, ChevronLeft, ChevronRight, Eraser, FileText, Minus, PanelLeft, PanelRight, Plus, Search, Stamp } from 'lucide-react'

import { SegmentedControl, type SegmentOption } from '@/components/ui/SegmentedControl'
import { Button } from '@/components/ui/shadcn/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/shadcn/tooltip'
import { cn } from '@/lib/cn'
import { formatNumber, formatPercent } from '@/lib/formatters'

import { resolveMode } from './typeCaps'
import { stepZoom, ZOOM_STEPS } from './useViewerState'
import { useViewer } from './ViewerContext'
import { BP } from './ViewerLayout'
import { clampPage, VIEWER_MODE_LABEL, type ViewerCopy, type ViewerMode } from './viewerSearch'

interface ToolButtonProps {
  /** The accessible name. */
  label: string
  /** Set for a button whose face is a figure, not an icon: a native title stands in for the tooltip. */
  title?: string
  pressed?: boolean
  /**
   * Cannot act now. The button stays focusable and ignores activation (`aria-disabled`, never
   * native `disabled`): the control a click has just made unavailable keeps keyboard focus
   * instead of dropping it on <body>.
   */
  unavailable?: boolean
  /** Why it cannot act: in the tooltip and as the button's description. */
  reason?: string
  className?: string
  'data-testid'?: string
  onClick(): void
  children: ReactNode
}

const ToolButton = forwardRef<HTMLButtonElement, ToolButtonProps>(function ToolButton(
  { label, title, pressed, unavailable, reason, className, onClick, children, ...rest },
  ref,
) {
  const reasonId = useId()
  const why = unavailable ? reason : undefined
  const button = (
    <Button
      ref={ref}
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-pressed={pressed}
      aria-disabled={unavailable || undefined}
      aria-describedby={why ? reasonId : undefined}
      title={why ? undefined : title}
      onClick={() => {
        if (!unavailable) onClick()
      }}
      className={cn(
        'rounded-[8px] aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent',
        pressed && 'bg-accent',
        className,
      )}
      {...rest}
    >
      {children}
    </Button>
  )
  if (title && !why) return button
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent>
          <span className="block">{label}</span>
          {why && <span className="block">{why}</span>}
        </TooltipContent>
      </Tooltip>
      {why && (
        <span id={reasonId} className="sr-only">
          {why}
        </span>
      )}
    </>
  )
})

function Divider() {
  return <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-border" />
}

export interface ViewerToolbarProps {
  /** The pages of the PDF; 0 while it loads. */
  pageCount: number
  findOpen: boolean
  onToggleFind(): void
  /** The caller returns focus to a toggle when it hides the panel that held focus. */
  findButtonRef?: Ref<HTMLButtonElement>
  thumbsToggleRef?: Ref<HTMLButtonElement>
  inspectorToggleRef?: Ref<HTMLButtonElement>
}

/** The viewer's 48px toolbar (spec §7.1): panels, mode, pager, zoom, copy shown, find. */
export function ViewerToolbar({
  pageCount,
  findOpen,
  onToggleFind,
  findButtonRef,
  thumbsToggleRef,
  inspectorToggleRef,
}: ViewerToolbarProps) {
  const { t } = useTranslation('documents')
  const { caps, state, wm, copy, requestMode, rootWidth, sectionWidth } = useViewer()
  const { set, zoom } = state
  const page = clampPage(state.page, pageCount)
  const mode = resolveMode(state.mode, caps)
  const collapsed = sectionWidth <= BP.labels
  // Zoom and the copy shown belong to the page view; the text of a page has neither.
  const textMode = mode === 'text'
  const pageOnly = textMode ? t('viewer.toolbar.page_only') : undefined

  const modes: SegmentOption<ViewerMode>[] = [
    { value: 'preview', label: t(VIEWER_MODE_LABEL.preview), icon: FileText },
    ...(caps.textMode ? [{ value: 'text' as const, label: t(VIEWER_MODE_LABEL.text), icon: AlignLeft }] : []),
    ...(caps.redaction ? [{ value: 'redact' as const, label: t(VIEWER_MODE_LABEL.redact), icon: Eraser }] : []),
  ]

  const pager = caps.pages && pageCount > 0 && (
    <div className="flex items-center gap-0.5">
      <ToolButton label={t('viewer.page.previous')} unavailable={page <= 1} onClick={() => set({ page: page - 1 })}>
        <ChevronLeft aria-hidden="true" className="rtl:-scale-x-100" />
      </ToolButton>
      <div aria-live="polite" className="flex min-w-16 items-center justify-center text-sm tabular-nums">
        <span className="sr-only">{t('viewer.page.of', { page: formatNumber(page), count: pageCount })}</span>
        <bdi aria-hidden="true">
          <span className="font-medium text-foreground">{formatNumber(page)}</span>
          <span className="text-muted-foreground"> / {formatNumber(pageCount)}</span>
        </bdi>
      </div>
      <ToolButton label={t('viewer.page.next')} unavailable={page >= pageCount} onClick={() => set({ page: page + 1 })}>
        <ChevronRight aria-hidden="true" className="rtl:-scale-x-100" />
      </ToolButton>
    </div>
  )

  const zoomValue = formatPercent(zoom / 100)
  const zoomControls = caps.zoom && (
    <div className="flex items-center gap-0.5">
      <ToolButton
        label={t('viewer.zoom.out')}
        unavailable={textMode || zoom <= ZOOM_STEPS[0]}
        reason={pageOnly}
        onClick={() => set({ zoom: stepZoom(zoom, -1) })}
      >
        <Minus aria-hidden="true" />
      </ToolButton>
      <ToolButton
        label={t('viewer.zoom.reset', { percent: zoomValue })}
        title={t('viewer.zoom.reset_title')}
        unavailable={textMode}
        reason={pageOnly}
        className="w-auto min-w-[52px] px-1.5 text-sm font-medium tabular-nums"
        onClick={() => set({ zoom: 100 })}
      >
        <bdi>{zoomValue}</bdi>
      </ToolButton>
      <ToolButton
        label={t('viewer.zoom.in')}
        unavailable={textMode || zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
        reason={pageOnly}
        onClick={() => set({ zoom: stepZoom(zoom, 1) })}
      >
        <Plus aria-hidden="true" />
      </ToolButton>
    </div>
  )

  // Redaction mode draws the original whatever copy was picked (the boxes are burned into it), so
  // the control shows the original and says why the watermarked copy cannot be chosen there.
  const redactMode = mode === 'redact'
  let watermarkedReason: string | undefined
  if (textMode) watermarkedReason = pageOnly
  else if (redactMode) watermarkedReason = t('viewer.copy.redact_original')
  else if (wm.status === 'failed') watermarkedReason = t('viewer.copy.unavailable')
  const copies = caps.copies && wm.status !== 'none' && wm.status !== 'loading' && (
    <SegmentedControl<ViewerCopy>
      aria-label={t('viewer.toolbar.copies')}
      data-testid="viewer-copies"
      size="sm"
      className="shrink-0"
      collapseLabels={collapsed}
      value={redactMode ? 'original' : (copy ?? 'original')}
      onValueChange={(next) => set({ copy: next })}
      options={[
        {
          value: 'original',
          label: t('viewer.copy.original'),
          icon: FileText,
          testId: 'pdf-mode-original',
          disabled: textMode,
          disabledReason: pageOnly,
        },
        {
          value: 'watermarked',
          label: t('viewer.copy.watermarked'),
          icon: Stamp,
          testId: 'pdf-mode-watermarked',
          disabled: watermarkedReason !== undefined,
          disabledReason: watermarkedReason,
        },
      ]}
    />
  )

  const panels = (
    <div className="flex items-center gap-0.5">
      {/* Redaction mode has its own Find & redact in the band; the two bars never open together. */}
      {mode !== 'redact' && (caps.find === 'pdf' || (caps.find === 'text-mode' && textMode)) && (
        <ToolButton ref={findButtonRef} label={t('viewer.find.label')} pressed={findOpen} onClick={onToggleFind}>
          <Search aria-hidden="true" />
        </ToolButton>
      )}
      <ToolButton
        ref={inspectorToggleRef}
        label={t('viewer.panel.info')}
        pressed={state.inspector}
        onClick={() => set({ inspector: !state.inspector })}
      >
        <PanelRight aria-hidden="true" className="rtl:-scale-x-100" />
      </ToolButton>
    </div>
  )

  return (
    // `relative`: the pager's sr-only text is absolutely positioned, so without a containing block
    // here it escaped this row's own sideways scroll and made the whole page scroll sideways once
    // the controls outgrew a narrow viewer (73px at 390 with both copies; journey 72).
    <div className="relative flex h-12 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border bg-background px-2.5">
      {caps.thumbs && pageCount > 1 && rootWidth > BP.thumbs && (
        <>
          <ToolButton
            ref={thumbsToggleRef}
            label={t('viewer.panel.thumbs')}
            pressed={state.thumbs}
            onClick={() => set({ thumbs: !state.thumbs })}
          >
            <PanelLeft aria-hidden="true" className="rtl:-scale-x-100" />
          </ToolButton>
          {modes.length > 1 && <Divider />}
        </>
      )}
      {/* A type with only the preview has no mode to switch to (spec §7.1). */}
      {modes.length > 1 && (
        <SegmentedControl<ViewerMode>
          aria-label={t('viewer.toolbar.modes')}
          data-testid="viewer-modes"
          size="sm"
          className="shrink-0"
          collapseLabels={collapsed}
          value={mode}
          onValueChange={requestMode}
          options={modes}
        />
      )}
      <div className="min-w-2 flex-1" />
      {[pager, zoomControls, copies, panels].map((group, i, all) =>
        group ? (
          <Fragment key={i}>
            {i > 0 && all.slice(0, i).some(Boolean) && <Divider />}
            {group}
          </Fragment>
        ) : null,
      )}
    </div>
  )
}
