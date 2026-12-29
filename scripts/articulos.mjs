// Incrusta los artículos en su página. Se ejecuta solo, después de `next build`.
//
// Los artículos se suben como un documento HTML completo (con sus estilos, fotos
// y gráficos). Antes se enseñaban en un <iframe>, y eso tenía un precio: para
// Google la página estaba vacía y algún HTML pesaba 19 MB. Aquí, sin tocar lo
// que hay guardado en Supabase, cada artículo se convierte así:
//
//   1. Se desempaqueta (los de Claude Design vienen como «bundle»).
//   2. Las fotos y fuentes salen a out/media/ y las fotos se pasan a WebP.
//   3. Sus estilos se limitan a #articulo, para que no choquen con la web.
//   4. Se etiquetan portada, textos y créditos (clases ld-*): la estética común
//      está en app/articulo/[slug]/articulo.css.
//   5. Si el texto lo pinta JavaScript, se abre en Chrome y se guarda ya pintado,
//      para que esté en el HTML.
//
// Si un artículo no se puede convertir, sale en un iframe como antes: un HTML
// raro nunca impide publicar.

import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import nextEnv from '@next/env'
import * as p5 from 'parse5'
import postcss from 'postcss'
import sharp from 'sharp'

const OUT = path.resolve('out')
const MEDIA = path.join(OUT, 'media')
const ANCHO_MAX = 1600
const EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg',
  'image/avif': 'avif', 'font/woff2': 'woff2', 'font/woff': 'woff', 'text/javascript': 'js',
  'application/javascript': 'js', 'text/css': 'css',
}

const aviso = (m) => console.warn(process.env.GITHUB_ACTIONS ? `::warning::${m}` : `⚠ ${m}`)

/** Ejecuta `fn` sobre la lista con un tope de tareas a la vez. */
async function enParalelo(lista, tope, fn) {
  const cola = [...lista]
  await Promise.all(Array.from({ length: Math.min(tope, cola.length) }, async () => {
    while (cola.length) await fn(cola.shift())
  }))
}

// ─── Ficheros ────────────────────────────────────────────────────────────────

/** Guarda un recurso en out/media con nombre por contenido y devuelve su URL. */
async function guardar(datos, mime) {
  let ext = EXT[mime] ?? 'bin'
  if (['image/jpeg', 'image/png'].includes(mime)) {
    try {
      const webp = await sharp(datos).rotate().resize({ width: ANCHO_MAX, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer()
      if (webp.length < datos.length) { datos = webp; ext = 'webp' }
    } catch { /* se queda el original */ }
  }
  const nombre = `${createHash('sha256').update(datos).digest('hex').slice(0, 16)}.${ext}`
  await writeFile(path.join(MEDIA, nombre), datos)
  return `/media/${nombre}`
}

/** Saca a ficheros los data:…;base64 grandes que haya en un texto. */
async function sacarDataUris(texto) {
  const uris = new Set(texto.match(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]{4000,}/g) ?? [])
  for (const uri of uris) {
    const [, mime, b64] = uri.match(/^data:([\w/+.-]+);base64,(.*)$/s)
    if (!/^(image|font)\//.test(mime)) continue
    texto = texto.split(uri).join(await guardar(Buffer.from(b64, 'base64'), mime))
  }
  return texto
}

// ─── Árbol HTML ──────────────────────────────────────────────────────────────

const attr = (n, k) => n.attrs?.find((a) => a.name === k)?.value ?? ''
const setAttr = (n, k, v) => {
  const a = n.attrs.find((x) => x.name === k)
  if (a) a.value = v
  else n.attrs.push({ name: k, value: v })
}
const quitarAttr = (n, k) => { n.attrs = n.attrs.filter((a) => a.name !== k) }
const clases = (n) => attr(n, 'class').split(/\s+/).filter(Boolean)
const marcar = (n, ...c) => setAttr(n, 'class', [...new Set([...clases(n), ...c])].join(' '))
const estilo = (n) => attr(n, 'style').replace(/\s*:\s*/g, ':').toLowerCase()
const hijos = (n) => (n.childNodes ?? []).filter((c) => c.tagName)
const texto = (n) => n.nodeName === '#text' ? n.value : n.nodeName === 'br' ? ' ' : (n.childNodes ?? []).map(texto).join('')
function* recorrer(n) {
  for (const c of n.childNodes ?? []) if (c.tagName) { yield c; yield* recorrer(c) }
}
const buscar = (n, f) => { for (const x of recorrer(n)) if (f(x)) return x; return null }
const buscarTodos = (n, f) => [...recorrer(n)].filter(f)
const quitar = (n) => { const h = n.parentNode.childNodes; h.splice(h.indexOf(n), 1) }

const FONDO_OSCURO = /background(-color)?:#0d2a14/
const EN_LINEA = new Set(['span', 'strong', 'em', 'b', 'i', 'a', 'br', 'sup', 'sub', 'small', 'code', 'mark', 'u'])
const soloTexto = (n) => texto(n).trim() !== '' && [...recorrer(n)].every((x) => EN_LINEA.has(x.tagName))
const TEXTUAL = new Set([...EN_LINEA, 'p', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'div', 'blockquote'])

function esEtiqueta(n) {
  if (clases(n).some((c) => c === 'section-label' || c === 'label')) return true
  return ['div', 'span', 'p'].includes(n.tagName) && soloTexto(n) && !/display:(grid|flex)/.test(estilo(n)) && /plex mono/.test(estilo(n)) && /uppercase/.test(estilo(n))
}

const crear = (tagName, clase, ...dentro) => {
  const n = { nodeName: tagName, tagName, attrs: clase ? [{ name: 'class', value: clase }] : [], namespaceURI: 'http://www.w3.org/1999/xhtml', childNodes: [], parentNode: null }
  for (const d of dentro) {
    const h = typeof d === 'string' ? { nodeName: '#text', value: d } : d
    h.parentNode = n
    n.childNodes.push(h)
  }
  return n
}
const poner = (padre, i, n) => { n.parentNode = padre; padre.childNodes.splice(i, 0, n) }
const limpio = (n) => texto(n).replace(/\s+/g, ' ').trim()
const mayuscula = (t) => t.replace(/\p{L}|\d/u, (l) => l.toUpperCase())

const tiene = (n, f) => f(n) || !!buscar(n, f)
const esDestacado = (n) => clases(n).includes('callout') || (/border-left:/.test(estilo(n)) && /background/.test(estilo(n)))

/** ¿Es un gráfico, una tabla o ninguna de las dos? */
function tipoDeDatos(n) {
  if (esDestacado(n) || FONDO_OSCURO.test(estilo(n)) || clases(n).includes('key-stat')) return null
  if (tiene(n, (x) => x.tagName === 'canvas')) return 'Figura'
  if (tiene(n, (x) => x.tagName === 'table')) return 'Tabla'
  // Recuadro blanco con una imagen o un dibujo: es un gráfico.
  if (/background:#fff(?![\da-f])/.test(estilo(n)) && tiene(n, (x) => ['img', 'svg'].includes(x.tagName))) return 'Figura'
  // Fotos no; las banderas pequeñas junto a un dato no cuentan como foto.
  const foto = (x) => (x.tagName === 'img' || /background-image:/.test(estilo(x))) && !/(?:^|;)(?:width|height):[1-5]?\dpx/.test(estilo(x))
  if (tiene(n, foto)) return null
  if (clases(n).some((c) => !c.startsWith('ld-'))) return null
  const barra = (x) => /(?:^|;)(?:width|height):(?:\{\{|(?!100%)[\d.]+%)/.test(estilo(x)) || /^\{\{[^}]*bar/i.test(estilo(x))
  const trazo = (x) => ['polyline', 'path', 'circle'].includes(x.tagName) && x.attrs.some((a) => a.value.includes('{{'))
  if (tiene(n, barra) || tiene(n, trazo)) return 'Figura'
  if (/grid-template-columns:repeat\(auto/.test(estilo(n))) return null
  const fila = (x) => x.tagName === 'sc-for' && hijos(x).some((y) => /border-(?:bottom|top):/.test(estilo(y)) && !/background:#/.test(estilo(y)))
  return tiene(n, fila) ? 'Tabla' : null
}

const esLecturaSuelta = (n) => ['p', 'h2', 'h3', 'h4', 'ul', 'ol', 'blockquote'].includes(n.tagName) || esDestacado(n)
const esBotonera = (n) => !tipoDeDatos(n) && tiene(n, (x) => x.tagName === 'button')
/** Leyendas, ejes y notas que acompañan a un gráfico o una tabla. */
const esAnejo = (n) => n.tagName === 'div' && clases(n).every((c) => c.startsWith('ld-')) && !clases(n).includes('ld-envoltura') && !esLecturaSuelta(n) && !tipoDeDatos(n) && !esBotonera(n)
  && !tiene(n, (x) => ['img', 'h2', 'h3', 'p'].includes(x.tagName) || (limpio(x) && /background:(?:#0d2a14|#f4f1ea)|border:1px|font-size:[3-9]\dpx/.test(estilo(x))))
  && limpio(n).length < 220

/** Numera gráficos y tablas y los pone entre filetes, con su título y su nota. */
function enmarcarDatos(contenedor, cuenta, titulo) {
  const lista = hijos(contenedor)
  let h3 = ''
  for (let i = 0; i < lista.length; i++) {
    const n = lista[i]
    if (n.tagName === 'h3') { h3 = limpio(hijos(n).at(-1) ?? n); continue }
    if (esLecturaSuelta(n) || clases(n).includes('ld-envoltura') || clases(n).includes('ld-oculto')) continue
    let j = i
    while (j < lista.length && (esAnejo(lista[j]) || esBotonera(lista[j])) && !clases(lista[j]).includes('ld-etiqueta')) j++
    const tipo = j < lista.length ? tipoDeDatos(lista[j]) : null
    if (!tipo || (tiene(lista[j], (x) => clases(x).includes('chart-title')) && j > i)) { continue }
    const conBotones = lista.slice(i, j).some(esBotonera)
    let fin = j + 1
    // Con pestañas, todos los paneles son la misma tabla.
    while (fin < lista.length && (esAnejo(lista[fin])
      || (conBotones && tipoDeDatos(lista[fin]) && !tiene(lista[fin], (x) => clases(x).includes('chart-title'))))) fin++
    const grupo = lista.slice(i, fin)
    const numerar = () => crear('b', 'ld-fig', `${tipo} ${++cuenta[tipo]}. `)
    const tituloPropio = buscar(n, (x) => clases(x).includes('chart-title'))
    if (tituloPropio) {
      // Ya trae título: solo se le antepone el número.
      marcar(n, 'ld-figura')
      const p = tituloPropio.parentNode
      poner(p, p.childNodes.indexOf(tituloPropio), numerar())
      i = fin - 1
      continue
    }
    // Título: el rótulo que lo precede o, si no, el que abre el propio bloque.
    const dentro = hijos(lista[j])[0]
    let rotulo = grupo.length > 1 && esEtiqueta(grupo[0]) ? grupo[0] : dentro && hijos(lista[j]).length > 1 && esEtiqueta(dentro) ? dentro : null
    let interno = rotulo && rotulo === dentro
    if (interno && /^(gráfico|figura|tabla)$/i.test(limpio(dentro)) && hijos(lista[j])[1] && soloTexto(hijos(lista[j])[1])) {
      marcar(dentro, 'ld-oculto')
      rotulo = hijos(lista[j])[1]
    }
    const t = rotulo ? '' : h3 || titulo.corto
    if (!rotulo && !t) { i = fin - 1; continue }
    const pie = crear('figcaption', '', numerar())
    const figura = crear('figure', 'ld-figura', pie)
    poner(contenedor, contenedor.childNodes.indexOf(grupo[0]), figura)
    if (interno) { quitar(rotulo); grupo.unshift(rotulo) }
    grupo.forEach((g) => {
      if (g.parentNode && g.parentNode.childNodes.includes(g)) quitar(g)
      const destino = g === rotulo ? pie : figura
      if (g === rotulo) marcar(g, 'ld-titulo')
      else if (esEtiqueta(g) || (esAnejo(g) && soloTexto(g) && !/display:(grid|flex)/.test(estilo(g)))) marcar(g, 'ld-nota')
      g.parentNode = destino
      destino.childNodes.push(g)
    })
    if (t) poner(pie, 1, crear('strong', '', t))
    if (h3) h3 = ''
    else if (!rotulo) titulo.corto = ''
    i = fin - 1
  }
}

/** Marca los textos de una sección (columna de lectura). */
function marcarTextos(contenedor, nivel = 0) {
  const lista = hijos(contenedor)
  for (const n of lista) {
    const e = estilo(n), c = clases(n)
    if (['h2', 'h3', 'ul', 'ol', 'blockquote', 'p'].includes(n.tagName) || esEtiqueta(n)) {
      marcar(n, 'ld-texto')
      const px = Number(e.match(/font-size:(\d+)px/)?.[1] ?? 17)
      if (n.tagName === 'p' && px >= 16 && px <= 22 && !/plex mono/.test(e) && !c.some((x) => /not[ae]|sub|source|fuente|small|mono/.test(x))) {
        marcar(n, 'ld-parrafo')
      }
    } else if (n.tagName === 'div' && !esDestacado(n)) {
      const conCaja = /display:(grid|flex)|background|border/.test(e)
      if (c.includes('container') || (nivel === 0 && lista.length === 1 && !conCaja)) {
        marcar(n, 'ld-envoltura'); marcarTextos(n, nivel + 1)
      } else if (!conCaja && !c.length && nivel < 3) {
        const dentro = [...recorrer(n)]
        const lectura = dentro.every((x) => TEXTUAL.has(x.tagName) && !/display:grid|background/.test(estilo(x)))
          && dentro.some((x) => x.tagName === 'p' || x.tagName === 'h2')
        if (lectura || dentro.some((x) => x.tagName === 'h2')) { marcar(n, 'ld-envoltura'); marcarTextos(n, nivel + 1) }
      }
    } else if (n.tagName === 'div') marcar(n, 'ld-destacado')
    if (c.includes('stats-grid')) marcar(n, 'ld-cifras')
  }
}

/** Rejilla de cifras sueltas: número grande y una línea debajo. */
const esCifras = (n) => hijos(n).length > 1 && hijos(n).every((h) => h.tagName === 'div' && /background/.test(estilo(h))
  && hijos(h).length === 2 && limpio(h).length < 90 && !tiene(h, (x) => ['img', 'svg', 'sc-for'].includes(x.tagName)))

/** Numera las secciones y devuelve el índice «Contenido». */
function numerarSecciones(secciones, raiz) {
  // Los rótulos venían en minúsculas (se veían en mayúsculas): se recuperan los
  // nombres propios mirando cómo los escribe el resto del artículo.
  const cuerpo = buscarTodos(raiz, (n) => ['p', 'td', 'h1', 'h2', 'h3'].includes(n.tagName)).map(limpio).join(' . ')
  const palabras = new Set(cuerpo.match(/\p{L}+/gu))
  const nombres = (t) => t.replace(/\p{Ll}{4,}/gu, (w) => {
    const W = mayuscula(w)
    return !palabras.has(w) && new RegExp(`[\\p{Ll},] ${W}(?!\\p{L})`, 'u').test(cuerpo) ? W : w
  })
  const cuenta = { Figura: 0, Tabla: 0 }
  const NUMERADA = /^(\d{1,2})\s*[·.\-–—]\s*(.+)$/
  const rotulos = secciones.map((s) => buscar(s, esEtiqueta))
  const conNumero = rotulos.some((r) => r && NUMERADA.test(limpio(r)))
  let orden = 0
  return secciones.map((s, i) => {
    let h2 = buscar(s, (n) => n.tagName === 'h2')
    // Solo es el rótulo de la sección si abre la sección.
    let rotulo = rotulos[i]
    if (rotulo && !hijos(rotulo.parentNode).slice(0, hijos(rotulo.parentNode).indexOf(rotulo)).every((x) => !limpio(x))) rotulo = null
    if (rotulo && h2 && rotulo.parentNode !== h2.parentNode) rotulo = null
    if (rotulo && !h2 && rotulo.parentNode !== s) rotulo = null
    const m = rotulo && limpio(rotulo).match(NUMERADA)
    if (!h2 && rotulo && hijos(s).length > 1) { rotulo.tagName = rotulo.nodeName = h2 = 'h2'; h2 = rotulo; rotulo = null }
    const corto = nombres(mayuscula(m ? m[2] : rotulo ? limpio(rotulo) : h2 ? limpio(h2) : ''))
    const num = m ? String(Number(m[1])) : !conNumero && h2 ? String(++orden) : ''
    if (rotulo && h2) marcar(rotulo, 'ld-oculto')
    if (h2) {
      const interior = h2.childNodes
      h2.childNodes = []
      if (num) poner(h2, 0, crear('span', 'ld-num', `${num} `))
      poner(h2, h2.childNodes.length, crear('span', '', ...interior))
      marcar(h2, 'ld-titular')
      if (num) hijos(h2.parentNode).filter((x) => x.tagName === 'h3').forEach((h3, k) => {
        const dentro = h3.childNodes
        h3.childNodes = []
        poner(h3, 0, crear('span', 'ld-num', `${num}.${k + 1} `))
        poner(h3, 1, crear('span', '', ...dentro))
        marcar(h3, 'ld-titular')
      })
    }
    marcarTextos(s)
    const titulo = { corto }
    const enmarcar = (c) => { enmarcarDatos(c, cuenta, titulo); hijos(c).filter((x) => clases(x).includes('ld-envoltura')).forEach(enmarcar) }
    enmarcar(s)
    if (FONDO_OSCURO.test(estilo(s))) marcar(s, 'ld-oscura')
    if (!attr(s, 'id')) setAttr(s, 'id', `seccion-${i + 1}`)
    return corto && { id: attr(s, 'id'), num, corto }
  }).filter(Boolean)
}

/** Pone las clases ld-* que usa la estética común. */
function etiquetar(raiz) {
  const h1 = buscar(raiz, (n) => n.tagName === 'h1')
  let portada = null
  if (h1) {
    for (let n = h1.parentNode; n?.tagName; n = n.parentNode) {
      if (n.tagName === 'header' || clases(n).includes('hero') || FONDO_OSCURO.test(estilo(n))) { portada = n; break }
    }
  }
  if (portada) {
    marcar(portada, 'ld-portada')
    let caja = h1.parentNode
    if (caja === portada) {
      caja = { nodeName: 'div', tagName: 'div', attrs: [], namespaceURI: portada.namespaceURI, childNodes: portada.childNodes, parentNode: portada }
      caja.childNodes.forEach((c) => { c.parentNode = caja })
      portada.childNodes = [caja]
    }
    marcar(caja, 'ld-portada-caja')
    const h = hijos(caja), i = h.indexOf(h1)
    const ante = h.slice(0, i).find(soloTexto)
    if (ante) marcar(ante, 'ld-antetitulo')
    h.slice(i + 1).filter((n) => n.tagName === 'div' && (buscar(n, (x) => x.tagName === 'svg') || clases(n).includes('hero-meta')))
      .forEach((n) => marcar(n, 'ld-firma'))
  }

  // Barra propia del artículo: fuera, ya está la de la web.
  for (const n of recorrer(raiz)) {
    if (n === portada) break
    if (n.tagName === 'nav' || (/position:sticky/.test(estilo(n)) && /lanedata/i.test(texto(n)))) { marcar(n, 'ld-oculto'); break }
  }

  // Los que ya vienen con índice y figuras numeradas se dejan como están.
  const yaMaquetado = !!buscar(raiz, (n) => n.tagName === 'nav' && clases(n).includes('toc'))
  const secciones = buscarTodos(raiz, (n) => n.tagName === 'section' && n !== portada)

  // Créditos: el <footer> o el último bloque oscuro con la marca.
  const pie = buscarTodos(raiz, (n) => n.tagName === 'footer').pop()
    ?? buscarTodos(raiz, (n) => n.tagName === 'div' && n !== portada && FONDO_OSCURO.test(estilo(n))
      && !!buscar(n, (x) => limpio(x).toLowerCase() === 'lanedata')
      && !secciones.some((s) => { for (let x = n; x; x = x.parentNode) if (x === s) return true; return false })).pop()
  if (pie) {
    marcar(pie, 'ld-creditos')
    for (const n of recorrer(pie)) {
      const t = limpio(n).toLowerCase()
      if (t === 'lanedata' || (n.tagName === 'a' && /^https?:\/\/(www\.)?lanedata\.es\/?$/.test(attr(n, 'href')))) marcar(n, 'ld-oculto')
    }
    if (!yaMaquetado) {
      setAttr(pie, 'id', 'fuentes')
      poner(pie, 0, crear('h2', 'ld-titular', 'Datos y fuentes'))
    }
  }

  if (portada && secciones.length && !yaMaquetado) {
    const indice = numerarSecciones(secciones, raiz)
    if (pie) indice.push({ id: 'fuentes', num: '', corto: 'Datos y fuentes' })
    const enlace = ({ id, num, corto }) => {
      const a = crear('a', '', crear('span', '', num && `${num} `), corto)
      setAttr(a, 'href', `#${id}`)
      return a
    }
    const nav = crear('div', 'ld-contenido', crear('b', '', 'Contenido'), ...indice.map(enlace))
    // No es un <nav> porque las plantillas dan estilo a esa etiqueta.
    setAttr(nav, 'role', 'navigation')
    setAttr(nav, 'aria-label', 'Contenido')

    // Todo lo que va tras la portada se alinea en la misma columna.
    const colocar = (padre, desde) => hijos(padre).slice(desde).forEach((n) => {
      if (n === pie || /modal|overlay|toast|tooltip/i.test(`${attr(n, 'class')} ${attr(n, 'id')}`) || /position:fixed/.test(estilo(n))) return
      if (n.tagName !== 'section' && buscar(n, (x) => secciones.includes(x))) { marcar(n, 'ld-envoltura'); colocar(n, 0) }
      else marcar(n, 'ld-bloque', ...(secciones.includes(n) ? ['ld-seccion'] : []))
    })
    buscarTodos(raiz, (n) => /display:grid/.test(estilo(n)) && esCifras(n)).forEach((n) => marcar(n, 'ld-cifras'))
    const padre = portada.parentNode
    colocar(padre, hijos(padre).indexOf(portada) + 1)
    if (pie) marcar(pie, 'ld-bloque')
    poner(padre, padre.childNodes.indexOf(portada) + 1, nav)
  }

  if (portada) {
    const lateral = buscar(raiz, (n) => clases(n).some((c) => c === 'ld-contenido' || c === 'toc'))
    const enlaces = lateral ? buscarTodos(lateral, (n) => n.tagName === 'a') : []
    if (enlaces.length > 2) {
      const copias = enlaces.map((a) => {
        const num = limpio(hijos(a)[0] ?? a), todo = limpio(a)
        const c = crear('a', '', crear('span', '', hijos(a).length ? num : ''), hijos(a).length ? todo.slice(num.length).trim() : todo)
        setAttr(c, 'href', attr(a, 'href'))
        return c
      })
      const p = portada.parentNode
      poner(p, p.childNodes.indexOf(portada) + 1, crear('details', 'ld-indice-movil', crear('summary', '', 'Contenido'), crear('div', '', ...copias)))
    }
  }

  // Filas «nombre · barra · valor»: en móvil la barra pasa debajo.
  for (const n of buscarTodos(raiz, (x) => /grid-template-columns:(?:\d+px )?minmax\([^)]*\) minmax\(0, ?1fr\) \d+px/.test(estilo(x)))) {
    marcar(n, hijos(n).length === 4 ? 'ld-fila-4' : 'ld-fila')
  }

  // Los enlaces a la propia web se abren en la misma pestaña.
  for (const a of buscarTodos(raiz, (n) => n.tagName === 'a')) {
    const m = attr(a, 'href').match(/^https?:\/\/(?:www\.)?lanedata\.es\/*(.*)$/)
    if (m) { setAttr(a, 'href', `/${m[1]}`); quitarAttr(a, 'target') }
  }

  // Las fotos, según se baja (menos la primera, que suele verse al entrar).
  buscarTodos(raiz, (n) => n.tagName === 'img' && !attr(n, 'loading')).slice(1)
    .forEach((n) => { setAttr(n, 'loading', 'lazy'); setAttr(n, 'decoding', 'async') })
}

// ─── Estilos ─────────────────────────────────────────────────────────────────

/** Deshace dentro del artículo los estilos base de la web (Tailwind). */
const REINICIO = '#articulo{line-height:normal}'
  + '#articulo :where(:not(svg,svg *,img,canvas,video,iframe,table,thead,tbody,tr,th,td,col,colgroup)){all:revert}'
  + '#articulo :where(img,svg,canvas,video){display:revert;vertical-align:revert;max-width:revert}'

/** Índice plegable en móvil y aviso de que una tabla sigue hacia la derecha. */
const MOVIL = `(function(){
var a=document.getElementById('articulo');
a.addEventListener('click',function(e){var l=e.target.closest('.ld-indice-movil a');if(l)l.closest('details').open=false;setTimeout(marcar,200)});
function fin(e){e.classList.toggle('ld-desliza',e.scrollWidth-e.clientWidth-e.scrollLeft>4)}
function marcar(){a.querySelectorAll('.ld-seccion div,.ld-seccion table,.ld-figura').forEach(function(e){
if(e.scrollWidth<=e.clientWidth+4&&!e.classList.contains('ld-desliza'))return;
if(!/auto|scroll/.test(getComputedStyle(e).overflowX))return;
if(!e.ldOido){e.ldOido=1;e.addEventListener('scroll',function(){fin(e)},{passive:true})}fin(e)})}
addEventListener('resize',marcar);addEventListener('load',function(){marcar();setTimeout(marcar,1500)});
})()`

/** Limita unas reglas CSS a #articulo. */
function acotar(css) {
  const raiz = postcss.parse(css)
  // Esquinas de tarjeta (6-30px) → 4px. Se respetan píldoras y círculos.
  raiz.walkDecls('border-radius', (d) => {
    d.value = d.value.replace(/\b(\d+)px/g, (m, px) => (px >= 6 && px <= 30 ? '4px' : m))
  })
  // Textos que aparecen al bajar (.rv → .rv.in): a la vista desde el principio.
  const visibles = new Set()
  raiz.walkDecls('opacity', (d) => { if (Number(d.value) === 1) d.parent.selectors?.forEach((x) => visibles.add(x)) })
  raiz.walkDecls('opacity', (d) => {
    const sel = d.parent.selector
    if (Number(d.value) !== 0 || ![...visibles].some((v) => v.startsWith(`${sel}.`)) || /modal|overlay|toast|tooltip|menu/i.test(sel)) return
    d.value = '1'
    d.parent.walkDecls('transform', (x) => { x.remove() })
  })
  raiz.walkRules((r) => {
    if (r.parent?.type === 'atrule' && /keyframes$/i.test(r.parent.name)) return
    r.selectors = r.selectors.map((s) => {
      const resto = s.trim().replace(/^(?:(?:html|:root|body)(?![\w-])\s*>?\s*)+/i, (m) => /\s$/.test(m) ? ' ' : '')
      if (resto === s.trim()) return `#articulo ${resto}`
      return `#articulo${resto}`.trim()
    })
  })
  // En móvil, nada por debajo de 12px.
  const letra = []
  raiz.walkDecls(/^font(-size)?$/, (d) => {
    const px = Number(d.value.match(/(?:^|\s)([\d.]+)px/)?.[1])
    if (px < 12 && d.parent.type === 'rule' && !/keyframes/i.test(d.parent.parent?.name ?? '')) letra.push(...d.parent.selectors)
  })
  if (letra.length) raiz.append(`@media (max-width:640px){${[...new Set(letra)].join(',')}{font-size:12px!important}}`)
  return raiz.toString()
}

/** Aspecto común de los gráficos de Chart.js: ejes a la vista, rejilla fina y sin adornos. */
const GRAFICOS = `(function(){
if(!window.Chart)return;
var T='#0D2A14',G='#4b5f50',F="'Bricolage Grotesque',sans-serif";
Chart.defaults.font.family=F;Chart.defaults.color=T;
function letra(o,t){o.font=Object.assign({},o.font,{family:F,size:t})}
Chart.register({id:'lanedata',beforeInit:function(c){
var o=c.config.options=c.config.options||{},e=o.scales||{},k;
for(k in e){var s=e[k];if(!s||s.type==='radialLinear')continue;
s.border=Object.assign({},s.border,{display:true,color:T});
s.ticks=Object.assign({},s.ticks,{color:G});letra(s.ticks,12);
s.grid=Object.assign({},s.grid,{color:'rgba(13,42,20,.12)'});if(s.type==='category')s.grid.display=false;
if(s.title&&s.title.display){s.title=Object.assign({},s.title,{color:T});letra(s.title,13)}}
o.animation=false;o.plugins=o.plugins||{};
var l=o.plugins.legend=Object.assign({},o.plugins.legend,{position:'top',align:'start'});
l.labels=Object.assign({},l.labels,{color:T,boxWidth:12,boxHeight:12});letra(l.labels,13);
o.plugins.tooltip=Object.assign({},o.plugins.tooltip,{cornerRadius:0});
(c.config.data.datasets||[]).forEach(function(d){if('borderRadius' in d)d.borderRadius=0;if(d.tension)d.tension=0});
}});
})()`

// ─── Conversión ──────────────────────────────────────────────────────────────

const enScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

function isla(html, tipo) {
  const m = html.match(new RegExp(`<script type="__bundler/${tipo}">([\\s\\S]*?)</script>`))
  return m ? JSON.parse(m[1]) : null
}

/** Devuelve { html, dinamico } listo para meter en #articulo. */
async function convertir(original) {
  let fuente = original
  const recursos = {}
  const plantilla = isla(original, 'template')
  if (plantilla) {
    if (isla(original, 'page_order')?.length) throw new Error('lleva páginas anidadas')
    fuente = plantilla
    const urls = {}
    await enParalelo(Object.entries(isla(original, 'manifest')), 6, async ([id, r]) => {
      let datos = Buffer.from(r.data, 'base64')
      if (r.compressed) datos = gunzipSync(datos)
      urls[id] = await guardar(datos, r.mime)
    })
    for (const [id, url] of Object.entries(urls)) fuente = fuente.split(id).join(url)
    for (const e of isla(original, 'ext_resources') ?? []) if (urls[e.uuid]) recursos[e.id] = urls[e.uuid]
    fuente = fuente.replace(/\s+(integrity|crossorigin)="[^"]*"/gi, '')
  }
  fuente = await sacarDataUris(fuente)

  const doc = p5.parse(fuente)
  const cuerpo = buscar(doc, (n) => n.tagName === 'body')
  const estilos = buscarTodos(doc, (n) => n.tagName === 'style' && n.namespaceURI !== 'http://www.w3.org/2000/svg')
  const css = estilos.map(texto).join('\n')
  estilos.forEach(quitar)
  const enlaces = buscarTodos(doc, (n) => n.tagName === 'link' && /stylesheet|preconnect/.test(attr(n, 'rel')))
  const hojas = enlaces.filter((n) => attr(n, 'href')).map((n) => p5.serializeOuter(n)).join('')
  enlaces.forEach(quitar)
  const scripts = buscarTodos(doc, (n) => n.tagName === 'script')
  scripts.forEach(quitar)
  const estiloCuerpo = attr(cuerpo, 'style')
  const reglas = `${REINICIO}\n${acotar(css)}${estiloCuerpo ? `\n#articulo{${estiloCuerpo}}` : ''}`
  const cabeza = `${hojas}<style>${reglas.replace(/<\//g, '<\\/')}</style>`

  const dc = buscar(cuerpo, (n) => n.tagName === 'x-dc')
  if (!dc) {
    etiquetar(cuerpo)
    const js = scripts.map((s) => p5.serializeOuter(s) + (/chart(\.umd)?(\.min)?\.js/i.test(attr(s, 'src')) ? `<script>${GRAFICOS}</script>` : '')
      .replaceAll('document.body.appendChild(', "document.getElementById('articulo').appendChild(")).join('\n')
    return { html: `${cabeza}${p5.serialize(cuerpo)}${js}<script>${MOVIL}</script>`, dinamico: false }
  }

  // Artículo de Claude Design: su motor pinta el contenido desde una plantilla.
  // Se le da la plantilla ya etiquetada, sin dejar los {{…}} a la vista.
  buscarTodos(dc, (n) => n.tagName === 'helmet').forEach((h) => { if (!hijos(h).length) quitar(h) })
  etiquetar(dc)
  const datos = scripts.filter((s) => attr(s, 'type'))
  const motores = scripts.filter((s) => !attr(s, 'type') && attr(s, 'src')).map((s) => attr(s, 'src'))
  if (scripts.length !== datos.length + motores.length) throw new Error('lleva scripts que no se reconocen')
  const arranque = `(function(){
window.__resources=${enScript(recursos)};
var caja=document.getElementById('articulo'),x=document.createElement('x-dc');
Object.defineProperty(x,'innerHTML',{value:${enScript(p5.serialize(dc))}});
caja.appendChild(x);
var o=new MutationObserver(function(){
var r=document.getElementById('dc-root');
if(!r||!r.querySelector('h1'))return;
o.disconnect();var p=document.getElementById('ld-previa');if(p)p.remove();
});
o.observe(caja,{childList:true,subtree:true});
${enScript(motores)}.forEach(function(u){var s=document.createElement('script');s.src=u;s.async=false;document.body.appendChild(s)});
})()`
  return {
    html: `${cabeza}<div id="ld-previa"></div>${datos.map((s) => p5.serializeOuter(s)).join('')}<script>${arranque}</script><script>${MOVIL}</script>`,
    dinamico: true,
  }
}

// ─── Contenido pintado por JavaScript ────────────────────────────────────────

function servir() {
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
  const srv = createServer(async (req, res) => {
    try {
      let f = path.join(OUT, decodeURIComponent(new URL(req.url, 'http://x').pathname))
      if (!f.startsWith(OUT)) throw new Error()
      if (!path.extname(f)) f = path.join(f, 'index.html')
      const d = await readFile(f)
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' }).end(d)
    } catch { res.writeHead(404).end() }
  })
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, base: `http://127.0.0.1:${srv.address().port}` })))
}

async function prerenderizar(paginas) {
  if (!paginas.length) return
  let navegador
  try {
    const { chromium } = await import('playwright-core')
    navegador = await chromium.launch({ channel: 'chrome' })
  } catch (e) {
    aviso(`Sin Chrome: ${paginas.length} artículos dependerán de JavaScript para mostrar el texto (${e.message.split('\n')[0]})`)
    return
  }
  const { srv, base } = await servir()
  try {
    await enParalelo(paginas, 4, async ({ slug, fichero }) => {
      const pag = await navegador.newPage({ viewport: { width: 1280, height: 900 } })
      try {
        // Solo lo nuestro: ni analítica ni base de datos durante el build.
        await pag.route((u) => u.origin !== base, (r) => r.abort())
        await pag.goto(`${base}/articulo/${encodeURIComponent(slug)}/`, { waitUntil: 'load', timeout: 30_000 })
        await pag.waitForFunction(() => document.querySelector('#dc-root h1'), null, { timeout: 15_000 })
        await pag.waitForTimeout(800)
        const pintado = await pag.evaluate(() => document.getElementById('dc-root').innerHTML)
        const html = await readFile(fichero, 'utf8')
        await writeFile(fichero, html.replace('<div id="ld-previa"></div>', () => `<div id="ld-previa">${pintado}</div>`))
      } catch (e) {
        aviso(`${slug}: no se ha podido guardar el texto ya pintado (${e.message.split('\n')[0]})`)
      } finally { await pag.close() }
    })
  } finally { await navegador.close(); srv.close() }
}

// ─── Principal ───────────────────────────────────────────────────────────────

async function descargar(slug) {
  const url = new URL('/rest/v1/articles', process.env.NEXT_PUBLIC_SUPABASE_URL)
  url.search = new URLSearchParams({ select: 'html_content', slug: `eq.${slug}`, status: 'eq.published' })
  const clave = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  for (let intento = 1; ; intento++) {
    try {
      const r = await fetch(url, { headers: { apikey: clave, Authorization: `Bearer ${clave}` } })
      if (!r.ok) throw new Error(`Supabase respondió ${r.status}`)
      const [fila] = await r.json()
      if (!fila?.html_content) throw new Error('sin contenido')
      return fila.html_content
    } catch (e) {
      // Sin contenido no se publica una página en blanco: falla el build y la web sigue como estaba.
      if (intento === 5) throw new Error(`${slug}: ${e.message}`)
      await new Promise((ok) => setTimeout(ok, 2000 * intento))
    }
  }
}

nextEnv.loadEnvConfig(process.cwd())
const dir = path.join(OUT, 'articulo')
if (!existsSync(dir)) { console.log('Sin artículos que incrustar.'); process.exit(0) }
await mkdir(MEDIA, { recursive: true })

const HUECO = /<div id="articulo" data-slug="[^"]*"><\/div>/
const porPintar = []
let total = 0
await enParalelo((await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name), 4, async (slug) => {
  const fichero = path.join(dir, slug, 'index.html')
  const pagina = await readFile(fichero, 'utf8').catch(() => '')
  if (!HUECO.test(pagina)) return
  const original = await descargar(slug)
  let r
  try {
    r = await convertir(original)
  } catch (e) {
    aviso(`${slug}: se publica en iframe (${e.message})`)
    r = { dinamico: false, html: `<iframe title="Artículo" style="display:block;width:100%;height:calc(100vh - 57px);border:0" srcdoc="${original.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></iframe>` }
  }
  await writeFile(fichero, pagina.replace(HUECO, () => `<div id="articulo" data-slug="${slug}">${r.html}</div>`))
  // Datos de navegación interna de Next: traerían el hueco vacío.
  await rm(path.join(dir, slug, 'index.txt'), { force: true })
  if (r.dinamico) porPintar.push({ slug, fichero })
  total++
})
await prerenderizar(porPintar)
console.log(`✓ ${total} artículos incrustados (${porPintar.length} con el texto ya pintado)`)
