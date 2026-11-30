# WSM normalization policy v1

This policy defines the meaning of the `normalization` field for the verified
`mcda_wsm` model profile `mcda_wsm_default@1.0.0`. It is a proposed product
semantics decision: product approval is required before any user-facing WSM
feature is enabled. The verifier and tests are implemented now so this policy
cannot silently vary between Python and TypeScript.

The fixed numerical presentation profile for this policy is absolute tolerance
`1e-8`, relative tolerance `1e-9`, tie tolerance `1e-8`, and six display
decimals. The verifier rejects a WSM policy object that changes any of these
values. `maxMagnitude` remains a stricter-or-equal server registry bound no
greater than the request's confirmed limit; it is not client-configurable.

For every alternative/criterion pair, use `score.value`; when that value is
`null`, use `score.imputation.value` only when the canonical contract's
`owner_confirmed_imputation` policy and provenance requirements pass. Reject a
missing effective value. All effective values must be finite, within the
configured magnitude, have the criterion's exact canonical unit signature,
and lie inside declared lower/upper bounds when present, using strict inclusive
comparisons (`lower <= value <= upper`) with no numeric tolerance extension.
No implicit unit conversion or clamping is performed. In particular, range
normalization does not clamp a computed value into `[0, 1]`; an out-of-range
value is rejected before scoring.

| `normalization` | Benefit score | Cost score | Defined domain |
| --- | --- | --- | --- |
| `min_max` | `(x - min(values)) / (max(values) - min(values))` | `(max(values) - x) / (max(values) - min(values))` | Effective values are not constant; the canonical schema requires both declared bounds and they are range fences. |
| `range` | `(x - lower_bound) / (upper_bound - lower_bound)` | `(upper_bound - x) / (upper_bound - lower_bound)` | Strictly `lower_bound < upper_bound`; both bounds required; values outside the declared range are rejected. |
| `ratio` | `x / max(values)` | `min(values) / x` | Every effective value is strictly positive. |

Constant criteria are handled before normalization. `reject` rejects the model;
`equal_score` assigns normalized value `1` to every alternative for that
criterion; `exclude` removes that criterion and renormalizes the remaining
weights to sum to one. If exclusion removes every criterion, verification
fails. Criterion weights must be nonnegative and sum to one within the
model-profile tolerance before exclusion.

For remaining criteria, compute each alternative's WSM score as the
compensated sum of normalized score times renormalized weight. Rank descending
by unrounded score. Scores are tied when their difference from the first score
in the current rank group is no greater than the trusted model profile's
`1e-8 + 1e-9 * max(abs(scores)) + 1e-8`.
Use competition ranks (`1, 1, 3`) and Unicode codepoint-lexicographic
alternative IDs as the deterministic display order within a tie, after the
tie group is formed from unrounded scores. The solver response must contain
every alternative exactly once in this computed order, with matching score and
rank. The verifier retains full-precision recomputed scores in
`verifiedValues`; the six-decimal display score is accepted only if recomputing
tie groups after rounding leaves every rank unchanged. A report must preserve
the raw score alongside the rounded display value.

WSM responses use status `FEASIBLE` only. They must not contain `gap`,
`best_bound`, or `incumbent_objective`; those are solver optimality fields and
have no meaning for deterministic WSM. An undefined denominator, overflow,
unknown normalization, unsupported policy version, or mismatch fails closed
before any report is returned.
