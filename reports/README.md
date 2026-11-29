# reports/

- `CHECKPOINT_R<N>.md`: evidence bundle produced by `/prepare-checkpoint` (agent).
- `REVIEW_T<aa>-T<bb>.md`: review by the technical lead: findings ranked **High / Medium / Low**, each with file:line, why it matters, and a fix; ends with a fix order. High findings become tasks before the next phase.
- `compare-<scenario>-<seeds>.md`: NEAREST vs SMART simulator reports (T20, T21, T31).
- `load-<date>.md`: k6 load-test reports with machine specs (T35).

Review report template:
```
# REVIEW T<aa>–T<bb> (date, commit)
## Summary (3 lines)
## Findings
| # | Severity | Area | Finding | Evidence (file:line / test) | Fix |
## Tests that pass for the wrong reason
## Layers present but not effective
## Process gaps (skipped ACs, missing ERRORS entries, doc drift)
## Fix order
```
