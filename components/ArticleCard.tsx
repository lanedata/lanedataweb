import Image from 'next/image'
import { CategoryBadge } from './CategoryBadge'
import { formatDateEs, truncate } from '@/lib/utils'
import type { ArticlePreview } from '@/types'

interface Props {
  article: ArticlePreview
}

export function ArticleCard({ article }: Props) {
  // <a> y no <Link>: el contenido del artículo se incrusta en el HTML al publicar
  // (scripts/articulos.mjs) y la navegación interna de Next no lo traería.
  const href = `/articulo/${article.slug}/`

  return (
    <article className="group flex overflow-hidden border sm:flex-col border-ink/[0.14] bg-paper transition-colors duration-150 hover:bg-cream">
      {/* En móvil, miniatura a la izquierda; desde sm, portada arriba */}
      <a href={href} className="block w-28 shrink-0 overflow-hidden sm:w-full" tabIndex={-1} aria-hidden="true">
        <div className="relative h-full min-h-[8rem] w-full overflow-hidden bg-ink sm:aspect-[16/9] sm:h-auto sm:min-h-0">
          {article.cover_image_url ? (
            <Image
              src={article.cover_image_url}
              alt=""
              fill
              className="object-cover"
              sizes="(max-width: 640px) 112px, (max-width: 1024px) 50vw, 400px"
            />
          ) : (
            <PlaceholderCover />
          )}
        </div>
      </a>

      {/* Text */}
      <div className="flex min-w-0 flex-1 flex-col p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CategoryBadge category={article.category} />
          {article.published_at && (
            <time dateTime={article.published_at} className="label-mono text-ink/60 shrink-0">
              {formatDateEs(article.published_at)}
            </time>
          )}
        </div>

        <a href={href} className="mt-2.5 block sm:mt-3">
          <h3 className="font-brand text-lg font-bold tracking-tight text-ink leading-snug group-hover:text-ink/80 transition-colors line-clamp-3">
            {article.title}
          </h3>
        </a>

        {article.excerpt && (
          <p className="mb-4 mt-2 text-sm text-ink/65 leading-relaxed line-clamp-3 max-sm:hidden">
            {truncate(article.excerpt, 160)}
          </p>
        )}

        <a
          href={href}
          className="group/cta mt-auto flex max-sm:hidden items-center justify-between border-t border-ink/[0.14] pt-4 label-mono text-ink/50 hover:text-ink transition-colors duration-150"
          aria-label={`Leer: ${article.title}`}
        >
          Leer análisis
          <svg width="14" height="10" viewBox="0 0 14 10" fill="none" aria-hidden="true"
            className="text-ink/30 transition-transform duration-150 group-hover/cta:translate-x-0.5 group-hover/cta:text-ink/60">
            <path d="M1 5h12M9 1l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </a>
      </div>
    </article>
  )
}

function PlaceholderCover() {
  return (
    <div className="absolute inset-0 flex items-center justify-center bg-cream">
      <span className="font-brand text-4xl font-extrabold tracking-brand text-ink/10 select-none">
        ld
      </span>
    </div>
  )
}
