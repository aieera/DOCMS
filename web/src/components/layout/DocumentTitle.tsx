import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { documentTitleFor } from '@/lib/documentTitle'
import { useRouteEntityNames, useTitleRoute } from './useRouteEntityNames'

/**
 * Keeps <title> in step with the route, so tabs, history entries and screen-reader page
 * announcements name the page: the route map's name in the UI's language, or the record's name on
 * a record page (lib/documentTitle.ts). Mounted once, in the root route.
 */
export function DocumentTitle() {
  // `t` changes with the language, so the title follows a language switch.
  const { t } = useTranslation('common')
  const route = useTitleRoute()
  const names = useRouteEntityNames(route.params)
  const title = documentTitleFor(route, t, names)
  useEffect(() => {
    document.title = title
  }, [title])
  return null
}
