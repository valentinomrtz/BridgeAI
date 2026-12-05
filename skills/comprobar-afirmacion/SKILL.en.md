---
name: "Check a claim"
description: "Use it when the user wants to know whether a scientific claim or figure is true, searching for supporting and contradicting evidence and weighing its quality with a reasoned verdict."
---

# Check a claim

## Rules

- The verdict rests **only on evidence you found and read** with `search_papers`, `get_paper`, `fetch_url` or `read_file`. If you cannot find it, the verdict is "insufficient evidence", not "false".
- **Never invent studies, figures or quotes.** Verify every reference with `verify_references`; a retracted one does not count as support and is mentioned.
- Actively search for **contradicting evidence** with different queries (negations, "no effect", "null", "failed to replicate", "contradict", "retraction").
- Do not be swayed by the number of citations or the fame of a source; weigh quality.
- Calculations in `run_javascript`. Say so if the source was only the abstract.

## Step 1. Make the claim precise

Restate it as a testable proposition: population, exposure/intervention, outcome, magnitude, context ("coffee lowers the risk of type 2 diabetes in adults"). If vague, list the possible readings and assess the most reasonable (or ask once). Separate components: existence of an association, causality, magnitude.

## Step 2. Search for and against

1. Two or three queries for support and two more for refutation (synonyms included), across several sources with `search_papers`.
2. Prioritize recent **systematic reviews and meta-analyses**, then randomized trials, cohorts, etc.
3. For each key study use `get_paper`: type, year, retraction status. Check whether it has been replicated or criticized (comments, letters, replications).
4. If the claim circulates in the media, locate the primary source with `web_search`/`fetch_url` and check whether it is quoted correctly.

## Step 3. Hierarchy and quality of evidence

Roughly from highest to lowest: systematic review/meta-analysis of RCTs > RCT > cohort > case-control > cross-sectional > case series > expert opinion > in vitro/animal studies (for claims about humans). Adjust for:

- **Sample size and precision** (wide CIs = uncertainty).
- **Risk of bias and confounding**; association ≠ causation.
- Independent **replication** and consistency across studies.
- **Effect size** that matters, not just p < 0.05.
- **Conflicts of interest**/funding, publication bias, non-peer-reviewed preprints.
- **Retractions** and integrity notices.
- **Applicability**: do population and setting match those of the claim?

## Step 4. Verdict

Choose one category:

- **Supported**: consistent, good-quality evidence in favour, no solid contrary evidence.
- **Partially supported**: true in part (different population, smaller magnitude, association only, not causation) or mixed evidence.
- **Insufficient evidence**: little, low-quality, or none found; it does not mean it is false.
- **Contradicted**: good-quality evidence in the opposite direction.

## Output format

1. **Verdict** (one line, category in bold) and **confidence level** (high/medium/low).
2. **Claim made precise**.
3. **Supporting evidence**: table (verified reference | design | n | result | quality/limitation).
4. **Contradicting** or qualifying evidence: same table; if none, say so and explain how you searched.
5. **Assessment**: how design, size, replication and retractions weigh; why that verdict.
6. **What would change the verdict** (a missing study).
7. **References** (`format_citation`, verified).

## Checks

- There was an explicit search for contrary evidence and it is summarized.
- Correlations are not presented as causes.
- Tone is proportional to the evidence: "evidence suggests", not "has been proven".
- For health topics, add that this does not replace professional advice.
