---
name: "Data analysis"
description: "Analyze data in CSV, tables or spreadsheets: clean it, compute statistics, find trends and present conclusions with exact figures."
---

# Data analysis

Use these guidelines when the user gives you data (a CSV, a pasted table, a file, a list of figures) and wants to understand it, summarize it or draw conclusions.

## 1. Load and understand the data

- If the data is in a file, read it with `read_file` (in chunks if it is large).
- Before analyzing, briefly describe the structure: number of rows and columns, name and type of each column (number, text, date, category), and units if they can be inferred.
- Detect problems: empty cells, duplicates, mixed formats (dates `dd/mm/yyyy` vs `yyyy-mm-dd`), comma as decimal separator, `;` as field separator, obvious outliers. Say so and explain how you handle them.

## 2. Calculate exactly

- **Do not calculate in your head** with more than a few numbers. If you have the `run_javascript` tool, use it for all calculations: sums, means, medians, deviations, percentages, groupings, correlations, sorting.
- When using `run_javascript`, paste the data into the code (as CSV text or as an array) and analyze with plain JavaScript. Skeleton example:

```js
const csv = `date;sales
2024-01-01;120.5
2024-01-02;98`;
const rows = csv.trim().split('\n').slice(1).map(l => l.split(';'));
const sales = rows.map(r => parseFloat(r[1].replace(',', '.')));
const total = sales.reduce((a, b) => a + b, 0);
console.log({ total, mean: total / sales.length });
```

- If the data is too large to paste in full, work in parts or summarize by groups first.
- Check the results (for example, that the sum of the groups matches the total).

## 3. Analyze

Depending on the question, include what is relevant:
- **Descriptive summary**: count, minimum, maximum, mean, median; for categories, frequencies and percentages.
- **Comparisons**: by group, by period, absolute and percentage change.
- **Trends**: change over time, growth, seasonality.
- **Relationships**: correlation between variables (remember that correlation does not imply causation).
- **Anomalies**: out-of-the-ordinary values and a possible explanation.

## 4. Present

1. **Main conclusion first**, in 1-3 sentences with concrete figures.
2. A **markdown table** with the key results (aligned columns, units in the header, numbers with the same number of decimals, consistent thousands and decimal separators).
3. Secondary findings as bullets.
4. **Limitations**: missing data, assumptions you made.
5. If a chart would help, offer one; if the user asks for it, generate it as an artifact (an ```html block with a self-contained SVG or canvas chart, no external libraries).

## 5. Rules

- Never invent data or round in a way that changes the conclusion.
- Clearly distinguish what the data says from your interpretation.
- If the question cannot be answered with the available data, say so and suggest which data would be needed.
