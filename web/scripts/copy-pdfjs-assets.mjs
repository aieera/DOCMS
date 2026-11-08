// Copies the pdf.js assets the viewer loads at runtime from `node_modules/pdfjs-dist` into
// `public/pdfjs/`, so they are served same-origin (the app CSP allows no CDN) and air-gapped
// tenants work. Run by `predev` and `prebuild`; `public/pdfjs/` is gitignored.
//
//   cmaps/           character maps for CID-keyed fonts (Arabic and CJK scans)
//   standard_fonts/  the 14 standard PDF fonts, for PDFs that do not embed them
//   wasm/            the OpenJPEG decoder for JPEG 2000 images (scanned documents)
//   iccs/            the ICC profiles for CMYK and ICC-based colour
//
// Idempotent, and safe to run while a dev server is up: every source folder is checked before
// anything is touched (a missing one leaves the previous copy in place), the new copy is made in a
// temporary folder beside the target, and the swap is two renames.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const FOLDERS = ['cmaps', 'standard_fonts', 'wasm', 'iccs']

const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..')
const require = createRequire(path.join(webRoot, 'package.json'))
const source = path.dirname(require.resolve('pdfjs-dist/package.json'))
const publicDir = path.join(webRoot, 'public')
const target = path.join(publicDir, 'pdfjs')

const missing = FOLDERS.map((f) => path.join(source, f)).filter((from) => !fs.existsSync(from))
if (missing.length > 0) {
  for (const from of missing) console.error(`copy-pdfjs-assets: ${from} is missing; is pdfjs-dist installed?`)
  process.exit(1)
}

fs.mkdirSync(publicDir, { recursive: true })
const staged = fs.mkdtempSync(path.join(publicDir, '.pdfjs-staged-'))
// mkdtemp makes the folder 0700; the served copy needs the usual 0755 once it is renamed into place.
fs.chmodSync(staged, 0o755)
const retired = `${staged}-old`
try {
  for (const folder of FOLDERS) {
    fs.cpSync(path.join(source, folder), path.join(staged, folder), { recursive: true })
  }
  if (fs.existsSync(target)) fs.renameSync(target, retired)
  fs.renameSync(staged, target)
} catch (err) {
  fs.rmSync(staged, { recursive: true, force: true })
  // Put the previous copy back if it was already moved aside.
  if (fs.existsSync(retired) && !fs.existsSync(target)) fs.renameSync(retired, target)
  throw err
} finally {
  fs.rmSync(retired, { recursive: true, force: true })
}
console.log(`copy-pdfjs-assets: ${FOLDERS.join(', ')} -> public/pdfjs`)
