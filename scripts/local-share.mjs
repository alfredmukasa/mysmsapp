import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function localShare() {
  function attach(server) {
    server.middlewares.use(async (req, res, next) => {
      const route = req.url?.split('?')[0]
      const file = route?.startsWith('/s/') ? 'share.js' : route?.startsWith('/card-image/') ? 'share-image.js' : null
      if (!file) return next()
      try {
        const url = pathToFileURL(resolve(server.config.root, 'api', file)).href
        await (await import(url)).default(req, res)
      } catch (error) { next(error) }
    })
  }
  return { name: 'local-share', configureServer: attach, configurePreviewServer: attach }
}
