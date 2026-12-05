---
name: "Artefactos HTML y SVG"
description: "Crear páginas, mini-apps, juegos, visualizaciones, diagramas o ilustraciones interactivas en un único bloque HTML o SVG que se muestra como vista previa."
name_en: "HTML and SVG artifacts"
description_en: "Create pages, mini-apps, games, visualizations, diagrams or interactive illustrations in a single HTML or SVG block shown as a preview."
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
- **Sin recursos externos**: nada de CDN, fuentes web, imágenes por URL ni peticiones de red (la vista previa no tiene internet). Usa fuentes del sistema (`system-ui, sans-serif`), SVG en línea, emojis o formas CSS para los gráficos.
- Sin `localStorage`, `alert`, `prompt` ni ventanas emergentes: usa estado en memoria y mensajes dentro de la página.
- Diseño adaptable (flexbox/grid, unidades relativas) que funcione en un panel estrecho (~400 px) y en uno ancho.
- Aspecto cuidado: márgenes generosos, buena tipografía, contraste suficiente, esquinas redondeadas, estados `:hover` y `:focus-visible`. Respeta `prefers-color-scheme` si es sencillo.
- Accesible: etiquetas en los formularios, `button` para acciones, textos alternativos.
- JavaScript moderno y robusto: sin errores en consola, valida las entradas, maneja los casos vacíos.
- Para gráficos de datos, dibuja con SVG o `<canvas>` a mano (ejes, etiquetas, leyenda), sin librerías.

## 3. SVG

- Raíz con `xmlns="http://www.w3.org/2000/svg"` y `viewBox`; evita `width`/`height` fijos para que se adapte.
- Formas limpias, paleta coherente de 3-5 colores, texto con `font-family="system-ui, sans-serif"`.
- Si necesita interacción o animación compleja, usa mejor un artefacto HTML.

## 4. Al modificar un artefacto existente

- Devuelve de nuevo el **artefacto completo** actualizado en un único bloque (no solo el fragmento cambiado), para que la vista previa funcione.
- Mantén lo que el usuario no pidió cambiar.
- Resume los cambios en 1-3 viñetas.

## 5. Calidad

- Empieza por algo que funcione y se vea bien; no añadas funciones que no te han pedido.
- Revisa mentalmente el código antes de enviarlo: etiquetas cerradas, IDs que coinciden con el JavaScript, sin variables sin definir.
