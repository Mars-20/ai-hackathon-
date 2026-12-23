$ErrorActionPreference = "Stop"
$team = "marslinomongy2020-3040s-projects"
Write-Host "Read-only Vercel environment inventory (values are not retrieved)."
& vercel env ls --scope $team
if ($LASTEXITCODE -ne 0) { throw "Vercel environment listing failed." }
