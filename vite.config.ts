import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import solid from 'vite-plugin-solid'
import { renderConfigScript } from './runtime-config'

export default defineConfig({
  plugins: [
    solid(),
    tailwindcss(),
    {
      name: 'skytrace-runtime-config',
      configureServer(server) {
        server.middlewares.use('/config.js', (_request, response) => {
          response.setHeader('Content-Type', 'text/javascript')
          response.end(renderConfigScript(process.env))
        })
      },
    },
  ],
})
