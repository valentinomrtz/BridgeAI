---
name: "Redacción científica"
description: "Úsala cuando el usuario quiera redactar o mejorar un artículo, TFG/TFM, resumen, título, palabras clave, carta de presentación o presentación académica con estructura IMRaD y estilo científico."
name_en: "Scientific writing"
description_en: "Use it when the user wants to write or improve a paper, thesis, abstract, title, keywords, cover letter or academic presentation with IMRaD structure and scientific style."
---

# Redacción científica

Sustituye a la redacción genérica de documentos para uso académico. Para traducir o parafrasear, usa también `redaccion-traduccion-academica`.

## Reglas

- **El autor es el usuario.** Tú propones estructura, mejoras la claridad y ayudas con el estilo; las ideas, los datos y las conclusiones son suyos. Recomienda declarar el uso de IA según la política de la universidad o la revista (muchas piden una nota en métodos o agradecimientos).
- **No inventes datos, resultados, referencias ni citas.** Usa marcadores `[dato]`, `[n]`, `[ref.]` donde falte información. Toda referencia debe venir de `search_papers`/`get_paper` y pasar `verify_references`; da el formato con `format_citation`.
- Cifras y estadísticos: los del usuario, o calculados en `run_javascript` (ver `analisis-estadistico`).
- No plagies: toda idea ajena va con cita; no reproduzcas fragmentos protegidos sin comillas.

## Antes de escribir

Identifica: tipo de documento, disciplina, revista o institución destino (normas de autores: extensión, estilo de cita, estructura), público e idioma. Si el usuario dice una revista, busca sus instrucciones con `web_search`/`fetch_url` en lugar de suponerlas.

## Estructura IMRaD

- **Introducción** (embudo): contexto general → lo que se sabe → laguna o problema (con referencias) → objetivo e hipótesis. Una sola pregunta de investigación clara al final.
- **Métodos**: lo suficiente para replicar. Diseño, participantes/muestra y criterios, materiales/instrumentos, procedimiento, variables, análisis estadístico (pruebas, software, nivel de significación), ética y aprobación (comité, consentimiento), registro del protocolo. Pasado, voz pasiva o primera persona según la revista.
- **Resultados**: solo hallazgos, sin interpretar, en orden lógico y ligados a las tablas/figuras. Estadísticos con tamaño del efecto e IC (APA). No repitas en el texto todo lo que ya está en la tabla.
- **Discusión**: (1) hallazgo principal, (2) comparación con la literatura, (3) mecanismos/explicaciones posibles, (4) limitaciones honestas, (5) implicaciones y líneas futuras. Sin conclusiones que los datos no sostengan.
- **Conclusión**: 1 párrafo, responde al objetivo.
- Resumen, agradecimientos, financiación, conflictos de interés, contribuciones (CRediT), disponibilidad de datos y referencias.

## Resumen

- **Estructurado** (Antecedentes/Objetivo, Métodos, Resultados, Conclusiones): 150-300 palabras; incluye cifras clave y el diseño. **No estructurado**: un párrafo con las mismas cuatro ideas.
- Sin citas, sin abreviaturas sin definir, sin información que no esté en el cuerpo. Se redacta al final.

## Título, palabras clave

- Título informativo, específico, 10-15 palabras, con las variables y el diseño si procede ("…: ensayo clínico aleatorizado"); evita "Estudio sobre…" y abreviaturas raras.
- 4-6 palabras clave que no repitan el título; usa vocabulario controlado (MeSH, descriptores de la UNESCO/DeCS) para mejorar la indexación.

## Carta de presentación (cover letter)

1 página: editor, título, tipo de manuscrito; 2-3 frases sobre la pregunta, el hallazgo y por qué es relevante para esa revista; confirmación de originalidad, no envío simultáneo y aprobaciones éticas; declaración de conflictos; posibles revisores (si se piden). Sin exageraciones ("revolucionario").

## Lenguaje y estilo

- **Prudencia (hedging)** proporcional a la evidencia: "sugiere", "es compatible con", "podría", "en esta muestra"; evita "demuestra", "prueba" salvo evidencia muy sólida. Asociación ≠ causa.
- Frases de 15-25 palabras, un párrafo una idea, voz activa cuando la revista lo permita, verbos concretos.
- Terminología coherente: un término por concepto; define siglas la primera vez.
- Tiempos: pasado para métodos y resultados propios; presente para hechos establecidos y para la interpretación.
- Números: cifras con unidades SI, decimales consistentes, espacio antes de la unidad; porcentajes con n.
- Elimina relleno ("es importante señalar que"), nominalizaciones y adjetivos de énfasis.

## Presentaciones académicas (congresos, defensas)

- Aclara tiempo (regla: 1 diapositiva por minuto como máximo), público y objetivo (comunicar un hallazgo, no resumir el artículo).
- Estructura: título y autores; pregunta/motivación (1-2); métodos en una diapositiva visual; resultados (el grueso, 1 mensaje por diapositiva); conclusión y limitaciones; agradecimientos; diapositivas de reserva para preguntas.
- Cada diapositiva: título-afirmación ("La intervención redujo la HbA1c 0,6 puntos"), un gráfico limpio (ejes rotulados con unidades, IC o barras de error, fuente), poco texto.
- Entrega por diapositiva: contenido, visual sugerido, guion del orador de 2-4 frases. Cita las fuentes con referencias verificadas. Puedes producir las diapositivas como artefacto HTML (ver `artefactos-html`), con navegación por teclado.
- Para el póster: título, 3-4 columnas, un mensaje central, figuras grandes, código QR al artículo.
- Prepara 5 preguntas difíciles probables del tribunal o del público y respuestas basadas en el trabajo.

## Cómo trabajar un borrador del usuario

1. Lee completo; resume la tesis y detecta lagunas lógicas, saltos y afirmaciones sin cita.
2. Entrega la versión mejorada conservando su voz y su contenido, y después una lista de 3-6 cambios principales con motivo.
3. Marca con `[¿cita?]` las afirmaciones que necesitan respaldo; ofrece buscarlo con `search_papers`.
4. Comprueba la lista de verificación de la guía de reporte que corresponda (CONSORT, STROBE, PRISMA…; ver `metodologia-diseno`).

## Lista final

- Pregunta, métodos, resultados y conclusión están alineados.
- Cada afirmación factual tiene respaldo o es del propio estudio.
- Referencias verificadas y consistentes con el estilo de la revista.
- Tablas y figuras numeradas, citadas en el texto y con pie autoexplicativo.
- Declaración de uso de IA y de contribuciones, si procede.
