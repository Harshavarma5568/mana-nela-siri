param(
  [Parameter(Mandatory)][string]$Csv,
  [Parameter(Mandatory)][string]$Version
)
$ErrorActionPreference = 'Stop'
$root = 'C:\Projects\mana-nela-siri-integration'
if ($PSScriptRoot -ne "$root\scripts" -or (Get-Location).Path -ne $root -or (git branch --show-current) -ne 'integration/mns-full-stack') { throw 'Wrong checkout' }
if (!$Version.Trim()) { throw 'Missing release date or version' }
$source = 'https://data.gov.in/catalog/all-india-pincode-directory-through-webservice'
$hash = (Get-FileHash -LiteralPath $Csv -Algorithm SHA256).Hash.ToLowerInvariant()
$folder = "$root\_backups\postal-$hash"
New-Item -ItemType Directory -Path $folder -Force | Out-Null
$file = "$folder\offices.json"
$states = @{}
$records = @(Import-Csv -LiteralPath $Csv -Encoding UTF8 | ForEach-Object {
  $fields = @{}
  foreach ($column in $_.PSObject.Properties) {
    $fields[($column.Name -replace '[ _-]','')] = $column.Value.Trim()
  }
  if ($fields.pincode -cnotmatch '^[1-9][0-9]{5}$') { throw 'Invalid PIN in release' }
  foreach ($key in 'officename','district','statename') {
    if (!$fields[$key] -or $fields[$key].Length -gt 160) { throw "Invalid $key in release" }
  }
  $states[$fields.statename] = 1
  [ordered]@{pincode=$fields.pincode;officename=$fields.officename;district=$fields.district;statename=$fields.statename}
})
if (!$records.Count -or (Get-FileHash -LiteralPath $Csv).Hash -ne $hash) { throw 'Empty or changed release' }
$utf8 = [Text.UTF8Encoding]::new($false)
$json = ConvertTo-Json -InputObject $records -Compress
$bytes = $utf8.GetBytes($json)
$checksum = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes)).Replace('-','').ToLowerInvariant()
if (!(Test-Path $file)) { [IO.File]::WriteAllBytes($file,$bytes) }
if ((Get-FileHash $file).Hash -ne $checksum) { throw 'Existing snapshot differs' }
$manifest = "$folder\manifest.json"
if (!(Test-Path $manifest)) {
  $meta = @{source=$source;version=$Version;imported=[DateTime]::UtcNow.ToString('o');csvSha256=$hash;sha256=$checksum;rows=$records.Count;regions=@($states.Keys | Sort-Object)}
  [IO.File]::WriteAllText($manifest,($meta | ConvertTo-Json),$utf8)
}
Write-Output "Review $manifest and verify all states and territories before activation."
Write-Output "POSTAL_DIRECTORY_FILE=$file"
Write-Output "POSTAL_DIRECTORY_SHA256=$checksum"
