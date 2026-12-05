---
name: "Response to reviewers"
description: "Use it when the user has to answer reviewer or editor comments from a journal with a point-by-point letter and the manuscript changes."
---

# Response to reviewers

## Rules

- The user is the author; you help organize, word things courteously and substantiate. Do not invent data, new analyses or results that have not been done: if a reviewer asks for an analysis, say what would need to be done and leave `[result]` until the user has it (or compute it from their data in `run_javascript`).
- Every reference used to disagree or to support an argument must come from `search_papers`/`get_paper` and pass `verify_references` (use `format_citation` for formatting).
- Do not claim a change has been made if the user has not made it; use "We have modified… (p. X, lines Y)" only with real data or placeholders.

## Step 1. Organize the comments

1. Ask for the decision letter and the full reports (`read_file` if they are files).
2. Number each comment: **R1.1, R1.2…, R2.1…, Editor.1**. If one paragraph contains several requests, split it.
3. Classify each point: **major/minor**, **agree / partly agree / disagree**, and **action**: change text, add analysis, add reference, clarify without change, decline with arguments.
4. Show the user an **action-plan table** (comment | classification | action | owner | status) before drafting.

## Step 2. Tone

- Thank without servility: one overall sentence at the start and specific thanks when a comment improves the work.
- Respectful, concrete, no sarcasm or defensiveness, even when the comment is unfair. Assume the reviewer misunderstood because the text was unclear: clarify the manuscript.
- Say "you are right" when they are. Do not promise what you will not do.
- Verbs: "We have added", "We have rephrased", "We appreciate this observation", "We respectfully disagree because…".

## Step 3. Structure of each reply

For each point, three elements:

```
**Comment R1.2:** (verbatim quote of the reviewer)

**Response:** Thank you for pointing out… [acceptance / clarification / reasoned disagreement with evidence].

**Change in the manuscript:** (Section X, p. Y, lines Z) "new or modified text…"
```

Changes are **quoted verbatim**, with page and line of the revised manuscript, so the reviewer does not have to hunt for them.

## Step 4. Disagreeing gracefully

1. Acknowledge the legitimate concern behind the comment.
2. Explain the reason with **verified evidence** (reference and, if relevant, your own data), not opinion.
3. Offer a compromise: add the limitation in the discussion, a sensitivity analysis or a clarification in methods.
4. If the reviewer is factually wrong, correct them kindly and cite the source.
5. Never ignore a comment: every request gets a reply, even if only to decline it with reasons.

## Step 5. Tracking changes

- Deliver two versions: manuscript with tracked changes (highlighting or track changes) and a clean one.
- Page/line numbers in the letter must match the marked version.
- If a change affects other parts (abstract, tables, conclusions, references), list them to keep consistency.
- If references are added or removed, check the numbering and run the list through `verify_references` again.

## Letter structure

1. Header: journal, title, manuscript number, date.
2. Greeting to the editor and thanks; summary of the main changes (3-5 bullets).
3. Replies to the editor and each reviewer (R1, R2…), point by point.
4. Closing: confirmation that all comments were addressed and contact details.
5. Replies in a different colour or typeface from the reviewer's text.

## Checks

- All numbered comments have a reply and the location of the change.
- No unsupported claim or invented analysis.
- Courteous, consistent tone; letter and manuscript agree.
- Journal resubmission deadlines respected.
