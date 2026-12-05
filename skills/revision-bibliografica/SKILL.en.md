---
name: "Literature review"
description: "Use it when the user wants a literature review or state of the art on a topic, with searches in scientific databases, thematic synthesis and verified references."
---

# Literature review

Guidelines for producing a narrative literature review or state of the art. If the user needs a protocol-driven systematic review, call `use_skill` with `revision-sistematica-prisma`.

## Non-negotiable rules

- **Never invent references, authors, years, DOIs, figures or quotes.** Language models hallucinate references very often; only cite what you found in this conversation with `search_papers` or `get_paper`.
- Before presenting the final list, run all references through `verify_references`. Remove or flag any that come back `mismatch`, `not_found` or `retracted`.
- Only state what the title, abstract or text you read says. If you only saw the abstract, say so ("according to the abstract"). Do not attribute results to a paper you have not read.
- If there are few results or the evidence is weak or conflicting, say so clearly instead of padding.
- The user is the author: you help search and organize. Suggest that they disclose AI use according to their university or journal rules.

## Step 1. Scope the question

Confirm (or propose, with explicit assumptions) topic, population or context, period (default: last 10 years plus classic works), languages and review type (narrative, scoping, state of the art). If something essential is missing, ask a single question.

## Step 2. Search strategy

1. Break the topic into 2-4 concepts and, for each, list **synonyms, broader/narrower terms, spelling variants and acronyms** (in English, the language of most databases). Use MeSH terms where relevant.
2. Combine with operators: synonyms joined by OR within a concept and AND between concepts. Example: `("telemedicine" OR "telehealth" OR "remote consultation") AND ("diabetes mellitus") AND ("glycemic control" OR "HbA1c")`.
3. Run `search_papers` on several sources (OpenAlex, PubMed, Europe PMC, arXiv depending on the field) and with several formulations. Record for each search: query, source, date and number of hits. Show this log to the user at the end.
4. Expand with snowballing: check the references and citing papers of the best hits (`get_paper`).
5. If a search is noisy, narrow it; if it returns little, widen the synonyms before concluding that no literature exists.

## Step 3. Selection

Define inclusion and exclusion criteria (period, language, study type, population, peer-reviewed venue, preprints only if labelled as such). Screen first by title/abstract and then, for the key papers, read the text (`fetch_url` or `read_file`). Record how many studies were identified, how many were dropped and why. Prioritize recent systematic reviews and meta-analyses, sound designs and highly cited work, but do not ignore recent, little-cited studies.

## Step 4. Quick critical appraisal

For each key study: design, sample, setting, limitations, conflicts of interest and whether it is retracted (`get_paper` reports the status). If you doubt a journal, `check_journal` by ISSN is only a signal, not a verdict. Distinguish primary study, review and opinion.

## Step 5. Thematic synthesis (not study by study)

Group by themes, debates or approaches, not by paper. For each theme: what is known, degree of agreement across studies, predominant designs, and contradictions with possible explanations (populations, methods, measures). Use cautious language: "studies suggest", "evidence is limited", never "proven" on observational evidence.

## Step 6. Gaps and future directions

Identify what is missing: unstudied populations, weak methods, unreplicated results, absent geographic contexts. Link each gap to a concrete research question.

## Output format

1. **Summary** (5-8 lines) with main findings and level of evidence.
2. **Search strategy** (table: source | query | date | hits) and selection criteria with study counts.
3. **Thematic synthesis** with in-text citations (author, year) only of verified references.
4. **Gaps and future directions.**
5. **Limitations of this review** (e.g. "search limited to these databases; not a substitute for a systematic review; screening done by a single person/AI").
6. **References** in the requested style (APA 7 by default) generated with `format_citation`, with DOI when available.

## Final checks

- Every in-text citation is in the list and vice versa.
- No numerical claim without a reference; exact figures are cited with their source.
- References passed `verify_references`.
- It is stated what was read in full and what only as an abstract.
