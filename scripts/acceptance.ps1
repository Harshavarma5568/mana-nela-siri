[CmdletBinding(DefaultParameterSetName='Check')]
param(
  [Parameter(ParameterSetName='Images',Mandatory=$true)][string]$SesameImages,
  [Parameter(ParameterSetName='Sesame')][switch]$RepairSesame,
  [Parameter(ParameterSetName='Final')][switch]$FinalAcceptance,
  [Parameter(ParameterSetName='Start')][switch]$StartMissing,
  [Parameter(ParameterSetName='Plan')][switch]$CataloguePlan,
  [Parameter(ParameterSetName='Acceptance')][switch]$Accept
)
$ErrorActionPreference = 'Stop'
$root = 'C:\Projects\mana-nela-siri-integration'
if ((Get-Location).Path -ne $root -or $PSScriptRoot -ne "$root\scripts" -or (git branch --show-current) -ne 'integration/mns-full-stack') {
  throw 'Expected integration checkout and branch.'
}
git check-ignore -q -- backend/.env.integration.local
if ($LASTEXITCODE -or !(Test-Path backend/.env.integration.local -PathType Leaf)) {
  throw 'Missing or unprotected integration configuration.'
}
$entry = "$root\scripts\integration.mjs"
$build = "$root\backend\dist\managed"
function Get-ListenerOwner([int]$Port) {
  $rows = @(Get-NetTCPConnection -State Listen | Where-Object LocalPort -eq $Port)
  if (!$rows.Count) { return $null }
  if ($rows.Count -ne 1 -or $rows[0].LocalAddress -ne '127.0.0.1') { throw "Unexpected binding on $Port" }
  $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($rows[0].OwningProcess)"
  if (!$owner) { throw "Unknown listener on $Port" }
  return $owner
}
function Test-ManagedService($Process, $Role) {
  $pattern = '^\s*(?:"[^"]*node\.exe"|[^\s"]*node(?:\.exe)?)\s+"?' + [regex]::Escape($entry) + '"?\s+' + $Role + '\s*$'
  return ($Process.Name -eq 'node.exe' -and $Process.CommandLine -match $pattern)
}
function Get-InventoryWorkers {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
    $_.CommandLine -match 'inventory-worker[\\/]index\.(?:js|ts)\b|integration\.mjs"?\s+worker\b'
  }
}
function Start-MissingService($Role) {
  if (!$StartMissing) { throw "$Role missing. Use -StartMissing." }
  $process = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList @($entry,$Role) -WorkingDirectory $root -WindowStyle Hidden -PassThru
  return $process.Id
}
function Test-FreshBuild {
  foreach ($source in Get-ChildItem backend/src -Recurse -File -Filter *.ts) {
    if ($source.Name -like '*.d.ts') { continue }
    $relative = $source.FullName.Substring("$root\backend\src\".Length)
    $target = Join-Path $build ([IO.Path]::ChangeExtension($relative,'js'))
    if (!(Test-Path -LiteralPath $target) -or (Get-Item -LiteralPath $target).LastWriteTimeUtc -lt $source.LastWriteTimeUtc) { return $false }
  }
  return ((Get-Item "$build\server.js").LastWriteTimeUtc -ge (Get-Item backend/tsconfig.json).LastWriteTimeUtc)
}
function Test-Ready($ApiId,$FrontId,$WorkerId) {
  $back = Get-ListenerOwner 4005
  $web = Get-ListenerOwner 5175
  $workers = @(Get-InventoryWorkers)
  if (!$back -or !$web -or $workers.Count -ne 1) { return $false }
  if ($back.ProcessId -ne $ApiId -or $web.ProcessId -ne $FrontId -or $workers[0].ProcessId -ne $WorkerId -or
      !(Test-ManagedService $back api) -or !(Test-ManagedService $web vite) -or !(Test-ManagedService $workers[0] worker)) {
    throw 'Unexpected process ownership during startup.'
  }
  $heartbeat = "$build\inventory-worker\worker.ready"
  if (!(Test-Path $heartbeat) -or (Get-Item $heartbeat).LastWriteTimeUtc -lt [DateTime]::UtcNow.AddSeconds(-20) -or
      (Get-Item $heartbeat).LastWriteTime -lt $workers[0].CreationDate -or (Get-Content $heartbeat -Raw) -ne "$WorkerId") { return $false }
  try {
    $live = Invoke-RestMethod http://127.0.0.1:4005/api/health/live -TimeoutSec 3 -MaximumRedirection 0
    $ready = Invoke-RestMethod http://127.0.0.1:4005/api/health/ready -TimeoutSec 3 -MaximumRedirection 0
    $storefront = Invoke-WebRequest http://127.0.0.1:5175/mana-nela-siri/ -UseBasicParsing -TimeoutSec 3 -MaximumRedirection 0
  } catch { return $false }
  return ($live.service -eq 'MANA NELA SIRI API' -and $live.checkoutContract -eq 'structured-address-v1' -and
          $ready.status -eq 'ready' -and $ready.database -eq 'connected' -and $storefront.StatusCode -eq 200 -and $storefront.Content.Contains('id="root"'))
}
$db = Get-ListenerOwner 5435
if (!$db -or $db.Name -notin @('postgres.exe','com.docker.backend.exe')) { throw 'Expected isolated PostgreSQL or Docker port forwarding on 5435.' }
$databasePort = 5435
$container = 'native'
if ($db.Name -eq 'com.docker.backend.exe') {
  $mapping = @(docker.exe ps --format '{{.ID}} {{.Ports}}' | Where-Object { $_ -match '127\.0\.0\.1:5435->5432/tcp' })
  if ($LASTEXITCODE -or $mapping.Count -ne 1) { throw 'Unable to verify Docker PostgreSQL port mapping.' }
  $container = ($mapping[0] -split " ")[0]
  $databasePort = 5432
}
if ($RepairSesame -or $SesameImages) {
  $mode = 'sesame'
  if ($SesameImages) {
    $mode = 'sesame-images'
    $SesameImages = (Resolve-Path -LiteralPath $SesameImages -ErrorAction Stop).Path
    foreach ($stem in 'mana-nela-siri-SesameOil','mana-nela-siri-WhiteSesameOil') {
      $files = @(Get-ChildItem -LiteralPath $SesameImages -File | Where-Object { $_.BaseName -ceq $stem -and $_.Extension -in '.png','.jpg','.jpeg','.webp' })
      if ($files.Count -ne 1) { throw "Expected exactly one image for $stem" }
      Write-Output $files[0].FullName
    }
  }
  if (!(Test-ManagedService (Get-ListenerOwner 4005) api) -or !(Test-ManagedService (Get-ListenerOwner 5175) vite)) { throw 'Expected dedicated integration API and Vite.' }
  $credential = Get-Credential -Message 'Dedicated integration owner for the sesame catalogue. Use email as username.'
  if (!$credential) { throw 'Cancelled.' }
  $previousEncoding = $OutputEncoding
  try {
    $OutputEncoding = [Text.UTF8Encoding]::new($false)
    @{email=$credential.UserName;password=$credential.GetNetworkCredential().Password} | ConvertTo-Json -Compress | node $entry $mode $databasePort $SesameImages
    if ($LASTEXITCODE) { throw 'Sesame repair or verification incomplete. Check the last reported step.' }
  } finally {
    $OutputEncoding = $previousEncoding
    $credential.Password.Dispose()
    $credential = $null
  }
  return
}
if ($CataloguePlan) {
  node $entry catalogue-plan $databasePort
  if ($LASTEXITCODE) { throw 'Catalogue migration preflight failed.' }
  return
}
$mutex = [Threading.Mutex]::new($false,'Local\MNS-Integration-4005')
if (!$mutex.WaitOne(0)) { throw 'Another managed launch is in progress.' }
try {
  if ($FinalAcceptance) {
    node $entry catalogue-plan $databasePort
    if ($LASTEXITCODE) { throw 'Unexpected migration history or database target.' }
    git check-ignore -q -- _backups/database-test/mns_integration.dump
    if ($LASTEXITCODE) { throw 'Backup directory must be ignored.' }
    $targets = @{api=(Get-ListenerOwner 4005);vite=(Get-ListenerOwner 5175)}
    $workers = @(Get-InventoryWorkers)
    if ($workers.Count -gt 1) { throw 'Ambiguous inventory worker ownership.' }
    if ($workers.Count) { $targets.worker = $workers[0] }
    foreach ($role in $targets.Keys) {
      if ($targets[$role] -and !(Test-ManagedService $targets[$role] $role)) { throw "Unmanaged $role. Nothing stopped." }
    }
    if ((Read-Host 'Type FINAL to stop only managed integration components, back up, migrate and restart') -cne 'FINAL') { throw 'Cancelled' }
    foreach ($role in 'vite','worker','api') {
      $target = $targets[$role]
      if (!$target) { continue }
      $handle = Get-Process -Id $target.ProcessId
      $null = $handle.Handle
      $current = Get-CimInstance Win32_Process -Filter "ProcessId=$($target.ProcessId)"
      if (!$current -or $current.CreationDate -ne $target.CreationDate -or !(Test-ManagedService $current $role)) { throw 'Process ownership changed.' }
      Stop-Process -InputObject $handle -ErrorAction Stop
      if (!$handle.WaitForExit(10000)) { throw "Could not stop $role" }
    }
    node $entry maintain $databasePort $container --authorized-final-acceptance
    if ($LASTEXITCODE) { throw 'Backup, migration or data preservation check failed. Inspect before restarting.' }
    Push-Location backend
    try {
      node node_modules/prisma/build/index.js generate
      if ($LASTEXITCODE) { throw 'Prisma generation failed.' }
    } finally { Pop-Location }
    $StartMissing = $true
    $Accept = $true
  }
  node $entry check $databasePort
  if ($LASTEXITCODE) { throw 'Integration preflight failed.' }
  do {
    $api = Get-ListenerOwner 4005
    $front = Get-ListenerOwner 5175
    $workers = @(Get-InventoryWorkers)
    $latest = (Get-Item backend/.env,backend/.env.integration.local,scripts/integration.mjs | Sort-Object LastWriteTime -Descending | Select-Object -First 1).LastWriteTime
    $fresh = Test-FreshBuild
    $blocked = @()
    foreach ($candidate in @($api,$front) + $workers) {
      if (!$candidate) { continue }
      $role = if ($candidate.ProcessId -eq $api.ProcessId) {'api'} elseif ($candidate.ProcessId -eq $front.ProcessId) {'vite'} else {'worker'}
      if (!(Test-ManagedService $candidate $role) -or $candidate.CreationDate -lt $latest -or
          ($role -eq 'worker' -and $workers.Count -ne 1) -or
          ($role -ne 'vite' -and (!$fresh -or $candidate.CreationDate -lt (Get-Item "$build\server.js").LastWriteTime))) {
        $blocked += "$role PID $($candidate.ProcessId)"
      }
    }
    if ($blocked.Count) {
      Write-Warning "Unmanaged, duplicate or stale candidates: $($blocked -join ', ')"
      if (!$StartMissing) { throw 'Manual handoff required.' }
      $reply = Read-Host 'Verify each PID in its original integration console. Use Ctrl+C there only for confirmed integration services. Leave PostgreSQL and unrelated processes alone. Type RECHECK when ready or press Enter to cancel'
      if ($reply -ne 'RECHECK') { throw 'Handoff cancelled.' }
    }
  } while ($blocked.Count)
  if (!$fresh) {
    if (!$StartMissing) { throw 'Managed build missing or stale.' }
    npm.cmd --prefix backend run build -- --outDir dist/managed
    if ($LASTEXITCODE -or !(Test-FreshBuild)) { throw 'Managed build verification failed.' }
  }
  node $entry verify
  if ($LASTEXITCODE) { throw 'Compiled contract or Vite protection check failed.' }
  $apiId = if ($api) { $api.ProcessId } else { Start-MissingService api }
  $frontId = if ($front) { $front.ProcessId } else { Start-MissingService vite }
  $workerId = if ($workers.Count) { $workers[0].ProcessId } else { Start-MissingService worker }
  $deadline = [DateTime]::UtcNow.AddSeconds(45)
  while (!(Test-Ready $apiId $frontId $workerId)) {
    if ([DateTime]::UtcNow -gt $deadline) { throw 'Readiness timeout. Check API, frontend and inventory worker.' }
    Start-Sleep -Seconds 1
  }
  Write-Output "Ready: structured-address-v1 API $apiId, Vite $frontId, inventory worker $workerId."
} finally {
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
if (!$Accept) { return }
node docs/phase5-acceptance.mjs
if ($LASTEXITCODE) { throw 'HTTP checks failed.' }
if (!(Test-Path node_modules/.mns-browser/node_modules/playwright-core/package.json)) {
  npm.cmd install --prefix node_modules/.mns-browser --no-save --package-lock=false --ignore-scripts --no-audit --no-fund playwright-core@1.56.1
  if ($LASTEXITCODE) { throw 'Playwright Core installation failed.' }
}
$sku = Read-Host 'Dedicated published integration fixture SKU (at least two units)'
if (!$sku.Trim()) { throw 'Fixture SKU required.' }
$paidOrder = Read-Host 'Existing paid integration order number for read-only fulfilment verification'
if ($paidOrder -notmatch '^[A-Za-z0-9_-]{1,128}$') { throw 'Existing paid fixture required.' }
$credential = Get-Credential -Message 'Dedicated integration owner only. Enter the email as username and use the masked password field.'
if (!$credential) { throw 'Acceptance cancelled.' }
$previousEncoding = $OutputEncoding
try {
  $OutputEncoding = [Text.UTF8Encoding]::new($false)
  @{email=$credential.UserName;password=$credential.GetNetworkCredential().Password;sku=$sku.Trim();paidOrder=$paidOrder} | ConvertTo-Json -Compress | node $entry browser $databasePort
  if ($LASTEXITCODE) { throw 'Browser acceptance incomplete.' }
} finally {
  $OutputEncoding = $previousEncoding
  $credential.Password.Dispose()
  $credential = $null
}
