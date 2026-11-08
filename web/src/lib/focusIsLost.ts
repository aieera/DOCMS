/**
 * Focus has fallen to `<body>`, or to nothing: whatever moved it away left it nowhere, and the code that
 * notices must put it somewhere stated (the global rule: never `<body>`).
 */
export function focusIsLost(): boolean {
  return !document.activeElement || document.activeElement === document.body
}
