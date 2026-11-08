import { useTranslation } from 'react-i18next'

import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/shadcn/button'

/**
 * The end of a paged list (Details and Tiles share it): "Load more files" while another page can be
 * fetched, a spinner and "Loading more…" while one is on its way, nothing when every page is in.
 * The button is the fallback for the list's own load-more trigger (the last row nearing the bottom).
 */
export function LoadMoreFooter() {
  const { t } = useTranslation('common')
  const { data } = useExplorer()
  if (!data.hasNextPage) return null

  if (data.isFetchingNextPage) {
    return (
      <div role="status" data-list-chrome="" className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <Spinner className="h-4 w-4" />
        <span>{t('explorer.loading_more')}</span>
      </div>
    )
  }
  return (
    <div data-list-chrome="" className="flex items-center justify-center">
      <Button type="button" variant="outline" size="sm" onClick={() => data.fetchNextPage()}>
        {t('explorer.load_more')}
      </Button>
    </div>
  )
}
