import { FolderOpen, FolderX, Lock, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { EXPLORER_SEARCH_ID } from '@/components/explorer/AddressBar'
import { EmptyState } from '@/components/ui/EmptyState'
import { Button } from '@/components/ui/shadcn/button'
import { isolate } from '@/lib/bidi'

// What the list region says instead of a list (spec §5): an empty folder, a search with no match,
// and a folder that cannot be opened. They fill the region (`flex-1`), so the message sits in the
// middle of the space the list would have had. The loading and error states are the lists' and
// `ErrorState`'s own.

/** The open folder has no items. Upload (primary) is offered only where something can be uploaded. */
export function EmptyFolder({ folderName, canUpload, onUpload }: { folderName: string; canUpload: boolean; onUpload(): void }) {
  const { t } = useTranslation('common')
  return (
    <EmptyState
      variant="plain"
      size="md"
      headingLevel={2}
      icon={<FolderOpen />}
      title={t('explorer.empty.title')}
      description={t('explorer.empty.text', { folder: isolate(folderName) })}
      action={
        canUpload ? (
          <Button type="button" onClick={onUpload}>
            {t('explorer.cmd.upload')}
          </Button>
        ) : undefined
      }
      className="flex-1"
      data-testid="explorer-empty"
    />
  )
}

/**
 * The search found nothing in the open folder. "Clear search" empties the field and hands focus
 * back to it: the button is about to disappear with the state, and focus must not fall to the page.
 */
export function NoMatch({ query, folderName, onClear }: { query: string; folderName: string; onClear(): void }) {
  const { t } = useTranslation('common')
  const clear = () => {
    onClear()
    document.getElementById(EXPLORER_SEARCH_ID)?.focus()
  }
  return (
    <EmptyState
      variant="plain"
      size="md"
      headingLevel={2}
      icon={<Search />}
      title={t('explorer.nomatch.title', { query: isolate(query) })}
      description={t('explorer.nomatch.text', { folder: isolate(folderName) })}
      action={
        <Button type="button" variant="outline" onClick={clear}>
          {t('actions.clear_search')}
        </Button>
      }
      className="flex-1"
      data-testid="explorer-no-match"
    />
  )
}

/** The open folder (`?folder=`) cannot be shown: 403 `forbidden`, 404 and the rest `not-found`. The way out is the workspace root. */
export function FolderUnavailable({ kind, onRoot }: { kind: 'forbidden' | 'not-found'; onRoot(): void }) {
  const { t } = useTranslation('common')
  const forbidden = kind === 'forbidden'
  return (
    <EmptyState
      variant="plain"
      size="md"
      headingLevel={2}
      icon={forbidden ? <Lock /> : <FolderX />}
      title={forbidden ? t('explorer.folder_forbidden') : t('explorer.folder_missing')}
      action={
        <Button type="button" variant="outline" onClick={onRoot}>
          {t('explorer.go_root')}
        </Button>
      }
      className="flex-1"
      data-testid="explorer-folder-unavailable"
    />
  )
}
