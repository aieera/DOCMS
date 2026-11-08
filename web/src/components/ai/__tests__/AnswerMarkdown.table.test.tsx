// A table across renders, beside AnswerMarkdown.test.tsx, which stays as it is. Everything above the
// renderer re-renders it (each keystroke in the composer, each chunk of a stream), and a table that
// remounted would lose its scroll offset, the focus in it and any selection.
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'

import { AnswerMarkdown } from '../AnswerMarkdown'

const TABLE = '| Term | Notice |\n|---|---|\n| One year | 60 days |'
const inBox = (table: ReactNode) => <div data-testid="box">{table}</div>

describe('<AnswerMarkdown> a table across renders', () => {
  it('keeps the wrapper and the table through a render with the same text', () => {
    const { rerender } = render(<AnswerMarkdown text={TABLE} renderTable={inBox} />)
    const box = screen.getByTestId('box')
    const table = screen.getByRole('table')
    rerender(<AnswerMarkdown text={TABLE} renderTable={inBox} />)
    expect(screen.getByTestId('box')).toBe(box)
    expect(screen.getByRole('table')).toBe(table)
  })

  it('keeps them as the text grows, which is every chunk of a stream', () => {
    const { rerender } = render(<AnswerMarkdown text={TABLE} renderTable={inBox} />)
    const box = screen.getByTestId('box')
    rerender(<AnswerMarkdown text={`${TABLE}\n\nAnd more.`} renderTable={inBox} />)
    expect(screen.getByTestId('box')).toBe(box)
    expect(screen.getByText('And more.')).toBeInTheDocument()
  })

  it('leaves a surface that passes no renderTable the plain table, kept the same way', () => {
    const { rerender } = render(<AnswerMarkdown text={TABLE} />)
    const table = screen.getByRole('table')
    rerender(<AnswerMarkdown text={TABLE} />)
    expect(screen.getByRole('table')).toBe(table)
  })
})
