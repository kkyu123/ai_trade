[CmdletBinding()]
param([switch]$Read)

# Supply one JSON object through stdin, never put a Sites service token in a file or argv.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$inputDoc = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd()) -AsHashtable
$origin = 'https://kkyu-ai-trade.courageousflair7.chatgpt.site'
if ($inputDoc.origin -ne $origin) { throw 'Sites service origin does not match the configured private Site.' }
if ($inputDoc.secret -isnot [string] -or $inputDoc.secret.Length -lt 16 -or $inputDoc.secret -match '[\r\n]') { throw 'Missing or invalid Sites service credential.' }
$headers = @{'OAI-Sites-Authorization' = 'Bearer ' + $inputDoc.secret; Accept = 'application/json'}

function Request-Snapshot([switch]$Update, [byte[]]$Payload) {
    $p = @{UseBasicParsing=$true; Uri=($origin + '/api/healthcare'); Headers=$headers.Clone(); TimeoutSec=20;
        SkipHttpErrorCheck=$true; MaximumRedirection=0; ErrorAction='Stop'}
    if ($Update) {
        $p.Method = 'POST'
        $p.Headers['X-AI-Trade-Job'] = 'healthcare-watch'
        $p.ContentType = 'application/json; charset=utf-8'
        $p.Body = $Payload
    }
    try { $result = Invoke-WebRequest @p }
    catch { throw 'Sites service request failed or redirected. Recheck the existing private Site service access.' }
    if ($result.StatusCode -ne 200 -or ($result.Headers['Content-Type'] -join '') -notlike '*application/json*') {
        throw "Sites service returned HTTP $($result.StatusCode). No blind retry."
    }
    return ConvertFrom-Json -InputObject ([string]$result.Content) -AsHashtable
}

if ($Read) {
    Request-Snapshot | ConvertTo-Json -Depth 20 -Compress
    exit 0
}
if ($inputDoc.events -isnot [array] -or $inputDoc.events.Count -gt 12) { throw 'Provide an events array of up to 12 official announcements.' }
if ($inputDoc.quotes -isnot [array] -or $inputDoc.quotes.Count -gt 10) { throw 'Provide the collected quotes array (empty only if the local source failed).'}
$payload = @{events=$inputDoc.events; quotes=$inputDoc.quotes}
$bytes = [System.Text.Encoding]::UTF8.GetBytes(($payload | ConvertTo-Json -Depth 20 -Compress))
$write = Request-Snapshot -Update -Payload $bytes
$fresh = Request-Snapshot
if ($fresh.origin -ne 'online' -or $fresh.checkedAt -ne $write.checkedAt) {
    throw 'Snapshot write was not confirmed. Read the latest state before retrying.'
}
@{checkedAt=$fresh.checkedAt; origin=$fresh.origin; prices=$fresh.quotes.Count; missing=$fresh.missing;
    quoteCount=$write.quoteCount; storedEvents=$fresh.events.Count; newEvents=$write.newEvents;
    materialEvents=$write.materialEvents; moves=$write.moves} | ConvertTo-Json -Depth 20 -Compress
