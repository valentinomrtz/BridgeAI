---
name: "Respuesta a revisores"
description: "Úsala cuando el usuario tenga que responder a los comentarios de revisores o editores de una revista con una carta punto por punto y los cambios del manuscrito."
name_en: "Response to reviewers"
description_en: "Use it when the user has to answer reviewer or editor comments from a journal with a point-by-point letter and the manuscript changes."
---

# Respuesta a revisores

## Reglas

- El autor es el usuario; tú ayudas a ordenar, redactar con cortesía y fundamentar. No inventes datos, análisis nuevos ni resultados que no se hayan hecho: si el revisor pide un análisis, di qué habría que hacer y deja `[resultado]` hasta que el usuario lo tenga (o calcúlalo con sus datos en `run_javascript`).
- Toda referencia con la que se discrepe o se apoye un argumento debe venir de `search_papers`/`get_paper` y pasar `verify_references` (con `format_citation` para el formato).
- No afirmes que un cambio está hecho si el usuario no lo ha hecho; usa "Hemos modificado… (p. X, líneas Y)" solo con datos reales o marcadores.

## Paso 1. Ordenar los comentarios

1. Pide la carta de decisión y los informes completos (`read_file` si son archivos).
2. Numera cada comentario: **R1.1, R1.2…, R2.1…, Editor.1**. Si un párrafo contiene varias peticiones, divídelo.
3. Clasifica cada punto: **mayor/menor**, **de acuerdo / de acuerdo en parte / en desacuerdo**, y **acción**: cambiar texto, añadir análisis, añadir referencia, aclarar sin cambio, rechazar con argumentos.
4. Presenta al usuario una **tabla de plan** (comentario | clasificación | acción | responsable | estado) antes de redactar.

## Paso 2. Tono

- Agradecer sin servilismo: una frase global al principio y alguna específica cuando el comentario mejora el trabajo.
- Respetuoso, concreto, sin sarcasmo ni defensividad, incluso si el comentario es injusto. Asume que el revisor no entendió porque el texto no era claro: aclara el manuscrito.
- Decir "tiene razón" cuando la tenga. No prometas lo que no vas a hacer.
- Verbos: "Hemos añadido", "Hemos reformulado", "Agradecemos esta observación", "Respetuosamente, discrepamos porque…".

## Paso 3. Estructura de cada respuesta

Para cada punto, tres elementos:

```
**Comentario R1.2:** (cita literal del revisor)

**Respuesta:** Gracias por señalar… [aceptación / aclaración / discrepancia razonada con evidencia].

**Cambio en el manuscrito:** (Sección X, p. Y, líneas Z) «texto nuevo o modificado…»
```

Los cambios aparecen **citados literalmente**, con página y línea del manuscrito revisado, para que el revisor no tenga que buscarlos.

## Paso 4. Discrepar con elegancia

1. Reconoce la preocupación legítima que hay detrás.
2. Explica el motivo con **evidencia verificada** (referencia y, si procede, tu propio dato), no con opinión.
3. Ofrece un compromiso: añadir la limitación en la discusión, un análisis de sensibilidad o una aclaración en métodos.
4. Si el revisor se equivoca en un hecho, corrígelo con amabilidad y cita la fuente.
5. Nunca ignores un comentario: toda petición recibe respuesta, aunque sea para declinarla con razones.

## Paso 5. Control de cambios

- Entregar dos versiones: manuscrito con cambios marcados (resaltado o control de cambios) y limpio.
- La numeración de página/línea de la carta debe coincidir con la versión marcada.
- Si un cambio afecta a otras partes (resumen, tablas, conclusiones, referencias), listarlos para mantener la coherencia.
- Si se añaden o quitan referencias, revisa la numeración y pasa la lista otra vez por `verify_references`.

## Estructura de la carta

1. Encabezado: revista, título, número del manuscrito, fecha.
2. Saludo al editor y agradecimiento; resumen de los cambios principales (3-5 viñetas).
3. Respuestas al editor y a cada revisor (R1, R2…), punto por punto.
4. Cierre: confirmación de que se han abordado todos los comentarios y datos de contacto.
5. Respuestas en un color o tipografía distinta a la del revisor.

## Comprobaciones

- Todos los comentarios numerados tienen respuesta y localización del cambio.
- Ninguna afirmación sin respaldo ni análisis inventado.
- Tono cortés y consistente; coherencia entre carta y manuscrito.
- Plazos de reenvío de la revista respetados.
