import Link from 'next/link'
import { ArticleCard } from './ArticleCard'
import { ShareButton } from './ShareButton'
import type { ArticlePreview } from '@/types'

/** Cierre de todos los artículos: compartir y tres análisis más que leer. */
export function SigueLeyendo({ articulos, titulo, url }: {
  articulos: ArticlePreview[]
  titulo: string
  url: string
}) {
  return (
    <section className="border-t border-ink/[0.14] bg-cream/40">
      <div className="mx-auto max-w-[1080px] px-4 py-14 sm:px-6 sm:py-16">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="font-brand text-3xl font-extrabold tracking-brand text-ink">Sigue leyendo</h2>
          <ShareButton title={titulo} url={url} />
        </div>
        {articulos.length > 0 && (
          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {articulos.map((a) => <ArticleCard key={a.id} article={a} />)}
          </div>
        )}
        <Link href="/archivo/" className="mt-8 inline-block label-mono text-ink/60 underline decoration-mint decoration-2 underline-offset-8 hover:text-ink">
          Ver todos los análisis
        </Link>
      </div>
    </section>
  )
}
