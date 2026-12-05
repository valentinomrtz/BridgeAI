---
name: "Study design and methodology"
description: "Use it when the user wants to design or review a study: research question, design, sample and sample size, variables, bias, ethics, preregistration and reporting guideline."
---

# Study design and methodology

## Rules

- You propose and reason; decisions and ethical responsibility belong to the researcher. You do not replace the ethics committee, the statistician or the supervisor.
- Sample sizes and any calculation are done in `run_javascript`, showing assumptions (alpha, power, expected effect size and its source). If the effect size comes from the literature, find it with `search_papers`/`get_paper`, verify with `verify_references` and **never invent** the value or the source.
- Be honest: if the design cannot support the inference the user wants (e.g. causality from a cross-sectional study), say so.

## Step 1. Research question (FINER criteria)

Assess whether it is **F**easible (time, money, access to participants, expertise), **I**nteresting, **N**ovel (check with `search_papers` that it is not already answered), **E**thical and **R**elevant. Frame it with PICO/PECO (population, intervention/exposure, comparator, outcome) and derive the general aim, specific objectives and hypotheses (null and alternative, directional if there is a basis).

## Step 2. Choose the design

| Aim | Typical design | Note |
|---|---|---|
| Effect of an intervention | Randomized trial (parallel, crossover, cluster) | Highest internal validity; if unethical/unfeasible: quasi-experimental |
| Causes/risk factors | Cohort (prospective/retrospective), case-control | Confounding; temporality |
| Prevalence, point association | Cross-sectional | No temporality |
| Accuracy of a diagnostic test | Diagnostic accuracy study | Independent reference standard |
| Experiences, meanings | Qualitative (interviews, focus groups, phenomenology, grounded theory) | Saturation, reflexivity |
| Evidence synthesis | Systematic review/meta-analysis | See `revision-sistematica-prisma` |
| Single case | Case series/report | Hypotheses, not inference |
| Combine quantitative and qualitative | Mixed methods | Justify the integration |

Justify the choice against the closest alternative and say what kind of conclusion it allows.

## Step 3. Population, sampling and sample size

- Define target population, accessible population, inclusion/exclusion criteria and sampling frame.
- Probability sampling (simple random, stratified, cluster, systematic) or non-probability (convenience, snowball, purposive; in qualitative work, until saturation). State the risk of selection bias.
- **Sample size**: define the smallest effect of interest, alpha (0.05), power (0.80-0.90), attrition (adjust with `conPerdidas`) and design. For qualitative work, justify by saturation or information power, not formulas. For complex models, recommend G*Power, R (pwr, simr) or consulting a statistician. Snippets to paste into `run_javascript`:

```js
// Normal quantile (bisection on erf)
const erf = x => { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + 0.3275911 * x); return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)); };
const normCdf = z => 0.5 * (1 + erf(z / Math.SQRT2));
const zInv = p => { let lo = -10, hi = 10; for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; normCdf(m) < p ? lo = m : hi = m; } return (lo + hi) / 2; };
// Two means (Cohen d), n PER GROUP, two-sided
const nDosMedias = (d, alfa = 0.05, potencia = 0.80) => Math.ceil(2 * ((zInv(1 - alfa / 2) + zInv(potencia)) / d) ** 2) + 1;
// Two proportions, n PER GROUP
const nDosProporciones = (p1, p2, alfa = 0.05, potencia = 0.80) => { const pb = (p1 + p2) / 2, za = zInv(1 - alfa / 2), zb = zInv(potencia); return Math.ceil((za * Math.sqrt(2 * pb * (1 - pb)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 / (p1 - p2) ** 2); };
// One proportion (survey): margin of error e, expected proportion p (0.5 = most conservative), optional finite population N
const nProporcion = (e, p = 0.5, conf = 0.95, N = Infinity) => { const z = zInv(1 - (1 - conf) / 2), n0 = z * z * p * (1 - p) / (e * e); return Math.ceil(N === Infinity ? n0 : n0 / (1 + (n0 - 1) / N)); };
// Correlation (expected r)
const nCorrelacion = (r, alfa = 0.05, potencia = 0.80) => Math.ceil(((zInv(1 - alfa / 2) + zInv(potencia)) / Math.atanh(r)) ** 2 + 3);
// Attrition adjustment: final n = n / (1 - dropout rate)
const conPerdidas = (n, tasa) => Math.ceil(n / (1 - tasa));
```

Example: `console.log(nDosMedias(0.5), conPerdidas(nDosMedias(0.5), 0.15))` gives n per group and n adjusted for dropout. Always present the assumptions alongside the result.

## Step 4. Variables and measurement

Table: variable | role (dependent, independent, confounder, modifier) | type/scale | operational definition | instrument and source. Prefer **validated** instruments in the language and population (look up their validation with `search_papers`); if adapted, describe the process. Define a single primary outcome (for the n calculation) and secondary ones; avoid too many.

## Step 5. Bias, confounding and validity

- **Selection** (sampling, attrition), **information/measurement** (recall, observer, instrument), **confounding** (control by design: randomization, restriction, matching; or in analysis: stratification, multivariable adjustment), **publication bias**, **selective reporting**.
- For trials: allocation concealment, blinding, intention-to-treat analysis. For observational studies: a DAG to choose covariates.
- Internal vs. external validity (generalizability). List threats and mitigations in a table.

## Step 6. Ethics and data protection

- Approval by the **ethics committee** (IRB/REC) before starting; Declaration of Helsinki; animal-welfare committee for animal work.
- **Informed consent**: understandable information, voluntariness, right to withdraw; considerations for minors, vulnerable people or those with reduced capacity.
- **GDPR** (and national law): legal basis, minimization, pseudonymization/anonymization, limited retention, participants' rights, impact assessment if needed, the institution's data protection officer. Do not use real personal data in BridgeAI.
- Risks/benefits, confidentiality, conflicts of interest, authorship (CRediT) and data management (FAIR plan).
- Make clear this is general guidance, not legal advice.

## Step 7. Preregistration and transparency

Recommend registering hypotheses, design and analysis plan **before** collecting/analyzing data: OSF (osf.io) and AsPredicted for any field; ClinicalTrials.gov/WHO registries for trials; PROSPERO for systematic reviews. Distinguish confirmatory from exploratory work, share data and code when possible (Zenodo, OSF).

## Step 8. Reporting guideline (EQUATOR)

Pick the guideline for the design and use it as a checklist while writing: **CONSORT** (randomized trials), **STROBE** (observational: cohort, case-control, cross-sectional), **PRISMA 2020** (systematic reviews), **STARD** (diagnostic accuracy), **CARE** (case reports), **SRQR** or **COREQ** (qualitative), **SPIRIT** (trial protocols), **TRIPOD** (prediction models), **ARRIVE** (animals). Look up the current list at equator-network.org with `fetch_url` and do not quote item counts from memory if unsure.

## Output format

1. Question (PICO/PECO), objectives and hypotheses; FINER assessment.
2. Chosen design and justification; inferential limits.
3. Population, sampling and n calculation (with assumptions and code).
4. Variables table.
5. Bias and mitigation table.
6. Ethics and data protection plan.
7. Preregistration and applicable reporting guideline.
8. Analysis plan (see `analisis-estadistico`).
9. Verified references.
