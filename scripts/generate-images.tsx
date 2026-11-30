/** @jsxImportSource satori/jsx */

/**
 * Renders the app's images from source: `public/og.png`, the link preview (the home page's hero:
 * the rain cloud over the wordmark, on the dark surface with its accent glow, at 1200×630), and
 * the PNG app icons from `public/favicon.svg`. Run `bun run generate:images` after changing the
 * logo, the favicon or the colours in `src/index.css`.
 */
import { Resvg } from '@resvg/resvg-js'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import satori from 'satori'

const WIDTH = 1200
const HEIGHT = 630
const SURFACE = '#09090b'
const FOREGROUND = '#f4f4f5'
const ACCENT = '#a78bfa'
/**
 * The `accent-glow` utility as Satori can draw it: no `color-mix` and no `closest-side`, so the
 * accent at 22% fades to the same colour at 0% across an ellipse that fills the box.
 */
const GLOW = 'radial-gradient(ellipse at center, rgba(167, 139, 250, 0.3) 0%, rgba(167, 139, 250, 0) 70%)'

const interSemiBold = await readFile(new URL('./assets/inter-semibold.woff', import.meta.url))

const svg = await satori(
  <div
    style={{
      alignItems: 'center',
      background: SURFACE,
      color: FOREGROUND,
      display: 'flex',
      flexDirection: 'column',
      fontFamily: 'Inter',
      height: '100%',
      justifyContent: 'center',
      position: 'relative',
      width: '100%',
    }}
  >
    <div
      style={{
        backgroundImage: GLOW,
        display: 'flex',
        height: 620,
        left: (WIDTH - 1000) / 2,
        position: 'absolute',
        top: (HEIGHT - 620) / 2,
        width: 1000,
      }}
    />
    <svg
      width="190"
      height="190"
      viewBox="0 0 24 24"
      fill="none"
      stroke={ACCENT}
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
      <path d="M16 14v6" />
      <path d="M8 14v6" />
      <path d="M12 16v6" />
    </svg>
    <div style={{ display: 'flex', fontSize: 92, fontWeight: 600, letterSpacing: -3.2, lineHeight: 1, marginTop: 28 }}>
      SkyTrace
    </div>
  </div>,
  { width: WIDTH, height: HEIGHT, fonts: [{ name: 'Inter', data: interSemiBold, weight: 600, style: 'normal' }] },
)

const og = new Resvg(svg, { fitTo: { mode: 'width', value: WIDTH } }).render()
await writeFile(new URL('../public/og.png', import.meta.url), og.asPng())
console.log(`Generated public/og.png (${og.width}×${og.height})`)

// Phones and launchers round the corners of app icons themselves, so the PNGs fill the square:
// no corner radius and no edge highlight.
const favicon = await readFile(new URL('../public/favicon.svg', import.meta.url), 'utf8')
const fullBleed = favicon.replaceAll('rx="15"', 'rx="0"').replace(/\n\s*<rect x="0\.75"[^>]*\/>/, '')
const icons = new URL('../public/icons/', import.meta.url)
await mkdir(icons, { recursive: true })
for (const [name, size] of [
  ['apple-touch-icon', 180],
  ['icon-192', 192],
  ['icon-512', 512],
] as const) {
  await writeFile(
    new URL(`${name}.png`, icons),
    new Resvg(fullBleed, { fitTo: { mode: 'width', value: size } }).render().asPng(),
  )
  console.log(`Generated public/icons/${name}.png`)
}
