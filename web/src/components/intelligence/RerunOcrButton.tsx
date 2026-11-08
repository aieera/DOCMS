import type { ComponentProps } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChevronDown, RefreshCw } from 'lucide-react'

import { rerunOCR, type ForceEngine } from '@/api/ocr'
import { useAppMutation } from '@/hooks/useAppMutation'
import { cn } from '@/lib/cn'
import { Button } from '@/components/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu'
import { Spinner } from '@/components/ui/Spinner'

// Explicit engine the menu can force (undefined = Auto / per-config default).
type ForcibleEngine = Exclude<ForceEngine, 'auto'>

// The engine's name in the success toast, a `documents` key. Written out so the unused-key check
// can read every one.
const ENGINE_NAME: Record<ForcibleEngine, string> = {
  surya: 'viewer.ocr.engine.name_surya',
  printed: 'viewer.ocr.engine.name_printed',
  handwriting: 'viewer.ocr.engine.name_handwriting',
}

// The menu's choices, in order: the main button's Auto, then the engines it can force.
const CHOICES = [
  { engine: undefined, id: 'auto', label: 'viewer.ocr.engine.auto', desc: 'viewer.ocr.engine.auto_desc' },
  { engine: 'printed', id: 'printed', label: 'viewer.ocr.engine.printed', desc: 'viewer.ocr.engine.printed_desc' },
  { engine: 'handwriting', id: 'handwriting', label: 'viewer.ocr.engine.handwriting', desc: 'viewer.ocr.engine.handwriting_desc' },
] as const satisfies ReadonlyArray<{ engine: ForcibleEngine | undefined; id: string; label: string; desc: string }>

/**
 * Re-run OCR with an optional forced engine.
 *
 * Backend (services/intelligence/app/tasks/ocr.py:390) only acts on
 * `force_engine == "surya"` — every other value falls back to default
 * behavior. So this control exposes exactly the two meaningful modes:
 *
 *   - Auto (no forceEngine): the default pipeline (pymupdf fast-path
 *     if the PDF has a text layer; surya otherwise).
 *   - Surya (force): bypass the fast-path, always run surya. Useful
 *     when the auto pipeline produced poor text or skipped layout
 *     analysis.
 *
 * Split-button: the main click runs Auto; the chevron opens a menu
 * for explicit engine choice. Preserves the existing one-click UX
 * while making the engine option discoverable. Every word is in the
 * `documents` catalogue (`viewer.ocr.*`): the viewer's sentences name
 * this button and its "Handwriting" choice, in both languages.
 */
interface Props {
  documentId: string
  versionId: string
  /** Caller-side permission gate; when false the component renders nothing. */
  canRerun: boolean
  variant?: ComponentProps<typeof Button>['variant']
  size?: ComponentProps<typeof Button>['size']
  /** Override the visible label (defaults to `viewer.ocr.rerun`, "Re-run text recognition"). */
  label?: string
  /** Override the success toast copy. */
  successMessage?: string
  className?: string
  /** data-testid root; the chevron uses `${testId}-engine-menu`. */
  testId?: string
  /** Notify the parent when the re-queue request succeeds. Useful for
   *  suppressing the "OCR appears stuck" banner for a grace period
   *  after a re-run, since the upload-time-based stuck detection
   *  would otherwise still flag the doc as stuck. */
  onRerunSuccess?: () => void
}

export function RerunOcrButton({
  documentId, versionId, canRerun,
  variant = 'outline', size = 'sm',
  label,
  successMessage,
  className,
  testId = 'rerun-ocr',
  onRerunSuccess,
}: Props) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const done = successMessage ?? t('viewer.ocr.rerun_done')

  const rerun = useAppMutation<unknown, unknown, ForcibleEngine | undefined>({
    mutationFn: (engine) =>
      rerunOCR(documentId, versionId, engine ? { forceEngine: engine } : {}),
    onSuccess: (_data, engine) => {
      toast.success(
        engine ? t('viewer.ocr.engine.queued_with', { message: done, engine: t(ENGINE_NAME[engine]) }) : done,
      )
      qc.invalidateQueries({ queryKey: ['ocr', documentId, versionId] })
      onRerunSuccess?.()
    },
    defaultErrorMessage: t('viewer.ocr.rerun_failed'),
  })

  if (!canRerun) return null

  const busy = rerun.isPending

  return (
    <div className={cn('inline-flex', className)} data-testid={testId}>
      <Button
        variant={variant}
        size={size}
        onClick={() => rerun.mutate(undefined)}
        disabled={busy}
        className="gap-1 rounded-e-none"
        data-testid={`${testId}-main`}
      >
        {busy ? <Spinner className="h-3 w-3" /> : <RefreshCw className="h-3 w-3" />}
        {label ?? t('viewer.ocr.rerun')}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant={variant}
            size={size}
            disabled={busy}
            className="rounded-s-none border-s-0 px-1.5"
            aria-label={t('viewer.ocr.engine.choose')}
            data-testid={`${testId}-engine-menu`}
          >
            <ChevronDown className="h-3 w-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {CHOICES.map((c) => (
            <DropdownMenuItem key={c.id} onSelect={() => rerun.mutate(c.engine)} data-testid={`${testId}-engine-${c.id}`}>
              <div>
                <p className="text-sm font-medium">{t(c.label)}</p>
                <p className="text-xs text-muted-foreground">{t(c.desc)}</p>
              </div>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
