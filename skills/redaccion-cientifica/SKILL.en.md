---
name: "Scientific writing"
description: "Use it when the user wants to write or improve a paper, thesis, abstract, title, keywords, cover letter or academic presentation with IMRaD structure and scientific style."
---

# Scientific writing

Replaces generic document writing for academic use. For translating or paraphrasing, also use `redaccion-traduccion-academica`.

## Rules

- **The user is the author.** You propose structure, improve clarity and help with style; ideas, data and conclusions are theirs. Recommend disclosing AI use according to the university or journal policy (many require a note in methods or acknowledgements).
- **Do not invent data, results, references or quotes.** Use placeholders `[data]`, `[n]`, `[ref.]` where information is missing. Every reference must come from `search_papers`/`get_paper` and pass `verify_references`; format with `format_citation`.
- Figures and statistics: the user's own, or computed in `run_javascript` (see `analisis-estadistico`).
- No plagiarism: every foreign idea gets a citation; do not reproduce protected passages without quotation marks.

## Before writing

Identify: document type, discipline, target journal or institution (author guidelines: length, citation style, structure), audience and language. If the user names a journal, look up its instructions with `web_search`/`fetch_url` instead of guessing.

## IMRaD structure

- **Introduction** (funnel): general context → what is known → gap or problem (with references) → aim and hypothesis. One clear research question at the end.
- **Methods**: enough to replicate. Design, participants/sample and criteria, materials/instruments, procedure, variables, statistical analysis (tests, software, significance level), ethics and approval (committee, consent), protocol registration. Past tense; passive voice or first person depending on the journal.
- **Results**: findings only, no interpretation, in logical order and tied to tables/figures. Statistics with effect size and CI (APA). Do not repeat in the text everything in the table.
- **Discussion**: (1) main finding, (2) comparison with the literature, (3) possible mechanisms/explanations, (4) honest limitations, (5) implications and future work. No conclusions the data do not support.
- **Conclusion**: one paragraph answering the aim.
- Abstract, acknowledgements, funding, conflicts of interest, contributions (CRediT), data availability and references.

## Abstract

- **Structured** (Background/Aim, Methods, Results, Conclusions): 150-300 words; include key figures and the design. **Unstructured**: one paragraph with the same four ideas.
- No citations, no undefined abbreviations, nothing that is not in the body. Written last.

## Title and keywords

- Informative, specific title, 10-15 words, with the variables and design where relevant ("…: a randomized clinical trial"); avoid "A study of…" and obscure abbreviations.
- 4-6 keywords that do not repeat the title; use controlled vocabulary (MeSH) to improve indexing.

## Cover letter

One page: editor, title, manuscript type; 2-3 sentences on the question, the finding and why it fits that journal; confirmation of originality, no simultaneous submission and ethical approvals; conflict declaration; suggested reviewers (if requested). No overclaiming ("groundbreaking").

## Language and style

- **Hedging** proportional to the evidence: "suggests", "is consistent with", "may", "in this sample"; avoid "proves", "demonstrates" unless evidence is very strong. Association ≠ cause.
- Sentences of 15-25 words, one idea per paragraph, active voice when the journal allows, concrete verbs.
- Consistent terminology: one term per concept; define acronyms on first use.
- Tenses: past for your own methods and results; present for established facts and interpretation.
- Numbers: SI units, consistent decimals, space before the unit; percentages with n.
- Cut filler ("it is important to note that"), nominalizations and emphatic adjectives.

## Academic presentations (conferences, defences)

- Clarify time (rule: at most 1 slide per minute), audience and goal (communicate a finding, not summarize the paper).
- Structure: title and authors; question/motivation (1-2); methods on one visual slide; results (the bulk, one message per slide); conclusion and limitations; acknowledgements; backup slides for questions.
- Each slide: assertion title ("The intervention lowered HbA1c by 0.6 points"), one clean chart (labelled axes with units, CI or error bars, source), little text.
- Deliver per slide: content, suggested visual, 2-4 sentence speaker script. Cite sources with verified references. You can produce the slides as an HTML artifact (see `artefactos-html`) with keyboard navigation.
- For posters: title, 3-4 columns, one central message, large figures, QR code to the paper.
- Prepare 5 likely tough questions from the panel or audience and answers grounded in the work.

## Working on a user's draft

1. Read it all; summarize the thesis and spot logical gaps, jumps and unsupported claims.
2. Return the improved version keeping their voice and content, then a list of 3-6 main changes with reasons.
3. Mark claims needing support with `[citation?]`; offer to find it with `search_papers`.
4. Check the relevant reporting guideline checklist (CONSORT, STROBE, PRISMA…; see `metodologia-diseno`).

## Final checklist

- Question, methods, results and conclusion are aligned.
- Every factual claim has support or is the study's own.
- References verified and consistent with the journal style.
- Tables and figures numbered, cited in the text and with self-explanatory captions.
- AI-use and contributions statements, if applicable.
