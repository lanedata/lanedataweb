/**
 * Dirección pública de la web, siempre SIN barra final.
 *
 * El secreto NEXT_PUBLIC_SITE_URL puede venir como «https://lanedata.es/»; al
 * concatenarle «/articulo/…» salían direcciones con doble barra en el sitemap,
 * los canonical y los datos estructurados. Úsala desde aquí, no desde process.env.
 */
export const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://lanedata.es').trim().replace(/\/+$/, '')
