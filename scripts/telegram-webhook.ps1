param(
    [ValidateSet("set", "info")]
    [string]$Action = "info"
)

$ErrorActionPreference = "Stop"
if (-not $env:TELEGRAM_BOT_TOKEN) {
    throw "Set TELEGRAM_BOT_TOKEN in the process environment before running this script."
}

$baseUri = "https://api.telegram.org/bot$($env:TELEGRAM_BOT_TOKEN)"
try {
    if ($Action -eq "set") {
        $result = Invoke-RestMethod -Method Post -Uri "$baseUri/setWebhook" `
            -Body @{ url = "https://validation-copilot.vercel.app/api/telegram/webhook" }
    } else {
        $result = Invoke-RestMethod -Method Get -Uri "$baseUri/getWebhookInfo"
    }
} catch {
    # Telegram embeds the bot token in the request path. Suppress the original
    # exception because HTTP client errors may echo the full request URI.
    throw "Telegram API request failed; details are suppressed to avoid exposing the bot-token URL."
}

if (-not $result.ok) {
    throw "Telegram API rejected the webhook request."
}
$result.result | ConvertTo-Json -Depth 6
