# Synthetic development run results

Experiment `dev-local-01` ran from 2026-12-21T01:02:03.579Z to 2026-12-21T01:02:34.224Z with Node.js v22.16.0 on win32. The 8 authored cases contained 16 planned assessment slots across 2 conditions. This run was used for development and prompt review.

| Condition | Precision | Recall | F1 | Resolved-truth coverage | Selective accuracy | End-to-end correct |
| --- | --- | --- | --- | --- | --- | --- |
| B0 | 42.9% (3/7) | 100.0% (3/3) | 60.0% (6/10) | 100.0% (7/7) | 42.9% (3/7) | 42.9% (3/7) |
| B1 | 100.0% (2/2) | 66.7% (2/3) | 80.0% (4/5) | 57.1% (4/7) | 100.0% (4/4) | 57.1% (4/7) |

Precision, recall and F1 use resolved truth. Selective accuracy uses conclusive predictions on resolved truth. Missing or failed decisions lower end-to-end correct rates. B0 maps advisory matches to positive predictions only for this comparison.

| Condition | Coverage | Unresolved | Invalid | Failed | Unattempted |
| --- | --- | --- | --- | --- | --- |
| B0 | 100.0% (8/8) | 0.0% (0/8) | 0.0% (0/8) | 0.0% (0/8) | 0.0% (0/8) |
| B1 | 50.0% (4/8) | 50.0% (4/8) | 0.0% (0/8) | 0.0% (0/8) | 0.0% (0/8) |

| Reference | Treatment | All pairs | Resolved pairs/families | Correct only, treatment/reference | Correct-rate difference | Coverage difference | Family-bootstrap 95% interval |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B0 | B1 | 8 | 7/4 | 2/1 | 14.3 pp | -50.0 pp | — |

The result tables include complete confusion, timings, token consumption and a row for each planned assessment slot. See the reproducibility guide for how to regenerate the outputs.
