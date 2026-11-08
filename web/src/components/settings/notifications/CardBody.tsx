import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Spinner } from '@/components/ui/Spinner'

import { LoadFailed } from '../LoadFailed'

export type CardStatus = 'loading' | 'error' | 'ready'

const PLACE = 'px-6 pb-5 max-[800px]:px-4 [@container_(max-width:479px)]:px-4'

/**
 * A card's content once its read has landed. A failed read has the only word, in the same box as
 * Security's lists (LoadFailed): its call is silent.
 */
export function CardBody({ status, onRetry, children }: { status: CardStatus; onRetry: () => void; children: ReactNode }) {
  const { t } = useTranslation('common')
  if (status === 'ready') return <>{children}</>
  if (status === 'error') {
    return (
      <div className={PLACE}>
        <LoadFailed message={t('settings.notif.load_failed')} onRetry={onRetry} />
      </div>
    )
  }
  return (
    <div className={`flex justify-center ${PLACE}`}>
      <Spinner />
    </div>
  )
}
