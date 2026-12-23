$ErrorActionPreference = "Stop"
if (-not $env:GITHUB_TOKEN) {
    throw "Set GITHUB_TOKEN in the process environment before running this script."
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$headBranch = (& git -C $repoRoot branch --show-current).Trim()
if (-not $headBranch) {
    throw "The checkout is detached; switch to the branch intended for the pull request."
}

$body = @{
    title = "feat(F-036): Complete Telegram bot integration with 11 commands"
    body = @"
## F-036 Telegram Bot Integration

### Implementation
- Bilingual commands, trace storage, account linking, migration, and documentation.
- Deployment details are documented in DEPLOYMENT-SCRIPTS-README.md.
"@
    head = "Mars-20:$headBranch"
    base = "main"
} | ConvertTo-Json -Depth 4

$headers = @{ Authorization = "Bearer $env:GITHUB_TOKEN"; Accept = "application/vnd.github+json" }
$uri = "https://api.github.com/repos/Mars-20/ai-hackathon-/pulls"
try {
    $response = Invoke-RestMethod -Method Post -Uri $uri -Headers $headers `
        -ContentType "application/json" -Body $body
    Write-Host "Created pull request #$($response.number): $($response.html_url)"
} catch {
    if ([int]$_.Exception.Response.StatusCode -ne 422) { throw }
    $head = [uri]::EscapeDataString("Mars-20:$headBranch")
    $existing = Invoke-RestMethod -Method Get `
        -Uri "$uri`?head=$head&base=main&state=open" -Headers $headers
    if (-not $existing) { throw }
    Write-Host "Pull request already exists: #$($existing[0].number) $($existing[0].html_url)"
}
