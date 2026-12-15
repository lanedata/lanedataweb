-- Para bases de datos existentes. Las políticas de acceso de articles siguen vigentes.
ALTER TABLE public.articles
  ADD COLUMN IF NOT EXISTS embed_enabled BOOLEAN NOT NULL DEFAULT FALSE;
