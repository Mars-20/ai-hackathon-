# Telegram Bot Integration

## Setup

Configure these Vercel environment variables:

- TELEGRAM_BOT_TOKEN
- TELEGRAM_WEBHOOK_URL
- TELEGRAM_WEBHOOK_SECRET (optional override; a derived secret is used otherwise)
- ASSISTANT_OPEN_CHAT=true to enable natural-language assistant routing

Apply database migrations from the repository root with `run-migrations.cmd`.
It shows the remote migration history and requires confirmation before applying.

Register the Telegram webhook explicitly when the URL or secret changes. Do not
call `setWebhook` from server startup or request handlers: serverless instances
can start independently and repeatedly, which triggers Telegram rate limits.

## Account linking

Users sign in to the platform and open /{locale}/settings/telegram. The settings
page creates a one-use Telegram deep link that expires after ten minutes. The
database stores only the SHA-256 token hash. A Telegram account can be linked
only by redeeming that token in a private chat with /start.

## Commands

- /workspace — choose an authorized workspace
- /company — choose a company in the selected workspace
- /update <field> <value> — update the selected company's profile
- /newchat — start a new assistant conversation
- /trace, /last, /history, /stats, /cost — inspect recent execution traces
- /unlink — unlink the Telegram account
- /help — show the command list

Ordinary text is routed to the existing platform assistant. It uses the same
assistant rollout gate, entitlement checks, quotas, tool catalog, and
confirmation gateway as the web interface. Inline buttons select workspace
and company context or confirm proposed actions.

## Security and storage

- Bot operations are private-chat-only.
- Workspace membership and company scope are revalidated before operations.
- Profile changes require workspace owner/admin privileges or company ownership.
- Webhook requests always require Telegram's secret header; a per-bot secret is derived when no override is configured.
- Link tokens are hashed, expire, and are atomically consumed.
- Assistant messages use the existing assistant conversation tables.
- Trace storage remains in-memory per process and expires after 24 hours.
