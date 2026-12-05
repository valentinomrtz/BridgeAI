---
name: "Systematic review (PRISMA)"
description: "Use it when the user wants to plan or document a systematic review or meta-analysis: PICO question, reproducible search log, screening with counts and a PRISMA 2020 flow diagram."
---

# Systematic review (PRISMA 2020)

## Honest limit (tell the user at the start)

BridgeAI **cannot replace** independent screening by two reviewers, duplicate data extraction or two-person risk-of-bias assessment, which are what give a systematic review its validity. It can help to: frame the question, design and log searches, organize screening, extract data for cross-checking and draft the text. The counts in the diagram must be the real ones from the user's process; **never invent figures**.

## Rules

- No reference that does not come from `search_papers`/`get_paper`; verify the included ones with `verify_references` and drop retracted ones.
- All calculations (counts, percentages, effect sizes, heterogeneity) in `run_javascript`.
- Disclose AI use in the methods section if it was used for searching or screening.

## Step 1. Structured question

- Interventions/clinical: **PICO** (Population, Intervention, Comparator, Outcome). Exposure/observational: **PECO**. Qualitative: PICo/SPIDER. Add study type (T).
- Write the question in one sentence and the eligibility criteria (designs, population, language, period, outcome measures).
- Recommend **registering the protocol** before searching (PROSPERO for health, OSF for other fields) and following PRISMA 2020 and PRISMA-P for the protocol.

## Step 2. Reproducible search and log

For each database (recommended minimum: 2-3, e.g. PubMed, Europe PMC, OpenAlex; arXiv/others by field), build the string with synonyms (OR) and concepts (AND) and run it with `search_papers`. Always record:

| No. | Source | Search date | Exact query | Filters | Hits |
|-----|--------|-------------|-------------|---------|------|

Keep the table (with `memory` if the user asks). Note that PRISMA requires complete, repeatable searches and that the search should be updated before publication. Add grey literature and reference-list searching where appropriate.

## Step 3. Screening with counts

1. **Identification**: records per source; remove duplicates (by DOI/normalized title, computed in `run_javascript`) and record how many.
2. **Title/abstract screening**: how many excluded.
3. **Full-text retrieval**: how many not retrievable.
4. **Full-text eligibility**: excluded with **reason** (table of reasons with n).
5. **Included**: studies and reports.

Keep one table per study: id, verified reference, decision, reason. Remind the user that ideally two people screen independently and agreement is measured (Cohen's kappa, which you can compute in `run_javascript` from their decisions).

## Step 4. PRISMA 2020 flow diagram (SVG artifact)

Once the user supplies the real counts, generate the diagram in **a single ```svg block** (only one line before it and short notes after). Minimal structure: a central column of boxes with arrows (Identification → Screening → Included) and a right column of exclusions with n and reasons. Boxes with `rect`, text with `font-family="system-ui, sans-serif"`, `viewBox="0 0 800 900"`, arrows with `marker`. Check the arithmetic before drawing: records − duplicates = screened; screened − excluded = full-text; etc. If it does not add up, warn instead of drawing. Skeleton:

```
Identification: Records from databases (n = ) · Other sources (n = )
   → Duplicates removed (n = )
Screening: Records screened (n = ) → Excluded (n = )
   Reports sought (n = ) → Not retrieved (n = )
   Reports assessed (n = ) → Excluded with reasons (n = ; reason 1, n = ...)
Included: Studies (n = ) · Reports (n = )
```

## Step 5. Risk of bias and certainty

Mention the right tool for the design: **RoB 2** (randomized trials), **ROBINS-I** (non-randomized interventions), **ROBINS-E** (exposures), **Newcastle-Ottawa (NOS)** (cohort and case-control), **QUADAS-2** (diagnostic accuracy), **AMSTAR 2** (to appraise existing reviews), **JBI** (several). For the overall certainty of the body of evidence, **GRADE**. You can prepare the domain template and fill it with quotes from the text, but the final judgement must come from human reviewers.

## Step 6. Synthesis

- Study characteristics table (use `tabla-evidencias`).
- If meta-analysis is appropriate: choose the effect measure (RR, OR, MD, SMD) and model (random effects by default when heterogeneous), compute in `run_javascript` the pooled effect with 95% CI, I² and Q, and report publication bias (funnel) only with ≥10 studies. If studies are too heterogeneous, use structured narrative synthesis (SWiM).
- Report certainty (GRADE) and limitations.

## Output

1. PICO/PECO question and criteria.
2. Search log (table).
3. Screening flow + SVG.
4. Included-studies table and risk of bias (to be validated by humans).
5. Synthesis and certainty.
6. PRISMA 2020 checklist (27 items) with what is still pending.
7. Verified references.
