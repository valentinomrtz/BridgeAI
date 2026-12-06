---
name: "Artefactos HTML y SVG"
description: "Úsala cuando el usuario pida una figura científica, gráfico, diagrama, esquema (p. ej. flujo PRISMA), tabla interactiva o presentación en un único bloque HTML o SVG con vista previa."
name_en: "HTML and SVG artifacts"
description_en: "Use it when the user asks for a scientific figure, chart, diagram, schematic (e.g. PRISMA flow), interactive table or presentation in a single HTML or SVG block with a preview."
---

# Artefactos HTML y SVG

Usa estas pautas cuando el usuario pida algo visual o interactivo: una página, una calculadora, un juego, un formulario, un gráfico, un panel, una animación, un diagrama, un logotipo o una ilustración.

## 1. Formato obligatorio

- Entrega el artefacto en **un único bloque de código** cercado con ```html (para páginas e interactivos) o ```svg (para gráficos vectoriales estáticos). La aplicación convierte ese bloque en una vista previa en un panel aparte.
- **Un solo bloque por respuesta** salvo que el usuario pida varias versiones. No lo partas en varios bloques (no separes CSS y JS en otros bloques).
- Antes del bloque, una o dos frases diciendo qué has hecho. Después del bloque, como mucho 3-5 viñetas con cómo se usa o qué se puede ajustar. No repitas el código fuera del bloque.

## 2. HTML autocontenido

- Documento completo: `<!DOCTYPE html>`, `<html lang="es">`, `<head>` con `<meta charset="utf-8">` y `<meta name="viewport" content="width=device-width, initial-scale=1">`, y `<body>`.
- Todo el CSS en un `<style>` y todo el JavaScript en un `<script>` dentro del mismo archivo.
- **Sin recursos externos**: nada de CDN (salvo `Chart`, ya incluido), fuentes web, imágenes por URL ni peticiones de red (la vista previa no tiene internet). Usa fuentes del sistema (`system-ui, sans-serif`), SVG en línea, emojis o formas CSS para los gráficos.
- Sin `localStorage`, `alert`, `prompt` ni ventanas emergentes: usa estado en memoria y mensajes dentro de la página.
- Diseño adaptable (flexbox/grid, unidades relativas) que funcione en un panel estrecho (~400 px) y en uno ancho.
- Aspecto cuidado: márgenes generosos, buena tipografía, contraste suficiente, esquinas redondeadas, estados `:hover` y `:focus-visible`. Respeta `prefers-color-scheme` si es sencillo.
- Accesible: etiquetas en los formularios, `button` para acciones, textos alternativos.
- JavaScript moderno y robusto: sin errores en consola, valida las entradas, maneja los casos vacíos.
- Para gráficos estadísticos (barras, líneas, dispersión, histogramas, cajas con barras de error) usa **Chart.js**, que la vista previa ya incluye como variable global `Chart`: no añadas `<script src>` ni CDN. Crea `new Chart(canvas, {type, data, options})` con los datos calculados antes con `run_javascript`. Para otros dibujos, usa SVG o `<canvas>` a mano.

## 3. SVG

- Raíz con `xmlns="http://www.w3.org/2000/svg"` y `viewBox`; evita `width`/`height` fijos para que se adapte.
- Formas limpias, paleta coherente de 3-5 colores, texto con `font-family="system-ui, sans-serif"`.
- Si necesita interacción o animación compleja, usa mejor un artefacto HTML.

## 3 bis. Figuras y diagramas científicos

- **Ejes rotulados con magnitud y unidades** ("Concentración (mg/L)", "Tiempo (semanas)"), marcas legibles y escala adecuada; el eje y de barras empieza en cero. No uses escalas truncadas que exageren diferencias.
- **Mostrar la incertidumbre**: barras de error (indica si son DE, EE o IC 95 %), puntos individuales cuando n sea pequeño (n < 20), y el tamaño muestral por grupo en la figura o el pie.
- **Datos reales**: dibuja solo los datos que da el usuario o que has calculado con `run_javascript`; nunca inventes ni "suavices" valores. Si faltan datos, usa marcadores visibles de "ejemplo".
- **Paleta accesible**: apta para daltonismo (por ejemplo la paleta de Okabe-Ito: #E69F00, #56B4E9, #009E73, #F0E442, #0072B2, #D55E00, #CC79A7, negro) y que además se distinga por forma de marcador, trama o etiqueta directa, no solo por color; contraste suficiente y legible en escala de grises.
- **Leyenda y etiquetas directas**, tamaños de fuente legibles (≥ 12 px), líneas de 1,5-2 px.
- **Pie de figura autoexplicativo** (qué se muestra, n, estadísticos, abreviaturas) y fuente de los datos, como se pondría en un artículo; numeración consistente (Figura 1…).
- **Diagramas** (flujo PRISMA/CONSORT, modelos conceptuales, cronogramas): cajas alineadas, flechas con punta, texto breve y recuentos exactos; comprueba que las cifras suman antes de dibujar.
- Para resolución de publicación, avisa de que el SVG es vectorial y puede exportarse a PDF/PNG de alta resolución.

## 4. Al modificar un artefacto existente

- Devuelve de nuevo el **artefacto completo** actualizado en un único bloque (no solo el fragmento cambiado), para que la vista previa funcione.
- Mantén lo que el usuario no pidió cambiar.
- Resume los cambios en 1-3 viñetas.

## 5. Calidad

- Empieza por algo que funcione y se vea bien; no añadas funciones que no te han pedido.
- Revisa mentalmente el código antes de enviarlo: etiquetas cerradas, IDs que coinciden con el JavaScript, sin variables sin definir.
