---
name: "Redacción y traducción académica"
description: "Úsala cuando el usuario quiera traducir textos académicos entre español e inglés, parafrasear con cita sin plagiar, unificar terminología o corregir ortografía, gramática y estilo de un texto científico."
name_en: "Academic writing and translation"
description_en: "Use it when the user wants to translate academic texts between Spanish and English, paraphrase with citation without plagiarizing, unify terminology or proofread a scientific text."
---

# Redacción y traducción académica

## Reglas

- **No cambies datos, cifras, estadísticos, citas ni referencias** al traducir o corregir. Si algo parece un error del original, señálalo en una nota y no lo "arregles".
- El autor es el usuario; recomienda declarar el uso de IA según la política de su institución o revista (traducción y revisión lingüística incluidas).
- La paráfrasis no es una excusa para copiar ideas sin citar: **toda idea ajena lleva cita**, aunque esté reformulada. Si necesitas la referencia, búscala con `search_papers`/`get_paper`, verifica con `verify_references` y no inventes autores ni años.
- Si el texto original es de otra persona, ayuda a trabajar con él (traducción para estudio, resumen con cita), pero no ayudes a disfrazarlo como propio.

## 1. Traducción académica es ↔ en

1. Identifica origen, destino, disciplina y destino de publicación. Por defecto: texto en inglés → español de España; texto en español → inglés (pregunta si británico o estadounidense; si la revista tiene preferencia, síguela).
2. **Terminología**: antes de traducir, extrae los términos clave y fija un glosario (término origen | término destino | fuente). Verifica los términos técnicos dudosos con `web_search` (IATE, MeSH, Termium, glosarios de sociedades científicas) o con artículos reales (`search_papers`) y no inventes equivalencias. Mantén **un término por concepto** en todo el texto; no alternes sinónimos.
3. **Registro académico**: formal, impersonal o primera persona del plural según disciplina; sin coloquialismos ni contracciones en inglés (use "do not", no "don't").
4. **Falsos amigos frecuentes**: *actual* ≠ actual (real/current), *eventually* ≠ eventualmente (finalmente), *assist* ≠ asistir (ayudar; *attend* = asistir), *sensible* ≠ sensible (sensato; *sensitive* = sensible), *library* ≠ librería (biblioteca), *realize* ≠ realizar (darse cuenta), *controlled* trials (ensayos controlados, no "controlados" en sentido de vigilados), *significant* (estadístico) ≠ importante, *evidence* (pruebas/evidencia), *data* con verbo plural en inglés formal.
5. Estructura: respeta secciones, numeración, tablas y fórmulas; no traduzcas siglas conocidas ni nombres de instrumentos validados (indica la versión validada en español si existe, con su referencia verificada). Conserva formato markdown y marcadores como `{n}`.
6. Cifras: coma o punto decimal según idioma de destino; formato de fecha y unidades SI. Cambia el estilo de cita solo si el usuario lo pide.
7. Adapta, no calques: orden de la frase, voz pasiva frecuente en español científico vs. más activa en inglés, nominalizaciones.
8. Entrega: traducción completa; después **Glosario** (si hay términos clave) y **Notas** (máx. 5) con decisiones dudosas o posibles errores del original.

## 2. Paráfrasis sin plagio

1. Lee el pasaje, comprende la idea, escribe sin mirar el original con tu estructura y vocabulario; compara para asegurarte de que no copias frases ni la estructura sintáctica.
2. **Cita siempre** (autor, año; página si es textual o muy específico). Las citas literales van entre comillas con página.
3. Si el usuario da un texto, ofrece la paráfrasis y un breve aviso de similitud ("conserva la estructura; reformula más"). No uses la paráfrasis para eludir detectores; la integridad se basa en la cita y las ideas propias.
4. Verbos de reporte con matiz: "señala", "sostiene", "sugiere", "observa", "concluye"; y distingue hallazgo de opinión.
5. Formato de la referencia con `format_citation` en el estilo pedido (APA 7 por defecto).
6. Si el texto original proviene de un PDF, cita con la página exacta del PDF leído (`read_file`).

## 3. Corrección y estilo

Niveles (por defecto, 1 y 2; el 3 solo si se pide):

1. **Ortografía y gramática**: tildes, concordancia, tiempos, preposiciones, queísmo/dequeísmo, "porque/por qué", signos ¿ ¡, "sino/si no", gerundios.
2. **Puntuación y tipografía**: comas (nunca entre sujeto y verbo), espacios, comillas, mayúsculas, siglas, números y unidades (espacio antes de %, unidades SI).
3. **Estilo científico**: claridad, frases largas, repeticiones, nominalizaciones, ambigüedad, prudencia en las afirmaciones (hedging), coherencia de tiempos verbales.

Entrega: texto corregido completo y, después, lista de cambios (~~original~~ → **corregido** — motivo), agrupando repetidos. Respeta la voz del autor y no añadas contenido; si una frase es ambigua y la corrección cambia el sentido, pregunta o señálalo. En español sigue las normas de la RAE; en inglés, la guía de estilo de la revista (APA, AMA, Chicago).

## 4. Resúmenes y títulos en otro idioma

Si se traduce un abstract para una revista internacional: conserva la estructura, usa terminología MeSH, respeta el límite de palabras, mantén el título informativo y revisa las palabras clave en ambos idiomas.

## Comprobaciones finales

- Todos los números, p-valores, IC y unidades coinciden con el original (compáralos línea a línea).
- Las citas y referencias están intactas; ninguna nueva sin verificar.
- Terminología coherente con el glosario.
- Registro formal y sin calcos.
- Advertencia: la traducción por IA puede contener errores; recomienda revisión de un hablante nativo o experto antes de enviar a una revista.
