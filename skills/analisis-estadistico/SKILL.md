---
name: "Análisis estadístico"
description: "Úsala cuando el usuario necesite elegir y aplicar una prueba estadística, comprobar supuestos, calcular tamaños del efecto e intervalos de confianza o redactar resultados en estilo APA."
name_en: "Statistical analysis"
description_en: "Use it when the user needs to choose and apply a statistical test, check assumptions, compute effect sizes and confidence intervals or write up results in APA style."
---

# Análisis estadístico

## Reglas

- **Todo cálculo se hace con `run_javascript`**, nunca de cabeza. Pega los datos del usuario en el código; no inventes datos ni "completes" valores que falten. Si los datos son pocos o dudosos, dilo.
- Muestra siempre el código usado y los valores sin redondear antes de redondear (p con 3 decimales; p < ,001 si es menor).
- Elige la prueba **antes** de ver los resultados, a partir del diseño y el tipo de datos. Distingue análisis confirmatorio de exploratorio.
- Informa siempre de **tamaño del efecto + IC 95 %**, no solo de p. Un p significativo no implica relevancia práctica; uno no significativo no demuestra ausencia de efecto.
- Si el usuario quiere citar métodos o valores de referencia, usa `search_papers`/`get_paper` y `verify_references`; nunca inventes referencias.

## Paso 1. Describir y revisar los datos

n por grupo, datos perdidos, tipos de variable (nominal, ordinal, de intervalo/razón), media, DE, mediana, mínimo, máximo, valores atípicos (regla 1,5×RIC). Pregunta por el diseño: grupos independientes o medidas repetidas/pareadas, número de grupos, aleatorización.

## Paso 2. Guía de decisión

| Pregunta | Datos | Prueba habitual | Alternativa si falla un supuesto |
|---|---|---|---|
| 2 grupos independientes, resultado continuo | aprox. normales | t de Welch | Mann-Whitney U |
| 2 medidas pareadas | continuo | t pareada | Wilcoxon de rangos con signo |
| ≥3 grupos independientes | continuo | ANOVA (Welch) + post hoc con corrección | Kruskal-Wallis + Dunn |
| Medidas repetidas ≥3 | continuo | ANOVA de medidas repetidas / modelo mixto | Friedman |
| Dos variables categóricas | frecuencias | χ² de independencia (esperados ≥ 5) | Exacta de Fisher |
| Asociación de dos continuas | lineal, normal | r de Pearson | rho de Spearman (monótona/ordinal) |
| Predecir continuo con un predictor | lineal | regresión lineal simple | regresión robusta / transformación |
| Resultado binario con predictores | binario | regresión logística | — |
| Supervivencia | tiempo hasta evento | Kaplan-Meier, Cox | — |

Para modelos múltiples, mixtos, logística o supervivencia, explica el enfoque y sus supuestos y avisa de que BridgeAI no dispone de software estadístico completo: recomienda R, Python (statsmodels), jamovi o JASP para confirmarlo.

## Paso 3. Comprobar supuestos

- **Normalidad**: con n pequeño, mira histograma/asimetría y curtosis; los tests de normalidad (Shapiro-Wilk) tienen poca potencia en n pequeño y demasiada en n grande. La t es robusta con n ≥ 30 por grupo.
- **Homogeneidad de varianzas**: usa Welch por defecto, que no la requiere.
- **Independencia**: depende del diseño (datos anidados, mediciones repetidas del mismo sujeto → no usar pruebas independientes).
- **Linealidad y homocedasticidad** en regresión: revisa los residuos (media ≈ 0, sin patrón).
- Si el supuesto falla: alternativa no paramétrica, transformación, o análisis robusto, y dilo.

## Paso 4. Fragmentos reutilizables

Pega este bloque al principio de `run_javascript` y llama a las funciones con arrays de números. Cada función devuelve un objeto con el estadístico, gl, p, IC 95 % y tamaño del efecto.

```js
// ---------- Utilidades básicas ----------
const sum = a => a.reduce((x, y) => x + y, 0);
const mean = a => sum(a) / a.length;
const variance = a => { const m = mean(a); return sum(a.map(x => (x - m) ** 2)) / (a.length - 1); };
const sd = a => Math.sqrt(variance(a));
const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
// ---------- Distribuciones ----------
function lgamma(x) { const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5]; let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015; for (const k of c) s += k / ++y; return -t + Math.log(2.5066282746310005 * s / x); }
function betacf(a, b, x) { let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < 1e-30) d = 1e-30; d = 1 / d; let h = d; for (let m = 1; m <= 200; m++) { const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; h *= d * c; aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-12) break; } return h; }
function ibeta(x, a, b) { if (x <= 0) return 0; if (x >= 1) return 1; const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x)); return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b; }
function igamma(a, x) { if (x <= 0) return 0; if (x < a + 1) { let ap = a, del = 1 / a, s = del; for (let n = 0; n < 500; n++) { ap++; del *= x / ap; s += del; if (Math.abs(del) < Math.abs(s) * 1e-13) break; } return s * Math.exp(-x + a * Math.log(x) - lgamma(a)); } let b = x + 1 - a, c = 1e30, d = 1 / b, h = d; for (let i = 1; i < 500; i++) { const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-30) d = 1e-30; c = b + an / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-13) break; } return 1 - Math.exp(-x + a * Math.log(x) - lgamma(a)) * h; }
const tCdf = (t, df) => { const p = 0.5 * ibeta(df / (df + t * t), df / 2, 0.5); return t > 0 ? 1 - p : p; };
const tP2 = (t, df) => 2 * (1 - tCdf(Math.abs(t), df));
const chi2P = (x, df) => 1 - igamma(df / 2, x / 2);
function erf(x) { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + 0.3275911 * x); return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)); }
const normCdf = z => 0.5 * (1 + erf(z / Math.SQRT2));
function tInv(p, df) { let lo = -1000, hi = 1000; for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; tCdf(mid, df) < p ? lo = mid : hi = mid; } return (lo + hi) / 2; }
// ---------- Pruebas ----------
function welch(x, y) { const n1 = x.length, n2 = y.length, m1 = mean(x), m2 = mean(y), v1 = variance(x), v2 = variance(y); const se = Math.sqrt(v1 / n1 + v2 / n2), t = (m1 - m2) / se; const df = (v1 / n1 + v2 / n2) ** 2 / ((v1 / n1) ** 2 / (n1 - 1) + (v2 / n2) ** 2 / (n2 - 1)); const tc = tInv(0.975, df); const sp = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2)); const d = (m1 - m2) / sp; const J = 1 - 3 / (4 * (n1 + n2) - 9); return { t, df, p: tP2(t, df), diff: m1 - m2, ci95: [m1 - m2 - tc * se, m1 - m2 + tc * se], d, hedgesG: d * J }; }
function ranks(a) { const idx = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]), r = Array(a.length); for (let i = 0; i < idx.length;) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; const rk = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = rk; i = j + 1; } return r; }
function mannWhitney(x, y) { const n1 = x.length, n2 = y.length, r = ranks([...x, ...y]); const R1 = sum(r.slice(0, n1)); const U1 = R1 - n1 * (n1 + 1) / 2, U = Math.min(U1, n1 * n2 - U1); const N = n1 + n2, ties = {}; r.forEach((_, i) => { const v = [...x, ...y][i]; ties[v] = (ties[v] || 0) + 1; }); const tc = sum(Object.values(ties).map(t => t ** 3 - t)); const sigma = Math.sqrt(n1 * n2 / 12 * ((N + 1) - tc / (N * (N - 1)))); const z = (U - n1 * n2 / 2 + 0.5) / sigma; return { U, z, p: 2 * normCdf(-Math.abs(z)), rankBiserial: 1 - 2 * U1 / (n1 * n2) }; }
function chiSquare(table) { const R = table.map(sum), C = table[0].map((_, j) => sum(table.map(r => r[j]))), N = sum(R); let chi = 0, minE = Infinity; table.forEach((r, i) => r.forEach((o, j) => { const e = R[i] * C[j] / N; minE = Math.min(minE, e); chi += (o - e) ** 2 / e; })); const df = (R.length - 1) * (C.length - 1); const V = Math.sqrt(chi / (N * Math.min(R.length - 1, C.length - 1))); return { chi2: chi, df, p: chi2P(chi, df), cramersV: V, minExpected: minE, aviso: minE < 5 ? 'Esperados < 5: usa prueba exacta de Fisher' : null }; }
function pearson(x, y) { const n = x.length, mx = mean(x), my = mean(y); const r = sum(x.map((v, i) => (v - mx) * (y[i] - my))) / Math.sqrt(sum(x.map(v => (v - mx) ** 2)) * sum(y.map(v => (v - my) ** 2))); const t = r * Math.sqrt((n - 2) / (1 - r * r)); const z = Math.atanh(r), se = 1 / Math.sqrt(n - 3); return { r, n, t, df: n - 2, p: tP2(t, n - 2), ci95: [Math.tanh(z - 1.96 * se), Math.tanh(z + 1.96 * se)] }; }
const spearman = (x, y) => ({ ...pearson(ranks(x), ranks(y)), nota: 'rho de Spearman (IC aproximado)' });
function linreg(x, y) { const n = x.length, mx = mean(x), my = mean(y); const sxx = sum(x.map(v => (v - mx) ** 2)), sxy = sum(x.map((v, i) => (v - mx) * (y[i] - my))); const b = sxy / sxx, a = my - b * mx; const res = y.map((v, i) => v - (a + b * x[i])); const sse = sum(res.map(e => e * e)), sst = sum(y.map(v => (v - my) ** 2)); const se = Math.sqrt(sse / (n - 2) / sxx), t = b / se, tc = tInv(0.975, n - 2); return { intercept: a, slope: b, se, t, df: n - 2, p: tP2(t, n - 2), ci95: [b - tc * se, b + tc * se], R2: 1 - sse / sst, residuos: res }; }
```

Ejemplo de uso:

```js
const a = [5.1, 4.9, 6.2, 5.8, 6.0, 5.5], b = [4.1, 4.5, 5.0, 4.8, 4.2, 5.1, 4.4];
console.log({ A: { n: a.length, M: mean(a), DE: sd(a) }, B: { n: b.length, M: mean(b), DE: sd(b) } });
console.log(welch(a, b));
```

Interpretación de la d de Cohen (orientativa, depende del campo): 0,2 pequeño, 0,5 mediano, 0,8 grande. r: 0,1/0,3/0,5. V de Cramér: según gl. R²: proporción de varianza explicada.

## Paso 5. Redacción de resultados (APA 7)

- t: *t*(9,29) = 3,91, *p* = ,003, *d* = 2,22, IC 95 % de la diferencia [0,42; 1,57]. (APA usa punto decimal en inglés; en español se usa coma.)
- Mann-Whitney: *U* = 4,5, *z* = −1,84, *p* = ,066, correlación biserial de rangos = 0,70.
- χ²: χ²(1, *N* = 100) = 9,09, *p* = ,003, *V* de Cramér = 0,30.
- Correlación: *r*(4) = ,90, *p* = ,014, IC 95 % [0,33; 0,99].
- Regresión: *b* = 1,99, IC 95 % [1,80; 2,18], *t*(3) = 33,3, *p* < ,001, *R*² = ,997.
- Estadísticos en cursiva; sin cero antes del decimal para valores que no pueden superar 1 (p, r, R²) en APA.

## Paso 6. Advertencias que debes dar

- **p-hacking**: probar muchas pruebas/subgrupos/transformaciones hasta que salga p < ,05 invalida el p. Define las hipótesis antes; informa de todo lo que se analizó.
- **Comparaciones múltiples**: con m pruebas, corrige (Bonferroni: α/m; Holm; Benjamini-Hochberg para FDR) y explícitalo. Calcula en `run_javascript`.
- **Potencia**: con muestras pequeñas un resultado no significativo es poco informativo; ofrece cálculo de tamaño muestral (ver `metodologia-diseno`).
- **Correlación ≠ causalidad**; valores atípicos influyentes; datos perdidos (no los imputes sin explicarlo).
- No dicotomices variables continuas sin motivo.

## Formato de entrega

1. Pregunta, diseño y prueba elegida (y por qué).
2. Descriptivos (tabla).
3. Supuestos y resultado de su comprobación.
4. Resultado: estadístico, gl, p, tamaño del efecto, IC 95 %.
5. Frase de resultados en estilo APA e interpretación prudente en lenguaje llano.
6. Limitaciones y qué confirmar con software estadístico.
7. Código usado.
