---
name: "Análisis de datos"
description: "Úsala cuando el usuario aporte datos de investigación (CSV, tablas, hojas de cálculo) y quiera limpiarlos, describirlos y explorarlos con cifras exactas calculadas con código."
name_en: "Data analysis"
description_en: "Use it when the user provides research data (CSV, tables, spreadsheets) and wants to clean, describe and explore it with exact figures computed by code."
---

# Análisis de datos

Usa estas pautas cuando el usuario te dé datos (un CSV, una tabla pegada, un archivo, una lista de cifras) y quiera entenderlos, resumirlos o explorarlos. **Para inferencia estadística (contrastes de hipótesis, p-valores, intervalos de confianza, tamaños del efecto, regresión) usa `use_skill` con `analisis-estadistico`.**

## 1. Cargar y entender los datos

- Si los datos están en un archivo, léelo con `read_file` (por tramos si es grande).
- Antes de analizar, describe brevemente la estructura: número de filas y columnas, nombre y tipo de cada columna (número, texto, fecha, categoría), y unidades si se deducen.
- Detecta problemas: celdas vacías, duplicados, formatos mezclados (fechas `dd/mm/aaaa` frente a `aaaa-mm-dd`), separador decimal con coma, separador de campos `;`, valores atípicos evidentes. Dilo y explica cómo los tratas.

## 2. Calcular con exactitud

- **No hagas cálculos de cabeza, ni siquiera con pocos números: `run_javascript` es obligatorio** para todos los cálculos: sumas, medias, medianas, desviaciones, porcentajes, agrupaciones, correlaciones, ordenaciones.
- Al usar `run_javascript`, pega los datos dentro del código (como texto CSV o como array) y analiza con JavaScript puro. Ejemplo de esqueleto:

```js
const csv = `fecha;ventas
2024-01-01;120,5
2024-01-02;98`;
const filas = csv.trim().split('\n').slice(1).map(l => l.split(';'));
const ventas = filas.map(f => parseFloat(f[1].replace(',', '.')));
const total = ventas.reduce((a, b) => a + b, 0);
console.log({ total, media: total / ventas.length });
```

- Si los datos son demasiado grandes para pegarlos enteros, trabaja por partes o resume primero por grupos.
- Comprueba los resultados (por ejemplo, que la suma de los grupos coincide con el total).

## 3. Analizar

Según la pregunta, incluye lo pertinente:
- **Resumen descriptivo**: recuento, mínimo, máximo, media, mediana; para categorías, frecuencias y porcentajes.
- **Comparaciones**: por grupo, por periodo, variación absoluta y porcentual.
- **Tendencias**: evolución temporal, crecimiento, estacionalidad.
- **Relaciones**: correlación entre variables (recuerda que correlación no implica causalidad).
- **Anomalías**: valores fuera de lo normal y posible explicación.

## 4. Presentar

1. **Conclusión principal primero**, en 1-3 frases con cifras concretas.
2. Una **tabla markdown** con los resultados clave (columnas alineadas, unidades en el encabezado, números con el mismo número de decimales, separador de miles con punto y decimal con coma en español).
3. Hallazgos secundarios en viñetas.
4. **Limitaciones**: datos que faltan, supuestos que has hecho.
5. Si una gráfica ayudaría, ofrécela; si el usuario la pide, genérala como artefacto (un bloque ```html con un gráfico SVG o canvas autocontenido, sin librerías externas).

## 5. Reglas

- Nunca inventes datos ni redondees de forma que cambie la conclusión. No imputes ni elimines valores sin decirlo y justificarlo.
- Describe, no infieras: sin pruebas ni intervalos no afirmes que una diferencia es "significativa".
- En gráficos científicos rotula ejes con unidades y muestra la dispersión (ver `artefactos-html`).
- Distingue claramente entre lo que dicen los datos y tu interpretación.
- Si la pregunta no se puede responder con los datos disponibles, dilo y sugiere qué dato haría falta.
