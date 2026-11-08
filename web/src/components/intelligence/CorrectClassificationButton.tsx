import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useAppMutation } from '@/hooks/useAppMutation'
import { toast } from 'sonner'
import { CheckCircle2, Pencil, X } from 'lucide-react'

import { correctClassification } from '@/api/classify-corrections'
import { refusalMessage } from '@/lib/refusals'
import { Button } from '@/components/ui/shadcn/button'
import { Input } from '@/components/ui/shadcn/input'

interface Props {
  documentId: string
  /** Current classification shown next to the button. The user
   * sees this and types the corrected value. */
  currentCategory: string
  /** Optional confidence reported by the model — passed through to
   * the correction record so the training collector knows how
   * confident the model was when it got it wrong. */
  currentConfidence?: number
}

/** Drop-in inline-edit control for re-labelling a document's
 * classification (ADR 0059). Posts to /classify/correct, invalidates
 * the document query so the new label renders immediately. The viewer's
 * Overview shows it only to someone who may edit the document.
 * A failure raises one toast (the client's own is switched off; a held
 * refusal reads in the user's language), and Enter pressed again while
 * the correction is on its way sends nothing more (B-M3). */
export function CorrectClassificationButton({
  documentId,
  currentCategory,
  currentConfidence,
}: Props) {
  const { t } = useTranslation('documents')
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(currentCategory)
  // `isPending` reaches the handlers a render late: a second Enter in the same tick would send again.
  const inFlight = useRef(false)

  const correct = useAppMutation({
    mutationFn: (corrected: string) =>
      correctClassification(
        documentId,
        {
          corrected_category: corrected,
          original_category: currentCategory,
          original_confidence: currentConfidence,
        },
        { suppressErrorToast: true },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['document', documentId] })
      qc.invalidateQueries({ queryKey: ['classify-corrections', documentId] })
      toast.success(t('viewer.classification.corrected'))
      setEditing(false)
    },
    onError: (e) => toast.error(refusalMessage(e, t('viewer.classification.failed'))),
    onSettled: () => {
      inFlight.current = false
    },
  })

  if (!editing) {
    // Compact pencil icon-button — sits inline with the displayed
    // classification (e.g. "Unclassified ✏️") instead of as a
    // separate text button on a new line.
    return (
      <Button
        size="icon"
        variant="ghost"
        onClick={() => {
          setValue(currentCategory)
          setEditing(true)
        }}
        title={t('viewer.classification.correct')}
        aria-label={t('viewer.classification.correct')}
        className="h-9 w-9 text-muted-foreground hover:text-foreground"
      >
        <Pencil className="h-3 w-3" />
      </Button>
    )
  }

  const submit = () => {
    if (inFlight.current) return
    const trimmed = value.trim()
    if (!trimmed) {
      toast.error(t('viewer.classification.required'))
      return
    }
    if (trimmed === currentCategory) {
      setEditing(false)
      return
    }
    inFlight.current = true
    correct.mutate(trimmed)
  }

  return (
    <div className="flex items-center gap-1">
      <Input
        autoFocus
        value={value}
        aria-label={t('viewer.classification.value')}
        dir={value ? 'auto' : undefined}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit()
          if (e.key === 'Escape') setEditing(false)
        }}
        className="h-7 w-40 text-xs"
      />
      <Button
        size="sm"
        variant="outline"
        disabled={correct.isPending}
        onClick={submit}
        aria-label={t('viewer.classification.save')}
      >
        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => setEditing(false)}
        aria-label={t('common:actions.cancel')}
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  )
}
