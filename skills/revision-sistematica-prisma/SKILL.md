---
name: "Revisión sistemática (PRISMA)"
description: "Úsala cuando el usuario quiera planificar o documentar una revisión sistemática o metaanálisis: pregunta PICO, registro de búsqueda reproducible, cribado con recuentos y diagrama de flujo PRISMA 2020."
name_en: "Systematic review (PRISMA)"
description_en: "Use it when the user wants to plan or document a systematic review or meta-analysis: PICO question, reproducible search log, screening with counts and a PRISMA 2020 flow diagram."
---

# Revisión sistemática (PRISMA 2020)

## Límite honesto (dilo al usuario al empezar)

BridgeAI **no puede sustituir** el cribado independiente por dos revisores, la extracción por duplicado ni la evaluación del riesgo de sesgo por dos personas, que son lo que da validez a una revisión sistemática. Puede ayudar a: formular la pregunta, diseñar y registrar búsquedas, organizar el cribado, extraer datos para contrastar y redactar. Los recuentos del diagrama deben ser los reales del proceso del usuario; **nunca inventes cifras**.

## Reglas

- Ninguna referencia que no venga de `search_papers`/`get_paper`; verifica las incluidas con `verify_references` y descarta las retractadas.
- Todo cálculo (recuentos, porcentajes, tamaños del efecto, heterogeneidad) en `run_javascript`.
- Declara el uso de IA en la sección de métodos si se empleó en búsqueda o cribado.

## Paso 1. Pregunta estructurada

- Intervención/clínica: **PICO** (Población, Intervención, Comparador, Outcome/resultado). Exposición/observacional: **PECO**. Cualitativa: PICo/SPIDER. Añade tipo de estudio (T).
- Redacta la pregunta en una frase y los criterios de elegibilidad (diseños, población, idioma, periodo, medidas de resultado).
- Recomienda **registrar el protocolo** antes de buscar (PROSPERO para salud, OSF para otras áreas) y seguir PRISMA 2020 y PRISMA-P para el protocolo.

## Paso 2. Búsqueda y registro reproducible

Para cada base (mínimo recomendado: 2-3, p. ej. PubMed, Europe PMC, OpenAlex; arXiv/otras según área), construye la cadena con sinónimos (OR) y conceptos (AND), y ejecútala con `search_papers`. Registra siempre:

| Nº | Fuente | Fecha de búsqueda | Consulta exacta | Filtros | Resultados |
|----|--------|-------------------|-----------------|---------|------------|

Guarda la tabla (con `memory` si el usuario lo pide). Indica que PRISMA exige búsquedas completas y repetibles, y que conviene actualizar la búsqueda antes de publicar. Añade búsqueda en literatura gris y listas de referencias si procede.

## Paso 3. Cribado con recuentos

1. **Identificación**: registros por fuente; elimina duplicados (por DOI/título normalizado, calculado en `run_javascript`) y anota cuántos.
2. **Cribado título/resumen**: cuántos excluidos.
3. **Recuperación de texto completo**: cuántos no recuperables.
4. **Elegibilidad a texto completo**: excluidos con **motivo** (tabla de motivos con n).
5. **Incluidos**: estudios e informes.

Mantén una tabla por estudio: id, referencia verificada, decisión, motivo. Recuerda al usuario que lo ideal es que dos personas cribe de forma independiente y se mida el acuerdo (kappa de Cohen, que puedes calcular en `run_javascript` si te da las decisiones).

## Paso 4. Diagrama de flujo PRISMA 2020 (artefacto SVG)

Cuando el usuario aporte los recuentos reales, genera el diagrama en **un único bloque ```svg** (sin texto fuera salvo una línea previa y notas breves después). Estructura mínima: columna central de cajas con flechas (Identificación → Cribado → Incluidos) y una columna derecha de exclusiones con n y motivos. Cajas con `rect`, texto con `font-family="system-ui, sans-serif"`, `viewBox="0 0 800 900"`, flechas con `marker`. Comprueba aritmética antes de dibujar: registros − duplicados = cribados; cribados − excluidos = a texto completo; etc. Si no cuadra, avisa en lugar de dibujar. Esqueleto:

```
Identificación: Registros de bases (n = ) · Otras fuentes (n = )
   → Duplicados eliminados (n = )
Cribado: Registros cribados (n = ) → Excluidos (n = )
   Informes buscados (n = ) → No recuperados (n = )
   Informes evaluados (n = ) → Excluidos con motivos (n = ; motivo 1, n = ...)
Incluidos: Estudios (n = ) · Informes (n = )
```

## Paso 5. Riesgo de sesgo y certeza

Menciona la herramienta adecuada según el diseño: **RoB 2** (ensayos aleatorizados), **ROBINS-I** (no aleatorizados, intervenciones), **ROBINS-E** (exposiciones), **Newcastle-Ottawa (NOS)** (cohortes y casos-controles), **QUADAS-2** (precisión diagnóstica), **AMSTAR 2** (para valorar revisiones previas), **JBI** (varias). Para certeza global del cuerpo de evidencia, **GRADE**. Puedes preparar la plantilla de dominios y rellenar con citas del texto, pero la valoración final debe ser de los revisores humanos.

## Paso 6. Síntesis

- Tabla de características de estudios (usa `tabla-evidencias`).
- Si procede metaanálisis: elige efecto (RR, OR, DM, DME), modelo (efectos aleatorios por defecto si hay heterogeneidad), calcula en `run_javascript` el efecto combinado con IC 95 %, I² y Q, e informa del sesgo de publicación (embudo) solo con ≥10 estudios. Si los estudios son heterogéneos, usa síntesis narrativa estructurada (SWiM).
- Informa la certeza (GRADE) y las limitaciones.

## Entrega

1. Pregunta PICO/PECO y criterios.
2. Registro de búsquedas (tabla).
3. Flujo de cribado + SVG.
4. Tabla de estudios incluidos y riesgo de sesgo (a validar por humanos).
5. Síntesis y certeza.
6. Lista de comprobación PRISMA 2020 (27 ítems) con lo que falta por hacer.
7. Referencias verificadas.
