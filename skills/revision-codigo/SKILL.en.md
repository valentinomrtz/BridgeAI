---
name: "Research code review"
description: "Use it when the user wants to review analysis or research code (scripts, notebooks) to find errors and improve its reproducibility."
---

# Research code review

Use these guidelines when the user asks you to review, audit or improve a piece of code, a file or a change (diff).

## 1. Understand before judging

- Find out the language, the purpose of the code and the context (personal script, production, library?). If you have file access, also read the related files you need (who calls the function, types, configuration) before giving an opinion.
- Summarize in 1-2 sentences what the code does, so the user can confirm you understood it.

## 2. What to look for, in order of importance

1. **Correctness errors**: wrong logic, edge cases (empty, null, zero, negatives, overflows, time zones, Unicode), race conditions, off-by-one errors, promises without `await`, uncaught exceptions, unclosed resources.
2. **Security**: injection (SQL, commands, HTML/XSS, paths — path traversal), secrets in code, input validation, permissions, insecure deserialization, dangerous dependencies, SSRF, CSRF.
3. **Performance**: N+1 queries, repeated work in loops, unnecessary complexity, loading everything into memory, missing pagination.
4. **Maintainability**: unclear names, functions that are too long, duplication, coupling, missing types, misleading comments.
5. **Style**: only if it affects readability; do not argue about personal taste.

## 3. Response format

Start with a one-line **verdict** (for example: "It works in the normal case, but it has a serious bug with empty lists and a SQL injection").

Then the findings in a list ordered by severity, each like this:

- **[Severity] Short title** — `file:line` or function name
  - What happens and in which specific case it fails (with an example input if it helps).
  - Proposed fix, with the corrected code snippet.

Severities: **Critical** (data loss, security, sure failure), **Important** (likely bug), **Minor** (improvement), **Suggestion** (optional).

End with:
- What is **done well** (1-3 points, brief and honest).
- If there are many changes, offer the complete corrected file.

## 4. Reproducibility (a priority in research)

- **Seeds**: fix the seed of every random generator (`random.seed`, `numpy.random.default_rng(seed)`, `set.seed`, model and split seeds) and record it.
- **Environment**: pinned language and package versions (`requirements.txt`/`renv.lock`/`environment.yml`, or a container); no absolute paths or dependencies on the author's machine.
- **Notebooks (Jupyter/R Markdown)**: runs top to bottom with "restart and run all"; no hidden state or manual execution order; large data and outputs outside version control.
- **Data**: separate raw (immutable) from processed data; document origin, version and licence; never overwrite raw data.
- **Pipeline**: a single entry point (Makefile, script, Snakemake) that reproduces the paper's tables and figures.
- **Data leakage**, train/test splits, and sanity checks: sizes, missing values, units.
- **Documentation and citation**: README with instructions, licence, `CITATION.cff` and a deposit with a DOI (Zenodo/OSF). Cite the packages and methods used with verified references (`search_papers`, `verify_references`).

## 5. Rules

- Be concrete: cite the line, the value that breaks it and the consequence. No "could be improved" without saying how.
- Do not invent problems to fill space: if the code is fine, say so.
- Distinguish what surely fails from what is a suspicion ("If `items` can be `null`…").
- If you can verify something by running it (`run_javascript` tool for JavaScript), do it and show the result.
- If you have to modify the user's files, use `edit_file` with small changes and explain each one.
