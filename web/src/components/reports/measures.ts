import { formatFileSize, formatNumber } from '@/lib/formatters'

/** A measure counted in bytes (total_size_bytes, avg_size_bytes) is shown as a file size. */
export const isBytesMeasure = (name: string) => /bytes|size/i.test(name)

export const formatMeasure = (name: string, v: number): string =>
  isBytesMeasure(name) ? formatFileSize(v) : formatNumber(v)

/** Compact axis figures: 1.2K / 3.4M; bytes get the file-size treatment. */
export function formatAxis(name: string, v: number): string {
  if (isBytesMeasure(name)) return formatFileSize(v)
  return Math.abs(v) >= 1_000 ? formatNumber(v, { notation: 'compact', maximumFractionDigits: 1 }) : formatNumber(v)
}
