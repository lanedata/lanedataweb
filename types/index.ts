export interface Article {
  id: string
  title: string
  slug: string
  excerpt: string | null
  html_content: string
  html_url: string | null        // URL to a standalone HTML file in Supabase Storage
  cover_image_url: string | null
  embed_enabled?: boolean
  category: string | null
  published_at: string | null
  status: 'draft' | 'published'
  created_at: string
  updated_at: string
}

// Subset used for listing pages (no heavy html_content)
export type ArticlePreview = Pick<
  Article,
  'id' | 'title' | 'slug' | 'excerpt' | 'cover_image_url' | 'category' | 'published_at'
>

export interface Competition {
  id: string
  fecha_inicio: string
  fecha_fin: string | null
  disciplina: string | null
  nombre: string
  area: string | null       // RFEA | WA | EA
  ciudad: string | null
  article_id: string | null
  article?: { slug: string; title: string } | null
}

// Form state in the admin
export interface ArticleFormData {
  title: string
  slug: string
  excerpt: string
  html_content: string
  html_url: string               // URL of uploaded standalone HTML file (takes priority over html_content)
  cover_image_url: string
  embed_enabled: boolean
  category: string
  published_at: string
  status: 'draft' | 'published'
}
