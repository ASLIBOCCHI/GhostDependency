# Synthetic development run results

Experiment `dev-budget-check-01` ran from 2026-12-21T01:00:36.208Z to 2026-12-21T01:01:50.680Z with Node.js v22.16.0 on win32. The 3 authored cases contained 12 planned assessment slots across 4 conditions. This run was used for development and prompt review.

| Condition | Precision | Recall | F1 | Resolved-truth coverage | Selective accuracy | End-to-end correct |
| --- | --- | --- | --- | --- | --- | --- |
| B0 | 0.0% (0/2) | — | 0.0% (0/2) | 100.0% (2/2) | 0.0% (0/2) | 0.0% (0/2) |
| B1 | — | — | — | 50.0% (1/2) | 100.0% (1/1) | 50.0% (1/2) |
| B2 | — | — | — | 100.0% (2/2) | 100.0% (2/2) | 100.0% (2/2) |
| B3 | — | — | — | 100.0% (2/2) | 100.0% (2/2) | 100.0% (2/2) |

Precision, recall and F1 use resolved truth. Selective accuracy uses conclusive predictions on resolved truth. Missing or failed decisions lower end-to-end correct rates. B0 maps advisory matches to positive predictions only for this comparison.

| Condition | Coverage | Unresolved | Invalid | Failed | Unattempted |
| --- | --- | --- | --- | --- | --- |
| B0 | 100.0% (3/3) | 0.0% (0/3) | 0.0% (0/3) | 0.0% (0/3) | 0.0% (0/3) |
| B1 | 33.3% (1/3) | 66.7% (2/3) | 0.0% (0/3) | 0.0% (0/3) | 0.0% (0/3) |
| B2 | 100.0% (3/3) | 0.0% (0/3) | 0.0% (0/3) | 0.0% (0/3) | 0.0% (0/3) |
| B3 | 66.7% (2/3) | 0.0% (0/3) | 33.3% (1/3) | 0.0% (0/3) | 0.0% (0/3) |

| Reference | Treatment | All pairs | Resolved pairs/families | Correct only, treatment/reference | Correct-rate difference | Coverage difference | Family-bootstrap 95% interval |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B0 | B1 | 3 | 2/2 | 1/0 | 50.0 pp | -66.7 pp | — |
| B1 | B2 | 3 | 2/2 | 1/0 | 50.0 pp | 66.7 pp | — |
| B1 | B3 | 3 | 2/2 | 1/0 | 50.0 pp | 33.3 pp | — |
| B2 | B3 | 3 | 2/2 | 0/0 | 0.0 pp | -33.3 pp | — |

The requested model was `zr/deepseek-v4.1-flash`, with temperature 0, a maximum of 2800 output tokens, 1 planned repetition(s) and concurrency 1. Provider-reported usage includes output reasoning tokens where supplied.

| Condition | Input tokens | Output tokens | Repeat agreement | Agreement on conclusive pairs |
| --- | --- | --- | --- | --- |
| B2 | 2,807 (3 attempts) | 4,254 (3 attempts) | — | — |
| B3 | 2,780 (3 attempts) | 6,411 (3 attempts) | — | — |

The result tables include complete confusion, timings, token consumption and a row for each planned assessment slot. See the reproducibility guide for how to regenerate the outputs.
