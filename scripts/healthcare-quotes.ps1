[CmdletBinding()]
param([switch]$Seed)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$symbols = & node --input-type=module -e "import{HEALTH_UNIVERSE}from'./dist/healthcare-core.js';for(const {symbol} of HEALTH_UNIVERSE)console.log(symbol)"
if ($LASTEXITCODE -ne 0 -or -not $symbols) { throw 'Watchlist is unavailable. Run from the project root.' }
$items = $symbols | ForEach-Object -ThrottleLimit 4 -Parallel {
    $ProgressPreference = 'SilentlyContinue'
    $ticker = $_
    foreach ($provider in @('query1.finance.yahoo.com','query2.finance.yahoo.com')) {
        try {
            $uri = "https://$provider/v8/finance/chart/${ticker}?interval=1d&range=3mo&includePrePost=false"
            $resp = Invoke-WebRequest -UseBasicParsing -Uri $uri -TimeoutSec 8 -MaximumRedirection 0 -UserAgent 'Mozilla/5.0' -Headers @{ Accept = 'application/json' } -ErrorAction Stop
            [pscustomobject]@{ Ticker=$ticker; Data=(ConvertFrom-Json -InputObject ([string]$resp.Content) -AsHashtable) }
            break
        } catch { continue }
    }
}
$data = @{}
foreach ($item in $items) { $data[$item.Ticker] = $item.Data }
[string[]]$nodeArguments = @((Join-Path $PSScriptRoot 'healthcare-quotes.mjs'))
if ($Seed) { $nodeArguments += '--seed' }
$data | ConvertTo-Json -Depth 35 -Compress | & node @nodeArguments
exit $LASTEXITCODE
