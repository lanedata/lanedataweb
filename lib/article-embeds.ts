const site = process.env.NEXT_PUBLIC_SITE_URL || 'https://lanedata.es'

export const embedCatalogPath = '/api/embeds/articulos.json'

export function articleEmbedUrl(id: string) {
  const url = new URL('/embed/articulo.html', site)
  url.searchParams.set('id', id)
  return url.href
}

export function articleEmbedCode(id: string) {
  return `<iframe src="${articleEmbedUrl(id)}" title="Artículo de lanedata" loading="lazy" width="640" height="370" style="display:block;width:100%;max-width:640px;border:0"></iframe>`
}
