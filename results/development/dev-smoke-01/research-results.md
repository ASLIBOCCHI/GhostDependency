# Synthetic development run results

Experiment `dev-smoke-01` ran from 2026-12-21T00:56:26.788Z to 2026-12-21T00:57:27.222Z with Node.js v22.16.0 on win32. The 2 authored cases contained 8 planned assessment slots across 4 conditions. This run was used for development and prompt review.

| Condition | Precision | Recall | F1 | Resolved-truth coverage | Selective accuracy | End-to-end correct |
| --- | --- | --- | --- | --- | --- | --- |
| B0 | 50.0% (1/2) | 100.0% (1/1) | 66.7% (2/3) | 100.0% (2/2) | 50.0% (1/2) | 50.0% (1/2) |
| B1 | 100.0% (1/1) | 100.0% (1/1) | 100.0% (2/2) | 100.0% (2/2) | 100.0% (2/2) | 100.0% (2/2) |
| B2 | — | 0.0% (0/1) | 0.0% (0/1) | 0.0% (0/2) | — | 0.0% (0/2) |
| B3 | 100.0% (1/1) | 100.0% (1/1) | 100.0% (2/2) | 50.0% (1/2) | 100.0% (1/1) | 50.0% (1/2) |

Precision, recall and F1 use resolved truth. Selective accuracy uses conclusive predictions on resolved truth. Missing or failed decisions lower end-to-end correct rates. B0 maps advisory matches to positive predictions only for this comparison.

| Condition | Coverage | Unresolved | Invalid | Failed | Unattempted |
| --- | --- | --- | --- | --- | --- |
| B0 | 100.0% (2/2) | 0.0% (0/2) | 0.0% (0/2) | 0.0% (0/2) | 0.0% (0/2) |
| B1 | 100.0% (2/2) | 0.0% (0/2) | 0.0% (0/2) | 0.0% (0/2) | 0.0% (0/2) |
| B2 | 0.0% (0/2) | 0.0% (0/2) | 100.0% (2/2) | 0.0% (0/2) | 0.0% (0/2) |
| B3 | 50.0% (1/2) | 0.0% (0/2) | 0.0% (0/2) | 50.0% (1/2) | 0.0% (0/2) |

| Reference | Treatment | All pairs | Resolved pairs/families | Correct only, treatment/reference | Correct-rate difference | Coverage difference | Family-bootstrap 95% interval |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B0 | B1 | 2 | 2/2 | 1/0 | 50.0 pp | 0.0 pp | — |
| B1 | B2 | 2 | 2/2 | 0/2 | -100.0 pp | -100.0 pp | — |
| B1 | B3 | 2 | 2/2 | 0/1 | -50.0 pp | -50.0 pp | — |
| B2 | B3 | 2 | 2/2 | 1/0 | 50.0 pp | 50.0 pp | — |

The requested model was `zr/deepseek-v4.1-flash`, with temperature 0, a maximum of 768 output tokens, 1 planned repetition(s) and concurrency 1. Provider-reported usage includes output reasoning tokens where supplied.

| Condition | Input tokens | Output tokens | Repeat agreement | Agreement on conclusive pairs |
| --- | --- | --- | --- | --- |
| B2 | 1,694 (2 attempts) | 1,536 (2 attempts) | — | — |
| B3 | 753 (1 attempts) | 635 (1 attempts) | — | — |

The result tables include complete confusion, timings, token consumption and a row for each planned assessment slot. See the reproducibility guide for how to regenerate the outputs.
