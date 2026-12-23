/* ═══════════════════════════════════════════════════════════════════════
   PONT D'IMPRESSION LOCAL WINDOWS TRANSPARENT (PURE POWERSHELL .PS1 v2.0)
   Conçu pour éviter tout faux positif antivirus (Windows Defender, Avast, etc.) :
   - Aucun fichier .bat / .vbs / .exe / .dll généré
   - Aucune exécution masquée (-WindowStyle Hidden) ni contournement (-ExecutionPolicy Bypass)
   - Aucune compilation C# à la volée ni appel natif winspool.drv
   - Aucune modification du registre Windows ni arrêt de processus
   - Utilise uniquement System.Net.Sockets.TcpListener (127.0.0.1:9100) et
     System.Drawing.Printing.PrintDocument (impressions 80mm silencieuses).
   ═══════════════════════════════════════════════════════════════════════ */

export const DEFAULT_LOCAL_BRIDGE_PORT = 9100;
export const DEFAULT_LOCAL_BRIDGE_ORIGIN = `http://127.0.0.1:${DEFAULT_LOCAL_BRIDGE_PORT}`;
export const DEFAULT_LOCAL_BRIDGE_PRINT_URL = `${DEFAULT_LOCAL_BRIDGE_ORIGIN}/print`;

export const LOCAL_BRIDGE_VERSION = '2.0';

const BRIDGE_PS1_SOURCE = `<#
  StockLite - Pont d'impression local Windows (80mm) - Version ${LOCAL_BRIDGE_VERSION}
  Script PowerShell lisible et transparent (ecoute uniquement sur 127.0.0.1:${DEFAULT_LOCAL_BRIDGE_PORT}).
  - Aucun droit administrateur requis
  - Aucune modification du registre Windows
  - Aucun fichier cache ni executable externe
  Lancement : Clic droit sur ce fichier -> "Executer avec PowerShell"
#>

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$Port = ${DEFAULT_LOCAL_BRIDGE_PORT}
$Script:PrintLines = @()
$Script:PrintLineIndex = 0

function Get-InstalledWindowsPrinters {
    $list = New-Object System.Collections.Generic.List[string]
    foreach ($p in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters) {
        if (-not [string]::IsNullOrWhiteSpace($p)) {
            [void]$list.Add([string]$p)
        }
    }
    return $list.ToArray()
}

function Get-DefaultWindowsPrinter {
    try {
        $ps = New-Object System.Drawing.Printing.PrinterSettings
        if ($ps.IsValid) { return [string]$ps.PrinterName }
    } catch {}
    return $null
}

function Resolve-PrinterName([string]$Requested) {
    $printers = Get-InstalledWindowsPrinters
    if ([string]::IsNullOrWhiteSpace($Requested) -or $Requested -eq '__default') {
        $def = Get-DefaultWindowsPrinter
        if (-not [string]::IsNullOrWhiteSpace($def)) { return $def }
        if ($printers.Count -gt 0) { return $printers[0] }
        return $null
    }

    foreach ($p in $printers) {
        if ([string]::Equals($p, $Requested, [System.StringComparison]::Ordinal)) { return $p }
    }
    foreach ($p in $printers) {
        if ([string]::Equals($p, $Requested, [System.StringComparison]::OrdinalIgnoreCase)) { return $p }
    }
    $lower = $Requested.ToLowerInvariant()
    foreach ($p in $printers) {
        $pLower = $p.ToLowerInvariant()
        if ($pLower.Contains($lower) -or $lower.Contains($pLower)) { return $p }
    }
    return $null
}

function Convert-EscPosToText([byte[]]$RawBytes) {
    if ($null -eq $RawBytes -or $RawBytes.Length -eq 0) { return '' }
    $clean = New-Object System.Collections.Generic.List[byte]($RawBytes.Length)
    $i = 0
    $len = $RawBytes.Length

    while ($i -lt $len) {
        $b = $RawBytes[$i]
        if ($b -eq 0x1B) { # ESC
            if ($i + 1 -lt $len) {
                $cmd = $RawBytes[$i + 1]
                if ($cmd -eq 0x40) { $i += 2; continue } # ESC @
                if ($cmd -in @(0x74, 0x61, 0x45, 0x64, 0x4D, 0x2D)) { $i += 3; continue }
                $i += 2
                continue
            }
            $i += 1
            continue
        }
        if ($b -eq 0x1D) { # GS
            if ($i + 1 -lt $len) {
                $cmd = $RawBytes[$i + 1]
                if ($cmd -eq 0x56) { # GS V m [n]
                    if ($i + 2 -lt $len -and ($RawBytes[$i + 2] -eq 65 -or $RawBytes[$i + 2] -eq 66)) {
                        $i += 4
                    } else {
                        $i += 3
                    }
                    continue
                }
                if ($cmd -in @(0x21, 0x42)) { $i += 3; continue }
                $i += 2
                continue
            }
            $i += 1
            continue
        }
        if ($b -eq 0x0A -or $b -eq 0x0D -or $b -ge 0x20) {
            [void]$clean.Add($b)
        }
        $i += 1
    }

    $arr = $clean.ToArray()
    try {
        return [System.Text.Encoding]::GetEncoding(858).GetString($arr)
    } catch {
        return [System.Text.Encoding]::UTF8.GetString($arr)
    }
}

function Send-TicketToPrinter([string]$PrinterName, [string]$Text, [string]$JobName) {
    $normalized = ($Text -replace "\\r\\n", "\`n") -replace "\\r", "\`n"
    $Script:PrintLines = $normalized.Split([char]"\`n")
    $Script:PrintLineIndex = 0

    $doc = New-Object System.Drawing.Printing.PrintDocument
    try {
        $doc.PrinterSettings.PrinterName = $PrinterName
        if ([string]::IsNullOrWhiteSpace($JobName)) {
            $doc.DocumentName = 'StockLite 80mm'
        } else {
            $doc.DocumentName = $JobName
        }
        $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
        $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(8, 8, 8, 12)

        $doc.add_PrintPage({
            param($sender, $e)
            $font = New-Object System.Drawing.Font('Courier New', 8.5, [System.Drawing.FontStyle]::Bold)
            try {
                $y = [float]$e.MarginBounds.Top
                $lineHeight = [float]($font.GetHeight($e.Graphics) + 1.0)
                while ($Script:PrintLineIndex -lt $Script:PrintLines.Length) {
                    if (($y + $lineHeight) -gt $e.MarginBounds.Bottom -and $Script:PrintLineIndex -gt 0) {
                        $e.HasMorePages = $true
                        return
                    }
                    $e.Graphics.DrawString(
                        $Script:PrintLines[$Script:PrintLineIndex],
                        $font,
                        [System.Drawing.Brushes]::Black,
                        [float]$e.MarginBounds.Left,
                        $y
                    )
                    $y += $lineHeight
                    $Script:PrintLineIndex += 1
                }
                $e.HasMorePages = $false
            } finally {
                $font.Dispose()
            }
        })

        $doc.Print()
    } finally {
        $doc.Dispose()
    }
}

function Find-HeaderEnd([byte[]]$Data) {
    $limit = $Data.Length - 4
    for ($i = 0; $i -le $limit; $i++) {
        if ($Data[$i] -eq 13 -and $Data[$i + 1] -eq 10 -and $Data[$i + 2] -eq 13 -and $Data[$i + 3] -eq 10) {
            return $i
        }
    }
    return -1
}

function Write-HttpResponse($Stream, [int]$StatusCode, [string]$Reason, [string]$JsonBody) {
    $bodyBytes = [System.Text.Encoding]::UTF8.GetBytes($JsonBody)
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append("HTTP/1.1 $StatusCode $Reason\`r\`n")
    if ($StatusCode -ne 204) {
        [void]$sb.Append("Content-Type: application/json; charset=utf-8\`r\`n")
        [void]$sb.Append("Content-Length: $($bodyBytes.Length)\`r\`n")
    }
    [void]$sb.Append("Access-Control-Allow-Origin: *\`r\`n")
    [void]$sb.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\`r\`n")
    [void]$sb.Append("Access-Control-Allow-Headers: Content-Type\`r\`n")
    [void]$sb.Append("Access-Control-Allow-Private-Network: true\`r\`n")
    [void]$sb.Append("Connection: close\`r\`n\`r\`n")
    $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($sb.ToString())
    $Stream.Write($headerBytes, 0, $headerBytes.Length)
    if ($StatusCode -ne 204 -and $bodyBytes.Length -gt 0) {
        $Stream.Write($bodyBytes, 0, $bodyBytes.Length)
    }
    $Stream.Flush()
}

function Write-HttpError($Stream, [int]$StatusCode, [string]$Reason, [string]$Message) {
    $payload = @{ ok = $false; error = $Message } | ConvertTo-Json -Compress
    Write-HttpResponse $Stream $StatusCode $Reason $payload
}

function Handle-ClientRequest($Client) {
    try {
        $Client.ReceiveTimeout = 10000
        $Client.SendTimeout = 10000
        $stream = $Client.GetStream()

        $ms = New-Object System.IO.MemoryStream
        $buf = New-Object byte[] 4096
        $headerEnd = -1

        while ($headerEnd -lt 0) {
            $read = $stream.Read($buf, 0, $buf.Length)
            if ($read -le 0) { return }
            $ms.Write($buf, 0, $read)
            $current = $ms.ToArray()
            $headerEnd = Find-HeaderEnd $current
            if ($current.Length -gt 65536 -and $headerEnd -lt 0) { return }
        }

        $allInitial = $ms.ToArray()
        $headerText = [System.Text.Encoding]::ASCII.GetString($allInitial, 0, $headerEnd)
        $headerLines = $headerText.Split([string[]]@("\`r\`n"), [System.StringSplitOptions]::None)
        if ($headerLines.Length -eq 0) { return }

        $reqParts = $headerLines[0].Split(' ')
        if ($reqParts.Length -lt 2) { return }
        $method = $reqParts[0].ToUpperInvariant()
        $rawPath = $reqParts[1]
        $qIdx = $rawPath.IndexOf('?')
        $path = if ($qIdx -ge 0) { $rawPath.Substring(0, $qIdx) } else { $rawPath }

        $contentLength = 0
        for ($i = 1; $i -lt $headerLines.Length; $i++) {
            $colon = $headerLines[$i].IndexOf(':')
            if ($colon -gt 0) {
                $name = $headerLines[$i].Substring(0, $colon).Trim()
                $val = $headerLines[$i].Substring($colon + 1).Trim()
                if ([string]::Equals($name, 'Content-Length', [System.StringComparison]::OrdinalIgnoreCase)) {
                    [void][int]::TryParse($val, [ref]$contentLength)
                }
            }
        }

        $body = ''
        if ($contentLength -gt 0) {
            $bodyStart = $headerEnd + 4
            $alreadyRead = $allInitial.Length - $bodyStart
            $bodyBytes = New-Object byte[] $contentLength
            $copied = [Math]::Min($alreadyRead, $contentLength)
            if ($copied -gt 0) {
                [System.Buffer]::BlockCopy($allInitial, $bodyStart, $bodyBytes, 0, $copied)
            }
            $offset = $copied
            while ($offset -lt $contentLength) {
                $r = $stream.Read($bodyBytes, $offset, $contentLength - $offset)
                if ($r -le 0) { break }
                $offset += $r
            }
            $body = [System.Text.Encoding]::UTF8.GetString($bodyBytes, 0, $offset)
        }

        if ($method -eq 'OPTIONS') {
            Write-HttpResponse $stream 204 'No Content' ''
            return
        }

        if ($method -eq 'GET' -and $path -in @('/', '/health', '/printers')) {
            $payload = @{
                ok = $true
                service = 'stocklite-print-bridge'
                version = '${LOCAL_BRIDGE_VERSION}'
                port = $Port
                defaultPrinter = Get-DefaultWindowsPrinter
                printers = @(Get-InstalledWindowsPrinters)
            } | ConvertTo-Json -Compress -Depth 4
            Write-HttpResponse $stream 200 'OK' $payload
            return
        }

        if ($method -eq 'POST' -and $path -in @('/print', '/')) {
            $data = $null
            try {
                $data = $body | ConvertFrom-Json
            } catch {
                Write-HttpError $stream 400 'Bad Request' 'Requete JSON invalide.'
                return
            }

            $requestedPrinter = if ($data -and $data.printer) { ([string]$data.printer).Trim() } else { '' }
            $escposBase64 = if ($data -and $data.escpos_base64) { [string]$data.escpos_base64 } else { '' }
            $jobName = if ($data -and $data.jobName) { [string]$data.jobName } else { 'StockLite 80mm' }

            $targetPrinter = Resolve-PrinterName $requestedPrinter
            if ([string]::IsNullOrWhiteSpace($targetPrinter)) {
                Write-HttpError $stream 404 'Not Found' ("Imprimante Windows introuvable : '" + $requestedPrinter + "'.")
                return
            }

            if ([string]::IsNullOrWhiteSpace($escposBase64)) {
                Write-HttpError $stream 400 'Bad Request' 'Donnees ESC/POS manquantes.'
                return
            }

            $rawBytes = [System.Convert]::FromBase64String($escposBase64)
            $readableText = Convert-EscPosToText $rawBytes
            Send-TicketToPrinter $targetPrinter $readableText $jobName

            $timeStr = Get-Date -Format 'HH:mm:ss'
            Write-Host "[$timeStr] Imprime -> $targetPrinter | $jobName" -ForegroundColor Green

            $res = @{
                ok = $true
                printer = $targetPrinter
                method = 'gdi'
            } | ConvertTo-Json -Compress
            Write-HttpResponse $stream 200 'OK' $res
            return
        }

        Write-HttpError $stream 404 'Not Found' ("Endpoint introuvable : " + $path)
    } catch {
        try {
            Write-HttpError ($Client.GetStream()) 500 'Internal Server Error' $_.Exception.Message
        } catch {}
    } finally {
        try { $Client.Close() } catch {}
    }
}

Write-Host "==============================================================" -ForegroundColor Cyan
Write-Host " StockLite - Pont d'impression local Windows (v${LOCAL_BRIDGE_VERSION})" -ForegroundColor Cyan
Write-Host "==============================================================" -ForegroundColor Cyan

$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
try {
    $listener.Start()
} catch {
    Write-Host "[INFO] Le port $Port est deja utilise : le pont est probablement deja lance." -ForegroundColor Yellow
    Start-Sleep -Seconds 3
    exit 0
}

Write-Host "[OK] Actif en local sur http://127.0.0.1:$Port" -ForegroundColor Green
Write-Host "[OK] Imprimantes Windows detectees :" -ForegroundColor Green
foreach ($p in (Get-InstalledWindowsPrinters)) {
    Write-Host "     - $p"
}
Write-Host ""
Write-Host "Reduisez simplement cette fenetre pendant l'utilisation de StockLite." -ForegroundColor Gray
Write-Host "Fermez-la ou appuyez sur Ctrl+C pour arreter le pont." -ForegroundColor Gray
Write-Host ""

try {
    while ($true) {
        $client = $listener.AcceptTcpClient()
        Handle-ClientRequest $client
    }
} finally {
    $listener.Stop()
}
`;

export function buildWindowsPrintBridgePs1(): string {
  return BRIDGE_PS1_SOURCE.replace(/\r?\n/g, '\r\n');
}

/**
 * Triggers a 1-click download of `StockLite-Pont-Impression.ps1`, a clean,
 * fully readable PowerShell script with zero .bat/.vbs dropper behavior.
 */
export function downloadWindowsPrintBridge(): void {
  const content = buildWindowsPrintBridgePs1();
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'StockLite-Pont-Impression.ps1';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
