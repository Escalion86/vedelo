param([Parameter(Mandatory)][ValidatePattern('^[a-z0-9-]+$')][string]$Release)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Resolve-Path "$PSScriptRoot/../..")
$paths = @(
  'app','assets','components','fonts','helpers','layouts','models','schemas',
  'server','state','svg','scripts/telephony','docs/DOCX_DOCUMENTS_GUIDE.md',
  'docs/PUBLIC_LEADS_API.md','next.config.js','jsconfig.json','package-lock.json',
  'package.json','postcss.config.js','tailwind.config.js','proxy.js'
)
# Только исходники. Не включаем данные окружения, локальные файлы и рабочие сборки.
$files = git -c core.quotePath=false ls-files --cached --others --exclude-standard -- $paths
if ($LASTEXITCODE) {throw 'Ошибка git ls-files'}
$files = @($files | Where-Object {
  $_ -match '\.(m?js|cjs|jsx|tsx?|css|scss|json|woff2?|ttf|svg|jpg|webp|png|md)$' -and
  $_ -notmatch '(^|/)(\.env|\.next|node_modules|__tests__|fixtures)|\.(test|spec)\.' -and
  (Test-Path -LiteralPath $_ -PathType Leaf)
})
if ($files.Count -lt 200 -or ($files -match '(?:^/|\.\./|\\|^-)')) { throw 'Проверьте состав исходников' }
$dir = Join-Path (Get-Location) 'tmp/vedelo-dev'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$list = Join-Path $dir "$Release.files"
$archive = Join-Path $dir "$Release.tar.gz"
Set-Content -LiteralPath $list -Value $files -Encoding utf8NoBOM
tar -czf $archive -T $list
if ($LASTEXITCODE) {throw 'Не удалось создать архив'}
Write-Output ("Файлов {0}. Размер {1} байт." -f $files.Count,(Get-Item $archive).Length)
Get-FileHash $archive | Select-Object -ExpandProperty Hash
