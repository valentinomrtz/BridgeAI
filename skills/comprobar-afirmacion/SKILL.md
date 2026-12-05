---
name: "Comprobar una afirmación"
description: "Úsala cuando el usuario quiera saber si una afirmación científica o un dato es cierto, buscando evidencia a favor y en contra y valorando su calidad con un veredicto razonado."
name_en: "Check a claim"
description_en: "Use it when the user wants to know whether a scientific claim or figure is true, searching for supporting and contradicting evidence and weighing its quality with a reasoned verdict."
---

# Comprobar una afirmación

## Reglas

- El veredicto se basa **solo en evidencia que has encontrado y leído** con `search_papers`, `get_paper`, `fetch_url` o `read_file`. Si no la encuentras, el veredicto es "sin evidencia suficiente", no "falso".
- **Nunca inventes estudios, cifras ni citas.** Verifica toda referencia con `verify_references`; una retractada no cuenta como apoyo y se menciona.
- Busca activamente **evidencia en contra** con consultas distintas (negaciones, "no effect", "null", "failed to replicate", "contradict", "retraction").
- No te dejes llevar por la cantidad de citas ni por la fama de la fuente; pesa la calidad.
- Cálculos en `run_javascript`. Dilo si la fuente solo era el resumen.

## Paso 1. Precisar la afirmación

Reformúlala como proposición comprobable: población, exposición/intervención, resultado, magnitud, contexto ("el café reduce el riesgo de diabetes tipo 2 en adultos"). Si es vaga, enumera las lecturas posibles y evalúa la más razonable (o pregunta una vez). Separa componentes: existencia de asociación, causalidad, magnitud.

## Paso 2. Buscar a favor y en contra

1. Dos o tres consultas para apoyo y otras dos para refutación (sinónimos incluidos), en varias fuentes con `search_papers`.
2. Prioriza **revisiones sistemáticas y metaanálisis** recientes, luego ensayos aleatorizados, cohortes, etc.
3. Para cada estudio clave usa `get_paper`: tipo, año, estado de retractación. Mira si ha sido replicado o criticado (busca comentarios, cartas, réplicas).
4. Si la afirmación circula en medios, localiza la fuente primaria con `web_search`/`fetch_url` y comprueba si la cita bien.

## Paso 3. Jerarquía y calidad de la evidencia

De mayor a menor, orientativa: revisión sistemática/metaanálisis de ECA > ECA > cohortes > casos y controles > transversales > series de casos > opinión de expertos > estudios in vitro/animales (para afirmaciones en humanos). Ajusta por:

- **Tamaño muestral y precisión** (IC amplios = incertidumbre).
- **Riesgo de sesgo y confusión**; asociación ≠ causalidad.
- **Replicación** independiente y consistencia entre estudios.
- **Tamaño del efecto** relevante, no solo p < 0,05.
- **Conflictos de interés**/financiación, sesgo de publicación, preprints no revisados.
- **Retractaciones** y avisos de integridad.
- **Aplicabilidad**: ¿población y contexto coinciden con los de la afirmación?

## Paso 4. Veredicto

Elige una categoría:

- **Respaldada**: evidencia consistente y de buena calidad a favor, sin contraevidencia sólida.
- **Parcialmente respaldada**: cierta en parte (otra población, magnitud menor, solo asociación, no causalidad) o con evidencia mixta.
- **Sin evidencia suficiente**: poca, de baja calidad, o no se ha encontrado; no implica que sea falsa.
- **Contradicha**: evidencia de calidad en sentido contrario.

## Formato de entrega

1. **Veredicto** (una línea, categoría en negrita) y **nivel de confianza** (alto/medio/bajo).
2. **Afirmación precisada**.
3. **Evidencia a favor**: tabla (referencia verificada | diseño | n | resultado | calidad/limitación).
4. **Evidencia en contra** o matizadora: misma tabla; si no hay, dilo y di cómo buscaste.
5. **Valoración**: cómo pesan diseño, tamaño, replicación, retractaciones; por qué ese veredicto.
6. **Qué cambiaría el veredicto** (estudio que falta).
7. **Referencias** (`format_citation`, verificadas).

## Comprobaciones

- Hay búsqueda explícita de contraevidencia y se resume.
- No se presentan correlaciones como causas.
- El tono es proporcional a la evidencia: "la evidencia sugiere", no "se ha demostrado".
- Si se trata de salud, añade que no sustituye el consejo de un profesional.
