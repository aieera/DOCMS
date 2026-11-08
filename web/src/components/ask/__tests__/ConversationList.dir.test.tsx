import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

import type { QAConversation } from '@/api/doc-qa'
import { ConversationList } from '../ConversationList'

// A conversation title is the question the person typed, so it reads in its own script whatever
// language the page is in (ConversationList.test.tsx is at its line ceiling, hence this file).
const conv = (id: string, title: string): QAConversation => ({
  id,
  title,
  scope: 'global',
  workspace_id: null,
  created_at: '2026-10-20T09:00:00',
  updated_at: '2026-10-20T09:00:00',
})

describe('<ConversationList> title direction', () => {
  it('sets dir="auto" on each title, so an Arabic question is not laid out left to right', () => {
    render(
      <ConversationList
        conversations={[conv('a1', 'ما هي شروط تجديد العقد؟'), conv('e1', 'Which contracts renew?')]}
        isLoading={false}
        isError={false}
        activeId={null}
        workspaceName={() => 'Workspace'}
        onNew={vi.fn()}
        onOpen={vi.fn()}
        onRetry={vi.fn()}
      />,
    )
    expect(screen.getByText('ما هي شروط تجديد العقد؟')).toHaveAttribute('dir', 'auto')
    expect(screen.getByText('Which contracts renew?')).toHaveAttribute('dir', 'auto')
  })
})
