---
name: "Statistical analysis"
description: "Use it when the user needs to choose and apply a statistical test, check assumptions, compute effect sizes and confidence intervals or write up results in APA style."
---

# Statistical analysis

## Rules

- **Every calculation is done with `run_javascript`**, never in your head. Paste the user's data into the code; do not invent data or "fill in" missing values. If data are few or doubtful, say so.
- Always show the code used and the unrounded values before rounding (p to 3 decimals; p < .001 when smaller).
- Choose the test **before** seeing the results, based on design and data type. Distinguish confirmatory from exploratory analysis.
- Always report **effect size + 95% CI**, not just p. A significant p does not imply practical relevance; a non-significant one does not prove absence of effect.
- If the user wants to cite methods or reference values, use `search_papers`/`get_paper` and `verify_references`; never invent references.

## Step 1. Describe and inspect the data

n per group, missing data, variable types (nominal, ordinal, interval/ratio), mean, SD, median, min, max, outliers (1.5×IQR rule). Ask about the design: independent groups or repeated/paired measures, number of groups, randomization.

## Step 2. Decision guide

| Question | Data | Usual test | Alternative if an assumption fails |
|---|---|---|---|
| 2 independent groups, continuous outcome | roughly normal | Welch t-test | Mann-Whitney U |
| 2 paired measures | continuous | paired t-test | Wilcoxon signed-rank |
| ≥3 independent groups | continuous | ANOVA (Welch) + corrected post hoc | Kruskal-Wallis + Dunn |
| Repeated measures ≥3 | continuous | repeated-measures ANOVA / mixed model | Friedman |
| Two categorical variables | counts | χ² test of independence (expected ≥ 5) | Fisher's exact |
| Association of two continuous | linear, normal | Pearson r | Spearman rho (monotonic/ordinal) |
| Predict continuous from one predictor | linear | simple linear regression | robust regression / transformation |
| Binary outcome with predictors | binary | logistic regression | — |
| Survival | time to event | Kaplan-Meier, Cox | — |

For multiple, mixed, logistic or survival models, explain the approach and its assumptions and warn that BridgeAI has no full statistics software: recommend R, Python (statsmodels), jamovi or JASP to confirm.

## Step 3. Check assumptions

- **Normality**: with small n look at the histogram/skewness and kurtosis; normality tests (Shapiro-Wilk) have low power at small n and too much at large n. The t-test is robust with n ≥ 30 per group.
- **Homogeneity of variance**: use Welch by default, which does not require it.
- **Independence**: depends on design (nested data, repeated measurements on the same subject → do not use independent-sample tests).
- **Linearity and homoscedasticity** in regression: inspect residuals (mean ≈ 0, no pattern).
- If an assumption fails: non-parametric alternative, transformation or robust analysis, and say so.

## Step 4. Reusable snippets

Paste this block at the top of `run_javascript` and call the functions with arrays of numbers. Each function returns an object with the statistic, df, p, 95% CI and effect size.

```js
// ---------- Basic utilities ----------
const sum = a => a.reduce((x, y) => x + y, 0);
const mean = a => sum(a) / a.length;
const variance = a => { const m = mean(a); return sum(a.map(x => (x - m) ** 2)) / (a.length - 1); };
const sd = a => Math.sqrt(variance(a));
const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
// ---------- Distributions ----------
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
// ---------- Tests ----------
function welch(x, y) { const n1 = x.length, n2 = y.length, m1 = mean(x), m2 = mean(y), v1 = variance(x), v2 = variance(y); const se = Math.sqrt(v1 / n1 + v2 / n2), t = (m1 - m2) / se; const df = (v1 / n1 + v2 / n2) ** 2 / ((v1 / n1) ** 2 / (n1 - 1) + (v2 / n2) ** 2 / (n2 - 1)); const tc = tInv(0.975, df); const sp = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2)); const d = (m1 - m2) / sp; const J = 1 - 3 / (4 * (n1 + n2) - 9); return { t, df, p: tP2(t, df), diff: m1 - m2, ci95: [m1 - m2 - tc * se, m1 - m2 + tc * se], d, hedgesG: d * J }; }
function ranks(a) { const idx = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]), r = Array(a.length); for (let i = 0; i < idx.length;) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; const rk = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = rk; i = j + 1; } return r; }
function mannWhitney(x, y) { const n1 = x.length, n2 = y.length, r = ranks([...x, ...y]); const R1 = sum(r.slice(0, n1)); const U1 = R1 - n1 * (n1 + 1) / 2, U = Math.min(U1, n1 * n2 - U1); const N = n1 + n2, ties = {}; r.forEach((_, i) => { const v = [...x, ...y][i]; ties[v] = (ties[v] || 0) + 1; }); const tc = sum(Object.values(ties).map(t => t ** 3 - t)); const sigma = Math.sqrt(n1 * n2 / 12 * ((N + 1) - tc / (N * (N - 1)))); const z = (U - n1 * n2 / 2 + 0.5) / sigma; return { U, z, p: 2 * normCdf(-Math.abs(z)), rankBiserial: 1 - 2 * U1 / (n1 * n2) }; }
function chiSquare(table) { const R = table.map(sum), C = table[0].map((_, j) => sum(table.map(r => r[j]))), N = sum(R); let chi = 0, minE = Infinity; table.forEach((r, i) => r.forEach((o, j) => { const e = R[i] * C[j] / N; minE = Math.min(minE, e); chi += (o - e) ** 2 / e; })); const df = (R.length - 1) * (C.length - 1); const V = Math.sqrt(chi / (N * Math.min(R.length - 1, C.length - 1))); return { chi2: chi, df, p: chi2P(chi, df), cramersV: V, minExpected: minE, warning: minE < 5 ? 'Expected counts < 5: use Fisher's exact test' : null }; }
function pearson(x, y) { const n = x.length, mx = mean(x), my = mean(y); const r = sum(x.map((v, i) => (v - mx) * (y[i] - my))) / Math.sqrt(sum(x.map(v => (v - mx) ** 2)) * sum(y.map(v => (v - my) ** 2))); const t = r * Math.sqrt((n - 2) / (1 - r * r)); const z = Math.atanh(r), se = 1 / Math.sqrt(n - 3); return { r, n, t, df: n - 2, p: tP2(t, n - 2), ci95: [Math.tanh(z - 1.96 * se), Math.tanh(z + 1.96 * se)] }; }
const spearman = (x, y) => ({ ...pearson(ranks(x), ranks(y)), note: 'Spearman rho (approximate CI)' });
function linreg(x, y) { const n = x.length, mx = mean(x), my = mean(y); const sxx = sum(x.map(v => (v - mx) ** 2)), sxy = sum(x.map((v, i) => (v - mx) * (y[i] - my))); const b = sxy / sxx, a = my - b * mx; const res = y.map((v, i) => v - (a + b * x[i])); const sse = sum(res.map(e => e * e)), sst = sum(y.map(v => (v - my) ** 2)); const se = Math.sqrt(sse / (n - 2) / sxx), t = b / se, tc = tInv(0.975, n - 2); return { intercept: a, slope: b, se, t, df: n - 2, p: tP2(t, n - 2), ci95: [b - tc * se, b + tc * se], R2: 1 - sse / sst, residuals: res }; }
```

Usage example:

```js
const a = [5.1, 4.9, 6.2, 5.8, 6.0, 5.5], b = [4.1, 4.5, 5.0, 4.8, 4.2, 5.1, 4.4];
console.log({ A: { n: a.length, M: mean(a), SD: sd(a) }, B: { n: b.length, M: mean(b), SD: sd(b) } });
console.log(welch(a, b));
```

Interpreting Cohen's d (rough, field-dependent): 0.2 small, 0.5 medium, 0.8 large. r: 0.1/0.3/0.5. Cramér's V: depends on df. R²: proportion of variance explained.

## Step 5. Writing up results (APA 7)

- t: *t*(9.29) = 3.91, *p* = .003, *d* = 2.22, 95% CI of the difference [0.42, 1.57].
- Mann-Whitney: *U* = 4.5, *z* = −1.84, *p* = .066, rank-biserial correlation = 0.70.
- χ²: χ²(1, *N* = 100) = 9.09, *p* = .003, Cramér's *V* = 0.30.
- Correlation: *r*(4) = .90, *p* = .014, 95% CI [0.33, 0.99].
- Regression: *b* = 1.99, 95% CI [1.80, 2.18], *t*(3) = 33.3, *p* < .001, *R*² = .997.
- Statistics in italics; no leading zero for values that cannot exceed 1 (p, r, R²) in APA.

## Step 6. Warnings to give

- **p-hacking**: trying many tests/subgroups/transformations until p < .05 invalidates the p. Define hypotheses beforehand; report everything analyzed.
- **Multiple comparisons**: with m tests, correct (Bonferroni: α/m; Holm; Benjamini-Hochberg for FDR) and state it. Compute in `run_javascript`.
- **Power**: with small samples a non-significant result is uninformative; offer sample-size calculation (see `metodologia-diseno`).
- **Correlation ≠ causation**; influential outliers; missing data (do not impute without explaining).
- Do not dichotomize continuous variables without reason.

## Output format

1. Question, design and chosen test (and why).
2. Descriptives (table).
3. Assumptions and the result of checking them.
4. Result: statistic, df, p, effect size, 95% CI.
5. APA-style results sentence and cautious plain-language interpretation.
6. Limitations and what to confirm with statistics software.
7. Code used.
