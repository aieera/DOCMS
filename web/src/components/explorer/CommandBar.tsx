import {
  Download,
  FileDown,
  FolderInput,
  FolderPlus,
  PanelRight,
  ScanEye,
  Share2,
  StickyNote,
  Tag,
  TextCursorInput,
  Trash2,
  Upload,
  type LucideIcon,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { DocumentActionsMenu, type ExtraAction } from '@/components/documents/DocumentActionsMenu'
import { commandState, type ExplorerCommand } from '@/components/explorer/commandMatrix'
import { useExplorer } from '@/components/explorer/ExplorerProvider'
import { FolderActionsMenu } from '@/components/folders/FolderActionsMenu'
import { KebabMenu, type KebabItem } from '@/components/ui/KebabMenu'
import { Button } from '@/components/ui/shadcn/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/shadcn/tooltip'
import { ViewModeToggle } from '@/components/ui/ViewModeToggle'
import { COMPACT_QUERY, useMediaQuery } from '@/hooks/useMediaQuery'
import { afterMenuClose } from '@/lib/afterMenuClose'
import { cn } from '@/lib/cn'

// The explorer card's second band (spec §3.2 and §4.3): the commands, the More menu of the
// selection, the view toggle and the pane toggle. It holds no rule of its own. Every button's
// state is `commandState` asked with the selection (the same question `actions.run` asks before it
// runs anything), and every click is `actions.run(cmd)`: a command with a rule block stays on, and
// the hook answers it with a message that says why.

/** The core items of the document menu that the bar has buttons for. */
const DOCUMENT_MENU_HIDES = ['rename', 'move', 'download', 'share', 'delete']
/** The folder menu's Open, Rename and Delete: the list opens it, the bar renames and deletes it. */
const FOLDER_MENU_HIDES = ['open', 'rename', 'delete']

type CmdButtonProps = {
  label: string
  icon: LucideIcon
  disabled: boolean
  onClick(): void
  className?: string
  'data-testid'?: string
  /** The id of the text that says why the button is off. */
  'aria-describedby'?: string
}

/** A ghost command button: the icon and the label (the label alone goes to screen readers at 800px and below, and to a tooltip). */
function CmdButton({ label, icon: Icon, disabled, onClick, className, ...rest }: CmdButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className={cn('h-8 gap-1.5 rounded-lg px-2.5 text-sm font-medium', className)}
          disabled={disabled}
          onClick={onClick}
          {...rest}
        >
          <Icon aria-hidden="true" />
          <span className="max-[800px]:sr-only">{label}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** The commands a phone folds into "More commands", in the bar's order (QA #10). */
const FOLDED: ReadonlyArray<{ cmd: ExplorerCommand; label: string; icon: LucideIcon }> = [
  { cmd: 'newNote', label: 'browse.new_note', icon: StickyNote },
  { cmd: 'download', label: 'explorer.cmd.download', icon: Download },
  { cmd: 'share', label: 'explorer.cmd.share', icon: Share2 },
  { cmd: 'rename', label: 'explorer.cmd.rename', icon: TextCursorInput },
  { cmd: 'move', label: 'explorer.cmd.move', icon: FolderInput },
  { cmd: 'delete', label: 'explorer.cmd.delete', icon: Trash2 },
]

/** The pane the toggle opens and closes, when it is not the stored column (the explorer's sheet on a phone). */
export type PaneControl = { open: boolean; toggle(): void }

export function CommandBar({ pane }: { pane?: PaneControl } = {}) {
  const { t } = useTranslation('common')
  const { data, selection, manage, writable, actions, view } = useExplorer()
  // On a phone (≤640px) New folder and Upload stay, as icons, and the rest fold into "More commands".
  const compact = useMediaQuery(COMPACT_QUERY)
  const paneOpen = pane ? pane.open : view.paneOpen
  const togglePane = pane ? pane.toggle : () => view.setPaneOpen(!view.paneOpen)

  const items = selection.selectedItems
  const ctx = { manage, hasRoot: data.cwdId !== null }
  const stateOf = (cmd: ExplorerCommand) => commandState(cmd, items, ctx)
  // Nothing runs before the workspace is known. A command with a rule block is still on.
  const off = (cmd: ExplorerCommand) => !data.workspace || !stateOf(cmd).enabled
  // New content needs somewhere to go: not into a workspace or folder that failed to open.
  const cannotCreate = (cmd: ExplorerCommand) => off(cmd) || !writable
  const run = (cmd: ExplorerCommand) => () => actions.run(cmd)
  // While the root folder is still unknown Upload and New note say why they are off (the provider renders the text).
  const hint = writable && data.cwdId === null ? 'new-note-hint' : undefined

  const only = items.length === 1 ? items[0] : null
  const quickLook: ExtraAction = {
    key: 'quick-look',
    label: t('explorer.cmd.quick_look'),
    icon: <ScanEye className="h-4 w-4" />,
    onSelect: () => actions.run('quickLook'),
  }
  // Tags and the export are for files. A disabled menu item cannot take keyboard focus, so it carries its reason as
  // a visible line (the item's description) rather than a tooltip.
  const onlyFiles = t('explorer.cmd.files_only')
  const tagOn = stateOf('tag').enabled
  const exportOn = stateOf('export').enabled

  const folded: KebabItem[] = FOLDED.map(({ cmd, label, icon }) => ({
    id: `cmd-${cmd}`,
    label: t(label),
    icon,
    disabled: cmd === 'newNote' ? cannotCreate(cmd) : off(cmd),
    destructive: cmd === 'delete',
    separatorBefore: cmd === 'download',
    // Most of them open a dialog: after the menu has handed focus back to its button (PF-9).
    onSelect: () => afterMenuClose(() => actions.run(cmd)),
  }))

  return (
    // `[&>button]:shrink-0`: when the row overflows and scrolls, no button is squeezed (an icon-only
    // More trigger would shrink to its 16px icon). The More menus draw their trigger as a direct child.
    <div className="flex h-11 items-center gap-0.5 overflow-x-auto border-b px-2 [&>button]:shrink-0">
      <CmdButton label={t('explorer.cmd.new_folder')} icon={FolderPlus} disabled={cannotCreate('newFolder')} onClick={run('newFolder')} />
      {/* The page's one Upload (the header's is gone, QA #17.2): `open-upload` is the journeys' handle on it. */}
      <CmdButton
        label={t('explorer.cmd.upload')}
        icon={Upload}
        disabled={cannotCreate('upload')}
        onClick={run('upload')}
        aria-describedby={hint}
        data-testid="open-upload"
      />
      {compact ? (
        <>
          <span aria-hidden="true" className="mx-1.5 h-5 w-px shrink-0 bg-border" />
          <KebabMenu size="sm" label={t('explorer.cmd.more_commands')} items={folded} data-testid="explorer-more-commands" />
        </>
      ) : (
        <>
          <CmdButton
            label={t('browse.new_note')}
            icon={StickyNote}
            disabled={cannotCreate('newNote')}
            onClick={run('newNote')}
            data-testid="new-note"
            aria-describedby={hint}
          />
          <span aria-hidden="true" className="mx-1.5 h-5 w-px shrink-0 bg-border" />
          <CmdButton label={t('explorer.cmd.download')} icon={Download} disabled={off('download')} onClick={run('download')} />
          <CmdButton label={t('explorer.cmd.share')} icon={Share2} disabled={off('share')} onClick={run('share')} />
          <CmdButton label={t('explorer.cmd.rename')} icon={TextCursorInput} disabled={off('rename')} onClick={run('rename')} />
          <CmdButton label={t('explorer.cmd.move')} icon={FolderInput} disabled={off('move')} onClick={run('move')} />
          <CmdButton
            label={t('explorer.cmd.delete')}
            icon={Trash2}
            disabled={off('delete')}
            onClick={run('delete')}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          />
        </>
      )}

      {only?.kind === 'file' && (
        <DocumentActionsMenu variant="inline" doc={only.doc} hideActions={DOCUMENT_MENU_HIDES} extraActions={[quickLook]} />
      )}
      {only?.kind === 'folder' && <FolderActionsMenu variant="inline" folder={only.folder} canManage={manage} hideActions={FOLDER_MENU_HIDES} />}
      {items.length > 1 && (
        <KebabMenu
          size="sm"
          label={t('explorer.cmd.more_selection')}
          items={[
            {
              id: 'tag',
              label: t('explorer.cmd.tag'),
              icon: Tag,
              disabled: !tagOn,
              description: tagOn ? undefined : onlyFiles,
              // It opens a dialog: after the menu has handed focus back to its button, so closing the dialog gives it back there (PF-9).
              onSelect: () => afterMenuClose(() => actions.run('tag')),
            },
            {
              id: 'export',
              label: t('explorer.cmd.export'),
              icon: FileDown,
              disabled: !exportOn,
              description: exportOn ? undefined : onlyFiles,
              onSelect: () => actions.run('export'),
            },
          ]}
        />
      )}

      <span className="flex-1" />

      <ViewModeToggle
        size="sm"
        order="list-first"
        labels={{ grid: t('explorer.view.tiles'), list: t('explorer.view.details') }}
        value={view.mode}
        onChange={view.setMode}
        className="shrink-0"
      />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className={cn('ms-1 shrink-0', paneOpen && 'bg-accent')}
            aria-label={t('explorer.cmd.pane')}
            aria-pressed={paneOpen}
            onClick={togglePane}
            data-testid="explorer-pane-toggle"
          >
            <PanelRight aria-hidden="true" className="rtl:-scale-x-100" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t('explorer.cmd.pane')}</TooltipContent>
      </Tooltip>
    </div>
  )
}
