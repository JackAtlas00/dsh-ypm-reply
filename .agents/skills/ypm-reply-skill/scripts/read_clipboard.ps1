<#
哈克回函 · 读剪贴板（read_clipboard.ps1）

用法（Windows PowerShell 5.1，必须带 -STA）：
  powershell.exe -NoProfile -STA -File read_clipboard.ps1 -Kind text
  powershell.exe -NoProfile -STA -File read_clipboard.ps1 -Kind image -Out <临时 png 路径>

- text：把剪贴板里的文字原样写到 stdout（UTF-8，不额外加换行）；空剪贴板 →「剪贴板没有文字」，退出码 1。
- image：把剪贴板里的图片存成 PNG，stdout 输出「已保存图片：<绝对路径>」；没有图片 →「剪贴板里没有图片」，退出码 1。
- image 的 -Out 按当前 PowerShell 位置解析为绝对路径；必须以 .png 结尾（本脚本只存 PNG，避免截图以别的后缀落盘绕过 .gitignore）；不会覆盖已存在的文件（已存在 →「目标文件已存在，请换一个临时路径再试。」）。
- 失败只用一句普通话说明，不抛异常栈。
- 只有以 powershell.exe -File 直接启动且 stdout 被重定向时才按 UTF-8 字节写出；PowerShell 会话内用赋值/管道/Out-File 捕获时始终走成功流（Write-Output）。
#>
[CmdletBinding()]
param(
    [string]$Kind = 'text',
    [string]$Out
)

$ErrorActionPreference = 'Stop'

$utf8 = New-Object System.Text.UTF8Encoding($false)
# [Console]::IsOutputRedirected 是进程级状态：会话内管道也会为真，不能据此绕过成功流。
# 只有 -File 直接启动时 $MyInvocation.Line 为空。PowerShell 5.1 在这一场景下会把
# InvocationName 规范成完整路径；这里仍显式解析一次，避免调用宿主只保留相对路径。
$invocationPath = $MyInvocation.InvocationName
if (
    -not [string]::IsNullOrEmpty($invocationPath) -and
    (Test-Path -LiteralPath $invocationPath -PathType Leaf)
) {
    $invocationPath = (Get-Item -LiteralPath $invocationPath).FullName
}
$directFileStdout = [Console]::IsOutputRedirected `
    -and [string]::IsNullOrEmpty($MyInvocation.Line) `
    -and $invocationPath -eq $PSCommandPath
function Write-Utf8Raw([string]$Text) {
    # 只有进程内的直接 -File 调用才写原始 stdout；其他时候一律写成功流。
    # 直写失败统一用一句普通话写 stderr，避免抛异常栈。
    if ($directFileStdout) {
        try {
            $bytes = $utf8.GetBytes($Text)
            $stdout = [Console]::OpenStandardOutput()
            try {
                $stdout.Write($bytes, 0, $bytes.Length)
                $stdout.Flush()
            }
            finally {
                $stdout.Dispose()
            }
        }
        catch {
            try {
                [Console]::Error.WriteLine('剪贴板内容输出失败，请手工粘贴。')
            }
            catch {
                # 连错误流都写不了时只能以退出码表明失败。
            }
            exit 1
        }
        return
    }
    Write-Output -NoEnumerate $Text
}
function Write-Utf8Line([string]$Text) {
    # 只有直接 -File 的原始 stdout 要自己补换行；成功流保持原文。
    if ($directFileStdout) {
        Write-Utf8Raw ($Text + "`n")
    }
    else {
        Write-Output -NoEnumerate $Text
    }
}

if ($Kind -ne 'text' -and $Kind -ne 'image') {
    Write-Utf8Line '用法：-Kind text 或 -Kind image（image 还需 -Out <png 路径>）。'
    exit 1
}

$apartment = [System.Threading.Thread]::CurrentThread.GetApartmentState()
if ($apartment -ne [System.Threading.ApartmentState]::STA) {
    $hint = '读剪贴板要在 STA 线程运行：请用 powershell.exe -NoProfile -STA -File 本脚本 -Kind ' + $Kind
    if ($Kind -eq 'image') { $hint += ' -Out <png 路径>' } # image 缺 -Out 照样过不了，提示里补全（OCR 第 30 轮复审）
    Write-Utf8Line ($hint + '。')
    exit 1
}

if ($Kind -eq 'text') {
    $text = $null
    try {
        $text = Get-Clipboard -Raw
    }
    catch {
        Write-Utf8Line '这台机器读不了剪贴板，请手工粘贴。'
        exit 1
    }

    if ([string]::IsNullOrEmpty($text) -or $text.Trim().Length -eq 0) {
        Write-Utf8Line '剪贴板没有文字'
        exit 1
    }

    Write-Utf8Raw $text
    exit 0
}

# ---- image ----
if ([string]::IsNullOrWhiteSpace($Out)) {
    Write-Utf8Line '请用 -Out 指定图片要保存的路径。'
    exit 1
}
if ($Out -notmatch '\.png$') {
    Write-Utf8Line '图片请保存为 .png：用 -Out 指定以 .png 结尾的临时路径。'
    exit 1
}

try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
}
catch {
    Write-Utf8Line '这台机器读不了剪贴板图片（WinForms 不可用），请手工粘贴。'
    exit 1
}

$image = $null
try {
    $image = [System.Windows.Forms.Clipboard]::GetImage()
}
catch {
    Write-Utf8Line '这台机器读不了剪贴板图片，请手工粘贴。'
    exit 1
}

if ($null -eq $image) {
    Write-Utf8Line '剪贴板里没有图片'
    exit 1
}

$outPath = $null
try {
    $outPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Out)
}
catch {
    if ($null -ne $image) { $image.Dispose() }
    Write-Utf8Line '图片保存失败，请换一个可写入的临时路径再试。'
    exit 1
}

# 已存在 → CreateNew 抛错；不再先 Test-Path 再 Save（OCR 第 30 轮复审：消除 TOCTOU，避免 Save 覆盖他进程刚建的文件）。
try {
    $dir = Split-Path -Parent $outPath
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
        # PowerShell 5.1 的 New-Item -Path 认通配符，目录名含 [ ] 时会建错；改用字面量 .NET API（已存在时不报错）（OCR 第 32 轮复审）。
        [System.IO.Directory]::CreateDirectory($dir) | Out-Null
    }
}
catch {
    if ($null -ne $image) { $image.Dispose() }
    Write-Utf8Line '图片保存失败，请换一个可写入的临时路径再试。'
    exit 1
}

$owned = $false
try {
    $fs = [System.IO.File]::Open($outPath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
    $owned = $true
    try {
        $image.Save($fs, [System.Drawing.Imaging.ImageFormat]::Png)
    }
    finally {
        $fs.Dispose()
    }
}
catch {
    if ($owned) {
        try {
            if (Test-Path -LiteralPath $outPath) {
                Remove-Item -LiteralPath $outPath -Force -ErrorAction SilentlyContinue
            }
        }
        catch {
            # 清理失败不影响给用户的那句提示。
        }
        Write-Utf8Line '图片保存失败，请换一个可写入的临时路径再试。'
    }
    else {
        $targetExists = $false
        try {
            $targetExists = Test-Path -LiteralPath $outPath
        }
        catch {
            $targetExists = $false
        }
        if ($targetExists) {
            Write-Utf8Line '目标文件已存在，请换一个临时路径再试。'
        }
        else {
            Write-Utf8Line '图片保存失败，请换一个可写入的临时路径再试。'
        }
    }
    exit 1
}
finally {
    if ($null -ne $image) {
        $image.Dispose()
    }
}

# 保存成功后才输出提示：提示写失败不能反过来把已落盘的图片当失败删掉（OCR 第 31 轮复审）。
Write-Utf8Line ('已保存图片：' + $outPath)
exit 0
