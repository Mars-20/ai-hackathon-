$ErrorActionPreference = "Stop"
Write-Host "Add EXA_API_KEY to the linked Vercel project as a production-only Secret."
Write-Host "The CLI will prompt for the value; this helper does not delete existing variables, write local .env files, or redeploy."
& vercel env add EXA_API_KEY --environment production --type secret
if ($LASTEXITCODE -ne 0) { throw "EXA_API_KEY was not added. Check the Vercel CLI response." }
