$ErrorActionPreference = "Stop"
Write-Error "$($MyInvocation.MyCommand.Name) is retired because it could expose credentials or change live services. No external action was run. See DEPLOYMENT-SCRIPTS-README.md."
exit 2
