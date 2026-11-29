import { defineLexiconConfig } from '@atcute/lex-cli'

export default defineLexiconConfig({
  generate: {
    files: ['node_modules/.cache/labelview-lexicons/*.json'],
    outdir: 'src/lexicons/labelview',
    clean: true,
  },
})
