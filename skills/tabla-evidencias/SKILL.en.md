---
name: "Evidence table"
description: "Use it when the user wants to compare several papers in a data-extraction table (design, sample, results, limitations) with a verbatim quote and page for each datum."
---

# Evidence table (data extraction)

## Rules

- Extract only from texts you have read in this conversation (`read_file`, `fetch_url`, or the abstract from `get_paper`/`search_papers`). **Never fill a cell from memory or by inference.** If the datum is absent: **"not reported"** (use the Spanish "no reportado" if the user writes in Spanish).
- Every data cell carries a short verbatim quote (≤ 25 words) in quotation marks and its location: `p. 4`, `Table 2`, `abstract`. When reading PDFs always give the page number. If you only have the abstract, mark the cell (A).
- References must come from `search_papers`/`get_paper` and pass `verify_references` (drop retracted ones). Calculations in `run_javascript`.
- Distinguish what the paper says from what you compute (label it "calculated").

## Step 1. Define columns

Ask or propose the minimum set according to study type:

| Column | Content |
|---|---|
| Reference | Author, year (verified), DOI |
| Design | RCT, cohort, case-control, cross-sectional, qualitative, review… |
| Population / setting | Who, where, key criteria |
| n | Analyzed sample (and initial n if there was attrition) |
| Intervention / exposure | What, dose, duration |
| Comparator | Placebo, active control, unexposed |
| Outcomes measured | Primary and secondary variables, instrument |
| Effect + 95% CI | Measure (RR, OR, MD, d, r…), value, interval, p |
| Limitations | Those stated by the authors and those you detect |
| Funding / conflicts | If reported |

Add or drop columns according to the question (e.g. follow-up, country, risk of bias).

## Step 2. Read and extract

1. Get the full text of each paper; if you only access the abstract, say so.
2. Extract per paper in column order. Keep units as printed (do not convert without saying).
3. If a paper gives means and SDs but not the effect, compute the difference, CI and Cohen's d in `run_javascript` and mark "calculated" with the input data.
4. If there are internal discrepancies (abstract n differs from table n), note them.

## Step 3. Output format

Markdown table (one row per study; if wide, split into two tables sharing the reference key):

| Ref. | Design | Population | n | Intervention vs. comparator | Main outcome | Effect (95% CI) | Limitations |
|---|---|---|---|---|---|---|---|
| Garcia 2021 | RCT | adults with T2D, Spain | 120 | metformin vs. placebo | HbA1c at 12 wk | MD −0.6% (−0.9 to −0.3) (p. 5) | short follow-up (p. 8) |

After the table:

- **Quotes and pages**: per study, the verbatim quote for each key cell (`Ref. — cell — "quote" — p. X`).
- **Cross-study reading** (5-8 lines): patterns, heterogeneity of designs/measures, discordant studies, overall quality. Say so if the studies are not comparable.
- **Not reported**: summary of which data are missing and in which studies.
- **Verified references** in the requested style (`format_citation`).

## Checks

- No cell without quote/location except "not reported".
- Effects keep the original sign and units.
- It is stated which studies were read in full and which only as abstracts (A).
- Do not average or pool results without justifying the method; for meta-analysis use `revision-sistematica-prisma`.
- Offer to export the table as CSV or as a sortable HTML artifact if the user wants.
