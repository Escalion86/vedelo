param(
  [Parameter(Mandatory)][ValidatePattern('^[a-z0-9-]+$')][string]$Release,
  [Parameter(Mandatory)][ValidateSet('build', 'activate')][string]$Action
)
$ErrorActionPreference = 'Stop'
if ($Release -cnotmatch '^[a-z0-9-]+$') { throw 'Неверное имя сборки' }
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$options = @('-o','StrictHostKeyChecking=yes','-o','BatchMode=yes','-o','ClearAllForwardings=yes')
$envArgs = "RELEASE=$Release"
if ($Action -eq 'build') {
  & "$PSScriptRoot/package.ps1" -Release $Release
  $archive = "$PSScriptRoot/../../tmp/vedelo-dev/$Release.tar.gz"
  $hash = (Get-FileHash -LiteralPath $archive).Hash.ToLowerInvariant()
  $target = "vedelo-dev-$Release-$($hash.Substring(0,12)).tar.gz"
  scp @options $archive "regru-mongo:$target"
  if ($LASTEXITCODE) {throw 'Ошибка передачи исходников'}
  $envArgs += " DIGEST=$hash"
}
$script = Get-Content -Encoding utf8 -Raw -LiteralPath "$PSScriptRoot/$Action.sh"
$script.Replace([string][char]13,'') | ssh @options regru-mongo "tr -d '\r' | sudo -n env $envArgs bash -s"
if ($LASTEXITCODE) {throw 'Не удалось запустить операцию на стенде'}
