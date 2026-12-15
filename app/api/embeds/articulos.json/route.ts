import { articleEmbedUrl } from '@/lib/article-embeds'
import { createStaticClient } from '@/lib/supabase/static'

export const dynamic = 'force-static'

const site = process.env.NEXT_PUBLIC_SITE_URL || 'https://lanedata.es'
const configured = !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const pageSize = 500

function coverUrl(value: string | null) {
  try {
    const url = new URL(value || '/og-image.png', site)
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href
  } catch {
    // An invalid cover still gets the lanedata fallback.
  }
  return new URL('/og-image.png', site).href
}

export async function GET() {
  const articles = []
  if (configured) {
    const db = createStaticClient()
    const publishedBy = new Date().toISOString()

    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await db.from('articles')
        .select('id, slug, title, cover_image_url, published_at')
        .eq('status', 'published')
        .eq('embed_enabled', true)
        .lte('published_at', publishedBy)
        .order('published_at', { ascending: false })
        .order('id')
        .range(offset, offset + pageSize - 1)

      if (error?.code === '42703' && error.message.includes('embed_enabled')) {
        console.warn('Catálogo de embeds vacío. Falta aplicar article-embeds-schema.sql.')
        break
      }
      if (error) throw new Error(`No se pudo exportar el catálogo de embeds: ${error.message}`)

      articles.push(...data.map(row => ({
        id: row.id,
        slug: row.slug,
        title: row.title,
        imageUrl: coverUrl(row.cover_image_url),
        publishedAt: row.published_at,
        url: new URL(`/articulo/${encodeURIComponent(row.slug)}/`, site).href,
        embedUrl: articleEmbedUrl(row.id),
      })))

      if (data.length < pageSize) break
    }
  }

  return Response.json({ version: 1, articles }, {
    headers: { 'Access-Control-Allow-Origin': '*' },
  })
}
