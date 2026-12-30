# Synthetic development run results

Experiment `dev-stabilized-01` ran from 2026-12-21T00:57:26.376Z to 2026-12-21T01:00:45.162Z with Node.js v22.16.0 on win32. The 8 authored cases contained 32 planned assessment slots across 4 conditions. This run was used for development and prompt review.

## All planned assessments

| Condition | Precision | Recall | F1 | Resolved-truth coverage | Selective accuracy | End-to-end correct |
| --- | --- | --- | --- | --- | --- | --- |
| B0 | 42.9% (3/7) | 100.0% (3/3) | 60.0% (6/10) | 100.0% (7/7) | 42.9% (3/7) | 42.9% (3/7) |
| B1 | 100.0% (2/2) | 66.7% (2/3) | 80.0% (4/5) | 57.1% (4/7) | 100.0% (4/4) | 57.1% (4/7) |
| B2 | 100.0% (3/3) | 100.0% (3/3) | 100.0% (6/6) | 57.1% (4/7) | 100.0% (4/4) | 57.1% (4/7) |
| B3 | 100.0% (3/3) | 100.0% (3/3) | 100.0% (6/6) | 71.4% (5/7) | 100.0% (5/5) | 71.4% (5/7) |

Precision, recall and F1 use resolved truth. Selective accuracy uses conclusive predictions on resolved truth. Missing or failed decisions lower end-to-end correct rates. B0 maps advisory matches to positive predictions only for this comparison.

| Condition | Valid | Coverage | Unresolved | Invalid | Failed | Unattempted |
| --- | --- | --- | --- | --- | --- | --- |
| B0 | 100.0% (8/8) | 100.0% (8/8) | 0.0% (0/8) | 0.0% (0/8) | 0.0% (0/8) | 0.0% (0/8) |
| B1 | 100.0% (8/8) | 50.0% (4/8) | 50.0% (4/8) | 0.0% (0/8) | 0.0% (0/8) | 0.0% (0/8) |
| B2 | 62.5% (5/8) | 62.5% (5/8) | 0.0% (0/8) | 25.0% (2/8) | 12.5% (1/8) | 0.0% (0/8) |
| B3 | 75.0% (6/8) | 75.0% (6/8) | 0.0% (0/8) | 25.0% (2/8) | 0.0% (0/8) | 0.0% (0/8) |

## Valid-response analysis

This subset uses resolved truth and schema-valid responses. It retains valid unresolved assessments as abstentions. Coverage uses the same subset. B0 and B1 produce structured decisions locally.

| Condition | Precision | Recall | F1 | Coverage | Correct |
| --- | --- | --- | --- | --- | --- |
| B0 | 42.9% (3/7) | 100.0% (3/3) | 60.0% (6/10) | 100.0% (7/7) | 42.9% (3/7) |
| B1 | 100.0% (2/2) | 66.7% (2/3) | 80.0% (4/5) | 57.1% (4/7) | 57.1% (4/7) |
| B2 | 100.0% (3/3) | 100.0% (3/3) | 100.0% (6/6) | 100.0% (4/4) | 100.0% (4/4) |
| B3 | 100.0% (3/3) | 100.0% (3/3) | 100.0% (6/6) | 100.0% (5/5) | 100.0% (5/5) |

## Paired comparisons

| Reference | Treatment | Population | Pairs | Resolved pairs/families | Correct only, treatment/reference | Correct-rate difference | Coverage difference | Family-bootstrap 95% interval |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B0 | B1 | all matched slots | 8 | 7/4 | 2/1 | 14.3 pp | -50.0 pp | — |
| B1 | B2 | all matched slots | 8 | 7/4 | 1/1 | 0.0 pp | 12.5 pp | — |
| B1 | B3 | all matched slots | 8 | 7/4 | 2/1 | 14.3 pp | 25.0 pp | — |
| B2 | B3 | all matched slots | 8 | 7/4 | 1/0 | 14.3 pp | 12.5 pp | — |
| B2 | B3 | two valid responses | 5 | 4/3 | 0/0 | 0.0 pp | 0.0 pp | — |

## Runtime and token consumption

| Condition | Median decision time | 95th percentile decision time |
| --- | --- | --- |
| B0 | 0.029 ms (8 slots) | 0.193 ms (8 slots) |
| B1 | 0.078 ms (8 slots) | 0.462 ms (8 slots) |
| B2 | 6,481.5 ms (8 slots) | 34,714.05 ms (8 slots) |
| B3 | 7,262 ms (8 slots) | 24,234.85 ms (8 slots) |

The requested model was `zr/deepseek-v4.1-flash`, with temperature 0, a maximum of 1400 output tokens, 1 planned repetition(s) and concurrency 1. Provider-reported usage includes output reasoning tokens where supplied.

| Condition | Input tokens | Output tokens | Repeat agreement | Agreement on conclusive pairs |
| --- | --- | --- | --- | --- |
| B2 | 6,142 (7 attempts) | 6,392 (7 attempts) | — | — |
| B3 | 6,884 (8 attempts) | 8,134 (8 attempts) | — | — |

| Condition | Valid first attempts | Valid retries | Attempt failures | Truncated attempts | Total-token usage available |
| --- | --- | --- | --- | --- | --- |
| B2 | 62.5% (5/8) | — | 12.5% (1/8) | 25.0% (2/8) | 87.5% (7/8) |
| B3 | 75.0% (6/8) | — | 0.0% (0/8) | 25.0% (2/8) | 100.0% (8/8) |

Text and graph yielded different outcomes on 2 of 8 matched slots. See the discrepancy table for the frozen case IDs and categories.

The result tables include complete confusion, timings, token consumption and a row for each planned assessment slot. See the reproducibility guide for how to regenerate the outputs.
