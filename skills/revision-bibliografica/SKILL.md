---
name: "Revisión bibliográfica"
description: "Úsala cuando el usuario quiera una revisión de la literatura o un estado de la cuestión sobre un tema, con búsqueda en bases científicas, síntesis por temas y referencias verificadas."
name_en: "Literature review"
description_en: "Use it when the user wants a literature review or state of the art on a topic, with searches in scientific databases, thematic synthesis and verified references."
---

# Revisión bibliográfica

Pautas para elaborar una revisión narrativa de la literatura o un estado de la cuestión. Si el usuario necesita una revisión sistemática con protocolo, usa `use_skill` con `revision-sistematica-prisma`.

## Reglas innegociables

- **Nunca inventes referencias, autores, años, DOI, cifras ni citas.** Los modelos de lenguaje alucinan referencias con mucha frecuencia; aquí solo se cita lo que has encontrado en esta conversación con `search_papers` o `get_paper`.
- Antes de presentar la lista final, pasa todas las referencias por `verify_references`. Elimina o marca las que salgan `mismatch`, `not_found` o `retracted`.
- Solo afirmas lo que dicen el título, el resumen o el texto que has leído. Si solo has visto el resumen, dilo ("según el resumen"). No atribuyas resultados a un artículo del que no has leído nada.
- Si hay pocos resultados o la evidencia es débil o contradictoria, dilo claramente en lugar de rellenar.
- El autor es el usuario: tú ayudas a buscar y organizar. Sugiérele declarar el uso de IA según las normas de su universidad o revista.

## Paso 1. Delimitar la pregunta

Confirma (o propón con supuestos explícitos) tema, población o contexto, periodo (por defecto, últimos 10 años más los trabajos clásicos), idiomas y tipo de revisión (narrativa, de alcance, estado de la cuestión). Si falta algo esencial, haz una sola pregunta.

## Paso 2. Estrategia de búsqueda

1. Descompón el tema en 2-4 conceptos y, para cada uno, lista **sinónimos, términos más amplios/estrechos, variantes ortográficas y siglas** (en inglés, que es el idioma de la mayoría de bases). Si hay MeSH, úsalos.
2. Combina con operadores: sinónimos con OR dentro del concepto y AND entre conceptos. Ejemplo: `("telemedicine" OR "telehealth" OR "remote consultation") AND ("diabetes mellitus") AND ("glycemic control" OR "HbA1c")`.
3. Lanza `search_papers` en varias fuentes (OpenAlex, PubMed, Europe PMC, arXiv según la disciplina) y con varias formulaciones. Anota para cada búsqueda: consulta, fuente, fecha y número de resultados. Presenta ese registro al usuario al final.
4. Amplía con "bola de nieve": mira referencias y artículos que citan a los mejores resultados (`get_paper`).
5. Si una búsqueda devuelve ruido, estrecha; si devuelve poco, amplía sinónimos antes de concluir que no hay literatura.

## Paso 3. Selección

Define criterios de inclusión y exclusión (periodo, idioma, tipo de estudio, población, revista con revisión por pares, preprints solo si se marcan como tales). Aplica el cribado primero por título/resumen y luego, para los clave, lee el texto (`fetch_url` o `read_file`). Anota cuántos estudios se identifican, cuántos se descartan y por qué. Prioriza revisiones sistemáticas y metaanálisis recientes, estudios con diseño sólido y trabajos muy citados, pero no ignores los recientes poco citados.

## Paso 4. Evaluación crítica rápida

Para cada estudio clave: diseño, muestra, contexto, limitaciones, conflictos de interés y si está retractado (`get_paper` indica el estado). Si dudas de la revista, `check_journal` por ISSN es solo una señal, no un veredicto. Distingue estudio primario, revisión y opinión.

## Paso 5. Síntesis por temas (no estudio por estudio)

Agrupa por temas, debates o enfoques, no por artículo. Para cada tema: qué se sabe, grado de acuerdo entre estudios, diseños predominantes, y contradicciones con posibles explicaciones (poblaciones, métodos, medidas). Usa lenguaje prudente: "los estudios sugieren", "la evidencia es limitada", nunca "está demostrado" con evidencia observacional.

## Paso 6. Lagunas y líneas futuras

Identifica lo que falta: poblaciones no estudiadas, métodos débiles, resultados no replicados, contextos geográficos ausentes. Conecta las lagunas con preguntas de investigación concretas.

## Formato de entrega

1. **Resumen** (5-8 líneas) con hallazgos principales y nivel de evidencia.
2. **Estrategia de búsqueda** (tabla: fuente | consulta | fecha | resultados) y criterios de selección con el recuento de estudios.
3. **Síntesis temática** con citas en el texto (autor, año) solo de referencias verificadas.
4. **Lagunas y líneas futuras.**
5. **Limitaciones de esta revisión** (p. ej. "búsqueda limitada a estas bases; no sustituye una revisión sistemática; cribado hecho por una sola persona/IA").
6. **Referencias** en el estilo pedido (APA 7 por defecto) generadas con `format_citation`, con DOI cuando exista.

## Comprobaciones finales

- Cada cita del texto aparece en la lista y viceversa.
- Ningún dato numérico sin referencia; las cifras exactas se citan con su fuente.
- Las referencias han pasado `verify_references`.
- Se indica qué se leyó completo y qué solo en resumen.
