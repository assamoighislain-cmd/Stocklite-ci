import jsPDF from 'jspdf';
import autoTable, { type RowInput, type CellDef, type Styles } from 'jspdf-autotable';
import type { Product } from '../types';
import { fmtQty } from './format';

export interface StockFamilyGroupInfo {
  id: string;
  name: string;
  color: string;
  sort_order: number;
}

export interface StockPdfPriceType {
  id: string;
  name: string;
}

export interface StockReportPdfOptions {
  mode: 'standard' | 'commercial';
  products: Product[];
  familyMap: Map<string, StockFamilyGroupInfo>;
  priceTypes: StockPdfPriceType[];
  currency: string;
  companyName?: string;
  locationLabel: string;
  filterLabel: string;
  familyFilterLabel?: string | null;
  searchQuery?: string;
  showPurchasePrice: boolean;
  filename: string;
}

/**
 * Normalizes characters not supported by jsPDF built-in Helvetica (WinAnsi/ISO-8859-1)
 * and collapses narrow/non-breaking spaces so numbers never render with garbled glyphs.
 */
function pdfSafe(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/[\u202F\u00A0]/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u0153/g, 'oe')
    .replace(/\u0152/g, 'OE');
}

function fmtNum(n: number, maxFrac = 0): string {
  return pdfSafe(
    new Intl.NumberFormat('fr-FR', { maximumFractionDigits: maxFrac }).format(n),
  );
}

function fmtQtySafe(n: number): string {
  return pdfSafe(fmtQty(n));
}

function fmtWeight(n: number): string {
  return `${fmtNum(n, 2)} kg`;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [100, 116, 139];
}

interface InternalGroup {
  key: string;
  name: string;
  color: string;
  sort_order: number;
  isNone: boolean;
  items: Product[];
}

/**
 * Vector PDF layout engine powered by jsPDF + jspdf-autotable.
 * - "commercial" mode (État com PDF): always A4 PORTRAIT, compact non-overlapping labels.
 * - "standard" mode (État PDF): A4 LANDSCAPE when financial columns are shown, PORTRAIT otherwise.
 */
export function exportStockReportPdf(opts: StockReportPdfOptions): void {
  const {
    mode,
    products,
    familyMap,
    priceTypes,
    currency,
    companyName,
    locationLabel,
    filterLabel,
    familyFilterLabel,
    searchQuery,
    showPurchasePrice,
    filename,
  } = opts;

  const isCommercial = mode === 'commercial';
  const showFinancialCols = !isCommercial && showPurchasePrice;
  const showCaCol = isCommercial || showFinancialCols;
  const orientation: 'portrait' | 'landscape' =
    isCommercial || !showFinancialCols ? 'portrait' : 'landscape';

  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 10;
  const marginTop = 11;
  const marginBottom = 14;
  const usableWidth = pageWidth - marginX * 2;

  const docTitle = isCommercial ? 'État commercial du stock' : 'État du stock';
  const nowStr = pdfSafe(
    new Date().toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }),
  );
  const safeCurrency = pdfSafe(currency);

  // Determine how to show boutique-specific price types without crowding labels
  const hasPriceTypes = priceTypes.length > 0;
  const useSingleDedicatedPt = hasPriceTypes && priceTypes.length === 1;
  const useStackedPts = hasPriceTypes && (isCommercial ? priceTypes.length >= 2 : priceTypes.length >= 3);
  const dedicatedPts = hasPriceTypes && !useStackedPts ? priceTypes : [];
  const extraPtCols = !hasPriceTypes ? 0 : useStackedPts ? 1 : dedicatedPts.length;

  // Group products by family (sorted by sort_order then name, "Sans famille" last)
  const groupedMap = new Map<string, InternalGroup>();
  for (const p of products) {
    const famInfo = p.family_id ? familyMap.get(p.family_id) : undefined;
    const key = famInfo ? famInfo.id : '__none';
    let grp = groupedMap.get(key);
    if (!grp) {
      grp = {
        key,
        name: famInfo ? famInfo.name : 'Sans famille',
        color: famInfo ? famInfo.color : '#94a3b8',
        sort_order: famInfo ? famInfo.sort_order : Number.MAX_SAFE_INTEGER,
        isNone: !famInfo,
        items: [],
      };
      groupedMap.set(key, grp);
    }
    grp.items.push(p);
  }
  const groups = Array.from(groupedMap.values()).sort((a, b) => {
    if (a.isNone !== b.isNone) return a.isNone ? 1 : -1;
    return a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'fr');
  });
  for (const grp of groups) {
    grp.items.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }

  // Pre-compute overall stats for KPI cards
  let totalPieces = 0;
  let totalWeight = 0;
  let totalStockVal = 0;
  let totalCaPot = 0;
  let totalMarge = 0;
  let countLow = 0;
  let countOut = 0;

  for (const p of products) {
    const isOut = p.track_stock && p.stock_quantity <= 0;
    const isLow = p.track_stock && p.stock_quantity > 0 && p.stock_quantity <= p.stock_min;
    if (isOut) countOut++;
    if (isLow) countLow++;
    if (p.track_stock) {
      const qtyPos = p.stock_quantity > 0 ? p.stock_quantity : 0;
      const w = p.weight != null && Number(p.weight) > 0 ? Number(p.weight) : 0;
      totalPieces += qtyPos;
      if (qtyPos > 0 && w > 0) totalWeight += qtyPos * w;
      totalStockVal += p.stock_quantity * p.purchase_price;
      totalCaPot += p.stock_quantity * p.price;
      totalMarge += p.stock_quantity * (p.price - p.purchase_price);
    }
  }

  // ── Header block (page 1) ──────────────────────────────────────
  let y = marginTop;
  if (companyName) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(pdfSafe(companyName).toUpperCase(), marginX, y + 3);
    y += 5;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.5);
  doc.setTextColor(15, 23, 42);
  doc.text(pdfSafe(docTitle).toUpperCase(), marginX, y + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(pdfSafe(`Édité le ${nowStr}`), pageWidth - marginX, y + 1, { align: 'right' });
  doc.text(pdfSafe(`Devise : ${safeCurrency}`), pageWidth - marginX, y + 4.8, { align: 'right' });
  y += 8.2;

  const metaParts = [
    `Boutique : ${locationLabel}`,
    `Filtre : ${filterLabel}`,
  ];
  if (familyFilterLabel) metaParts.push(`Famille : ${familyFilterLabel}`);
  if (searchQuery?.trim()) metaParts.push(`Recherche : "${searchQuery.trim()}"`);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  const metaLines = doc.splitTextToSize(pdfSafe(metaParts.join('  |  ')), usableWidth);
  doc.text(metaLines, marginX, y);
  y += metaLines.length * 3.8 + 1;

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 4;

  // ── KPI Cards ──────────────────────────────────────────────────
  const kpis: { label: string; value: string }[] = isCommercial
    ? [
        { label: 'RÉFÉRENCES', value: fmtNum(products.length) },
        { label: 'PIÈCES', value: fmtNum(totalPieces, 2) },
        { label: 'POIDS TOTAL', value: fmtWeight(totalWeight) },
        { label: `CA POTENTIEL (${safeCurrency})`, value: fmtNum(totalCaPot) },
      ]
    : [
        { label: 'RÉFÉRENCES', value: fmtNum(products.length) },
        { label: 'PIÈCES', value: fmtNum(totalPieces, 2) },
        { label: 'POIDS TOTAL', value: fmtWeight(totalWeight) },
        { label: 'BAS / RUPTURE', value: `${countLow} / ${countOut}` },
        ...(showFinancialCols
          ? [
              { label: `VALEUR ACHAT (${safeCurrency})`, value: fmtNum(totalStockVal) },
              { label: `CA POTENTIEL (${safeCurrency})`, value: fmtNum(totalCaPot) },
              { label: `MARGE POT. (${safeCurrency})`, value: fmtNum(totalMarge) },
            ]
          : []),
      ];

  const colsPerRow = 4;
  const cardGap = 3;
  const cardHeight = 12.5;
  const cardWidth = (usableWidth - cardGap * (colsPerRow - 1)) / colsPerRow;

  kpis.forEach((kpi, idx) => {
    const row = Math.floor(idx / colsPerRow);
    const col = idx % colsPerRow;
    const cx = marginX + col * (cardWidth + cardGap);
    const cy = y + row * (cardHeight + 2.5);

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.roundedRect(cx, cy, cardWidth, cardHeight, 1, 1, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.4);
    doc.setTextColor(100, 116, 139);
    doc.text(pdfSafe(kpi.label), cx + 2.8, cy + 4.3);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(pdfSafe(kpi.value), cx + 2.8, cy + 9.6);
  });

  const kpiRows = Math.ceil(kpis.length / colsPerRow);
  y += kpiRows * cardHeight + (kpiRows - 1) * 2.5 + 4;

  // ── Column Definitions (exact millimeter widths, zero crowding) ─
  // In commercial portrait we put unit weight subtly under Désignation to keep labels airy.
  const headLabels: string[] = [];
  const columnStyles: Record<number, Partial<Styles>> = {};
  let cIdx = 0;

  // #
  headLabels.push('#');
  columnStyles[cIdx++] = { cellWidth: isCommercial ? 7 : 8, halign: 'center' };

  // Désignation (auto absorbs remaining width cleanly)
  headLabels.push('Désignation');
  const nameColIdx = cIdx++;
  columnStyles[nameColIdx] = { cellWidth: 'auto', halign: 'left' };

  // Réf.
  headLabels.push('Réf.');
  columnStyles[cIdx++] = { cellWidth: isCommercial ? 19 : 22, halign: 'left', fontSize: 6.5 };

  // Poids U. (only in landscape standard where there is generous horizontal room)
  if (!isCommercial && showFinancialCols) {
    headLabels.push('Poids U.');
    columnStyles[cIdx++] = { cellWidth: 16, halign: 'right' };
  }

  // Poids tot.
  headLabels.push(isCommercial ? 'Poids (kg)' : 'Poids tot.');
  const weightColIdx = cIdx++;
  columnStyles[weightColIdx] = { cellWidth: isCommercial ? 18 : 19, halign: 'right' };

  // Stock
  headLabels.push('Stock');
  const stockColIdx = cIdx++;
  columnStyles[stockColIdx] = { cellWidth: isCommercial ? 14 : 15, halign: 'right', fontStyle: 'bold' };

  // Seuil (standard only)
  if (!isCommercial) {
    headLabels.push('Seuil');
    columnStyles[cIdx++] = { cellWidth: 13, halign: 'right' };
  }

  // P. vente
  headLabels.push('P. vente');
  columnStyles[cIdx++] = { cellWidth: isCommercial ? 22 : 21, halign: 'right' };

  // Specific price types
  if (extraPtCols > 0) {
    if (useStackedPts) {
      headLabels.push('Autres tarifs');
      columnStyles[cIdx++] = {
        cellWidth: isCommercial ? 33 : 36,
        halign: 'left',
        fontSize: 6.3,
      };
    } else {
      for (const pt of dedicatedPts) {
        const shortName = pt.name.length > 14 ? `${pt.name.slice(0, 13)}.` : pt.name;
        headLabels.push(pdfSafe(shortName));
        columnStyles[cIdx++] = {
          cellWidth: useSingleDedicatedPt ? (isCommercial ? 22 : 21) : 20,
          halign: 'right',
        };
      }
    }
  }

  // Financial columns (standard + showPurchasePrice)
  let valStockColIdx = -1;
  let caColIdx = -1;
  let margeColIdx = -1;

  if (showFinancialCols) {
    headLabels.push('P. achat');
    columnStyles[cIdx++] = { cellWidth: 20, halign: 'right' };

    headLabels.push('Val. stock');
    valStockColIdx = cIdx++;
    columnStyles[valStockColIdx] = { cellWidth: 23, halign: 'right' };
  }

  if (showCaCol) {
    headLabels.push('CA pot.');
    caColIdx = cIdx++;
    columnStyles[caColIdx] = { cellWidth: isCommercial ? 25 : 23, halign: 'right' };
  }

  if (showFinancialCols) {
    headLabels.push('Marge U.');
    margeColIdx = cIdx++;
    columnStyles[margeColIdx] = { cellWidth: 24, halign: 'right' };
  }

  // Statut (standard only)
  if (!isCommercial) {
    headLabels.push('Statut');
    columnStyles[cIdx++] = { cellWidth: 16, halign: 'center' };
  }

  const totalCols = headLabels.length;
  const labelSpan = 3; // #, Désignation, Réf.
  const hasUnitWeightCol = !isCommercial && showFinancialCols;

  // Map row index -> family color for drawing crisp vector dots on group header rows
  const groupDotColors = new Map<number, [number, number, number]>();

  // ── Build Table Body ───────────────────────────────────────────
  const bodyRows: RowInput[] = [];
  let itemNum = 0;

  for (const grp of groups) {
    let grpPieces = 0;
    let grpWeight = 0;
    let grpStockVal = 0;
    let grpCaPot = 0;
    let grpMarge = 0;

    // Family Header Row
    const headerRowIndex = bodyRows.length;
    groupDotColors.set(headerRowIndex, hexToRgb(grp.color));
    bodyRows.push([
      {
        content: pdfSafe(`    ${grp.name.toUpperCase()}  (${grp.items.length} réf.)`),
        colSpan: totalCols,
        styles: {
          fillColor: [241, 245, 249],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          fontSize: isCommercial ? 7.3 : 7.5,
          cellPadding: { top: 2.2, right: 2.5, bottom: 2.2, left: 2.5 },
          halign: 'left',
          lineColor: [148, 163, 184],
          lineWidth: { top: 0.35, bottom: 0.2, left: 0, right: 0 },
        },
      },
    ]);

    for (const p of grp.items) {
      itemNum++;
      const isOut = p.track_stock && p.stock_quantity <= 0;
      const isLow = p.track_stock && p.stock_quantity > 0 && p.stock_quantity <= p.stock_min;
      const qtyPos = p.track_stock && p.stock_quantity > 0 ? p.stock_quantity : 0;
      const unitWeight = p.weight != null && Number(p.weight) > 0 ? Number(p.weight) : 0;
      const lineWeight = qtyPos > 0 && unitWeight > 0 ? qtyPos * unitWeight : 0;
      const stockVal = p.track_stock ? p.stock_quantity * p.purchase_price : 0;
      const caPot = p.track_stock ? p.stock_quantity * p.price : 0;
      const margeProd = p.track_stock ? p.stock_quantity * (p.price - p.purchase_price) : 0;
      const margeUnit = p.price > 0 && p.purchase_price > 0 ? p.price - p.purchase_price : 0;
      const margePct = p.price > 0 && p.purchase_price > 0 ? ((p.price - p.purchase_price) / p.price) * 100 : 0;

      grpPieces += qtyPos;
      grpWeight += lineWeight;
      grpStockVal += stockVal;
      grpCaPot += caPot;
      grpMarge += margeProd;

      const metaSuffix: string[] = [];
      if (p.unit) metaSuffix.push(p.unit);
      if ((isCommercial || !hasUnitWeightCol) && unitWeight > 0) {
        metaSuffix.push(`${fmtQtySafe(unitWeight)} kg/u`);
      }
      const nameText = pdfSafe(
        metaSuffix.length > 0 ? `${p.name} (${metaSuffix.join(' - ')})` : p.name,
      );

      const rowCells: CellDef[] = [
        { content: String(itemNum), styles: { textColor: [100, 116, 139] } },
        { content: nameText, styles: { textColor: [15, 23, 42] } },
        { content: pdfSafe(p.reference || '-'), styles: { textColor: [71, 85, 105] } },
      ];

      if (hasUnitWeightCol) {
        rowCells.push({
          content: unitWeight > 0 ? `${fmtQtySafe(unitWeight)} kg` : '-',
          styles: { textColor: [71, 85, 105] },
        });
      }

      rowCells.push({
        content: lineWeight > 0 ? fmtNum(lineWeight, 2) + (isCommercial ? '' : ' kg') : '-',
        styles: { textColor: lineWeight > 0 ? [55, 48, 163] : [148, 163, 184] },
      });

      rowCells.push({
        content: p.track_stock ? fmtQtySafe(p.stock_quantity) : '-',
        styles: {
          textColor: isOut ? [185, 28, 28] : !isCommercial && isLow ? [146, 64, 14] : [15, 23, 42],
        },
      });

      if (!isCommercial) {
        rowCells.push({
          content: p.track_stock ? fmtQtySafe(p.stock_min) : '-',
          styles: { textColor: [100, 116, 139] },
        });
      }

      rowCells.push({ content: p.price > 0 ? fmtNum(p.price) : '-' });

      if (extraPtCols > 0) {
        if (useStackedPts) {
          const allowed = new Set(priceTypes.map(pt => pt.id));
          const items = (p.prices ?? []).filter(pr => allowed.has(pr.price_type_id) && pr.price > 0);
          const stacked = items.length === 0
            ? '-'
            : items.map(pr => `${pdfSafe(pr.price_type?.name ?? '')}: ${fmtNum(pr.price)}`).join('\n');
          rowCells.push({ content: stacked, styles: { textColor: [51, 65, 85] } });
        } else {
          for (const pt of dedicatedPts) {
            const match = (p.prices ?? []).find(pr => pr.price_type_id === pt.id);
            rowCells.push({
              content: match && match.price > 0 ? fmtNum(match.price) : '-',
              styles: { textColor: [71, 85, 105] },
            });
          }
        }
      }

      if (showFinancialCols) {
        rowCells.push({ content: p.purchase_price > 0 ? fmtNum(p.purchase_price) : '-' });
        rowCells.push({
          content: p.track_stock && p.purchase_price > 0 ? fmtNum(stockVal) : '-',
          styles: { fontStyle: 'bold' },
        });
      }

      if (showCaCol) {
        rowCells.push({ content: p.track_stock && p.price > 0 ? fmtNum(caPot) : '-' });
      }

      if (showFinancialCols) {
        rowCells.push({
          content: margeUnit > 0 ? `${fmtNum(margeUnit)} (${margePct.toFixed(0)}%)` : '-',
        });
      }

      if (!isCommercial) {
        const stateLabel = !p.track_stock ? 'Non suivi' : isOut ? 'Rupture' : isLow ? 'Bas' : 'OK';
        rowCells.push({
          content: stateLabel,
          styles: {
            fontStyle: 'bold',
            fontSize: 6.4,
            textColor: !p.track_stock
              ? [100, 116, 139]
              : isOut
                ? [185, 28, 28]
                : isLow
                  ? [146, 64, 14]
                  : [21, 128, 61],
          },
        });
      }

      bodyRows.push(rowCells);
    }

    // Family Subtotal Row
    const subStyles: Partial<Styles> = {
      fillColor: [248, 250, 252],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: isCommercial ? 6.9 : 7,
      lineColor: [148, 163, 184],
      lineWidth: { top: 0.2, bottom: 0.3, left: 0, right: 0 },
    };

    const subRow: CellDef[] = [
      {
        content: pdfSafe(`Sous-total ${grp.name} (${grp.items.length} réf.)`),
        colSpan: labelSpan,
        styles: { ...subStyles, halign: 'right' },
      },
    ];
    if (hasUnitWeightCol) subRow.push({ content: '', styles: subStyles });
    subRow.push({
      content: grpWeight > 0 ? fmtNum(grpWeight, 2) + (isCommercial ? '' : ' kg') : '-',
      styles: { ...subStyles, halign: 'right' },
    });
    subRow.push({ content: fmtNum(grpPieces, 2), styles: { ...subStyles, halign: 'right' } });
    if (!isCommercial) subRow.push({ content: '', styles: subStyles });
    subRow.push({ content: '', styles: subStyles });
    for (let i = 0; i < extraPtCols; i++) subRow.push({ content: '', styles: subStyles });
    if (showFinancialCols) {
      subRow.push({ content: '', styles: subStyles });
      subRow.push({ content: fmtNum(grpStockVal), styles: { ...subStyles, halign: 'right' } });
    }
    if (showCaCol) {
      subRow.push({ content: fmtNum(grpCaPot), styles: { ...subStyles, halign: 'right' } });
    }
    if (showFinancialCols) {
      subRow.push({ content: fmtNum(grpMarge), styles: { ...subStyles, halign: 'right' } });
    }
    if (!isCommercial) subRow.push({ content: '', styles: subStyles });

    bodyRows.push(subRow);
  }

  // Grand Total Row appended at end of body so it only renders on the last page
  if (products.length > 0) {
    const totStyles: Partial<Styles> = {
      fillColor: [226, 232, 240],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: isCommercial ? 7.3 : 7.4,
      lineColor: [15, 23, 42],
      lineWidth: { top: 0.45, bottom: 0.45, left: 0, right: 0 },
      cellPadding: { top: 2.3, right: 2, bottom: 2.3, left: 2 },
    };
    const totRow: CellDef[] = [
      {
        content: pdfSafe(`TOTAL GENERAL (${products.length} réf.)`),
        colSpan: labelSpan,
        styles: { ...totStyles, halign: 'right' },
      },
    ];
    if (hasUnitWeightCol) totRow.push({ content: '', styles: totStyles });
    totRow.push({
      content: totalWeight > 0 ? fmtNum(totalWeight, 2) + (isCommercial ? '' : ' kg') : '-',
      styles: { ...totStyles, halign: 'right' },
    });
    totRow.push({ content: fmtNum(totalPieces, 2), styles: { ...totStyles, halign: 'right' } });
    if (!isCommercial) totRow.push({ content: '', styles: totStyles });
    totRow.push({ content: '', styles: totStyles });
    for (let i = 0; i < extraPtCols; i++) totRow.push({ content: '', styles: totStyles });
    if (showFinancialCols) {
      totRow.push({ content: '', styles: totStyles });
      totRow.push({ content: fmtNum(totalStockVal), styles: { ...totStyles, halign: 'right' } });
    }
    if (showCaCol) {
      totRow.push({ content: fmtNum(totalCaPot), styles: { ...totStyles, halign: 'right' } });
    }
    if (showFinancialCols) {
      totRow.push({ content: fmtNum(totalMarge), styles: { ...totStyles, halign: 'right' } });
    }
    if (!isCommercial) totRow.push({ content: '', styles: totStyles });
    bodyRows.push(totRow);
  }

  // Note under table reminding currency is expressed cleanly without cluttering cells
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(6.6);
  doc.setTextColor(100, 116, 139);
  doc.text(pdfSafe(`Montants exprimés en ${safeCurrency}.`), marginX, y - 0.8);

  // Track actual bottom Y in case a bundler/version doesn't populate doc.lastAutoTable.finalY
  let fallbackFinalY = y + 20;
  let fallbackLastPage = 1;

  // ── Render Table via jspdf-autotable ───────────────────────────
  autoTable(doc, {
    startY: y + 0.5,
    margin: { left: marginX, right: marginX, top: marginTop, bottom: marginBottom },
    head: [headLabels.map(pdfSafe)],
    body: bodyRows,
    showHead: 'everyPage',
    rowPageBreak: 'avoid',
    theme: 'plain',
    styles: {
      font: 'helvetica',
      fontSize: isCommercial ? 7 : 6.9,
      cellPadding: { top: 1.7, right: 1.6, bottom: 1.7, left: 1.6 },
      overflow: 'linebreak',
      valign: 'middle',
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: { bottom: 0.15 },
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: isCommercial ? 6.8 : 6.7,
      cellPadding: { top: 2.2, right: 1.6, bottom: 2.2, left: 1.6 },
      lineColor: [15, 23, 42],
      lineWidth: { top: 0.4, bottom: 0.4 },
      valign: 'bottom',
    },
    columnStyles,
    didParseCell(data) {
      if (data.section === 'head') {
        const targetAlign = columnStyles[data.column.index]?.halign;
        if (targetAlign) data.cell.styles.halign = targetAlign;
      }
    },
    didDrawCell(data) {
      if (data.section === 'body') {
        const currentPage = doc.getNumberOfPages();
        const cellBottom = data.cell.y + data.cell.height;
        if (currentPage > fallbackLastPage || (currentPage === fallbackLastPage && cellBottom > fallbackFinalY)) {
          fallbackLastPage = currentPage;
          fallbackFinalY = cellBottom;
        }
        if (data.column.index === 0) {
          const rgb = groupDotColors.get(data.row.index);
          if (rgb) {
            doc.setFillColor(rgb[0], rgb[1], rgb[2]);
            doc.circle(data.cell.x + 2.8, data.cell.y + data.cell.height / 2, 1.05, 'F');
          }
        }
      }
    },
  });

  // ── Signature Boxes (crisp, high-contrast, always on last page) ─
  const totalPagesAfterTable = doc.getNumberOfPages();
  doc.setPage(totalPagesAfterTable);
  const autoFinalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY;
  const lastTableY = typeof autoFinalY === 'number' && autoFinalY > 0 ? autoFinalY : fallbackFinalY;
  let sigY = lastTableY + 8;
  const sigBoxHeight = 24;
  let sigOnFreshPage = false;
  if (sigY + sigBoxHeight > pageHeight - marginBottom) {
    doc.addPage();
    sigY = marginTop + 10;
    sigOnFreshPage = true;
  }

  if (sigOnFreshPage) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(pdfSafe(`VALIDATION ET SIGNATURES - ${docTitle.toUpperCase()}`), marginX, marginTop + 4);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.35);
    doc.line(marginX, marginTop + 6, pageWidth - marginX, marginTop + 6);
  }

  const sigTitles: { title: string; highlight?: boolean }[] = isCommercial
    ? [
        { title: 'Établi par (Magasinier)' },
        { title: 'Signature du commercial', highlight: true },
        { title: 'Contrôlé par (Responsable)' },
      ]
    : [
        { title: 'Établi par (Magasinier / Gestionnaire)' },
        { title: 'Contrôlé et validé par (Responsable)' },
      ];
  const sigGap = isCommercial ? 5 : 8;
  const sigWidth = (usableWidth - sigGap * (sigTitles.length - 1)) / sigTitles.length;
  sigTitles.forEach((box, i) => {
    const sx = marginX + i * (sigWidth + sigGap);
    if (box.highlight) {
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.55);
      doc.rect(sx, sigY, sigWidth, sigBoxHeight, 'FD');
    } else {
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(71, 85, 105);
      doc.setLineWidth(0.4);
      doc.rect(sx, sigY, sigWidth, sigBoxHeight, 'FD');
    }
    // Header divider line inside box
    doc.setDrawColor(box.highlight ? 148 : 203, box.highlight ? 163 : 213, box.highlight ? 184 : 225);
    doc.setLineWidth(0.2);
    doc.line(sx, sigY + 6.8, sx + sigWidth, sigY + 6.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isCommercial ? 7.1 : 7.4);
    doc.setTextColor(15, 23, 42);
    doc.text(pdfSafe(box.title).toUpperCase(), sx + sigWidth / 2, sigY + 4.7, {
      align: 'center',
      maxWidth: sigWidth - 4,
    });

    // Subtle handwritten signature guide line
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.2);
    doc.line(sx + 4, sigY + sigBoxHeight - 5.2, sx + sigWidth - 4, sigY + sigBoxHeight - 5.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.3);
    doc.setTextColor(71, 85, 105);
    doc.text('Nom, date et signature', sx + sigWidth / 2, sigY + sigBoxHeight - 2, {
      align: 'center',
    });
  });

  // ── Running Footer on Every Page ───────────────────────────────
  const pageCount = doc.getNumberOfPages();
  const footerLeft = pdfSafe(
    `${companyName ? `${companyName} - ` : ''}${docTitle} (${locationLabel}) - ${products.length} réf. - ${fmtWeight(totalWeight)}`,
  );
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 9.5, pageWidth - marginX, pageHeight - 9.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(footerLeft, marginX, pageHeight - 5.8);
    const rightLabel =
      isCommercial && pageCount > 1 && p < pageCount
        ? pdfSafe(`Page ${p} / ${pageCount}  -  Signatures p. ${pageCount}`)
        : `Page ${p} / ${pageCount}`;
    doc.text(rightLabel, pageWidth - marginX, pageHeight - 5.8, { align: 'right' });
  }

  doc.save(filename);
}
