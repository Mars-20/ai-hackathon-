/**
 * Full Launch Workflow — DSH `workflow` tool script
 *
 * Current production adapters validate CompanyContext and create a landing
 * page draft. Social Media and HR calls are explicit unsupported results, so
 * this workflow returns `partial` until those adapters are implemented.
 *
 * DSH workflow scripts receive these primitives (from tools.md §1.7):
 *   agent(prompt, options?)
 *   pipeline(items, ...stages)
 *   parallel(thunks)
 *   phase(title)
 *   log(message)
 *   args
 *
 * This script is passed as the `script` field to the DSH `workflow` tool.
 * It is a plain JavaScript function body — no TypeScript, no imports.
 *
 * Usage: embed the content of this file (excluding the TS wrapper) in
 * the `script` field of the `workflow` tool call.
 */

export const FULL_LAUNCH_WORKFLOW_SCRIPT = /* javascript */ `
// args: { workspaceId: string, startupId: string }

phase("Verify validation data is present");
const contextCheck = await agent(
  "Check CompanyContext for workspace " + args.workspaceId + " startup " + args.startupId +
  ". Confirm that decisionMemo.validatedValueProp and startupProfile.targetCustomer exist. " +
  "If either is missing, respond with { ready: false, missingFields: [...] }. " +
  "If both are present, respond with { ready: true }."
);

if (!contextCheck.ready) {
  log("Validation data missing: " + JSON.stringify(contextCheck.missingFields));
  log("Run Validation Copilot first. Full Launch Workflow aborted.");
  return { aborted: true, reason: "Missing validation data", missingFields: contextCheck.missingFields };
}

phase("Extract brand voice and build content calendar");
const brandVoiceResult = await agent(
  "Load skill: social-media-agent. " +
  "Call extract_brand_voice using the founder's existing writing samples from " +
  "startupProfile for workspace " + args.workspaceId + " startup " + args.startupId + ". " +
  "Then call build_content_calendar for 4 weeks on linkedin and instagram with 3 posts per week. " +
  "Merge brand voice result into CompanyContext."
);
if (brandVoiceResult?.status === "unsupported") {
  log("Brand voice phase skipped: no production adapter is configured.");
}

phase("Generate landing page");
const landingPageResult = await agent(
  "Load skill: landing-page-agent. " +
  "Call generate_landing_page for workspace " + args.workspaceId + " startup " + args.startupId + ". " +
  "Use the validated_value_prop and riskiest_assumption from CompanyContext. " +
  "Target cta_goal: email_capture. Detect language from startupProfile. " +
  "Return the generated pageId."
);
if (landingPageResult?.status === "blocked" || landingPageResult?.status === "unsupported") {
  return { aborted: true, reason: landingPageResult.reason || "Landing page draft could not be created", missingFields: landingPageResult.missingFields };
}

phase("Generate first week of social content and job description");
const [socialResult, hrResult] = await parallel([
  () => agent(
    "Load skill: social-media-agent. " +
    "Using the content calendar built in the previous phase, " +
    "call generate_platform_post for the first 3 scheduled posts. " +
    "Workspace: " + args.workspaceId + " startup: " + args.startupId
  ),
  () => agent(
    "Load skill: hr-interview-agent. " +
    "Check CompanyContext.openRoles for workspace " + args.workspaceId + " startup " + args.startupId + ". " +
    "If there are open roles, call build_question_bank for each role (screen stage). " +
    "If there are no open roles, skip and return { skipped: true }."
  ),
]);

phase("Summary");
log("Brand voice extracted: " + (brandVoiceResult?.status === "unsupported" ? "no (adapter unavailable)" : brandVoiceResult ? "yes" : "no"));
log("Landing page draft created: " + (landingPageResult?.status === "draft" ? landingPageResult.pageId : "none"));
log("Social posts drafted: " + (socialResult?.status === "unsupported" ? "not run (adapter unavailable)" : socialResult?.postsGenerated ?? 0));
log("HR question banks built: " + (hrResult?.status === "unsupported" ? "not run (adapter unavailable)" : hrResult?.skipped ? 0 : hrResult?.banksBuilt ?? 0));

return {
  status: socialResult?.status === "unsupported" || hrResult?.status === "unsupported" || brandVoiceResult?.status === "unsupported" ? "partial" : "completed",
  brandVoice: brandVoiceResult,
  landingPage: landingPageResult,
  socialPosts: socialResult,
  hr: hrResult,
};
`;

export const FULL_LAUNCH_WORKFLOW_META = {
  name: "full-launch-workflow",
  description:
    "Partial production workflow: checks validated CompanyContext and creates a landing-page draft. " +
    "Brand voice, social-post, and HR question-bank phases are not wired and return unsupported; " +
    "the result reports partial completion until those adapters ship.",
  whenToUse:
    "Use when a landing-page draft is useful after validation. Do not treat it as a complete launch workflow; social and HR phases are unavailable.",
  phases: [
    {
      title: "Verify validation data",
      detail: "Confirm decisionMemo and startupProfile are in CompanyContext",
    },
    {
      title: "Extract brand voice and build content calendar",
      detail: "Unavailable in production: the social-media adapter returns unsupported.",
    },
    {
      title: "Generate landing page",
      detail: "landing-page-agent: generate_landing_page",
    },
    {
      title: "Generate first social posts + HR question banks",
      detail: "Unavailable in production: social-media and HR adapters return unsupported.",
      provider: "parallel",
    },
    {
      title: "Summary",
      detail: "Log outcomes",
    },
  ],
};
