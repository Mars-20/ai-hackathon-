$ErrorActionPreference = "Stop"
foreach ($name in @("VERCEL_TOKEN", "TELEGRAM_BOT_TOKEN")) {
    if (-not [Environment]::GetEnvironmentVariable($name)) {
        throw "Set $name in the process environment before running this script."
    }
}

$projectId = "prj_a9CxR2RH9DrL3VDVTwXgp4TVpSH3"
$teamId = "team_D3bd9iA0h5dO63vrqKEicwnT"
$headers = @{ Authorization = "Bearer $env:VERCEL_TOKEN" }
$baseUri = "https://api.vercel.com/v9/projects/$projectId/env?teamId=$teamId&limit=1000"
$variables = @(
    @{ key = "TELEGRAM_BOT_TOKEN"; value = $env:TELEGRAM_BOT_TOKEN; type = "sensitive"; visibility = "secret"; target = @("production") },
    @{ key = "TELEGRAM_WEBHOOK_URL"; value = "https://validation-copilot.vercel.app/api/telegram/webhook"; type = "plain"; visibility = "config"; target = @("production") }
)

$existing = Invoke-RestMethod -Method Get -Uri $baseUri -Headers $headers
$existingKeys = @($existing.envs | Select-Object -ExpandProperty key -Unique)
$conflicts = @($variables | Where-Object { $existingKeys -contains $_.key })
if ($conflicts.Count -gt 0) {
    $names = ($conflicts.key -join ", ")
    throw "Existing Vercel variables found ($names). Update them in the Vercel dashboard; this helper will not delete existing values."
}

foreach ($variable in $variables) {
    $body = $variable | ConvertTo-Json -Depth 4 -Compress
    Invoke-RestMethod -Method Post -Uri "https://api.vercel.com/v10/projects/$projectId/env?teamId=$teamId" `
        -Headers $headers -ContentType "application/json" -Body $body | Out-Null
    Write-Host "$($variable.key) configured for production only."
}
