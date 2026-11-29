import type { CompanySettings } from '../types';
import { exportHtmlToPdf } from './pdf';
import { printDocument } from './printEngine';
import {
  JOURNAL_META,
  type GeneralLedgerAccount,
  type JournalEntry,
  type SyscohadaBalanceSheet,
  type SyscohadaIncomeStatement,
  type TrialBalanceResult,
} from './syscohada';

/* ═══════════════════════════════════════════════════════════════════════
   DOCUMENTS COMPTABLES OFFICIELS SYSCOHADA RÉVISÉ (FOND BLANC #FFFFFF)
   Impression A4, Export PDF & Export CSV (UTF-8 BOM / Excel FR)
   ═══════════════════════════════════════════════════════════════════════ */

function esc(str: string | null | undefined): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(n: number): string {
  const val = Math.round(Number(n) || 0);
  if (val === 0) return '—';
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(val);
}

function fmtNumStrict(n: number): string {
  const val = Math.round(Number(n) || 0);
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(val);
}

function fmtDateFr(iso: string): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

const WHITE_DOC_CSS = `
  * { box-sizing: border-box; }
  html, body, .doc-page {
    background: #ffffff !important;
    color: #0f172a;
    font-family: 'Plus Jakarta Sans', -apple-system, 'Segoe UI', system-ui, sans-serif;
    font-size: 10.5px;
    line-height: 1.4;
  }
  .ohada-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 2px solid #0f172a;
    padding-bottom: 10px;
    margin-bottom: 14px;
    background: #ffffff;
  }
  .ohada-company h1 {
    margin: 0 0 3px 0;
    font-size: 15px;
    font-weight: 800;
    letter-spacing: -0.01em;
    color: #0f172a;
  }
  .ohada-company p {
    margin: 0;
    font-size: 9.5px;
    color: #475569;
  }
  .ohada-meta {
    text-align: right;
  }
  .ohada-doc-title {
    margin: 0 0 3px 0;
    font-size: 13px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.03em;
    color: #0f172a;
  }
  .ohada-doc-sub {
    margin: 0;
    font-size: 9.5px;
    color: #475569;
  }
  .ohada-badge {
    display: inline-block;
    margin-top: 4px;
    padding: 2px 7px;
    border: 1px solid #0f172a;
    font-size: 8.5px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    background: #ffffff;
    color: #0f172a;
  }
  table.ohada-table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 14px;
    background: #ffffff;
  }
  table.ohada-table th {
    border-top: 1.5px solid #0f172a;
    border-bottom: 1.5px solid #0f172a;
    padding: 6px 6px;
    text-align: left;
    font-size: 9px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #0f172a;
    background: #ffffff;
  }
  table.ohada-table th.num,
  table.ohada-table td.num {
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  table.ohada-table th.center,
  table.ohada-table td.center {
    text-align: center;
  }
  table.ohada-table td {
    padding: 5px 6px;
    border-bottom: 1px solid #e2e8f0;
    vertical-align: top;
    background: #ffffff;
  }
  table.ohada-table tr.subtotal td {
    border-top: 1px solid #0f172a;
    border-bottom: 1px solid #0f172a;
    font-weight: 700;
    color: #0f172a;
    background: #ffffff;
  }
  table.ohada-table tr.grand-total td {
    border-top: 2px solid #0f172a;
    border-bottom: 2px solid #0f172a;
    font-weight: 800;
    font-size: 11px;
    color: #0f172a;
    background: #ffffff;
  }
  .section-heading {
    font-size: 11px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin: 14px 0 6px 0;
    padding-bottom: 3px;
    border-bottom: 1.5px solid #0f172a;
    color: #0f172a;
    background: #ffffff;
  }
  .ledger-block {
    margin-bottom: 14px;
    border: 1px solid #cbd5e1;
    padding: 8px 10px;
    background: #ffffff;
  }
  .ledger-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    border-bottom: 1px solid #0f172a;
    padding-bottom: 4px;
    margin-bottom: 6px;
  }
  .ledger-head strong {
    font-size: 11px;
    color: #0f172a;
  }
  .ledger-head span {
    font-size: 9.5px;
    color: #334155;
    font-variant-numeric: tabular-nums;
  }
  .ohada-footer {
    margin-top: 16px;
    padding-top: 8px;
    border-top: 1px solid #cbd5e1;
    display: flex;
    justify-content: space-between;
    font-size: 8.5px;
    color: #64748b;
    background: #ffffff;
  }
  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 9.5px;
  }
`;

function buildDocHeader(
  settings: CompanySettings | null,
  title: string,
  periodLabel: string,
  currency: string,
): string {
  const company = settings?.name || 'Entreprise';
  const ncc = settings?.fne_ncc || settings?.tax_id || '';
  const addr = [settings?.address, settings?.city].filter(Boolean).join(' — ');
  const contact = [settings?.phone, settings?.email].filter(Boolean).join(' · ');

  return `
    <div class="ohada-header">
      <div class="ohada-company">
        <h1>${esc(company)}</h1>
        ${ncc ? `<p>NCC / NIF : ${esc(ncc)}</p>` : ''}
        ${addr ? `<p>${esc(addr)}</p>` : ''}
        ${contact ? `<p>${esc(contact)}</p>` : ''}
      </div>
      <div class="ohada-meta">
        <div class="ohada-doc-title">${esc(title)}</div>
        <p class="ohada-doc-sub">Période : ${esc(periodLabel)} &nbsp;|&nbsp; Devise : ${esc(currency)}</p>
        <div class="ohada-badge">SYSCOHADA RÉVISÉ (AUDCIF)</div>
      </div>
    </div>
  `;
}

function buildDocFooter(extraLeft = ''): string {
  const printedAt = new Date().toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `
    <div class="ohada-footer">
      <span>${esc(extraLeft || 'Conforme au Plan Comptable Général OHADA — Système Normal')}</span>
      <span>Édité le ${esc(printedAt)}</span>
    </div>
  `;
}

/* ── 1. Compte de Résultat SYSCOHADA (TA → XI) ────────────────────── */

export function buildIncomeStatementHtml(
  stmt: SyscohadaIncomeStatement,
  settings: CompanySettings | null,
  periodLabel: string,
  currency: string,
): string {
  const rows = stmt.lines.map(l => {
    const cls = l.isFinal ? 'grand-total' : l.isSubtotal ? 'subtotal' : '';
    const amountStr = l.isFinal || l.isSubtotal ? fmtNumStrict(l.amount) : fmtNum(l.amount);
    return `
      <tr class="${cls}">
        <td class="mono center" style="width:38px">${esc(l.ref)}</td>
        <td>${esc(l.label)}</td>
        <td class="mono center" style="width:76px">${esc(l.accounts || '—')}</td>
        <td class="center" style="width:28px">${esc(l.sign)}</td>
        <td class="num" style="width:110px">${amountStr}</td>
      </tr>
    `;
  }).join('');

  return `
    ${buildDocHeader(settings, 'Compte de Résultat — Système Normal', periodLabel, currency)}
    <table class="ohada-table">
      <thead>
        <tr>
          <th class="center">Réf.</th>
          <th>Libellés (Soldes Intermédiaires de Gestion)</th>
          <th class="center">Comptes</th>
          <th class="center">Signe</th>
          <th class="num">Montant (${esc(currency)})</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    ${buildDocFooter(`Total Produits : ${fmtNumStrict(stmt.totalProduits)} ${currency} · Total Charges : ${fmtNumStrict(stmt.totalCharges)} ${currency}`)}
  `;
}

export function printSyscohadaIncomeStatement(
  stmt: SyscohadaIncomeStatement,
  settings: CompanySettings | null,
  periodLabel: string,
  currency: string,
) {
  const html = buildIncomeStatementHtml(stmt, settings, periodLabel, currency);
  printDocument(html, {
    format: 'a4',
    title: `Compte de Resultat SYSCOHADA - ${periodLabel}`,
    extraStyle: WHITE_DOC_CSS,
  });
}

export async function exportSyscohadaIncomeStatementPdf(
  stmt: SyscohadaIncomeStatement,
  settings: CompanySettings | null,
  periodLabel: string,
  currency: string,
) {
  const html = `<style>${WHITE_DOC_CSS}</style>${buildIncomeStatementHtml(stmt, settings, periodLabel, currency)}`;
  const slug = periodLabel.replace(/\s+/g, '_');
  await exportHtmlToPdf(html, `Compte_Resultat_SYSCOHADA_${slug}.pdf`, 'a4');
}

/* ── 2. Bilan SYSCOHADA (Actif AD–BZ / Passif CA–DZ) ──────────────── */

export function buildBalanceSheetHtml(
  bs: SyscohadaBalanceSheet,
  settings: CompanySettings | null,
  periodLabel: string,
  closingDate: string,
  currency: string,
): string {
  const actifRows = bs.actif.map(l => {
    const cls = l.isTotal ? 'grand-total' : l.isSubtotal ? 'subtotal' : '';
    const hasBrut = typeof l.brut === 'number';
    return `
      <tr class="${cls}">
        <td class="mono center" style="width:36px">${esc(l.ref)}</td>
        <td>${esc(l.label)}</td>
        <td class="mono center" style="width:68px">${esc(l.accounts || '—')}</td>
        <td class="num" style="width:86px">${hasBrut ? fmtNum(l.brut ?? 0) : '—'}</td>
        <td class="num" style="width:80px">${hasBrut ? fmtNum(l.amort ?? 0) : '—'}</td>
        <td class="num" style="width:94px">${l.isTotal || l.isSubtotal ? fmtNumStrict(l.net) : fmtNum(l.net)}</td>
      </tr>
    `;
  }).join('');

  const passifRows = bs.passif.map(l => {
    const cls = l.isTotal ? 'grand-total' : l.isSubtotal ? 'subtotal' : '';
    return `
      <tr class="${cls}">
        <td class="mono center" style="width:36px">${esc(l.ref)}</td>
        <td>${esc(l.label)}</td>
        <td class="mono center" style="width:76px">${esc(l.accounts || '—')}</td>
        <td class="num" style="width:110px">${l.isTotal || l.isSubtotal ? fmtNumStrict(l.net) : fmtNum(l.net)}</td>
      </tr>
    `;
  }).join('');

  return `
    ${buildDocHeader(settings, `Bilan Comptable au ${fmtDateFr(closingDate)}`, periodLabel, currency)}
    <div class="section-heading">ACTIF</div>
    <table class="ohada-table">
      <thead>
        <tr>
          <th class="center">Réf.</th>
          <th>Postes d’Actif</th>
          <th class="center">Comptes</th>
          <th class="num">Brut</th>
          <th class="num">Amort.</th>
          <th class="num">Net (${esc(currency)})</th>
        </tr>
      </thead>
      <tbody>${actifRows}</tbody>
    </table>

    <div class="section-heading">PASSIF</div>
    <table class="ohada-table">
      <thead>
        <tr>
          <th class="center">Réf.</th>
          <th>Postes de Passif</th>
          <th class="center">Comptes</th>
          <th class="num">Montant (${esc(currency)})</th>
        </tr>
      </thead>
      <tbody>${passifRows}</tbody>
    </table>
    ${buildDocFooter(`Équilibre Actif / Passif : ${bs.isBalanced ? 'VÉRIFIÉ' : 'ÉCART DÉTECTÉ'} — Total Actif : ${fmtNumStrict(bs.totalActif)} ${currency} | Total Passif : ${fmtNumStrict(bs.totalPassif)} ${currency}`)}
  `;
}

export function printSyscohadaBalanceSheet(
  bs: SyscohadaBalanceSheet,
  settings: CompanySettings | null,
  periodLabel: string,
  closingDate: string,
  currency: string,
) {
  const html = buildBalanceSheetHtml(bs, settings, periodLabel, closingDate, currency);
  printDocument(html, {
    format: 'a4',
    title: `Bilan SYSCOHADA - ${periodLabel}`,
    extraStyle: WHITE_DOC_CSS,
  });
}

export async function exportSyscohadaBalanceSheetPdf(
  bs: SyscohadaBalanceSheet,
  settings: CompanySettings | null,
  periodLabel: string,
  closingDate: string,
  currency: string,
) {
  const html = `<style>${WHITE_DOC_CSS}</style>${buildBalanceSheetHtml(bs, settings, periodLabel, closingDate, currency)}`;
  const slug = periodLabel.replace(/\s+/g, '_');
  await exportHtmlToPdf(html, `Bilan_SYSCOHADA_${slug}.pdf`, 'a4');
}

/* ── 3. Balance Générale à 6 colonnes ─────────────────────────────── */

export function buildTrialBalanceHtml(
  tb: TrialBalanceResult,
  settings: CompanySettings | null,
  periodLabel: string,
  currency: string,
): string {
  const rows = tb.rows.map(r => `
    <tr>
      <td class="mono" style="width:52px">${esc(r.account)}</td>
      <td>${esc(r.label)}</td>
      <td class="num">${fmtNum(r.openDebit)}</td>
      <td class="num">${fmtNum(r.openCredit)}</td>
      <td class="num">${fmtNum(r.periodDebit)}</td>
      <td class="num">${fmtNum(r.periodCredit)}</td>
      <td class="num">${fmtNum(r.closeDebit)}</td>
      <td class="num">${fmtNum(r.closeCredit)}</td>
    </tr>
  `).join('');

  return `
    ${buildDocHeader(settings, 'Balance Générale des Comptes (6 Colonnes)', periodLabel, currency)}
    <table class="ohada-table">
      <thead>
        <tr>
          <th rowspan="2">N° Cpte</th>
          <th rowspan="2">Intitulé du compte</th>
          <th class="center" colspan="2">Soldes d’ouverture</th>
          <th class="center" colspan="2">Mouvements période</th>
          <th class="center" colspan="2">Soldes de clôture</th>
        </tr>
        <tr>
          <th class="num">Débit</th>
          <th class="num">Crédit</th>
          <th class="num">Débit</th>
          <th class="num">Crédit</th>
          <th class="num">Débit</th>
          <th class="num">Crédit</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
        <tr class="grand-total">
          <td colspan="2">TOTAUX GÉNÉRAUX (${tb.rows.length} comptes)</td>
          <td class="num">${fmtNumStrict(tb.totals.openDebit)}</td>
          <td class="num">${fmtNumStrict(tb.totals.openCredit)}</td>
          <td class="num">${fmtNumStrict(tb.totals.periodDebit)}</td>
          <td class="num">${fmtNumStrict(tb.totals.periodCredit)}</td>
          <td class="num">${fmtNumStrict(tb.totals.closeDebit)}</td>
          <td class="num">${fmtNumStrict(tb.totals.closeCredit)}</td>
        </tr>
      </tbody>
    </table>
    ${buildDocFooter(`Contrôle d’équilibre Débit = Crédit : ${tb.isBalanced ? 'ÉQUILIBRÉE' : 'NON ÉQUILIBRÉE'}`)}
  `;
}

export function printTrialBalance(
  tb: TrialBalanceResult,
  settings: CompanySettings | null,
  periodLabel: string,
  currency: string,
) {
  const html = buildTrialBalanceHtml(tb, settings, periodLabel, currency);
  printDocument(html, {
    format: 'a4',
    title: `Balance Generale SYSCOHADA - ${periodLabel}`,
    extraStyle: WHITE_DOC_CSS,
  });
}

export async function exportTrialBalancePdf(
  tb: TrialBalanceResult,
  settings: CompanySettings | null,
  periodLabel: string,
  currency: string,
) {
  const html = `<style>${WHITE_DOC_CSS}</style>${buildTrialBalanceHtml(tb, settings, periodLabel, currency)}`;
  const slug = periodLabel.replace(/\s+/g, '_');
  await exportHtmlToPdf(html, `Balance_Generale_SYSCOHADA_${slug}.pdf`, 'a4');
}

/* ── 4. Livre-Journal ─────────────────────────────────────────────── */

export function buildJournalHtml(
  entries: JournalEntry[],
  settings: CompanySettings | null,
  periodLabel: string,
  currency: string,
  journalTitle = 'Livre-Journal Général',
): string {
  let totD = 0;
  let totC = 0;
  const rows = entries.flatMap(e =>
    e.lines.map((l, idx) => {
      totD += l.debit;
      totC += l.credit;
      return `
        <tr>
          <td class="mono" style="width:66px">${idx === 0 ? esc(fmtDateFr(e.date)) : ''}</td>
          <td class="mono center" style="width:32px">${idx === 0 ? esc(e.journal) : ''}</td>
          <td class="mono" style="width:76px">${idx === 0 ? esc(e.piece) : ''}</td>
          <td class="mono" style="width:48px">${esc(l.account)}</td>
          <td>${esc(l.label || e.label)} <span style="color:#64748b;font-size:9px">(${esc(l.accountLabel)})</span></td>
          <td class="num" style="width:86px">${fmtNum(l.debit)}</td>
          <td class="num" style="width:86px">${fmtNum(l.credit)}</td>
        </tr>
      `;
    }),
  ).join('');

  return `
    ${buildDocHeader(settings, journalTitle, periodLabel, currency)}
    <table class="ohada-table">
      <thead>
        <tr>
          <th>Date</th>
          <th class="center">Jnl</th>
          <th>Pièce</th>
          <th>Compte</th>
          <th>Libellé de l’écriture</th>
          <th class="num">Débit</th>
          <th class="num">Crédit</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
        <tr class="grand-total">
          <td colspan="5">TOTAUX LIVRE-JOURNAL (${entries.length} écritures)</td>
          <td class="num">${fmtNumStrict(totD)}</td>
          <td class="num">${fmtNumStrict(totC)}</td>
        </tr>
      </tbody>
    </table>
    ${buildDocFooter(`Partie double : Débit ${fmtNumStrict(totD)} ${currency} = Crédit ${fmtNumStrict(totC)} ${currency}`)}
  `;
}

export function printJournal(
  entries: JournalEntry[],
  settings: CompanySettings | null,
  periodLabel: string,
  currency: string,
  journalCode?: string,
) {
  const title = journalCode && journalCode !== 'ALL' && JOURNAL_META[journalCode as keyof typeof JOURNAL_META]
    ? JOURNAL_META[journalCode as keyof typeof JOURNAL_META].label
    : 'Livre-Journal Général';
  const html = buildJournalHtml(entries, settings, periodLabel, currency, title);
  printDocument(html, {
    format: 'a4',
    title: `${title} - ${periodLabel}`,
    extraStyle: WHITE_DOC_CSS,
  });
}

export async function exportJournalPdf(
  entries: JournalEntry[],
  settings: CompanySettings | null,
  periodLabel: string,
  currency: string,
  journalCode?: string,
) {
  const title = journalCode && journalCode !== 'ALL' && JOURNAL_META[journalCode as keyof typeof JOURNAL_META]
    ? JOURNAL_META[journalCode as keyof typeof JOURNAL_META].label
    : 'Livre-Journal Général';
  const html = `<style>${WHITE_DOC_CSS}</style>${buildJournalHtml(entries, settings, periodLabel, currency, title)}`;
  const slug = periodLabel.replace(/\s+/g, '_');
  await exportHtmlToPdf(html, `Livre_Journal_SYSCOHADA_${slug}.pdf`, 'a4');
}

/* ── 5. Grand Livre Général ───────────────────────────────────────── */

export function buildGeneralLedgerHtml(
  accounts: GeneralLedgerAccount[],
  settings: CompanySettings | null,
  periodLabel: string,
  currency: string,
): string {
  const blocks = accounts.map(acc => {
    const movRows = acc.movements.map(m => `
      <tr>
        <td class="mono" style="width:66px">${esc(fmtDateFr(m.date))}</td>
        <td class="mono center" style="width:30px">${esc(m.journal)}</td>
        <td class="mono" style="width:76px">${esc(m.piece)}</td>
        <td>${esc(m.label)}</td>
        <td class="num" style="width:82px">${fmtNum(m.debit)}</td>
        <td class="num" style="width:82px">${fmtNum(m.credit)}</td>
        <td class="num" style="width:88px">${fmtNumStrict(Math.abs(m.runningBalance))} ${m.runningBalance >= 0 ? 'D' : 'C'}</td>
      </tr>
    `).join('');

    const openStr = acc.openingBalance === 0
      ? '0'
      : `${fmtNumStrict(Math.abs(acc.openingBalance))} ${acc.openingBalance >= 0 ? 'D' : 'C'}`;
    const closeStr = acc.closingBalance === 0
      ? '0'
      : `${fmtNumStrict(Math.abs(acc.closingBalance))} ${acc.closingBalance >= 0 ? 'D' : 'C'}`;

    return `
      <div class="ledger-block doc-section">
        <div class="ledger-head">
          <strong>${esc(acc.account)} — ${esc(acc.label)}</strong>
          <span>Ouverture : ${openStr} &nbsp;|&nbsp; Clôture : <strong>${closeStr}</strong></span>
        </div>
        <table class="ohada-table" style="margin-bottom:0">
          <thead>
            <tr>
              <th>Date</th>
              <th class="center">Jnl</th>
              <th>Pièce</th>
              <th>Libellé</th>
              <th class="num">Débit</th>
              <th class="num">Crédit</th>
              <th class="num">Solde</th>
            </tr>
          </thead>
          <tbody>
            ${movRows || '<tr><td colspan="7" style="color:#64748b;text-align:center">Aucun mouvement sur la période (solde reporté)</td></tr>'}
            <tr class="subtotal">
              <td colspan="4">Totaux mouvements compte ${esc(acc.account)}</td>
              <td class="num">${fmtNumStrict(acc.totalDebit)}</td>
              <td class="num">${fmtNumStrict(acc.totalCredit)}</td>
              <td class="num">${closeStr}</td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
  }).join('');

  return `
    ${buildDocHeader(settings, 'Grand Livre Général des Comptes', periodLabel, currency)}
    ${blocks}
    ${buildDocFooter(`Grand Livre — ${accounts.length} comptes mouvementés ou soldés`)}
  `;
}

export function printGeneralLedger(
  accounts: GeneralLedgerAccount[],
  settings: CompanySettings | null,
  periodLabel: string,
  currency: string,
) {
  const html = buildGeneralLedgerHtml(accounts, settings, periodLabel, currency);
  printDocument(html, {
    format: 'a4',
    title: `Grand Livre SYSCOHADA - ${periodLabel}`,
    extraStyle: WHITE_DOC_CSS,
  });
}

export async function exportGeneralLedgerPdf(
  accounts: GeneralLedgerAccount[],
  settings: CompanySettings | null,
  periodLabel: string,
  currency: string,
) {
  const html = `<style>${WHITE_DOC_CSS}</style>${buildGeneralLedgerHtml(accounts, settings, periodLabel, currency)}`;
  const slug = periodLabel.replace(/\s+/g, '_');
  await exportHtmlToPdf(html, `Grand_Livre_SYSCOHADA_${slug}.pdf`, 'a4');
}

/* ── 6. Exports CSV (Excel FR — UTF-8 BOM, séparateur ;) ─────────── */

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const escapeCell = (v: string | number) => {
    const s = String(v ?? '');
    if (s.includes(';') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const lines = [
    headers.map(escapeCell).join(';'),
    ...rows.map(r => r.map(escapeCell).join(';')),
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function exportJournalCsv(entries: JournalEntry[], periodLabel: string) {
  const headers = ['Date', 'Journal', 'Piece', 'Compte', 'Intitule_Compte', 'Libelle', 'Debit', 'Credit'];
  const rows: (string | number)[][] = [];
  for (const e of entries) {
    for (const l of e.lines) {
      rows.push([
        e.date,
        e.journal,
        e.piece,
        l.account,
        l.accountLabel,
        l.label || e.label,
        Math.round(l.debit),
        Math.round(l.credit),
      ]);
    }
  }
  const slug = periodLabel.replace(/\s+/g, '_');
  downloadCsv(`Livre_Journal_SYSCOHADA_${slug}.csv`, headers, rows);
}

export function exportTrialBalanceCsv(tb: TrialBalanceResult, periodLabel: string) {
  const headers = [
    'Compte',
    'Intitule',
    'Classe',
    'Ouverture_Debit',
    'Ouverture_Credit',
    'Mouvement_Debit',
    'Mouvement_Credit',
    'Cloture_Debit',
    'Cloture_Credit',
  ];
  const rows = tb.rows.map(r => [
    r.account,
    r.label,
    r.classe,
    Math.round(r.openDebit),
    Math.round(r.openCredit),
    Math.round(r.periodDebit),
    Math.round(r.periodCredit),
    Math.round(r.closeDebit),
    Math.round(r.closeCredit),
  ]);
  const slug = periodLabel.replace(/\s+/g, '_');
  downloadCsv(`Balance_Generale_SYSCOHADA_${slug}.csv`, headers, rows);
}
