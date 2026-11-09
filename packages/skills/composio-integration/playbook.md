# Validation Copilot — Skill: composio-integration (v1.0)

## 1. Purpose & Capabilities
Empowers the AI-OS Validation Copilot with direct access to Composio's universal integration ecosystem (1,000+ app toolkits and APIs).
Through Composio, the Validation Copilot transitions from being a purely conversational advisor to an **agentic co-founder capable of executing real-world commercial actions** across third-party tools.

---

## 2. Available Composio Superpowers & Tools

| Gateway Tool | Purpose | Primary Use Cases |
| :--- | :--- | :--- |
| `composio_search_tools` | Natural-language discovery across 1,000+ app tools | Find tools for sending emails, creating issues, querying CRM, scheduling calls, posting Slack updates. |
| `composio_manage_connection` | Generate branded OAuth / API key connect links | Prompt founder to connect their GitHub, Slack, Gmail, Notion, Linear, or HubSpot account with a 1-click link. |
| `composio_execute_action` | Execute authenticated actions on connected apps | Send interview invites, create GitHub issues, update Jira tickets, post Slack summaries, sync CRM leads. |
| `composio_list_toolkits` | Catalog query of available integrations | Show active toolkits and filter by category (CRM, Productivity, DevTools, Messaging). |
| `composio_remote_bash` | Execute scripts in isolated cloud sandbox | Run data sanitization, test scripts, or custom validation data processing remotely. |

---

## 3. Core Validation Workflows

### A. Customer Discovery Outreach (Gmail, SendGrid, Outlook)
1. **Find Outreach Tools:** Agent calls `composio_search_tools({ query: "send email via gmail or sendgrid" })`.
2. **Verify Connection:** Call `composio_manage_connection({ toolkits: ["gmail"] })`. If inactive, surface the branded `redirect_url` to the user.
3. **Execute:** Once active, call `composio_execute_action` with `tool_slug: "GMAIL_SEND_EMAIL"` to deliver vetted, non-hypothetical validation interview invitations.

### B. Assumption & Experiment Tracking (GitHub, Linear, Jira, Notion)
1. **Translate Map to Action:** When an Assumption Map or Experiment Design is saved (`save_artifact`), propose syncing it to the founder's project backlog.
2. **Execute:** Call `composio_execute_action({ tool_slug: "LINEAR_CREATE_ISSUE" })` or `"GITHUB_CREATE_AN_ISSUE"` with the hypothesis, pass/fail threshold, and test steps.

### C. Team & Stakeholder Notification (Slack, Discord, Microsoft Teams)
1. **Milestone Alerts:** When a Decision Memo is generated (Go / Stop / Pivot), push an executive summary to the team channel.
2. **Execute:** Call `composio_execute_action({ tool_slug: "SLACK_POST_A_MESSAGE_TO_A_CHANNEL" })` with the verdict, confidence score, and key evidence.

### D. CRM & Lead Sync (HubSpot, Salesforce, Pipedrive, Airtable)
1. **Persist Real Customer Signals:** When Rung 4+ or Rung 5 commitments (contacts shared, LOIs, pilot agreements) are captured, sync the prospects directly to CRM.
2. **Execute:** Call `composio_execute_action({ tool_slug: "HUBSPOT_CREATE_CONTACT" })`.

---

## 4. Operating Rules & Guardrails
1. **Authentication First:** Never invoke a tool without an active connection. If `has_active_connection` is false, call `composio_manage_connection` and show the `redirect_url` as a clickable markdown link.
2. **Preserve Validation Integrity:** Composio tools must never be used to bypass consent gates or spam unconsenting users. All outreach follows the platform's anti-spam and PDPL compliance standards.
3. **Deterministic Feedback:** All tool executions return structured table or code cards rendered directly in the chat interface.
