import { describe, it, expect } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import i18n from 'i18next'
import * as Tabs from '@radix-ui/react-tabs'

import { DirectionRoot } from '../direction-root'
import arCommon from '../../../../public/locales/ar/common.json'

// A raw Radix Tabs.Root (no `dir`) reads the direction from Radix's
// DirectionProvider context and otherwise falls back to LTR, so it is the
// probe for "does every Radix primitive under the root follow the locale".
function Probe() {
  return (
    <Tabs.Root defaultValue="a">
      <Tabs.List aria-label="probe">
        <Tabs.Trigger value="a">A</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="a">panel</Tabs.Content>
    </Tabs.Root>
  )
}

describe('DirectionRoot', () => {
  it('gives a Radix primitive dir="ltr" under en', () => {
    render(<DirectionRoot><Probe /></DirectionRoot>)
    expect(screen.getByRole('tablist').parentElement).toHaveAttribute('dir', 'ltr')
  })

  it('gives a Radix primitive without a dir prop dir="rtl" under ar', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    await act(async () => { await i18n.changeLanguage('ar') })
    try {
      render(<DirectionRoot><Probe /></DirectionRoot>)
      expect(screen.getByRole('tablist').parentElement).toHaveAttribute('dir', 'rtl')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })

  it('follows a locale switch without remounting', async () => {
    i18n.addResourceBundle('ar', 'common', arCommon, true, true)
    render(<DirectionRoot><Probe /></DirectionRoot>)
    const root = screen.getByRole('tablist').parentElement
    expect(root).toHaveAttribute('dir', 'ltr')
    try {
      await act(async () => { await i18n.changeLanguage('ar') })
      expect(root).toHaveAttribute('dir', 'rtl')
    } finally {
      await act(async () => { await i18n.changeLanguage('en') })
    }
  })
})
