import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowLeft,
  FileText,
  CheckCircle2,
  Loader2,
  Printer,
  Plus,
  FileDown,
  Clock,
} from 'lucide-react';
import type { Order, ProductFamily, Product, CompanySettings } from '../types';
import { ORDER_STATUS_LABELS } from '../types';
import type { Route } from '../App';
import { exportElementToPdf } from '../lib/pdf';
import { printInIframe, wrapDocument } from '../lib/printEngine';
import { resolveItemRouting } from '../lib/orderKitchenPrint';
import { KitchenDispatchModal } from './KitchenDispatchModal';

interface OrderDetailProps {
  orderId: string;
  fetchOne: (id: string) => Promise<Order | null>;
  onNavigate: (r: Route) => void;
  onValidate?: (id: string) => Promise<void>;
  onConvert?: (id: string) => Promise<void>;
  canValidate: boolean;
  families: ProductFamily[];
  products: Product[];
  settings: CompanySettings | null;
  onMarkItemsPrinted?: (itemIds: string[]) => Promise<void>;
}

function fmt(n: number) {
  return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n);
}

function esc(str: string | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const STATUS_STYLES: Record<string, string> = {
  brouillon: 'bg-gray-100 text-gray-600 ring-gray-200',
  validee: 'bg-blue-50 text-blue-700 ring-blue-200',
  convertie: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  annulee: 'bg-red-50 text-red-600 ring-red-200',
};

// ── Customer receipt copy (pure white background, 80mm thermal) ──
function buildOrderCustomerTicketBody(order: Order, settings: CompanySettings | null): string {
  const date = new Date(order.date).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const cur = settings?.currency ?? 'FCFA';

  const itemsHtml = (order.items ?? [])
    .map(
      i => `
      <tr>
        <td class="qty">${i.quantity}</td>
        <td class="desc">${esc(i.description)}</td>
        <td class="amt">${fmt(i.total)}</td>
      </tr>
    `,
    )
    .join('');

  return `
    <div class="company">${esc(settings?.name ?? '')}</div>
    <div class="title">Bon de commande (Client)</div>
    <div class="meta"><strong>${esc(ORDER_STATUS_LABELS[order.status].toUpperCase())}</strong></div>
    <div class="meta">${esc(order.order_number)} · ${esc(date)}</div>
    ${order.customer ? `<div class="customer">${esc(order.customer.name)}</div>` : ''}
    ${order.commercial ? `<div class="meta">Serveur : ${esc(order.commercial.name)}</div>` : ''}

    <hr class="sep-solid" />

    <table>
      <tr class="items-header">
        <td class="qty">Qté</td>
        <td class="desc">Article</td>
        <td class="amt">Total (${esc(cur)})</td>
      </tr>
      ${itemsHtml}
    </table>

    <hr class="sep" />

    <table class="totals">
      <tr><td class="label">Sous-total HT</td><td class="val">${fmt(order.subtotal)} ${esc(cur)}</td></tr>
      ${order.tax_rate > 0 ? `<tr><td class="label">TVA (${order.tax_rate}%)</td><td class="val">${fmt(order.tax_amount)} ${esc(cur)}</td></tr>` : ''}
      <tr><td class="label big">Total TTC</td><td class="val big">${fmt(order.total)} ${esc(cur)}</td></tr>
    </table>

    ${order.notes ? `<hr class="sep"><p class="notes"><b>Notes :</b> ${esc(order.notes)}</p>` : ''}
    <div class="footer">${esc(settings?.name ?? '')}</div>
  `;
}

const CUSTOMER_TICKET_CSS = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { font-family: 'Courier New', monospace; font-size: 12px; color: #000; background: #ffffff !important; }
  .company { text-align: center; font-weight: 900; font-size: 14px; }
  .title   { text-align: center; font-weight: 700; font-size: 12.5px; letter-spacing: 0.8px; text-transform: uppercase; margin-top: 4px; }
  .meta    { text-align: center; font-size: 11px; color: #222; margin-top: 2px; }
  .customer{ font-size: 12.5px; text-align: center; font-weight: 800; color: #000; margin-top: 3px; }
  .sep       { border: none; border-top: 1px dashed #333; margin: 5px 0; }
  .sep-solid { border: none; border-top: 2px solid #000; margin: 5px 0; }
  table { width: 100%; border-collapse: collapse; background: #ffffff !important; }
  td { padding: 3px 2px; vertical-align: top; font-size: 12px; background: #ffffff !important; }
  .items-header td { font-weight: 700; font-size: 10px; text-transform: uppercase; border-bottom: 1.5px solid #000; padding-bottom: 3px; }
  .qty  { width: 12%; text-align: center; font-weight: 700; }
  .desc { width: 56%; }
  .amt  { width: 32%; text-align: right; white-space: nowrap; }
  .totals { margin-top: 5px; }
  .totals td { padding: 2px 2px; }
  .totals .label { text-align: left; }
  .totals .val   { text-align: right; font-weight: 700; white-space: nowrap; }
  .totals .big   { font-weight: 900; font-size: 13.5px; }
  .notes { font-size: 11px; color: #222; }
  .footer { text-align: center; font-size: 10px; color: #444; margin-top: 8px; }
`;

function OrderA4Print({ order, settings }: { order: Order; settings: CompanySettings | null }) {
  const date = new Date(order.date).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
  const cur = settings?.currency ?? 'FCFA';
  function money(n: number) {
    return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n).replace(/[\u202F\u00A0]/g, ' ')} ${cur}`;
  }
  const c = order.customer;
  return (
    <div className="p-10 text-gray-900" style={{ width: '210mm', minHeight: '297mm', background: '#ffffff' }}>
      <div className="flex justify-between items-start mb-10 border-b-2 border-gray-900 pb-6">
        <div className="flex items-start gap-4">
          {settings?.logo_url && (
            <img src={settings.logo_url} alt="Logo" className="h-16 w-16 shrink-0 object-contain" />
          )}
          <div>
            <h1 className="text-2xl font-bold text-gray-900 mb-1">{settings?.name ?? 'Mon Entreprise'}</h1>
            {settings?.address && <p className="text-sm text-gray-600">{settings.address}</p>}
            {settings?.city && <p className="text-sm text-gray-600">{settings.city}</p>}
            {settings?.phone && <p className="text-sm text-gray-600">Tél : {settings.phone}</p>}
            {settings?.email && <p className="text-sm text-gray-600">{settings.email}</p>}
            {settings?.tax_id && <p className="text-sm text-gray-500">NIF / NCC : {settings.tax_id}</p>}
          </div>
        </div>
        <div className="text-right">
          <div className="inline-block border border-gray-900 px-5 py-3 text-center bg-white">
            <p className="text-xs font-semibold uppercase tracking-widest text-gray-700 mb-1">BON DE COMMANDE</p>
            <p className="text-xl font-bold text-gray-900 font-mono">{order.order_number}</p>
          </div>
          <div className="mt-3 space-y-1 text-sm text-gray-600">
            <p><span className="font-medium text-gray-700">Date :</span> {date}</p>
            <p><span className="font-medium text-gray-700">Statut :</span> {ORDER_STATUS_LABELS[order.status]}</p>
          </div>
        </div>
      </div>

      <div className="mb-8 border border-gray-300 bg-white p-5 max-w-xs">
        <p className="mb-2 text-xs font-bold uppercase tracking-wider text-gray-500">Client / Table</p>
        <p className="font-bold text-gray-900">{c?.name ?? '—'}</p>
        {c?.address && <p className="text-sm text-gray-600">{c.address}</p>}
        {c?.city && <p className="text-sm text-gray-600">{c.city}</p>}
        {c?.phone && <p className="text-sm text-gray-600">Tél : {c.phone}</p>}
        {order.contact_name && (
          <div className="mt-3 border-t border-gray-200 pt-2">
            <p className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-1">Interlocuteur</p>
            <p className="text-sm font-semibold text-gray-800">{order.contact_name}</p>
            {order.contact_email && <p className="text-sm text-gray-600">{order.contact_email}</p>}
            {order.contact_phone && <p className="text-sm text-gray-600">Tél : {order.contact_phone}</p>}
          </div>
        )}
      </div>

      <table className="w-full mb-8 text-sm border-collapse bg-white">
        <thead>
          <tr className="border-y-2 border-gray-900">
            <th className="py-2 text-left text-xs font-bold uppercase tracking-wider text-gray-700 w-8">#</th>
            <th className="py-2 text-left text-xs font-bold uppercase tracking-wider text-gray-700">Désignation</th>
            <th className="py-2 text-right text-xs font-bold uppercase tracking-wider text-gray-700 w-20">Qté</th>
            <th className="py-2 text-right text-xs font-bold uppercase tracking-wider text-gray-700 w-28">Prix U.</th>
            <th className="py-2 text-right text-xs font-bold uppercase tracking-wider text-gray-700 w-32">Total</th>
          </tr>
        </thead>
        <tbody>
          {(order.items ?? []).map((item, i) => (
            <tr key={item.id} className="border-b border-gray-200">
              <td className="py-2.5 text-gray-500 text-xs">{i + 1}</td>
              <td className="py-2.5 font-medium text-gray-900">{item.description}</td>
              <td className="py-2.5 text-right tabular-nums text-gray-800">{item.quantity}</td>
              <td className="py-2.5 text-right tabular-nums text-gray-800">{money(item.unit_price)}</td>
              <td className="py-2.5 text-right tabular-nums font-semibold text-gray-900">{money(item.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="flex justify-end mb-8">
        <div className="w-72 space-y-2 text-sm">
          <div className="flex justify-between text-gray-600">
            <span>Sous-total HT</span>
            <span className="tabular-nums font-medium">{money(order.subtotal)}</span>
          </div>
          {order.tax_rate > 0 && (
            <div className="flex justify-between text-gray-600">
              <span>TVA ({order.tax_rate}%)</span>
              <span className="tabular-nums font-medium">{money(order.tax_amount)}</span>
            </div>
          )}
          <div className="flex justify-between border-t-2 border-gray-900 pt-2 text-base font-bold text-gray-900">
            <span>TOTAL TTC</span>
            <span className="tabular-nums">{money(order.total)}</span>
          </div>
        </div>
      </div>

      {order.notes && (
        <div className="mb-6 border border-gray-300 bg-white p-4 text-sm text-gray-700">
          <p className="mb-1 text-xs font-bold uppercase tracking-wider text-gray-500">Notes</p>
          <p className="whitespace-pre-line">{order.notes}</p>
        </div>
      )}

      {settings?.invoice_footer && (
        <div className="border-t border-gray-200 pt-4 text-center text-xs text-gray-500">
          {settings.invoice_footer}
        </div>
      )}
    </div>
  );
}

export function OrderDetail({
  orderId,
  fetchOne,
  onNavigate,
  onValidate,
  onConvert,
  canValidate,
  families,
  products,
  settings,
  onMarkItemsPrinted,
}: OrderDetailProps) {
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [pdfSaving, setPdfSaving] = useState(false);
  const [dispatchMode, setDispatchMode] = useState<'new' | 'all' | null>(null);

  const reloadOrder = useCallback(async () => {
    const o = await fetchOne(orderId);
    setOrder(o);
    setLoading(false);
  }, [orderId, fetchOne]);

  useEffect(() => {
    void reloadOrder();
  }, [reloadOrder]);

  async function handleValidate() {
    if (!onValidate) return;
    setActing(true);
    try {
      await onValidate(orderId);
      await reloadOrder();
    } finally {
      setActing(false);
    }
  }

  async function handleConvert() {
    if (!onConvert) return;
    setActing(true);
    try {
      await onConvert(orderId);
    } finally {
      setActing(false);
    }
  }

  function printCustomerCopy() {
    if (!order) return;
    const html = wrapDocument(buildOrderCustomerTicketBody(order, settings), {
      format: 'receipt',
      printOnly: true,
      title: `Commande ${order.order_number}`,
      extraStyle: CUSTOMER_TICKET_CSS,
    });
    printInIframe(html);
  }

  async function handleMarkPrinted(itemIds: string[]) {
    if (onMarkItemsPrinted) {
      await onMarkItemsPrinted(itemIds);
    }
    await reloadOrder();
  }

  async function exportOrderPdf() {
    if (!order) return;
    const el = document.getElementById('order-a4-print');
    if (!el) return;
    setPdfSaving(true);
    const wasHidden = el.classList.contains('hidden');
    if (wasHidden) {
      el.classList.remove('hidden');
      el.style.position = 'fixed';
      el.style.left = '-9999px';
      el.style.top = '0';
      el.style.width = '210mm';
    }
    try {
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      await exportElementToPdf(el, `commande_${order.order_number}.pdf`, 'a4');
    } finally {
      if (wasHidden) {
        el.classList.add('hidden');
        el.style.position = '';
        el.style.left = '';
        el.style.top = '';
        el.style.width = '';
      }
      setPdfSaving(false);
    }
  }

  const routedItems = useMemo(
    () => (order?.items ?? []).map(it => resolveItemRouting(it, products, families)),
    [order, products, families],
  );

  if (loading) return <div className="h-64 animate-pulse rounded-xl bg-gray-100/40" />;
  if (!order) {
    return (
      <div className="space-y-5">
        <button onClick={() => onNavigate({ page: 'orders' })} className="rounded-lg p-2 text-gray-500 hover:bg-gray-100">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <p className="text-sm text-gray-400">Commande introuvable.</p>
      </div>
    );
  }

  const subtotal = order.subtotal;
  const rate = order.tax_rate;
  const taxAmt = order.tax_amount;
  const total = order.total;
  const newItemsCount = (order.items ?? []).filter(i => !i.printed_at).length;
  const canAddMoreItems = order.status === 'brouillon' || order.status === 'validee';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            onClick={() => onNavigate({ page: 'orders' })}
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900 transition"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-gray-900">{order.order_number}</h1>
              <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${STATUS_STYLES[order.status]}`}>
                {ORDER_STATUS_LABELS[order.status]}
              </span>
            </div>
            <p className="text-sm text-gray-400">
              Commande du {new Date(order.date).toLocaleDateString('fr-FR')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canAddMoreItems && (
            <button
              onClick={() => onNavigate({ page: 'order-form', editId: order.id })}
              className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition active:scale-95"
            >
              <Plus className="h-4 w-4" />
              Ajouter des articles
            </button>
          )}
          {newItemsCount > 0 && (
            <button
              onClick={() => setDispatchMode('new')}
              className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-amber-400 transition active:scale-95"
              title="Envoyer uniquement les nouveaux articles aux imprimantes (Bar, Cuisine, Pâtisserie…)"
            >
              <Printer className="h-4 w-4" />
              Envoyer aux imprimantes ({newItemsCount})
            </button>
          )}
          <button
            onClick={() => setDispatchMode('all')}
            className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition"
            title="Réimprimer les bons de préparation par imprimante"
          >
            <Printer className="h-3.5 w-3.5" />
            Bons postes
          </button>
          <button
            onClick={printCustomerCopy}
            className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition"
            title="Imprimer le ticket client"
          >
            <Printer className="h-3.5 w-3.5" />
            Ticket client
          </button>
          <button
            onClick={exportOrderPdf}
            disabled={pdfSaving}
            className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 transition disabled:opacity-50"
          >
            <FileDown className="h-4 w-4" /> {pdfSaving ? 'PDF…' : 'PDF A4'}
          </button>
        </div>
      </div>

      {/* Customer + commercial info */}
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Client / Table</p>
            <p className="mt-1 text-sm font-medium text-gray-900">{order.customer?.name ?? '—'}</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Serveur / Commercial</p>
            <p className="mt-1 text-sm font-medium text-gray-900">{order.commercial?.name ?? '—'}</p>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Date</p>
            <p className="mt-1 text-sm font-medium text-gray-900">{new Date(order.date).toLocaleDateString('fr-FR')}</p>
          </div>
        </div>
        {order.contact_name && (
          <div className="mt-4 border-t border-gray-100 pt-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Interlocuteur</p>
            <div className="mt-1 flex flex-wrap gap-x-6 gap-y-1 text-sm text-gray-700">
              <span className="font-medium text-gray-900">{order.contact_name}</span>
              {order.contact_email && <span>{order.contact_email}</span>}
              {order.contact_phone && <span>Tél : {order.contact_phone}</span>}
            </div>
          </div>
        )}
      </div>

      {/* Items with printer routing & print status */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50">
                <th className="px-4 py-3 pl-5 text-left text-xs font-semibold uppercase tracking-wider text-gray-400">Article</th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-400">Imprimante / Poste</th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-400">Envoi</th>
                <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-400">Qté</th>
                <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-400">Prix U.</th>
                <th className="px-4 py-3 pr-5 text-right text-xs font-semibold uppercase tracking-wider text-gray-400">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {routedItems.map(({ item: it, familyName, printerName }) => (
                <tr key={it.id} className="bg-white">
                  <td className="px-4 py-3 pl-5 text-gray-900">
                    <div className="font-medium">{it.description}</div>
                    {familyName && <div className="text-xs text-gray-400">{familyName}</div>}
                  </td>
                  <td className="px-4 py-3">
                    {printerName ? (
                      <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-700">
                        <Printer className="h-3 w-3" />
                        {printerName}
                      </span>
                    ) : (
                      <span className="text-xs text-gray-400">Par défaut</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {it.printed_at ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Envoyé à{' '}
                        {new Date(it.printed_at).toLocaleTimeString('fr-FR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                        <Clock className="h-3 w-3" />
                        Nouveau — à envoyer
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums font-semibold text-gray-800">{it.quantity}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-gray-600">{fmt(it.unit_price)}</td>
                  <td className="px-4 py-3 pr-5 text-right tabular-nums font-semibold text-gray-900">{fmt(it.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-end gap-6 border-t border-gray-200 bg-gray-50 px-5 py-3">
          <div className="space-y-1 text-sm">
            <div className="flex justify-between gap-8 text-gray-500">
              <span>Sous-total HT</span>
              <span className="tabular-nums font-medium text-gray-800">{fmt(subtotal)}</span>
            </div>
            {rate > 0 && (
              <div className="flex justify-between gap-8 text-gray-500">
                <span>TVA ({rate}%)</span>
                <span className="tabular-nums font-medium text-gray-800">{fmt(taxAmt)}</span>
              </div>
            )}
            <div className="flex justify-between gap-8 border-t border-gray-300 pt-1 text-base font-bold text-gray-900">
              <span>Total TTC</span>
              <span className="tabular-nums">{fmt(total)}</span>
            </div>
          </div>
        </div>
      </div>

      {order.notes && (
        <div className="rounded-xl border border-gray-200 bg-white p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">Notes</p>
          <p className="mt-2 text-sm text-gray-600 whitespace-pre-wrap">{order.notes}</p>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap justify-end gap-3 pb-4">
        {order.status === 'brouillon' && canValidate && onValidate && (
          <button
            onClick={handleValidate}
            disabled={acting}
            className="flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 active:scale-95 transition disabled:opacity-50"
          >
            {acting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Valider la commande
          </button>
        )}
        {order.status === 'validee' && onConvert && (
          <button
            onClick={handleConvert}
            disabled={acting}
            className="flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 active:scale-95 transition disabled:opacity-50"
          >
            {acting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
            Convertir en facture
          </button>
        )}
      </div>

      {/* Hidden A4 print area for PDF export */}
      <div id="order-a4-print" className="hidden">
        <OrderA4Print order={order} settings={settings} />
      </div>

      {/* Per-printer dispatch modal */}
      {dispatchMode && (
        <KitchenDispatchModal
          order={order}
          reprintAll={dispatchMode === 'all'}
          products={products}
          families={families}
          settings={settings}
          onMarkItemsPrinted={handleMarkPrinted}
          onClose={() => {
            setDispatchMode(null);
            void reloadOrder();
          }}
        />
      )}
    </div>
  );
}
