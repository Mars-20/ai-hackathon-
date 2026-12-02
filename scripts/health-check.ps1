$wc = [System.Net.WebClient]::new()
$live  = $wc.DownloadString("https://or-engine-production.up.railway.app/health/live")
$ready = $wc.DownloadString("https://or-engine-production.up.railway.app/health/ready")
Write-Host "Railway OR-Engine:"
Write-Host "  /health/live  = $live"
Write-Host "  /health/ready = $ready"
