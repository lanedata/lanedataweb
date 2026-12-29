export const dynamic = 'force-static'

import { createStaticClient } from '@/lib/supabase/static'
import { DOCUMENTOS } from '@/lib/legal'
import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  let articles: { slug: string; updated_at: string }[] = []
  try {
    const supabase = createStaticClient()
    const { data } = await supabase
      .from('articles')
      .select('slug, updated_at')
      .eq('status', 'published')
      .lte('published_at', new Date().toISOString())
      .order('updated_at', { ascending: false })
    articles = data ?? []
  } catch {
    // DB not ready yet — return minimal sitemap
  }

  const articleUrls: MetadataRoute.Sitemap = articles.map((a) => ({
    url: `${siteUrl}/articulo/${a.slug}/`,
    lastModified: new Date(a.updated_at),
    changeFrequency: 'monthly',
    priority: 0.8,
  }))

  // Las páginas legales se indexan: Google valora que un medio las tenga a la
  // vista, y así son localizables aunque solo se enlacen desde el pie.
  const legalUrls: MetadataRoute.Sitemap = [
    '/legal/',
    ...DOCUMENTOS.map((d) => d.href),
  ].map((href) => ({
    url: `${siteUrl}${href}`,
    lastModified: new Date(),
    changeFrequency: 'yearly' as const,
    priority: 0.3,
  }))

  return [
    { url: `${siteUrl}/`, lastModified: new Date(), changeFrequency: 'daily', priority: 1 },
    { url: `${siteUrl}/lanelab/`, lastModified: new Date(), changeFrequency: 'monthly', priority: 0.7 },
    { url: `${siteUrl}/archivo/`, lastModified: new Date(), changeFrequency: 'weekly', priority: 0.6 },
    ...articleUrls,
    ...legalUrls,
  ]
}
