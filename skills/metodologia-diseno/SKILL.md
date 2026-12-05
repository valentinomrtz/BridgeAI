---
name: "Metodología y diseño de estudios"
description: "Úsala cuando el usuario quiera diseñar o revisar un estudio: pregunta de investigación, diseño, muestra y tamaño muestral, variables, sesgos, ética, preregistro y guía de reporte."
name_en: "Study design and methodology"
description_en: "Use it when the user wants to design or review a study: research question, design, sample and sample size, variables, bias, ethics, preregistration and reporting guideline."
---

# Metodología y diseño de estudios

## Reglas

- Propones y razonas; las decisiones y la responsabilidad ética son del investigador. No sustituyes al comité de ética, al estadístico ni al tutor.
- Los tamaños muestrales y cualquier cálculo se hacen en `run_javascript`, mostrando supuestos (alfa, potencia, tamaño del efecto esperado y su fuente). Si el tamaño del efecto sale de la literatura, búscalo con `search_papers`/`get_paper`, verifica con `verify_references` y **nunca inventes** el valor o la fuente.
- Sé honesto: si el diseño no permite la inferencia que el usuario desea (p. ej. causalidad con un estudio transversal), dilo.

## Paso 1. Pregunta de investigación (criterios FINER)

Evalúa si es **F**actible (tiempo, dinero, acceso a participantes, pericia), **I**nteresante, **N**ovedosa (comprueba con `search_papers` que no está ya respondida), **É**tica y **R**elevante. Formúlala con PICO/PECO (población, intervención/exposición, comparador, resultado) y deriva objetivo general, objetivos específicos e hipótesis (nula y alternativa, direccionales si hay base).

## Paso 2. Elegir el diseño

| Objetivo | Diseño típico | Nota |
|---|---|---|
| Efecto de una intervención | Ensayo aleatorizado (paralelo, cruzado, por conglomerados) | Máxima validez interna; si no es ético/viable: cuasi-experimental |
| Causas/factores de riesgo | Cohortes (prospectiva/retrospectiva), casos y controles | Confusión; temporalidad |
| Prevalencia, asociación puntual | Transversal | No establece temporalidad |
| Precisión de una prueba diagnóstica | Estudio de precisión diagnóstica | Estándar de referencia independiente |
| Experiencias, significados | Cualitativo (entrevistas, grupos focales, fenomenología, teoría fundamentada) | Saturación, reflexividad |
| Síntesis de evidencia | Revisión sistemática/metaanálisis | Ver `revision-sistematica-prisma` |
| Caso aislado | Serie/informe de casos | Hipótesis, no inferencia |
| Combinar cuanti y cuali | Métodos mixtos | Justifica la integración |

Justifica la elección frente a la alternativa más cercana y di qué tipo de conclusión permite.

## Paso 3. Población, muestreo y tamaño muestral

- Define población diana, población accesible, criterios de inclusión/exclusión y marco muestral.
- Muestreo probabilístico (aleatorio simple, estratificado, por conglomerados, sistemático) o no probabilístico (conveniencia, bola de nieve, intencional; en cualitativo, por saturación). Indica el riesgo de sesgo de selección.
- **Tamaño muestral**: define efecto mínimo de interés, alfa (0,05), potencia (0,80-0,90), pérdidas (ajusta con `conPerdidas`), y diseño. En cualitativo, justifica por saturación o poder de información, no con fórmulas. Para modelos complejos, recomienda G*Power, R (pwr, simr) o consultar a un estadístico. Fragmentos para pegar en `run_javascript`:

```js
// Cuantil normal (aproximación de Acklam simplificada por bisección sobre erf)
const erf = x => { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + 0.3275911 * x); return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)); };
const normCdf = z => 0.5 * (1 + erf(z / Math.SQRT2));
const zInv = p => { let lo = -10, hi = 10; for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; normCdf(m) < p ? lo = m : hi = m; } return (lo + hi) / 2; };
// Dos medias (d de Cohen), n POR GRUPO, bilateral
const nDosMedias = (d, alfa = 0.05, potencia = 0.80) => Math.ceil(2 * ((zInv(1 - alfa / 2) + zInv(potencia)) / d) ** 2) + 1;
// Dos proporciones, n POR GRUPO
const nDosProporciones = (p1, p2, alfa = 0.05, potencia = 0.80) => { const pb = (p1 + p2) / 2, za = zInv(1 - alfa / 2), zb = zInv(potencia); return Math.ceil((za * Math.sqrt(2 * pb * (1 - pb)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (p1 - p2) ** 2); };
// Una proporción (encuesta): margen de error e, proporción esperada p (0,5 = el caso más conservador), con población finita N opcional
const nProporcion = (e, p = 0.5, conf = 0.95, N = Infinity) => { const z = zInv(1 - (1 - conf) / 2), n0 = z * z * p * (1 - p) / (e * e); return Math.ceil(N === Infinity ? n0 : n0 / (1 + (n0 - 1) / N)); };
// Correlación (r esperado)
const nCorrelacion = (r, alfa = 0.05, potencia = 0.80) => Math.ceil(((zInv(1 - alfa / 2) + zInv(potencia)) / Math.atanh(r)) ** 2 + 3);
// Ajuste por pérdidas: n final = n / (1 - tasa de abandono)
const conPerdidas = (n, tasa) => Math.ceil(n / (1 - tasa));
```

Ejemplo: `console.log(nDosMedias(0.5), conPerdidas(nDosMedias(0.5), 0.15))` da n por grupo y n ajustado por abandono. Presenta siempre los supuestos junto al resultado.

## Paso 4. Variables y medición

Tabla: variable | rol (dependiente, independiente, confusora, modificadora) | tipo/escala | definición operativa | instrumento y fuente. Prefiere instrumentos **validados** en el idioma y población (busca su validación con `search_papers`); si se adaptan, indica el proceso. Define resultado principal único (para el cálculo de n) y secundarios; evita demasiados.

## Paso 5. Sesgos, confusión y validez

- **Selección** (muestreo, pérdidas), **información/medición** (recuerdo, observador, instrumento), **confusión** (controla por diseño: aleatorización, restricción, emparejamiento; o en análisis: estratificación, ajuste multivariable), **sesgo de publicación**, **reporte selectivo**.
- Para ensayos: ocultación de la asignación, cegamiento, análisis por intención de tratar. Para observacionales: DAG para decidir covariables.
- Validez interna vs. externa (generalización). Enumera amenazas y mitigaciones en una tabla.

## Paso 6. Ética y protección de datos

- Aprobación del **comité de ética** (CEIm en estudios con humanos/medicamentos en España) antes de empezar; Declaración de Helsinki; en animales, comité de bienestar animal.
- **Consentimiento informado**: información comprensible, voluntariedad, derecho a retirarse; consideraciones para menores, personas vulnerables o con capacidad disminuida.
- **RGPD** y LOPDGDD: base jurídica, minimización, seudonimización/anonimización, conservación limitada, derechos de los participantes, evaluación de impacto si procede, delegado de protección de datos de la institución. No uses datos personales reales en BridgeAI.
- Riesgos/beneficios, confidencialidad, conflictos de interés, autoría (CRediT) y gestión de datos (plan FAIR).
- Aclara que esto es orientación general, no asesoramiento legal.

## Paso 7. Preregistro y transparencia

Recomienda registrar hipótesis, diseño y plan de análisis **antes** de recoger/analizar datos: OSF (osf.io) y AsPredicted para cualquier área; ClinicalTrials.gov/registros de la OMS para ensayos; PROSPERO para revisiones sistemáticas. Distingue lo confirmatorio de lo exploratorio, comparte datos y código cuando sea posible (Zenodo, OSF).

## Paso 8. Guía de reporte (EQUATOR)

Elige la guía según el diseño y úsala como lista de verificación al redactar: **CONSORT** (ensayos aleatorizados), **STROBE** (observacionales: cohortes, casos y controles, transversales), **PRISMA 2020** (revisiones sistemáticas), **STARD** (precisión diagnóstica), **CARE** (informes de casos), **SRQR** o **COREQ** (cualitativo), **SPIRIT** (protocolos de ensayos), **TRIPOD** (modelos de predicción), **ARRIVE** (animales). Busca la lista actualizada en equator-network.org con `fetch_url` y no cites el número de ítems de memoria si dudas.

## Formato de entrega

1. Pregunta (PICO/PECO), objetivos e hipótesis; evaluación FINER.
2. Diseño elegido y justificación; limitaciones inferenciales.
3. Población, muestreo y cálculo de n (con supuestos y código).
4. Tabla de variables.
5. Tabla de sesgos y mitigaciones.
6. Plan ético y de protección de datos.
7. Preregistro y guía de reporte aplicable.
8. Plan de análisis (ver `analisis-estadistico`).
9. Referencias verificadas.
