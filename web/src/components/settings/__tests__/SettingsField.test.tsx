import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'

import { AXE_MODES, expectNoAxeViolations, inMode } from '@/test/axe'

import { SettingsCard } from '../SettingsCard'
import { SettingsField } from '../SettingsField'

describe('<SettingsField>', () => {
  it('is a 200px label column that collapses to one column at 800px and under', () => {
    render(
      <SettingsField id="row" label="Name">
        <span>value</span>
      </SettingsField>,
    )
    const row = document.getElementById('row')
    expect(row).toHaveClass(
      'grid', 'grid-cols-[200px_minmax(0,1fr)]', 'items-start', 'gap-6', 'border-t', 'px-6', 'py-[18px]',
      'max-[800px]:grid-cols-1', 'max-[800px]:gap-2.5', 'max-[800px]:px-4',
    )
  })

  it('centres the two columns when asked, for a one-line control beside a label and help', () => {
    render(
      <SettingsField id="row" label="Password" align="center">
        <button type="button">Change</button>
      </SettingsField>,
    )
    expect(document.getElementById('row')).toHaveClass('items-center')
    expect(document.getElementById('row')).not.toHaveClass('items-start')
  })

  it('also collapses in a narrow form column, whatever the viewport', () => {
    render(
      <SettingsField id="row" label="Name" labelFor="name">
        <input id="name" />
      </SettingsField>,
    )
    expect(document.getElementById('row')).toHaveClass('[@container_(max-width:479px)]:grid-cols-1')
  })

  it('renders a real label for the control named by labelFor', () => {
    render(
      <SettingsField label="Full name" labelFor="name">
        <input id="name" />
      </SettingsField>,
    )
    expect(screen.getByLabelText('Full name')).toHaveAttribute('id', 'name')
    expect(screen.getByText('Full name').tagName).toBe('LABEL')
  })

  it('gives a control with no labelFor ids to name and describe itself by', () => {
    render(
      <SettingsField label="Two-step verification" labelId="l" help="Ask for a code" helpId="h">
        <button type="button" role="switch" aria-checked="false" aria-labelledby="l" aria-describedby="h" />
      </SettingsField>,
    )
    const control = screen.getByRole('switch', { name: 'Two-step verification' })
    expect(control).toHaveAccessibleDescription('Ask for a code')
    expect(screen.getByText('Two-step verification').tagName).not.toBe('LABEL')
  })

  it('beside an input: the label is nudged down to its text and the help sits under the input', () => {
    render(
      <SettingsField label="Email" labelFor="email" help="Used to sign in">
        <input id="email" />
      </SettingsField>,
    )
    expect(screen.getByText('Email')).toHaveClass('pt-2.5', 'max-[800px]:pt-0')
    const input = screen.getByLabelText('Email')
    expect(input.parentElement).toContainElement(screen.getByText('Used to sign in'))
    expect(input.compareDocumentPosition(screen.getByText('Used to sign in'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.getByText('Used to sign in')).toHaveClass('mt-1.5', 'text-xs', 'leading-4', 'text-muted-foreground')
  })

  it('beside any other control: the help sits under the label, level with it', () => {
    render(
      <SettingsField label="Theme" help="Changes right away on this device">
        <button type="button">Dark</button>
      </SettingsField>,
    )
    expect(screen.getByText('Theme')).not.toHaveClass('pt-2.5')
    expect(screen.getByText('Theme').parentElement).toContainElement(
      screen.getByText('Changes right away on this device'),
    )
    expect(screen.getByRole('button').parentElement).not.toContainElement(
      screen.getByText('Changes right away on this device'),
    )
  })

  it('leaves the help row out when there is none', () => {
    render(
      <SettingsField label="Name" helpId="h">
        <span>value</span>
      </SettingsField>,
    )
    expect(document.getElementById('h')).toBeNull()
  })

  it.each(AXE_MODES)('has no axe violations (%s)', async (mode) => {
    const { container } = render(
      inMode(
        <SettingsCard title="Profile" lead="How you appear">
          <SettingsField label="Full name" labelFor="name" help="Ask an admin" helpId="h">
            <input id="name" aria-describedby="h" />
          </SettingsField>
        </SettingsCard>,
        mode,
      ),
    )
    await expectNoAxeViolations(container)
  })
})

describe('<SettingsCard>', () => {
  it('heads the card with a focusable h2 and the lead under it', () => {
    render(
      <SettingsCard id="profile-card" title="Profile" lead="How you appear to people you work with">
        <p>body</p>
      </SettingsCard>,
    )
    const heading = screen.getByRole('heading', { level: 2, name: 'Profile' })
    expect(heading).toHaveAttribute('tabindex', '-1')
    expect(heading.parentElement).toHaveClass('px-6', 'py-5')
    expect(screen.getByText('How you appear to people you work with')).toHaveClass('mt-1', 'text-muted-foreground')
    expect(document.getElementById('profile-card')).toContainElement(heading)
    expect(screen.getByText('body')).toBeInTheDocument()
  })

  it('leaves the lead out when there is none', () => {
    const { container } = render(<SettingsCard title="Profile">{null}</SettingsCard>)
    expect(container.querySelector('p')).toBeNull()
  })
})
