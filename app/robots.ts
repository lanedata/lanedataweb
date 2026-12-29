export const dynamic = 'force-static'

import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        // /calendario y /calendarapp existen y funcionan, pero no son secciones
        // públicas: no se enlazan ni se indexan (ver app/calendario/page.tsx).
        disallow: ['/admin', '/login', '/calendario', '/calendarapp', '/test', '/devhistorias', '/fichajes'],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  }
}
