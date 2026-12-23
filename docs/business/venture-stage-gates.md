# Evidence-Based Venture Stage Gates

**Status:** Implemented in the optional `venture_journey` track. Database migration `20261209000000_venture_journey_gates.sql` must be applied before gate assessments can be saved.

## Why the gates do not ship with universal percentages

A retention target, conversion rate, sample size or margin that is meaningful for a subscription app may be misleading for a restaurant, marketplace, hardware product, or regulated service. The track therefore supplies decision questions and evidence standards, while each team sets a project-specific target, explains why it is appropriate, records the observed result, and links supporting evidence. The product does not silently treat a benchmark from another business model as proof.

This follows the useful part of established testing practice: state the critical hypothesis, design a test, observe behavior, and compare the evidence with the hypothesis. Strategyzer explicitly distinguishes what customers say from what they do and advises evaluating evidence across business-model components. The well-known 40% “very disappointed” survey is an optional PMF signal from a particular customer survey method; it is not used as a universal gate here.

## Stage sequence

1. **Problem-Solution Fit** — prove a specific, consequential customer problem; understand current alternatives; observe behavior toward a proposed solution; test the largest delivery risks.
2. **Product-Market Fit** — define the segment using actual customer characteristics; observe repeated use and retention over a suitable cohort window; separate organic pull from paid acquisition.
3. **Business-Model Fit** — identify the payer; test price through real commitment; calculate unit economics for the right unit; establish that acquisition and delivery can work together.
4. **Growth** — show an acquisition loop that can be measured, cohort quality that holds as acquisition rises, an economic contribution path, and operating capacity.
5. **Scale** — reproduce unit economics, customer outcomes and delivery in additional cohorts or markets; assess capital, concentration and operational risks.
6. **Mature** — review durable customer value, financial performance, governance, resilience and strategic options.

These are review gates, not an irreversible maturity score. The company may return to a prior gate when customer, market, product or economic conditions change.

## What must be recorded to pass a criterion

- **Target:** a falsifiable, project-specific threshold selected before testing, with a rationale. The application requires a target before an assessment can be marked `testing` or `passed`; teams should record it before running the experiment.
- **Plan:** the next experiment or operating task, a due date, and the user who saves the assessment as the accountable owner.
- **Observed result:** the measured result after the test or operating period.
- **Rationale:** what the result supports, what it does not establish, and any meaningful limitations.
- **Evidence:** at least one project-owned primary evidence record that meets the criterion's source standard. An opinion or an unverified/quarantined record cannot pass a gate.
- **Human decision:** an authorized user marks the criterion as passed. The application verifies required fields and evidence links; it does not claim that one metric proves the entire business is ready.

Changing the plan, target, result, rationale or selected evidence returns a passed criterion to testing in the interface. A stage move is recorded in history with the gate version and evidence references, requires every required criterion to pass, and cannot skip a stage in this track.

## Evidence standards

- **Primary:** first-party evidence of past behavior at the time-given rung or stronger.
- **Behavior:** primary usage or preorder data, or interview evidence at the time-given rung or stronger.
- **Commitment:** primary contact-shared or hard-commitment evidence.
- **Measured:** primary usage or preorder measurement.
- Evidence marked `unverified` or `quarantined` is excluded. Secondary research can inform a target or rationale, but cannot independently pass a gate.

These rules are minimum source-quality checks, not a substitute for checking sample quality, bias, representativeness, seasonality, confidence intervals, or business-specific economics.

## Exit, acquisition and merger

Exit is not a seventh stage. At maturity, the strategic-options criterion asks the team to compare continuing independently, financing, partnering, a sale or merger when a real option exists. Merely reaching “Mature” does not recommend or trigger one. A dedicated acquisition or merger workflow with stakeholder approvals is not part of this implementation.

## Sources

- Strategyzer, [How to test your idea: start with the most critical hypotheses](https://www.strategyzer.com/library/how-to-test-your-idea-start-with-the-most-critical-hypotheses) — hypothesis-first testing across desirability, feasibility and viability.
- Strategyzer, [Business Testing: Is your Hypothesis Really Validated?](https://www.strategyzer.com/library/business-testing-is-your-hypothesis-really-validated) — evidence strength and the difference between what customers say and do.
- Strategyzer, [How close is your business project to success?](https://www.strategyzer.com/library/business-project-succcess) — assess evidence across business-model blocks rather than counting activity.
- First Round Review, [How Superhuman Built an Engine to Find Product Market Fit](https://review.firstround.com/how-superhuman-built-an-engine-to-find-product-market-fit/) — the 40% survey result as a particular leading indicator, not a universal PMF threshold.
