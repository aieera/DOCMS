import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, render } from '@testing-library/react'
import i18n from 'i18next'

import arCommon from '../../../../public/locales/ar/common.json'
import { BdiSentence } from '@/components/shared/BdiSentence'

describe('<BdiSentence>', () => {
  it('holds the interpolated value in <bdi> and keeps the sentence around it', () => {
    const { container } = render(<p><BdiSentence i18nKey="workspaces.of_library" name="pct" value="42%" /></p>)
    const bdi = container.querySelector('bdi')
    expect(bdi).toHaveTextContent('42%')
    expect(container.querySelector('p')).toHaveTextContent('42% of library')
    expect(container.textContent).not.toContain('\uE000')
  })

  it('puts the value where the sentence wants it, not always first', () => {
    const { container } = render(<p><BdiSentence i18nKey="workspaces.created_on" name="date" value="Mar 4, 2026" /></p>)
    expect(container.querySelector('p')).toHaveTextContent('Created Mar 4, 2026')
    expect(container.querySelector('bdi')).toHaveTextContent('Mar 4, 2026')
  })

  it('renders markup in the value as text', () => {
    const { container } = render(
      <p><BdiSentence i18nKey="workspaces.no_matches_query" name="q" value="<b>x</b>" /></p>,
    )
    expect(container.querySelector('bdi')).toHaveTextContent('<b>x</b>')
    expect(container.querySelector('b')).toBeNull()
  })

  it('a key without the placeholder comes out as its plain text, with no empty <bdi>', () => {
    const { container } = render(<p><BdiSentence i18nKey="workspaces.no_docs" name="pct" value="42%" /></p>)
    expect(container.querySelector('p')).toHaveTextContent('No documents yet')
    expect(container.querySelector('bdi')).toBeNull()
  })

  describe('in Arabic', () => {
    beforeEach(async () => {
      i18n.addResourceBundle('ar', 'common', arCommon, true, true)
      await act(async () => {
        await i18n.changeLanguage('ar')
      })
    })
    afterEach(async () => {
      await act(async () => {
        await i18n.changeLanguage('en')
      })
    })

    it('the value sits at the translation\'s own position', () => {
      const { container } = render(<p><BdiSentence i18nKey="workspaces.created_on" name="date" value="Mar 4, 2026" /></p>)
      expect(container.querySelector('p')).toHaveTextContent('أُنشئت Mar 4, 2026')
      expect(container.querySelector('bdi')).toHaveTextContent('Mar 4, 2026')
    })
  })
})
