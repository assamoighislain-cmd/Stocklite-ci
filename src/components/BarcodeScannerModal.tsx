import { useEffect, useRef, useState, useCallback } from 'react';
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HTMLCanvasElementLuminanceSource,
  HybridBinarizer,
  MultiFormatReader,
} from '@zxing/library';
import {
  Camera,
  CheckCircle,
  AlertTriangle,
  RefreshCw,
  ScanLine,
  Volume2,
  VolumeX,
  X,
  Zap,
  ZapOff,
} from 'lucide-react';
import type { Product } from '../types';

export interface ScanFeedback {
  status: 'added' | 'out_of_stock' | 'not_found';
  code: string;
  product?: Product;
  newQty?: number;
  message: string;
}

interface BarcodeScannerModalProps {
  onScanCode: (code: string) => ScanFeedback;
  onClose: () => void;
  onSwitchToManual?: () => void;
  cartCount: number;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: {
      new (options?: { formats?: string[] }): BarcodeDetectorLike;
      getSupportedFormats?: () => Promise<string[]>;
    };
  }
}

function playScanTone(success: boolean) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (success) {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1046.5, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.11);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.12);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(280, ctx.currentTime);
      osc.frequency.setValueAtTime(210, ctx.currentTime + 0.1);
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.24);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.25);
    }

    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 350);
  } catch {
    // Ignore audio errors on restricted devices
  }
}

export function BarcodeScannerModal({ onScanCode, onClose, onSwitchToManual, cartCount }: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const onScanCodeRef = useRef(onScanCode);
  onScanCodeRef.current = onScanCode;

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [retryCount, setRetryCount] = useState(0);
  const [loadingCamera, setLoadingCamera] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [continuousMode, setContinuousMode] = useState(true);

  const [feedback, setFeedback] = useState<ScanFeedback | null>(null);
  const [manualCode, setManualCode] = useState('');

  const lastScanRef = useRef<{ code: string; timestamp: number }>({ code: '', timestamp: 0 });
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const continuousModeRef = useRef(continuousMode);
  continuousModeRef.current = continuousMode;

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const handleDetectedCode = useCallback((rawValue: string, bypassCooldown = false) => {
    const cleaned = rawValue.trim();
    if (!cleaned) return;

    const now = Date.now();
    if (!bypassCooldown) {
      const sameCode = lastScanRef.current.code === cleaned;
      const cooldownMs = sameCode ? 1800 : 400;
      if (now - lastScanRef.current.timestamp < cooldownMs) {
        return;
      }
    }
    lastScanRef.current = { code: cleaned, timestamp: now };

    const result = onScanCodeRef.current(cleaned);
    setFeedback(result);

    if (soundEnabledRef.current) {
      playScanTone(result.status === 'added');
    }

    if (navigator.vibrate) {
      try {
        navigator.vibrate(result.status === 'added' ? 50 : [60, 40, 60]);
      } catch {
        // ignore
      }
    }

    if (result.status === 'added' && !continuousModeRef.current) {
      stopCamera();
      onClose();
    }
  }, [onClose, stopCamera]);

  // Start MediaDevices camera stream & barcode frame loop
  useEffect(() => {
    let cancelled = false;

    async function initScanner() {
      stopCamera();
      setLoadingCamera(true);
      setCameraError(null);

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setLoadingCamera(false);
        setCameraError('L’API caméra (MediaDevices) n’est pas disponible sur ce navigateur ou nécessite une connexion sécurisée HTTPS.');
        return;
      }

      try {
        const videoConstraints: MediaTrackConstraints = selectedDeviceId
          ? {
              deviceId: { exact: selectedDeviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }

        streamRef.current = stream;

        // Enumerate video devices after permission is granted so labels are populated
        try {
          const allDevices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = allDevices.filter(d => d.kind === 'videoinput');
          if (!cancelled) {
            setDevices(videoInputs);
            const activeTrack = stream.getVideoTracks()[0];
            const activeDeviceId = activeTrack?.getSettings?.().deviceId;
            if (!selectedDeviceId && activeDeviceId) {
              setSelectedDeviceId(activeDeviceId);
            }
          }
        } catch {
          // ignore device enumeration errors
        }

        // Check torch capability on active video track
        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps && caps.torch));
        } else {
          setTorchSupported(false);
        }

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          videoEl.setAttribute('playsinline', 'true');
          await videoEl.play().catch(() => {});
        }

        if (cancelled) return;
        setLoadingCamera(false);

        // Prepare native BarcodeDetector (if supported) + ZXing MultiFormatReader fallback
        let nativeDetector: BarcodeDetectorLike | null = null;
        if (typeof window.BarcodeDetector === 'function') {
          try {
            nativeDetector = new window.BarcodeDetector({
              formats: [
                'ean_13',
                'ean_8',
                'upc_a',
                'upc_e',
                'code_128',
                'code_39',
                'code_93',
                'codabar',
                'itf',
                'qr_code',
                'data_matrix',
              ],
            });
          } catch {
            nativeDetector = null;
          }
        }

        const zxingReader = new MultiFormatReader();
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.UPC_E,
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.CODE_93,
          BarcodeFormat.CODABAR,
          BarcodeFormat.ITF,
          BarcodeFormat.QR_CODE,
          BarcodeFormat.DATA_MATRIX,
        ]);
        hints.set(DecodeHintType.TRY_HARDER, true);
        zxingReader.setHints(hints);

        let decodingFrame = false;

        scanTimerRef.current = window.setInterval(async () => {
          if (cancelled || decodingFrame) return;
          const v = videoRef.current;
          if (!v || v.readyState < HTMLMediaElement.HAVE_ENOUGH_DATA || v.videoWidth === 0 || v.videoHeight === 0) {
            return;
          }

          decodingFrame = true;
          try {
            // 1. Try hardware-accelerated BarcodeDetector first when available
            if (nativeDetector) {
              try {
                const barcodes = await nativeDetector.detect(v);
                if (barcodes.length > 0 && barcodes[0].rawValue) {
                  handleDetectedCode(barcodes[0].rawValue);
                  decodingFrame = false;
                  return;
                }
              } catch {
                // Fall through to ZXing
              }
            }

            // 2. Universal ZXing canvas frame decode (works across Chrome, Safari, Firefox, Edge)
            let canvas = canvasRef.current;
            if (!canvas) {
              canvas = document.createElement('canvas');
              canvasRef.current = canvas;
            }
            const targetW = Math.min(v.videoWidth, 800);
            const scale = targetW / v.videoWidth;
            const targetH = Math.max(1, Math.round(v.videoHeight * scale));
            if (canvas.width !== targetW || canvas.height !== targetH) {
              canvas.width = targetW;
              canvas.height = targetH;
            }

            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, targetW, targetH);
              try {
                const luminance = new HTMLCanvasElementLuminanceSource(canvas);
                const bitmap = new BinaryBitmap(new HybridBinarizer(luminance));
                const result = zxingReader.decodeWithState(bitmap);
                const text = result?.getText?.();
                if (text) {
                  handleDetectedCode(text);
                }
              } catch {
                // NotFoundException on empty frame — expected during live scanning
              }
            }
          } finally {
            decodingFrame = false;
          }
        }, 120);
      } catch (err) {
        if (cancelled) return;
        setLoadingCamera(false);
        const name = err instanceof DOMException ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError('Accès à la caméra refusé. Autorisez la caméra dans les paramètres de votre navigateur puis réessayez.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError('Aucune caméra détectée sur cet appareil.');
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          setCameraError('La caméra est déjà utilisée par une autre application.');
        } else {
          setCameraError('Impossible d’activer la caméra. Vérifiez vos permissions ou saisissez le code manuellement ci-dessous.');
        }
      }
    }

    void initScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [selectedDeviceId, retryCount, handleDetectedCode, stopCamera]);

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // ignore unsupported constraint error
    }
  }

  function switchNextCamera() {
    if (devices.length < 2) return;
    const idx = devices.findIndex(d => d.deviceId === selectedDeviceId);
    const nextDevice = devices[(idx + 1) % devices.length];
    if (nextDevice) {
      setSelectedDeviceId(nextDevice.deviceId);
    }
  }

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!manualCode.trim()) return;
    handleDetectedCode(manualCode.trim(), true);
    setManualCode('');
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-3 sm:p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3.5 bg-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <ScanLine className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold text-gray-900 truncate">Scanner un code-barres</h2>
                {cartCount > 0 && (
                  <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[11px] font-bold text-white">
                    {cartCount} au panier
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-400 truncate">Placez le code-barres ou QR code dans le cadre</p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setSoundEnabled(v => !v)}
              title={soundEnabled ? 'Désactiver le bip sonore' : 'Activer le bip sonore'}
              className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700 transition"
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 text-gray-400" />}
            </button>
            {torchSupported && (
              <button
                type="button"
                onClick={toggleTorch}
                title={torchOn ? 'Éteindre la lampe' : 'Allumer la lampe'}
                className={`rounded-lg p-2 transition ${torchOn ? 'bg-amber-100 text-amber-600' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-700'}`}
              >
                {torchOn ? <Zap className="h-4 w-4" /> : <ZapOff className="h-4 w-4" />}
              </button>
            )}
            {devices.length > 1 && (
              <button
                type="button"
                onClick={switchNextCamera}
                title="Changer de caméra"
                className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700 transition"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              title="Fermer (Échap)"
              className="rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-700 transition"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Video Viewport */}
        <div className="relative bg-gray-950 aspect-[16/10] w-full overflow-hidden flex items-center justify-center">
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            className="h-full w-full object-cover"
          />

          {/* Viewfinder overlay */}
          {!loadingCamera && !cameraError && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative w-4/5 max-w-xs h-36 sm:h-40 rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]">
                {/* Corner brackets */}
                <span className="absolute -top-0.5 -left-0.5 h-6 w-6 rounded-tl-xl border-t-4 border-l-4 border-blue-400" />
                <span className="absolute -top-0.5 -right-0.5 h-6 w-6 rounded-tr-xl border-t-4 border-r-4 border-blue-400" />
                <span className="absolute -bottom-0.5 -left-0.5 h-6 w-6 rounded-bl-xl border-b-4 border-l-4 border-blue-400" />
                <span className="absolute -bottom-0.5 -right-0.5 h-6 w-6 rounded-br-xl border-b-4 border-r-4 border-blue-400" />
                {/* Laser line */}
                <div className="absolute left-3 right-3 top-1/2 -translate-y-1/2 h-0.5 bg-red-500/90 shadow-[0_0_8px_rgba(239,68,68,0.9)] animate-pulse" />
              </div>
            </div>
          )}

          {/* Loading state */}
          {loadingCamera && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-gray-950/90 text-white gap-2.5 p-4 text-center">
              <Camera className="h-8 w-8 text-blue-400 animate-pulse" />
              <p className="text-sm font-medium">Activation de la caméra…</p>
            </div>
          )}

          {/* Camera error state */}
          {cameraError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-gray-950/95 text-white gap-3 p-6 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-red-500/20 text-red-400">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <p className="text-xs sm:text-sm text-gray-200 max-w-sm leading-relaxed">{cameraError}</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setRetryCount(c => c + 1)}
                  className="rounded-lg bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20 transition"
                >
                  Réessayer
                </button>
                {onSwitchToManual && (
                  <button
                    type="button"
                    onClick={() => {
                      stopCamera();
                      onSwitchToManual();
                    }}
                    className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 transition"
                  >
                    Passer en saisie manuelle
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Controls + Live Scan Feedback */}
        <div className="p-4 space-y-3 bg-white">
          {/* Last scan status banner */}
          {feedback && (
            <div
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium ${
                feedback.status === 'added'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : feedback.status === 'out_of_stock'
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-red-200 bg-red-50 text-red-700'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {feedback.status === 'added' ? (
                  <CheckCircle className="h-4 w-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="font-bold truncate">{feedback.message}</p>
                  <p className="text-[11px] opacity-75 font-mono truncate">Code : {feedback.code}</p>
                </div>
              </div>
              {feedback.status === 'added' && (
                <button
                  type="button"
                  onClick={() => handleDetectedCode(feedback.code, true)}
                  className="shrink-0 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500 transition"
                >
                  +1
                </button>
              )}
            </div>
          )}

          {/* Camera selector + Continuous scan toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {devices.length > 1 ? (
              <select
                value={selectedDeviceId}
                onChange={e => setSelectedDeviceId(e.target.value)}
                className="flex-1 min-w-[160px] rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs font-medium text-gray-700 outline-none focus:border-blue-500"
              >
                {devices.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `Caméra ${i + 1}`}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-xs text-gray-400">
                Formats : EAN-13, EAN-8, UPC, Code 128, QR…
              </span>
            )}

            <label className="flex items-center gap-2 cursor-pointer select-none text-xs font-medium text-gray-700">
              <input
                type="checkbox"
                checked={continuousMode}
                onChange={e => setContinuousMode(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Scan continu</span>
            </label>
          </div>

          {/* Manual barcode entry fallback */}
          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <input
              type="text"
              value={manualCode}
              onChange={e => setManualCode(e.target.value)}
              placeholder="Ou saisir / scanner une référence manuellement…"
              className="flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs sm:text-sm text-gray-800 placeholder-gray-400 outline-none focus:border-blue-500 focus:bg-white transition"
            />
            <button
              type="submit"
              disabled={!manualCode.trim()}
              className="shrink-0 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40 transition"
            >
              Ajouter
            </button>
          </form>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="w-full sm:w-auto rounded-xl bg-gray-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-gray-800 transition"
            >
              Terminer ({cartCount} article{cartCount > 1 ? 's' : ''})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
