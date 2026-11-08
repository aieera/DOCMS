import type { ReactNode } from 'react'

import { Card } from '@/components/ui/card'

interface SettingsCardProps {
  id?: string
  title: string
  lead?: string
  children: ReactNode
}

/**
 * A card of My settings: the SP1 frame, a heading, and `SettingsField` rows. Discard and a lost focus
 * land on the h2, hence its `tabIndex`.
 */
export function SettingsCard({ id, title, lead, children }: SettingsCardProps) {
  return (
    <Card id={id} className="scroll-mt-6">
      <div className="px-6 py-5 max-[800px]:px-4 [@container_(max-width:479px)]:px-4">
        <h2
          tabIndex={-1}
          className="text-base font-semibold leading-5 tracking-[-0.01em] text-foreground outline-none rtl:tracking-normal"
        >
          {title}
        </h2>
        {lead && <p className="mt-1 text-sm text-muted-foreground">{lead}</p>}
      </div>
      {children}
    </Card>
  )
}
