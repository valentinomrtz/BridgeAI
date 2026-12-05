---
name: "Tabla de evidencias"
description: "Úsala cuando el usuario quiera comparar varios artículos en una tabla de extracción de datos (diseño, muestra, resultados, limitaciones) con cita literal y página de cada dato."
name_en: "Evidence table"
description_en: "Use it when the user wants to compare several papers in a data-extraction table (design, sample, results, limitations) with a verbatim quote and page for each datum."
---

# Tabla de evidencias (extracción de datos)

## Reglas

- Solo extraes de textos que has leído en esta conversación (`read_file`, `fetch_url`, o el resumen de `get_paper`/`search_papers`). **Nunca completes una celda de memoria ni por deducción.** Si el dato no aparece: **"no reportado"**.
- Cada celda de datos lleva una cita literal breve (≤ 25 palabras) entre comillas y su ubicación: `p. 4`, `Tabla 2`, `resumen`. Al leer PDFs, indica siempre el número de página. Si solo tienes el resumen, marca la celda con (R).
- Las referencias deben salir de `search_papers`/`get_paper` y pasar `verify_references` (descarta retractadas). Cálculos en `run_javascript`.
- Distingue lo que dice el artículo de lo que tú calculas (márcalo "calculado").

## Paso 1. Definir columnas

Pregunta o propón el conjunto mínimo según el tipo de estudios:

| Columna | Contenido |
|---|---|
| Referencia | Autor, año (verificada), DOI |
| Diseño | ECA, cohortes, casos y controles, transversal, cualitativo, revisión… |
| Población / contexto | Quién, dónde, criterios clave |
| n | Muestra analizada (y n inicial si hay pérdidas) |
| Intervención / exposición | Qué, dosis, duración |
| Comparador | Placebo, control activo, no expuestos |
| Resultados medidos | Variable principal y secundarias, instrumento |
| Efecto + IC 95 % | Medida (RR, OR, DM, d, r…), valor, intervalo, p |
| Limitaciones | Las declaradas por los autores y las que detectas |
| Financiación / conflictos | Si constan |

Añade o quita columnas según la pregunta (p. ej. seguimiento, país, riesgo de sesgo).

## Paso 2. Leer y extraer

1. Obtén el texto completo de cada artículo; si solo accedes al resumen, avísalo.
2. Extrae por artículo en el orden de columnas. Anota unidades tal cual (no conviertas sin decirlo).
3. Si un artículo da medias y DE pero no el efecto, calcula la diferencia, IC y d de Cohen en `run_javascript` y marca "calculado" con los datos de partida.
4. Si hay discrepancias internas (n del resumen distinto del de la tabla), anótalo.

## Paso 3. Formato de entrega

Tabla markdown (una fila por estudio; si es ancha, divídela en dos tablas con la misma clave de referencia):

| Ref. | Diseño | Población | n | Intervención vs. comparador | Resultado principal | Efecto (IC 95 %) | Limitaciones |
|---|---|---|---|---|---|---|---|
| García 2021 | ECA | adultos con DM2, España | 120 | metformina vs. placebo | HbA1c a 12 sem | DM −0,6 % (−0,9 a −0,3) (p. 5) | seguimiento corto (p. 8) |

Después de la tabla:

- **Citas y páginas**: lista por estudio con la cita literal de cada celda clave (`Ref. — celda — "cita" — p. X`).
- **Lectura transversal** (5-8 líneas): patrones, heterogeneidad de diseños/medidas, estudios discordantes, calidad global. Dilo si los estudios no son comparables.
- **No reportado**: resumen de qué datos faltan y en qué estudios.
- **Referencias verificadas** en el estilo pedido (`format_citation`).

## Comprobaciones

- Ninguna celda sin cita/ubicación salvo "no reportado".
- Los efectos conservan signo y unidades del original.
- Se indica qué estudios se leyeron completos y cuáles solo en resumen (R).
- No se promedian ni se combinan resultados sin justificar el método; para metaanálisis, usa `revision-sistematica-prisma`.
- Ofrece exportar la tabla en CSV o como artefacto HTML ordenable si el usuario lo quiere.
