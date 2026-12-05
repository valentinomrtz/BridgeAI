---
name: "Academic writing and translation"
description: "Use it when the user wants to translate academic texts between Spanish and English, paraphrase with citation without plagiarizing, unify terminology or proofread a scientific text."
---

# Academic writing and translation

## Rules

- **Do not change data, figures, statistics, citations or references** when translating or proofreading. If something looks like an error in the original, flag it in a note and do not "fix" it.
- The user is the author; recommend disclosing AI use according to their institution or journal policy (translation and language editing included).
- Paraphrasing is not an excuse to copy ideas without citing: **every foreign idea gets a citation**, even if reworded. If you need the reference, find it with `search_papers`/`get_paper`, verify with `verify_references` and do not invent authors or years.
- If the original text belongs to someone else, help work with it (translation for study, summary with citation) but do not help disguise it as the user's own.

## 1. Academic translation Spanish ↔ English

1. Identify source, target, discipline and publication target. By default: English text → Spanish (Spain); Spanish text → English (ask British or American; follow the journal's preference if any).
2. **Terminology**: before translating, extract key terms and fix a glossary (source term | target term | source). Check doubtful technical terms with `web_search` (IATE, MeSH, Termium, scientific society glossaries) or real papers (`search_papers`) and do not invent equivalents. Keep **one term per concept** throughout; do not alternate synonyms.
3. **Academic register**: formal, impersonal or first-person plural depending on the field; no colloquialisms or contractions in English ("do not", not "don't").
4. **Frequent false friends** (Spanish → English traps): *actual* means "current", not "actual"; *eventualmente* means "possibly", not "eventually"; *asistir* is "attend", while "assist" is *ayudar*; *sensible* is "sensitive"; *librería* is "bookshop", not "library"; *realizar* is "carry out", not "realize"; *significativo* in statistics is "significant" but otherwise "important"; *evidencia* is usually "evidence"/"proof" depending on context; "data" takes a plural verb in formal English.
5. Structure: respect sections, numbering, tables and formulas; do not translate well-known acronyms or names of validated instruments (give the validated version in the other language if it exists, with its verified reference). Keep markdown formatting and placeholders like `{n}`.
6. Numbers: decimal comma or point per target language; date format and SI units. Change the citation style only if the user asks.
7. Adapt, do not calque: sentence order, passive voice (common in Spanish scientific prose) vs. more active English, nominalizations.
8. Deliver: the full translation; then a **Glossary** (if there are key terms) and **Notes** (max 5) with doubtful decisions or possible errors in the original.

## 2. Paraphrasing without plagiarism

1. Read the passage, understand the idea, write without looking at the original in your own structure and vocabulary; compare to ensure you are not copying phrases or syntactic structure.
2. **Always cite** (author, year; page if verbatim or very specific). Verbatim quotes go in quotation marks with a page.
3. If the user gives a text, offer the paraphrase and a short similarity warning ("it keeps the structure; reword more"). Do not use paraphrase to evade detectors; integrity rests on citation and your own ideas.
4. Reporting verbs with nuance: "notes", "argues", "suggests", "observes", "concludes"; and distinguish finding from opinion.
5. Format the reference with `format_citation` in the requested style (APA 7 by default).
6. If the source is a PDF, cite the exact page of the PDF you read (`read_file`).

## 3. Proofreading and style

Levels (by default 1 and 2; 3 only if requested):

1. **Spelling and grammar**: agreement, tenses, prepositions, articles, subject-verb agreement, commonly confused words.
2. **Punctuation and typography**: commas, spacing, quotation marks, capitals, acronyms, numbers and units (SI units, space before the unit).
3. **Scientific style**: clarity, long sentences, repetition, nominalizations, ambiguity, hedging, consistent tenses.

Deliver: the full corrected text and then a list of changes (~~original~~ → **corrected** — reason), grouping repeated ones. Respect the author's voice and add no content; if a sentence is ambiguous and the fix changes the meaning, ask or flag it. Follow the journal's style guide (APA, AMA, Chicago).

## 4. Abstracts and titles in another language

When translating an abstract for an international journal: keep the structure, use MeSH terminology, respect the word limit, keep the title informative and check keywords in both languages.

## Final checks

- All numbers, p-values, CIs and units match the original (compare line by line).
- Citations and references are intact; none added without verification.
- Terminology consistent with the glossary.
- Formal register and no calques.
- Warning: AI translation can contain errors; recommend review by a native speaker or expert before submitting to a journal.
