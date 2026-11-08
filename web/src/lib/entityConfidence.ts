/** "95%", or null when there is no score: no number is the honest answer, and null is not 0%. */
export function entityConfidenceLabel(confidence: number | null | undefined): string | null {
  return confidence === null || confidence === undefined ? null : `${(confidence * 100).toFixed(0)}%`
}
