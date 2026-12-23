/* ═══════════════════════════════════════════════════════════════════════
   GÉNÉRATEUR DU PONT D'IMPRESSION LOCAL WINDOWS (SANS QZ TRAY / SANS JAVA)
   Produit un fichier unique « StockLite-Pont-Impression.bat » prêt à lancer
   sur Windows 10/11 (PowerShell + .NET intégrés, aucun droit admin requis) :
   - Serveur HTTP local multithread sur http://127.0.0.1:9100
   - En-têtes CORS + Access-Control-Allow-Private-Network (Chrome/Edge HTTPS)
   - GET /printers & GET /health : liste des imprimantes Windows + défaut
   - POST /print : impression directe RAW ESC/POS via winspool.drv + secours GDI
   ═══════════════════════════════════════════════════════════════════════ */

export const DEFAULT_LOCAL_BRIDGE_PORT = 9100;
export const DEFAULT_LOCAL_BRIDGE_ORIGIN = `http://127.0.0.1:${DEFAULT_LOCAL_BRIDGE_PORT}`;
export const DEFAULT_LOCAL_BRIDGE_PRINT_URL = `${DEFAULT_LOCAL_BRIDGE_ORIGIN}/print`;

export const LOCAL_BRIDGE_VERSION = '1.1';

const BRIDGE_PS1_SOURCE = `param([switch]$InstallAndLaunch)

$ErrorActionPreference = 'Continue'
$port = ${DEFAULT_LOCAL_BRIDGE_PORT}
$dir = Join-Path $env:LOCALAPPDATA 'StockLitePrintBridge'
$logPath = Join-Path $dir 'bridge.log'
$dllPath = Join-Path $dir 'StockLiteBridge.dll'
$vbsPath = Join-Path $dir 'start-bridge.vbs'

if (-not (Test-Path -LiteralPath $dir)) {
    try { New-Item -ItemType Directory -Path $dir -Force | Out-Null } catch {}
}

function Write-BridgeLog([string]$msg) {
    $line = '[' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '] ' + $msg
    try {
        Add-Content -LiteralPath $logPath -Value $line -Encoding UTF8 -ErrorAction SilentlyContinue
    } catch {}
    if ($InstallAndLaunch) {
        try { Write-Host $msg } catch {}
    }
}

if ($InstallAndLaunch) {
    try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
    $ErrorActionPreference = 'Stop'

    # Stop any older running instance of StockLitePrintBridge (current user only)
    try {
        $oldProcs = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' OR Name = 'pwsh.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine -like '*StockLitePrintBridge*bridge.ps1*' }
        foreach ($proc in $oldProcs) {
            try { Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
        }
        if ($oldProcs) { Start-Sleep -Milliseconds 600 }
    } catch {}

    # Write silent VBScript launcher (ANSI-safe, expands %LOCALAPPDATA% at runtime)
    $vbsLines = @(
        'Set shell = CreateObject("WScript.Shell")',
        'dir = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\\StockLitePrintBridge"',
        'psScript = dir & "\\bridge.ps1"',
        'shell.Run "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & psScript & """", 0, False'
    )
    [System.IO.File]::WriteAllLines($vbsPath, [string[]]$vbsLines, [System.Text.Encoding]::Default)

    $launchCmd = 'wscript.exe //B //Nologo "' + $vbsPath + '"'

    # 1. Register in Windows HKCU Run (most reliable autostart on Windows 10/11, no admin needed)
    try {
        $runKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
        if (-not (Test-Path -LiteralPath $runKey)) {
            New-Item -Path $runKey -Force | Out-Null
        }
        Set-ItemProperty -Path $runKey -Name 'StockLitePrintBridge' -Value $launchCmd
    } catch {
        Write-BridgeLog ("[WARN] Run key: " + $_.Exception.Message)
    }

    # 2. Copy launcher into Startup folder as secondary autostart
    try {
        $startupDir = [Environment]::GetFolderPath('Startup')
        if ($startupDir -and (Test-Path -LiteralPath $startupDir)) {
            Copy-Item -LiteralPath $vbsPath -Destination (Join-Path $startupDir 'StockLite-Pont-Impression.vbs') -Force
        }
    } catch {
        Write-BridgeLog ("[WARN] Startup folder: " + $_.Exception.Message)
    }

    # 3. Register stocklite-print:// custom protocol so StockLite can wake the bridge on demand
    try {
        $regRoot = 'HKCU:\\Software\\Classes\\stocklite-print'
        $regCmd = 'HKCU:\\Software\\Classes\\stocklite-print\\shell\\open\\command'
        New-Item -Path $regCmd -Force | Out-Null
        Set-ItemProperty -Path $regRoot -Name '(default)' -Value 'URL:StockLite Pont Impression'
        Set-ItemProperty -Path $regRoot -Name 'URL Protocol' -Value ''
        Set-ItemProperty -Path $regCmd -Name '(default)' -Value $launchCmd
    } catch {
        Write-BridgeLog ("[WARN] Protocol key: " + $_.Exception.Message)
    }

    # 4. Write uninstall helper
    try {
        $uninstPath = Join-Path $dir 'Desinstaller-Pont.bat'
        $uninstLines = @(
            '@echo off',
            'del /f /q "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\StockLite-Pont-Impression.vbs" 2>nul',
            'reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" /v StockLitePrintBridge /f >nul 2>&1',
            'reg delete "HKCU\\Software\\Classes\\stocklite-print" /f >nul 2>&1',
            'echo Pont StockLite retire du demarrage automatique.',
            'pause'
        )
        [System.IO.File]::WriteAllLines($uninstPath, [string[]]$uninstLines, [System.Text.Encoding]::ASCII)
    } catch {}
}

$csharp = @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Printing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace StockLiteBridge
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFOW
    {
        [MarshalAs(UnmanagedType.LPWStr)]
        public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)]
        public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)]
        public string pDataType;
    }

    public static class RawSpooler
    {
        [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);

        [DllImport("winspool.drv", EntryPoint = "ClosePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool ClosePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOW di);

        [DllImport("winspool.drv", EntryPoint = "EndDocPrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool EndDocPrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", EntryPoint = "StartPagePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool StartPagePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", EntryPoint = "EndPagePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool EndPagePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", EntryPoint = "WritePrinter", SetLastError = true, ExactSpelling = true, CallingConvention = CallingConvention.StdCall)]
        private static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

        public static bool SendRawBytes(string printerName, byte[] data, string docName, out string error)
        {
            error = null;
            IntPtr hPrinter = IntPtr.Zero;
            IntPtr unmanagedPtr = IntPtr.Zero;
            bool docStarted = false;
            bool pageStarted = false;

            try
            {
                if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero))
                {
                    error = "Impossible d'ouvrir l'imprimante '" + printerName + "' (code Win32 " + Marshal.GetLastWin32Error() + ").";
                    return false;
                }

                DOCINFOW di = new DOCINFOW();
                di.pDocName = string.IsNullOrEmpty(docName) ? "StockLite 80mm" : docName;
                di.pOutputFile = null;
                di.pDataType = "RAW";

                if (!StartDocPrinter(hPrinter, 1, di))
                {
                    error = "StartDocPrinter refuse en mode RAW (code Win32 " + Marshal.GetLastWin32Error() + ").";
                    return false;
                }
                docStarted = true;

                if (!StartPagePrinter(hPrinter))
                {
                    error = "StartPagePrinter refuse (code Win32 " + Marshal.GetLastWin32Error() + ").";
                    return false;
                }
                pageStarted = true;

                unmanagedPtr = Marshal.AllocCoTaskMem(data.Length);
                Marshal.Copy(data, 0, unmanagedPtr, data.Length);
                int written = 0;
                if (!WritePrinter(hPrinter, unmanagedPtr, data.Length, out written) || written <= 0)
                {
                    error = "WritePrinter a echoue (code Win32 " + Marshal.GetLastWin32Error() + ").";
                    return false;
                }
                return true;
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }
            finally
            {
                if (unmanagedPtr != IntPtr.Zero) Marshal.FreeCoTaskMem(unmanagedPtr);
                if (pageStarted) EndPagePrinter(hPrinter);
                if (docStarted) EndDocPrinter(hPrinter);
                if (hPrinter != IntPtr.Zero) ClosePrinter(hPrinter);
            }
        }

        public static string ExtractReadableTextFromEscPos(byte[] raw)
        {
            if (raw == null || raw.Length == 0) return string.Empty;
            List<byte> clean = new List<byte>(raw.Length);
            for (int i = 0; i < raw.Length; i++)
            {
                byte b = raw[i];
                if (b == 0x1B) // ESC
                {
                    if (i + 1 < raw.Length)
                    {
                        byte cmd = raw[i + 1];
                        if (cmd == 0x40) { i += 1; continue; } // ESC @
                        if (cmd == 0x74 || cmd == 0x61 || cmd == 0x45 || cmd == 0x64) { i += 2; continue; }
                        i += 1;
                    }
                    continue;
                }
                if (b == 0x1D) // GS
                {
                    if (i + 1 < raw.Length)
                    {
                        byte cmd = raw[i + 1];
                        if (cmd == 0x56) { i += 3; continue; } // GS V m n
                        if (cmd == 0x21 || cmd == 0x42) { i += 2; continue; }
                        i += 1;
                    }
                    continue;
                }
                if (b == 0x0A || b == 0x0D || b >= 0x20)
                {
                    clean.Add(b);
                }
            }
            try
            {
                return Encoding.GetEncoding(858).GetString(clean.ToArray());
            }
            catch
            {
                return Encoding.UTF8.GetString(clean.ToArray());
            }
        }

        public static void PrintTextGdi80mm(string printerName, string text, string docName)
        {
            string[] lines = (text ?? string.Empty).Replace("\\r\\n", "\\n").Split('\\n');
            int lineIndex = 0;

            using (PrintDocument pd = new PrintDocument())
            {
                pd.PrinterSettings.PrinterName = printerName;
                pd.DocumentName = string.IsNullOrEmpty(docName) ? "StockLite 80mm" : docName;
                pd.PrintController = new StandardPrintController();
                pd.DefaultPageSettings.Margins = new Margins(8, 8, 8, 12);

                pd.PrintPage += delegate(object sender, PrintPageEventArgs e)
                {
                    using (Font font = new Font("Courier New", 8.5f, FontStyle.Bold))
                    {
                        float y = e.MarginBounds.Top;
                        float lineHeight = font.GetHeight(e.Graphics) + 1.0f;
                        while (lineIndex < lines.Length)
                        {
                            if (y + lineHeight > e.MarginBounds.Bottom && lineIndex > 0)
                            {
                                e.HasMorePages = true;
                                return;
                            }
                            e.Graphics.DrawString(lines[lineIndex], font, Brushes.Black, e.MarginBounds.Left, y);
                            y += lineHeight;
                            lineIndex++;
                        }
                        e.HasMorePages = false;
                    }
                };

                pd.Print();
            }
        }
    }

    public class BridgeServer
    {
        private readonly int _port;
        private readonly JavaScriptSerializer _json;

        public BridgeServer(int port)
        {
            _port = port;
            _json = new JavaScriptSerializer();
            _json.MaxJsonLength = 20 * 1024 * 1024;
        }

        private void SafeLog(string msg)
        {
            try
            {
                Console.WriteLine(msg);
            }
            catch { }
        }

        public void Run()
        {
            TcpListener listener = new TcpListener(IPAddress.Loopback, _port);
            listener.Start();
            SafeLog("[OK] Pont d'impression StockLite actif sur http://127.0.0.1:" + _port);
            SafeLog("[OK] Imprimantes Windows detectees :");
            foreach (string p in GetPrinters())
            {
                SafeLog("     - " + p);
            }
            SafeLog("");

            while (true)
            {
                TcpClient client = listener.AcceptTcpClient();
                ThreadPool.QueueUserWorkItem(HandleClient, client);
            }
        }

        private List<string> GetPrinters()
        {
            List<string> list = new List<string>();
            foreach (string p in PrinterSettings.InstalledPrinters)
            {
                if (!string.IsNullOrEmpty(p)) list.Add(p);
            }
            return list;
        }

        private string GetDefaultPrinter()
        {
            try
            {
                PrinterSettings ps = new PrinterSettings();
                return ps.IsValid ? ps.PrinterName : null;
            }
            catch
            {
                return null;
            }
        }

        private string ResolvePrinterName(string requested)
        {
            List<string> printers = GetPrinters();
            if (string.IsNullOrEmpty(requested) || requested == "__default")
            {
                string def = GetDefaultPrinter();
                if (!string.IsNullOrEmpty(def)) return def;
                return printers.Count > 0 ? printers[0] : null;
            }

            foreach (string p in printers)
            {
                if (string.Equals(p, requested, StringComparison.Ordinal)) return p;
            }
            foreach (string p in printers)
            {
                if (string.Equals(p, requested, StringComparison.OrdinalIgnoreCase)) return p;
            }
            string lower = requested.ToLowerInvariant();
            foreach (string p in printers)
            {
                if (p.ToLowerInvariant().Contains(lower) || lower.Contains(p.ToLowerInvariant())) return p;
            }
            return null;
        }

        private void HandleClient(object state)
        {
            using (TcpClient client = (TcpClient)state)
            {
                try
                {
                    client.ReceiveTimeout = 10000;
                    client.SendTimeout = 10000;
                    NetworkStream stream = client.GetStream();

                    string method;
                    string path;
                    string body;
                    if (!ReadHttpRequest(stream, out method, out path, out body))
                    {
                        return;
                    }

                    if (method == "OPTIONS")
                    {
                        WriteResponse(stream, 204, "No Content", "");
                        return;
                    }

                    if (method == "GET" && (path == "/" || path == "/health" || path == "/printers"))
                    {
                        Dictionary<string, object> payload = new Dictionary<string, object>();
                        payload["ok"] = true;
                        payload["service"] = "stocklite-print-bridge";
                        payload["version"] = "${LOCAL_BRIDGE_VERSION}";
                        payload["port"] = _port;
                        payload["defaultPrinter"] = GetDefaultPrinter();
                        payload["printers"] = GetPrinters();
                        WriteResponse(stream, 200, "OK", _json.Serialize(payload));
                        return;
                    }

                    if (method == "POST" && (path == "/print" || path == "/"))
                    {
                        HandlePrint(stream, body);
                        return;
                    }

                    WriteError(stream, 404, "Endpoint introuvable : " + path);
                }
                catch (Exception ex)
                {
                    try
                    {
                        WriteError(client.GetStream(), 500, ex.Message);
                    }
                    catch { }
                }
            }
        }

        private void HandlePrint(NetworkStream stream, string body)
        {
            Dictionary<string, object> data = _json.Deserialize<Dictionary<string, object>>(body ?? "{}");
            string requestedPrinter = data != null && data.ContainsKey("printer") && data["printer"] != null ? data["printer"].ToString().Trim() : "";
            string escposBase64 = data != null && data.ContainsKey("escpos_base64") && data["escpos_base64"] != null ? data["escpos_base64"].ToString() : "";
            string jobName = data != null && data.ContainsKey("jobName") && data["jobName"] != null ? data["jobName"].ToString() : "StockLite 80mm";

            string targetPrinter = ResolvePrinterName(requestedPrinter);
            if (string.IsNullOrEmpty(targetPrinter))
            {
                WriteError(stream, 404, "Imprimante Windows introuvable : '" + requestedPrinter + "'.");
                return;
            }

            if (string.IsNullOrEmpty(escposBase64))
            {
                WriteError(stream, 400, "Donnees ESC/POS manquantes (escpos_base64).");
                return;
            }

            byte[] rawBytes = Convert.FromBase64String(escposBase64);
            string rawError;
            string usedMethod = "raw";

            if (!RawSpooler.SendRawBytes(targetPrinter, rawBytes, jobName, out rawError))
            {
                // Fallback automatique en mode texte GDI 80mm si le pilote Windows refuse le mode RAW
                try
                {
                    string readable = RawSpooler.ExtractReadableTextFromEscPos(rawBytes);
                    RawSpooler.PrintTextGdi80mm(targetPrinter, readable, jobName);
                    usedMethod = "gdi";
                }
                catch (Exception gdiEx)
                {
                    WriteError(stream, 500, "Echec RAW (" + rawError + ") et GDI (" + gdiEx.Message + ").");
                    return;
                }
            }

            SafeLog("[" + DateTime.Now.ToString("HH:mm:ss") + "] Imprime (" + usedMethod.ToUpperInvariant() + ") -> " + targetPrinter + " | " + jobName);
            Dictionary<string, object> res = new Dictionary<string, object>();
            res["ok"] = true;
            res["printer"] = targetPrinter;
            res["method"] = usedMethod;
            WriteResponse(stream, 200, "OK", _json.Serialize(res));
        }

        private bool ReadHttpRequest(NetworkStream stream, out string method, out string path, out string body)
        {
            method = "";
            path = "/";
            body = "";

            MemoryStream ms = new MemoryStream();
            byte[] buf = new byte[4096];
            int headerEnd = -1;

            while (headerEnd < 0)
            {
                int read = stream.Read(buf, 0, buf.Length);
                if (read <= 0) return false;
                ms.Write(buf, 0, read);
                byte[] current = ms.ToArray();
                headerEnd = FindHeaderEnd(current);
                if (current.Length > 65536 && headerEnd < 0) return false;
            }

            byte[] allInitial = ms.ToArray();
            string headerText = Encoding.ASCII.GetString(allInitial, 0, headerEnd);
            string[] headerLines = headerText.Split(new string[] { "\\r\\n" }, StringSplitOptions.None);
            if (headerLines.Length == 0) return false;

            string[] reqParts = headerLines[0].Split(' ');
            if (reqParts.Length < 2) return false;
            method = reqParts[0].ToUpperInvariant();
            string rawPath = reqParts[1];
            int qIdx = rawPath.IndexOf('?');
            path = qIdx >= 0 ? rawPath.Substring(0, qIdx) : rawPath;

            int contentLength = 0;
            for (int i = 1; i < headerLines.Length; i++)
            {
                int colon = headerLines[i].IndexOf(':');
                if (colon > 0)
                {
                    string name = headerLines[i].Substring(0, colon).Trim();
                    string val = headerLines[i].Substring(colon + 1).Trim();
                    if (string.Equals(name, "Content-Length", StringComparison.OrdinalIgnoreCase))
                    {
                        int.TryParse(val, out contentLength);
                    }
                }
            }

            int bodyStart = headerEnd + 4;
            int alreadyReadBody = allInitial.Length - bodyStart;
            if (contentLength > 0)
            {
                byte[] bodyBytes = new byte[contentLength];
                int copied = Math.Min(alreadyReadBody, contentLength);
                if (copied > 0)
                {
                    Buffer.BlockCopy(allInitial, bodyStart, bodyBytes, 0, copied);
                }
                int offset = copied;
                while (offset < contentLength)
                {
                    int r = stream.Read(bodyBytes, offset, contentLength - offset);
                    if (r <= 0) break;
                    offset += r;
                }
                body = Encoding.UTF8.GetString(bodyBytes, 0, offset);
            }

            return true;
        }

        private int FindHeaderEnd(byte[] data)
        {
            for (int i = 0; i <= data.Length - 4; i++)
            {
                if (data[i] == 13 && data[i + 1] == 10 && data[i + 2] == 13 && data[i + 3] == 10)
                {
                    return i;
                }
            }
            return -1;
        }

        private void WriteError(NetworkStream stream, int code, string message)
        {
            Dictionary<string, object> err = new Dictionary<string, object>();
            err["ok"] = false;
            err["error"] = message;
            WriteResponse(stream, code, code == 404 ? "Not Found" : code == 400 ? "Bad Request" : "Internal Server Error", _json.Serialize(err));
        }

        private void WriteResponse(NetworkStream stream, int statusCode, string reason, string jsonBody)
        {
            byte[] bodyBytes = Encoding.UTF8.GetBytes(jsonBody ?? "");
            StringBuilder sb = new StringBuilder();
            sb.Append("HTTP/1.1 ").Append(statusCode).Append(" ").Append(reason).Append("\\r\\n");
            if (statusCode != 204)
            {
                sb.Append("Content-Type: application/json; charset=utf-8\\r\\n");
                sb.Append("Content-Length: ").Append(bodyBytes.Length).Append("\\r\\n");
            }
            sb.Append("Access-Control-Allow-Origin: *\\r\\n");
            sb.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\\r\\n");
            sb.Append("Access-Control-Allow-Headers: Content-Type\\r\\n");
            sb.Append("Access-Control-Allow-Private-Network: true\\r\\n");
            sb.Append("Connection: close\\r\\n\\r\\n");
            byte[] headerBytes = Encoding.ASCII.GetBytes(sb.ToString());
            stream.Write(headerBytes, 0, headerBytes.Length);
            if (statusCode != 204 && bodyBytes.Length > 0)
            {
                stream.Write(bodyBytes, 0, bodyBytes.Length);
            }
            stream.Flush();
        }
    }
}
'@

if ($InstallAndLaunch) {
    Write-BridgeLog "Installation et compilation rapide du pont d'impression StockLite v${LOCAL_BRIDGE_VERSION}..."
    try {
        if (Test-Path -LiteralPath $dllPath) {
            Remove-Item -LiteralPath $dllPath -Force -ErrorAction SilentlyContinue
        }
        Add-Type -TypeDefinition $csharp -ReferencedAssemblies @('System.Drawing', 'System.Web.Extensions') -OutputAssembly $dllPath -OutputType Library
        Write-BridgeLog "[OK] Module precompile pour un demarrage instantane."
    } catch {
        Write-BridgeLog ("[WARN] Precompilation ignoree (mode memoire utilise) : " + $_.Exception.Message)
    }

    $alreadyUp = $false
    try {
        $health = Invoke-RestMethod -Uri ("http://127.0.0.1:" + $port + "/health") -TimeoutSec 1
        if ($health -and $health.ok) { $alreadyUp = $true }
    } catch {}

    if (-not $alreadyUp) {
        Start-Process -FilePath 'wscript.exe' -ArgumentList ('//B //Nologo "' + $vbsPath + '"')
    }

    $info = $null
    for ($i = 0; $i -lt 24; $i++) {
        Start-Sleep -Milliseconds 400
        try {
            $info = Invoke-RestMethod -Uri ("http://127.0.0.1:" + $port + "/printers") -TimeoutSec 1
            if ($info -and $info.ok) { break }
        } catch {}
    }

    if ($info -and $info.ok) {
        Write-BridgeLog ""
        Write-BridgeLog "[OK] Pont d'impression StockLite v${LOCAL_BRIDGE_VERSION} actif en arriere-plan (port $port)."
        Write-BridgeLog "[OK] Demarrage automatique Windows active (registre + dossier Demarrage)."
        Write-BridgeLog "[OK] Reactivation automatique depuis StockLite activee (stocklite-print://)."
        if ($info.printers) {
            Write-BridgeLog "[OK] Imprimantes Windows detectees :"
            foreach ($p in $info.printers) {
                Write-BridgeLog ("     - " + $p)
            }
        }
        Write-BridgeLog ""
        Write-BridgeLog "Installation terminee ! Vous n'avez plus besoin de telecharger ce fichier."
        Write-BridgeLog "Fermeture automatique dans 4 secondes..."
        Start-Sleep -Seconds 4
    } else {
        Write-BridgeLog ("[INFO] Le pont ne repond pas encore. Journal : " + $logPath)
        Start-Sleep -Seconds 5
    }
    exit 0
}

# Background launch mode (no console window required)
try {
    $loaded = $false
    if (Test-Path -LiteralPath $dllPath) {
        try {
            [void][System.Reflection.Assembly]::LoadFrom($dllPath)
            $loaded = $true
        } catch {
            Write-BridgeLog ("[WARN] Rechargement DLL impossible : " + $_.Exception.Message)
        }
    }
    if (-not $loaded) {
        Add-Type -TypeDefinition $csharp -ReferencedAssemblies @('System.Drawing', 'System.Web.Extensions')
    }

    Write-BridgeLog "Demarrage du pont d'impression StockLite v${LOCAL_BRIDGE_VERSION} sur 127.0.0.1:$port..."
    $server = New-Object StockLiteBridge.BridgeServer($port)
    $server.Run()
} catch [System.Net.Sockets.SocketException] {
    Write-BridgeLog "[INFO] Port $port deja utilise : une instance du pont StockLite est deja active."
} catch {
    Write-BridgeLog ("[ERREUR] " + $_.Exception.ToString())
}
`;

export function buildWindowsPrintBridgeBat(): string {
  const launcher = [
    '@echo off',
    'setlocal',
    "title StockLite - Installation du pont d'impression local 80mm",
    'set "SELF=%~f0"',
    'set "DIR=%LOCALAPPDATA%\\StockLitePrintBridge"',
    'if not exist "%DIR%" mkdir "%DIR%"',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "$lines = [System.IO.File]::ReadAllLines($env:SELF, [System.Text.Encoding]::UTF8); $idx = [Array]::IndexOf($lines, \'# === STOCKLITE_PS1_START ===\'); if ($idx -ge 0) { [string[]]$body = $lines[($idx+1)..($lines.Length-1)]; [System.IO.File]::WriteAllLines((Join-Path $env:DIR \'bridge.ps1\'), $body, (New-Object System.Text.UTF8Encoding $true)) }"',
    'powershell -NoProfile -ExecutionPolicy Bypass -File "%DIR%\\bridge.ps1" -InstallAndLaunch',
    'exit /b',
    '# === STOCKLITE_PS1_START ===',
  ].join('\r\n');

  const ps1Normalized = BRIDGE_PS1_SOURCE.replace(/\r?\n/g, '\r\n');
  return `${launcher}\r\n${ps1Normalized}\r\n`;
}

/**
 * Triggers a 1-click browser download of `StockLite-Pont-Impression.bat`,
 * ready to double-click on Windows 10/11 with zero Java, zero Node, and zero certificates.
 */
export function downloadWindowsPrintBridge(): void {
  const content = buildWindowsPrintBridgeBat();
  const blob = new Blob([content], { type: 'application/x-bat;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'StockLite-Pont-Impression.bat';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
