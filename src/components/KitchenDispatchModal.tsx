import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Printer,
  CheckCircle2,
  X,
  AlertCircle,
  Layers,
  Loader2,
  Settings2,
  RefreshCw,
  Zap,
  Download,
  ShieldCheck,
} from 'lucide-react';
import type { CompanySettings, Order, OrderItem, Product, ProductFamily } from '../types';
import {
  dispatchAllKitchenTickets,
  dispatchKitchenTicketToPrinter,
  groupOrderItemsByPrinter,
  type DispatchChannel,
  type RoutedOrderItem,
  type StationDispatchInput,
} from '../lib/orderKitchenPrint';
import {
  connectQzTray,
  downloadQzOverrideCert,
  getDirectPrintConfig,
  getOsDefaultPrinter,
  listOsPrinters,
  printTestTicket80mm,
  resolveTargetOsPrinter,
  saveDirectPrintConfig,
  type DirectPrintConfig,
} from '../lib/directPrint';

interface KitchenDispatchModalProps {
  order: Order;
  /** Items to dispatch — defaults to all unprinted items (!item.printed_at). */
  itemsToPrint?: OrderItem[];
  products: Product[];
  families: ProductFamily[];
  settings: CompanySettings | null;
  onMarkItemsPrinted?: (itemIds: string[]) => Promise<void>;
  /** Called automatically once every pending station ticket has been printed without errors. */
  onAllPrinted?: () => void;
  onClose: () => void;
  /** Optional title override when reprinting an entire order */
  reprintAll?: boolean;
}

interface SentRecord {
  targetPrinter: string;
  channel: DispatchChannel;
}

export function KitchenDispatchModal({
  order,
  itemsToPrint,
  products,
  families,
  settings,
  onMarkItemsPrinted,
  onAllPrinted,
  onClose,
  reprintAll = false,
}: KitchenDispatchModalProps) {
  const [sentMap, setSentMap] = useState<Record<string, SentRecord>>({});
  const autoCloseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (autoCloseTimerRef.current !== null) {
        window.clearTimeout(autoCloseTimerRef.current);
      }
    };
  }, []);

  const scheduleAllPrinted = useCallback(() => {
    if (!onAllPrinted) return;
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
    }
    autoCloseTimerRef.current = window.setTimeout(() => {
      autoCloseTimerRef.current = null;
      onAllPrinted();
    }, 350);
  }, [onAllPrinted]);
  const [stationErrors, setStationErrors] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [activeProgress, setActiveProgress] = useState<{
    stationName: string;
    index: number;
    total: number;
  } | null>(null);

  // Direct 80mm printer bridge state (QZ Tray or optional local HTTP bridge)
  const [directConfig, setDirectConfig] = useState<DirectPrintConfig>(() => getDirectPrintConfig());
  const [qzConnected, setQzConnected] = useState(false);
  const [probingQz, setProbingQz] = useState(false);
  const [osPrinters, setOsPrinters] = useState<string[]>([]);
  const [osDefaultPrinter, setOsDefaultPrinter] = useState<string | null>(null);
  const [showConfig, setShowConfig] = useState(false);
  const [testingPrinter, setTestingPrinter] = useState<string | null>(null);
  const [testNotice, setTestNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const probePrinters = useCallback(async (timeoutMs = 4000) => {
    setProbingQz(true);
    try {
      const ok = await connectQzTray(timeoutMs);
      setQzConnected(ok);
      if (ok) {
        const printers = await listOsPrinters();
        const defPrinter = await getOsDefaultPrinter();
        setOsPrinters(printers);
        setOsDefaultPrinter(defPrinter);
        return { ok: true, printers, defPrinter };
      }
      setOsPrinters([]);
      setOsDefaultPrinter(null);
      return { ok: false, printers: [] as string[], defPrinter: null as string | null };
    } finally {
      setProbingQz(false);
    }
  }, []);

  useEffect(() => {
    void probePrinters(4000);
  }, [probePrinters]);

  const allItems = order.items ?? [];
  const previouslyPrintedCount = useMemo(
    () => (reprintAll ? 0 : allItems.filter(i => Boolean(i.printed_at)).length),
    [allItems, reprintAll],
  );
  const isComplement = !reprintAll && previouslyPrintedCount > 0;

  const targetItems = useMemo(
    () => itemsToPrint ?? (reprintAll ? allItems : allItems.filter(i => !i.printed_at)),
    [itemsToPrint, reprintAll, allItems],
  );

  const routing = useMemo(
    () => groupOrderItemsByPrinter(targetItems, products, families),
    [targetItems, products, families],
  );

  const pendingGroups = useMemo(
    () => routing.groups.filter(g => !sentMap[g.printerName]),
    [routing.groups, sentMap],
  );

  const unassignedSent = Boolean(sentMap['__default']);
  const totalStations = routing.groups.length + (routing.unassigned.length > 0 ? 1 : 0);
  const remainingStations =
    pendingGroups.length + (routing.unassigned.length > 0 && !unassignedSent ? 1 : 0);

  const directModeActive = qzConnected || Boolean(directConfig.bridgeUrl);

  function updateDirectConfig(updater: (prev: DirectPrintConfig) => DirectPrintConfig) {
    setDirectConfig(prev => saveDirectPrintConfig(updater(prev)));
  }

  function getResolvedPrinterLabel(stationKey: string, stationName: string): string | null {
    if (directConfig.bridgeUrl) {
      if (stationKey === '__default') {
        return directConfig.defaultPrinter || stationName;
      }
      return directConfig.printerMap[stationKey] || directConfig.printerMap[stationName] || stationName;
    }
    if (!qzConnected) return null;
    return resolveTargetOsPrinter(
      stationKey,
      stationName,
      osPrinters,
      directConfig,
      osDefaultPrinter,
    );
  }

  async function handlePrintSingleStation(
    printerName: string,
    items: RoutedOrderItem[],
    key: string,
    forceBrowser = false,
  ) {
    setBusyKey(key);
    setStationErrors(prev => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    try {
      let liveQz = qzConnected;
      let livePrinters = osPrinters;
      let liveDefault = osDefaultPrinter;
      if (!forceBrowser && !directConfig.bridgeUrl && (!liveQz || livePrinters.length === 0)) {
        const probed = await probePrinters(3000);
        liveQz = probed.ok;
        livePrinters = probed.printers;
        liveDefault = probed.defPrinter;
      }

      const outcome = await dispatchKitchenTicketToPrinter(
        order,
        settings,
        { key, printerName, items },
        isComplement,
        {
          config: directConfig,
          qzAvailable: liveQz ? true : undefined,
          osPrinters: livePrinters.length > 0 ? livePrinters : undefined,
          osDefaultPrinter: liveDefault,
          forceBrowser,
        },
      );
      if (onMarkItemsPrinted && !reprintAll) {
        const ids = items.map(r => r.item.id).filter(Boolean);
        if (ids.length > 0) await onMarkItemsPrinted(ids);
      }
      setSentMap(prev => ({
        ...prev,
        [key]: { targetPrinter: outcome.targetPrinter, channel: outcome.channel },
      }));

      const allStationKeys = [
        ...routing.groups.map(g => g.printerName),
        ...(routing.unassigned.length > 0 ? ['__default'] : []),
      ];
      const allDone =
        allStationKeys.length > 0 &&
        allStationKeys.every(k => k === key || Boolean(sentMap[k]));
      if (allDone) {
        scheduleAllPrinted();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Échec de l’envoi vers l’imprimante.';
      setStationErrors(prev => ({ ...prev, [key]: msg }));
    } finally {
      setBusyKey(null);
    }
  }

  async function handlePrintAllPending() {
    const batch: StationDispatchInput[] = [
      ...pendingGroups.map(g => ({
        key: g.printerName,
        printerName: g.printerName,
        items: g.items,
      })),
      ...(routing.unassigned.length > 0 && !unassignedSent
        ? [{ key: '__default', printerName: 'COMMANDE (PAR DÉFAUT)', items: routing.unassigned }]
        : []),
    ];
    if (batch.length === 0) return;

    setBusyKey('__all');
    setStationErrors({});
    let hadError = false;
    try {
      let liveQz = qzConnected;
      let livePrinters = osPrinters;
      let liveDefault = osDefaultPrinter;
      if (!directConfig.bridgeUrl && (!liveQz || livePrinters.length === 0)) {
        const probed = await probePrinters(3000);
        liveQz = probed.ok;
        livePrinters = probed.printers;
        liveDefault = probed.defPrinter;
      }

      await dispatchAllKitchenTickets(order, settings, batch, isComplement, {
        ctx: {
          config: directConfig,
          qzAvailable: liveQz ? true : undefined,
          osPrinters: livePrinters.length > 0 ? livePrinters : undefined,
          osDefaultPrinter: liveDefault,
        },
        onStationStart: (station, index, total) => {
          setActiveProgress({ stationName: station.printerName, index: index + 1, total });
        },
        onStationDone: async (outcome, station) => {
          if (onMarkItemsPrinted && !reprintAll) {
            const ids = station.items.map(r => r.item.id).filter(Boolean);
            if (ids.length > 0) await onMarkItemsPrinted(ids);
          }
          setSentMap(prev => ({
            ...prev,
            [station.key]: { targetPrinter: outcome.targetPrinter, channel: outcome.channel },
          }));
        },
        onStationError: (station, error) => {
          hadError = true;
          setStationErrors(prev => ({ ...prev, [station.key]: error.message }));
        },
      });
      if (!hadError) {
        scheduleAllPrinted();
      }
    } finally {
      setActiveProgress(null);
      setBusyKey(null);
    }
  }

  async function handleTestPrinter(osPrinterName: string) {
    if (!osPrinterName) return;
    setTestingPrinter(osPrinterName);
    setTestNotice(null);
    try {
      await printTestTicket80mm(osPrinterName, directConfig);
      setTestNotice({ ok: true, text: `Ticket test 80mm envoyé vers « ${osPrinterName} ».` });
    } catch (err) {
      setTestNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Impossible d’imprimer le ticket test.',
      });
    } finally {
      setTestingPrinter(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="flex w-full max-w-xl flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl max-h-[90vh]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Envoi aux imprimantes
              </h2>
              <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700">
                {order.order_number}
              </span>
              <span className="rounded border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                80mm
              </span>
              {isComplement && (
                <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                  Complément (+ ajout)
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {order.customer?.name ? `Client / Table : ${order.customer.name} · ` : ''}
              {routing.totalNewItems} nouvel{routing.totalNewItems > 1 ? 's' : ''} article{routing.totalNewItems > 1 ? 's' : ''} ({routing.totalNewQty} qté) à envoyer
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowConfig(v => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                showConfig
                  ? 'border-blue-300 bg-blue-50 text-blue-700'
                  : directModeActive
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
              title="Configurer le routage direct vers les imprimantes 80mm"
            >
              {directModeActive ? (
                <Zap className="h-3.5 w-3.5" />
              ) : (
                <Settings2 className="h-3.5 w-3.5" />
              )}
              <span>{directModeActive ? 'Direct 80mm' : 'Imprimantes'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
              title="Fermer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Collapsible direct 80mm printer configuration */}
          {showConfig && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-slate-900">
                    Routage direct vers les imprimantes 80mm
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {directConfig.bridgeUrl
                      ? `Pont local configuré (${directConfig.bridgeUrl})`
                      : qzConnected
                        ? `QZ Tray connecté · ${osPrinters.length} imprimante${osPrinters.length > 1 ? 's' : ''} détectée${osPrinters.length > 1 ? 's' : ''}`
                        : 'QZ Tray non détecté — impression 80mm poste par poste via le navigateur.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={probingQz}
                  onClick={() => void probePrinters(2500)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${probingQz ? 'animate-spin' : ''}`} />
                  Détecter
                </button>
              </div>

              {/* Format selector for direct printing */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/80">
                <span className="font-semibold text-slate-700">Format d’envoi direct</span>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => updateDirectConfig(c => ({ ...c, format: 'escpos' }))}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                      directConfig.format === 'escpos'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    ESC/POS 80mm (coupe auto)
                  </button>
                  <button
                    type="button"
                    onClick={() => updateDirectConfig(c => ({ ...c, format: 'html' }))}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                      directConfig.format === 'html'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    HTML 80mm
                  </button>
                </div>
              </div>

              {/* Station -> OS printer mapping (when QZ Tray detected printers) */}
              {qzConnected && osPrinters.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-200/80">
                  <p className="font-semibold text-slate-700">
                    Associer chaque poste à son imprimante système
                  </p>
                  {routing.groups.map(group => {
                    const resolved = getResolvedPrinterLabel(group.printerName, group.printerName) ?? '';
                    const explicit = directConfig.printerMap[group.printerName] ?? '';
                    return (
                      <div key={group.printerName} className="flex items-center gap-2">
                        <span className="w-28 shrink-0 font-bold uppercase text-slate-700 truncate">
                          {group.printerName}
                        </span>
                        <select
                          value={explicit || resolved}
                          onChange={e =>
                            updateDirectConfig(c => ({
                              ...c,
                              printerMap: {
                                ...c.printerMap,
                                [group.printerName]: e.target.value,
                              },
                            }))
                          }
                          className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500"
                        >
                          <option value="">— Choisir une imprimante —</option>
                          {osPrinters.map(p => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!(explicit || resolved) || testingPrinter !== null}
                          onClick={() => void handleTestPrinter(explicit || resolved)}
                          className="shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          {testingPrinter === (explicit || resolved) ? 'Test…' : 'Tester'}
                        </button>
                      </div>
                    );
                  })}

                  {routing.unassigned.length > 0 && (
                    <div className="flex items-center gap-2">
                      <span className="w-28 shrink-0 font-bold uppercase text-slate-700 truncate">
                        Par défaut
                      </span>
                      <select
                        value={directConfig.defaultPrinter || osDefaultPrinter || ''}
                        onChange={e =>
                          updateDirectConfig(c => ({ ...c, defaultPrinter: e.target.value }))
                        }
                        className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-blue-500"
                      >
                        <option value="">— Imprimante système par défaut —</option>
                        {osPrinters.map(p => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              {/* Optional local HTTP print bridge */}
              <div className="pt-2 border-t border-slate-200/80 space-y-1">
                <label className="block font-semibold text-slate-700">
                  Pont d’impression local HTTP (optionnel)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={directConfig.bridgeUrl}
                    onChange={e =>
                      updateDirectConfig(c => ({ ...c, bridgeUrl: e.target.value }))
                    }
                    placeholder="http://localhost:9100/print"
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder-slate-400 outline-none focus:border-blue-500"
                  />
                  {directConfig.bridgeUrl && (
                    <button
                      type="button"
                      onClick={() => updateDirectConfig(c => ({ ...c, bridgeUrl: '' }))}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                    >
                      Effacer
                    </button>
                  )}
                </div>
              </div>

              {/* QZ Tray trust certificate (eliminates "Untrusted website" prompt) */}
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" />
                    <p className="font-bold text-slate-900">
                      Supprimer le message « Untrusted website »
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void downloadQzOverrideCert()
                        .then(() =>
                          setTestNotice({
                            ok: true,
                            text: 'Certificat « override.crt » téléchargé. Ajoutez-le dans QZ Tray → Site Manager (+) ou dans C:\\Program Files\\QZ Tray\\ puis redémarrez QZ Tray.',
                          }),
                        )
                        .catch(err =>
                          setTestNotice({
                            ok: false,
                            text: err instanceof Error ? err.message : 'Impossible de générer le certificat.',
                          }),
                        );
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500 transition"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Télécharger override.crt
                  </button>
                </div>
                <ol className="list-decimal pl-4 space-y-1 text-[11px] leading-relaxed text-slate-600">
                  <li>
                    Cliquez sur <strong>Télécharger override.crt</strong> depuis <strong>ce navigateur</strong> et copiez le fichier dans{' '}
                    <code className="font-mono font-semibold text-slate-800">C:\Program Files\QZ Tray\override.crt</code>.
                  </li>
                  <li>
                    Ouvrez <code className="font-mono font-semibold text-slate-800">C:\Program Files\QZ Tray\qz-tray.properties</code> (en tant qu’administrateur) et ajoutez à la fin :{' '}
                    <code className="rounded bg-white px-1.5 py-0.5 font-mono font-semibold text-emerald-900 border border-emerald-200">
                      authcert.override=C:/Program Files/QZ Tray/override.crt
                    </code>
                  </li>
                  <li>
                    Fermez complètement QZ Tray (clic droit → <strong>Exit</strong>), relancez-le puis rechargez cette page : <strong>Trusted</strong> passera au vert et <strong>Remember this decision + Allow</strong> sera actif.
                  </li>
                </ol>
              </div>

              {!directModeActive && (
                <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-slate-900">
                      Installer QZ Tray sur ce poste (gratuit)
                    </p>
                    <a
                      href="https://qz.io/download/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-500 transition"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Télécharger QZ Tray
                    </a>
                  </div>
                  <ol className="list-decimal pl-4 space-y-0.5 text-[11px] leading-relaxed text-slate-600">
                    <li>Téléchargez et installez <strong>QZ Tray</strong> (Windows, macOS ou Linux) sur le poste de caisse.</li>
                    <li>Lancez QZ Tray (icône imprimante verte dans la barre des tâches) puis cliquez sur <strong>Détecter</strong>.</li>
                    <li>Au premier envoi, cochez <strong>Remember this decision</strong> et cliquez sur <strong>Allow</strong> pour imprimer ensuite sans aucune fenêtre.</li>
                  </ol>
                </div>
              )}

              {testNotice && (
                <p
                  className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${
                    testNotice.ok
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-red-50 text-red-700 border border-red-200'
                  }`}
                >
                  {testNotice.text}
                </p>
              )}
            </div>
          )}

          {/* Quick notice if QZ Tray is not connected yet (lets user reconnect in 1 click for silent direct print) */}
          {!directModeActive && !probingQz && !showConfig && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950">
              <span>
                <strong>QZ Tray non connecté</strong> — lancez QZ Tray pour imprimer automatiquement vers chaque imprimante sans boîte de dialogue.
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void probePrinters(4000)}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 transition"
                >
                  <RefreshCw className="h-3 w-3" />
                  Détecter
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfig(true)}
                  className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-500 transition"
                >
                  Configurer
                </button>
              </div>
            </div>
          )}

          {/* Active sequential progress banner */}
          {activeProgress && (
            <div className="flex items-center gap-2.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-900">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-600" />
              <span>
                Envoi <strong>{activeProgress.index}/{activeProgress.total}</strong> vers{' '}
                <strong className="uppercase">{activeProgress.stationName}</strong> (format 80mm)…
              </span>
            </div>
          )}

          {isComplement && (
            <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>
                <strong>{previouslyPrintedCount}</strong> article{previouslyPrintedCount > 1 ? 's' : ''} déjà envoyé{previouslyPrintedCount > 1 ? 's' : ''} précédemment ne {previouslyPrintedCount > 1 ? 'seront' : 'sera'} pas réimprimé{previouslyPrintedCount > 1 ? 's' : ''}. Seuls les articles nouvellement ajoutés ci-dessous sont envoyés.
              </span>
            </div>
          )}

          {targetItems.length === 0 ? (
            <div className="rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500">
              Tous les articles de cette commande ont déjà été envoyés aux imprimantes.
            </div>
          ) : (
            <div className="space-y-3">
              {/* Linked printer groups (Bar, Cuisine, Pâtisserie, etc.) */}
              {routing.groups.map(group => {
                const sentInfo = sentMap[group.printerName];
                const isSent = Boolean(sentInfo);
                const isBusy =
                  busyKey === group.printerName ||
                  (busyKey === '__all' && activeProgress?.stationName === group.printerName);
                const resolvedTarget = getResolvedPrinterLabel(group.printerName, group.printerName);
                const stationErr = stationErrors[group.printerName];

                return (
                  <div
                    key={group.printerName}
                    className={`rounded-xl border p-4 transition ${
                      isSent
                        ? 'border-emerald-200 bg-emerald-50/40'
                        : isBusy
                          ? 'border-blue-300 bg-blue-50/30'
                          : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white">
                          <Printer className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="text-sm font-bold text-slate-900 uppercase tracking-wide">
                              {group.printerName}
                            </p>
                            {resolvedTarget && (
                              <span className="inline-flex items-center gap-1 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 truncate max-w-[200px]">
                                → {resolvedTarget}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500">
                            {group.items.length} ligne{group.items.length > 1 ? 's' : ''} · {group.totalQty} unité{group.totalQty > 1 ? 's' : ''} · 80mm
                          </p>
                        </div>
                      </div>

                      {isSent ? (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {sentInfo.channel === 'browser'
                            ? 'Envoyé (80mm)'
                            : `Imprimé → ${sentInfo.targetPrinter}`}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void handlePrintSingleStation(group.printerName, group.items, group.printerName)
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition active:scale-95 disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Printer className="h-3.5 w-3.5" />
                          )}
                          Envoyer à {group.printerName}
                        </button>
                      )}
                    </div>

                    {/* Inline direct OS printer selector per station when QZ Tray is connected */}
                    {qzConnected && osPrinters.length > 0 && !isSent && (
                      <div
                        className={`mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                          resolvedTarget
                            ? 'border-emerald-200 bg-emerald-50/60'
                            : 'border-amber-300 bg-amber-50'
                        }`}
                      >
                        <span
                          className={`shrink-0 text-[11px] font-semibold ${
                            resolvedTarget ? 'text-emerald-800' : 'text-amber-900'
                          }`}
                        >
                          Imprimante Windows :
                        </span>
                        <select
                          value={directConfig.printerMap[group.printerName] || resolvedTarget || ''}
                          onChange={e => {
                            const val = e.target.value;
                            updateDirectConfig(c => ({
                              ...c,
                              printerMap: {
                                ...c.printerMap,
                                [group.printerName]: val,
                              },
                            }));
                            setStationErrors(prev => {
                              if (!prev[group.printerName]) return prev;
                              const next = { ...prev };
                              delete next[group.printerName];
                              return next;
                            });
                          }}
                          className="flex-1 min-w-[160px] rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 outline-none focus:border-blue-500"
                        >
                          <option value="">— Sélectionner l’imprimante de ce poste —</option>
                          {osPrinters.map(p => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {stationErr && (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                        <span>{stationErr}</span>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void handlePrintSingleStation(group.printerName, group.items, group.printerName, true)
                          }
                          className="rounded border border-red-300 bg-white px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                        >
                          Imprimer via navigateur (80mm)
                        </button>
                      </div>
                    )}

                    <ul className="mt-2.5 divide-y divide-slate-100 text-xs">
                      {group.items.map(r => (
                        <li key={r.item.id} className="flex items-center justify-between gap-3 py-1.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="inline-flex min-w-[28px] justify-center rounded bg-slate-100 px-1.5 py-0.5 font-mono font-bold text-slate-900">
                              {r.item.quantity}x
                            </span>
                            <span className="font-medium text-slate-800 truncate">
                              {r.item.description}
                            </span>
                          </div>
                          {r.familyName && (
                            <span className="shrink-0 text-[11px] text-slate-400">
                              {r.familyName}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}

              {/* Items whose family has no printer linked */}
              {routing.unassigned.length > 0 && (
                <div
                  className={`rounded-xl border p-4 ${
                    unassignedSent ? 'border-emerald-200 bg-emerald-50/40' : 'border-amber-200 bg-amber-50/30'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-amber-100">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
                      <div>
                        <p className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                          Imprimante par défaut (famille sans imprimante)
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Liez une imprimante à la famille dans Articles → Familles pour un routage dédié.
                        </p>
                      </div>
                    </div>

                    {unassignedSent ? (
                      <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Envoyé (80mm)
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void handlePrintSingleStation(
                            'COMMANDE (PAR DÉFAUT)',
                            routing.unassigned,
                            '__default',
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition disabled:opacity-50"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        Imprimer (80mm)
                      </button>
                    )}
                  </div>

                  {qzConnected && osPrinters.length > 0 && !unassignedSent && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-2.5 py-2 text-xs">
                      <span className="shrink-0 text-[11px] font-semibold text-emerald-800">
                        Imprimante Windows :
                      </span>
                      <select
                        value={directConfig.defaultPrinter || osDefaultPrinter || ''}
                        onChange={e => {
                          const val = e.target.value;
                          updateDirectConfig(c => ({ ...c, defaultPrinter: val }));
                          setStationErrors(prev => {
                            if (!prev['__default']) return prev;
                            const next = { ...prev };
                            delete next['__default'];
                            return next;
                          });
                        }}
                        className="flex-1 min-w-[160px] rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800 outline-none focus:border-blue-500"
                      >
                        <option value="">— Imprimante système par défaut —</option>
                        {osPrinters.map(p => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {stationErrors['__default'] && (
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                      <span>{stationErrors['__default']}</span>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void handlePrintSingleStation(
                            'COMMANDE (PAR DÉFAUT)',
                            routing.unassigned,
                            '__default',
                            true,
                          )
                        }
                        className="rounded border border-red-300 bg-white px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                      >
                        Imprimer via navigateur (80mm)
                      </button>
                    </div>
                  )}

                  <ul className="mt-2.5 divide-y divide-amber-100/70 text-xs">
                    {routing.unassigned.map(r => (
                      <li key={r.item.id} className="flex items-center justify-between gap-3 py-1.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="inline-flex min-w-[28px] justify-center rounded bg-white border border-amber-200 px-1.5 py-0.5 font-mono font-bold text-slate-900">
                            {r.item.quantity}x
                          </span>
                          <span className="font-medium text-slate-800 truncate">
                            {r.item.description}
                          </span>
                        </div>
                        <span className="shrink-0 text-[11px] text-slate-400">
                          {r.familyName ?? 'Sans famille'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5 rounded-b-2xl">
          <div className="text-xs text-slate-500">
            {totalStations > 0 && remainingStations === 0
              ? 'Tous les bons de commande 80mm ont été envoyés.'
              : remainingStations > 0
                ? `${remainingStations} poste${remainingStations > 1 ? 's' : ''} en attente d’impression 80mm`
                : ''}
          </div>
          <div className="flex items-center gap-2">
            {remainingStations > 0 && (
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => void handlePrintAllPending()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition active:scale-95 disabled:opacity-50"
              >
                {busyKey === '__all' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Layers className="h-3.5 w-3.5" />
                )}
                {remainingStations > 1
                  ? `Tout envoyer (${remainingStations} bons 80mm)`
                  : 'Envoyer le bon'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
            >
              {remainingStations === 0 ? 'Terminer' : 'Fermer'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
