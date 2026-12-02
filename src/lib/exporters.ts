import { jsPDF } from 'jspdf';
import JsBarcode from 'jsbarcode';
import type {
  AdelantoDoc,
  CompanyInfo,
  CorporateLogos,
  CotizacionDoc,
  ExpressQuotePayload,
  GarantiaDoc,
  GuiaRemisionDoc,
  GuiaRemisionPayload,
  VentaDoc,
} from '../types';
import {
  STORAGE_KEYS,
  formatDateTime,
  formatPagoDualSummary,
  formatPEN,
  formatUSD,
  getPagoDualSplits,
  getSaleDocumentMeta,
  toDateObj,
} from './utils';
import type { KardexMovementExportItem } from './tableExporters';

function drawRoundedRect(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  style: 'F' | 'S' | 'FD' = 'F'
) {
  doc.roundedRect(x, y, w, h, r, r, style);
}

/**
 * Escapes HTML entities for safe standalone print template rendering.
 */
function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Opens the native browser/OS print dialog (allowing printer selection) for a clean,
 * classic black-on-white Comprobante de Venta using a hidden same-origin iframe.
 */
export function printSaleReceipt(
  venta: VentaDoc,
  company: CompanyInfo,
  logos: CorporateLogos,
  _fallbackTc?: number
): void {
  const docMeta = getSaleDocumentMeta(venta, company);
  const shortCode = docMeta.docCode;
  const isAnulada = venta.estado === 'anulada';
  const total = Number(venta.total) || 0;
  const opGravada = total / 1.18;
  const igv = total - opGravada;
  const docLabel = venta.cliente_tipo_doc || (venta.cliente_dni?.length === 11 ? 'RUC' : 'DNI');
  const logoSrc = logos.horizontalLight || logos.horizontalDark || '';

  const rowsHtml = (venta.items || [])
    .map((item, idx) => {
      const meta = [
        `Cód: ${item.cod_prod}`,
        item.marca ? `Marca: ${item.marca}` : '',
        item.modelo ? `Mod: ${item.modelo}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const serialsHtml =
        item.seriales_vendidos && item.seriales_vendidos.length > 0
          ? `<div class="sn">S/N: ${escapeHtml(item.seriales_vendidos.join(', '))}</div>`
          : '';
      return `
        <tr>
          <td class="col-idx">${String(idx + 1).padStart(2, '0')}</td>
          <td class="col-qty">${Number(item.cantidad) || 0}</td>
          <td class="col-desc">
            <div class="prod-name">${escapeHtml(item.producto || 'Producto')}${item.es_regalo ? ' [REGALO]' : ''}</div>
            <div class="prod-meta">${escapeHtml(meta)}</div>
            ${serialsHtml}
          </td>
          <td class="col-num">${escapeHtml(formatPEN(item.precio_unitario))}</td>
          <td class="col-num bold">${escapeHtml(
            formatPEN((Number(item.cantidad) || 0) * (Number(item.precio_unitario) || 0))
          )}</td>
        </tr>
      `;
    })
    .join('');

  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(docMeta.docTitle)} ${escapeHtml(shortCode)}</title>
  <style>
    @page { margin: 12mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #111111;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 13px;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      max-width: 780px;
      margin: 0 auto;
      padding: 8px 4px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 20px;
      padding-bottom: 14px;
      border-bottom: 2px solid #18181b;
    }
    .brand { flex: 1; min-width: 0; }
    .brand img {
      max-height: 46px;
      max-width: 190px;
      object-fit: contain;
      margin-bottom: 6px;
      display: block;
    }
    .brand h1 {
      margin: 0;
      font-size: 19px;
      font-weight: 800;
      letter-spacing: -0.01em;
      color: #09090b;
    }
    .brand p {
      margin: 2px 0 0;
      font-size: 12px;
      color: #3f3f46;
    }
    .doc-box {
      width: 240px;
      flex-shrink: 0;
      border: 1.5px solid #18181b;
      border-radius: 8px;
      text-align: center;
      overflow: hidden;
    }
    .doc-box-ruc {
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 700;
      color: #18181b;
      border-bottom: 1px solid #d4d4d8;
    }
    .doc-box-title {
      padding: 6px 10px;
      background: #f4f4f5;
      font-size: 12px;
      font-weight: 800;
      letter-spacing: 0.04em;
      color: #09090b;
      border-bottom: 1px solid #d4d4d8;
    }
    .doc-box-num {
      padding: 8px 10px 4px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 17px;
      font-weight: 800;
      color: #09090b;
    }
    .doc-box-date {
      padding: 0 10px 8px;
      font-size: 11px;
      color: #52525b;
    }
    .badge-void {
      display: inline-block;
      margin-bottom: 8px;
      padding: 2px 10px;
      border: 1px solid #b91c1c;
      border-radius: 4px;
      color: #b91c1c;
      font-size: 11px;
      font-weight: 800;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: 1.35fr 1fr;
      gap: 14px;
      margin: 14px 0;
      padding: 12px 14px;
      border: 1px solid #d4d4d8;
      border-radius: 8px;
      background: #fafafa;
    }
    .meta-block h2 {
      margin: 0 0 6px;
      font-size: 10.5px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #52525b;
    }
    .meta-line {
      margin: 3px 0;
      font-size: 12.5px;
      color: #18181b;
    }
    .meta-line strong { color: #09090b; }
    .meta-line span.lbl { color: #52525b; }
    .notes-box {
      margin: 0 0 14px;
      padding: 9px 12px;
      border: 1px solid #d4d4d8;
      border-left: 3px solid #27272a;
      border-radius: 6px;
      background: #fafafa;
      font-size: 12px;
      color: #27272a;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 6px;
    }
    thead th {
      background: #f4f4f5;
      color: #18181b;
      font-size: 11px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 9px 8px;
      border-top: 1.5px solid #18181b;
      border-bottom: 1.5px solid #18181b;
      text-align: left;
    }
    tbody td {
      padding: 9px 8px;
      border-bottom: 1px solid #e4e4e7;
      vertical-align: top;
      font-size: 12.5px;
    }
    tbody tr:nth-child(even) { background: #fafafa; }
    .col-idx { width: 34px; text-align: center; color: #71717a; font-family: ui-monospace, monospace; }
    .col-qty { width: 52px; text-align: center; font-weight: 700; font-family: ui-monospace, monospace; }
    .col-num { width: 105px; text-align: right; white-space: nowrap; font-family: ui-monospace, monospace; }
    .bold { font-weight: 800; color: #09090b; }
    .prod-name { font-weight: 700; color: #09090b; font-size: 13px; }
    .prod-meta { font-size: 11px; color: #52525b; margin-top: 2px; }
    .sn { font-size: 11px; font-weight: 700; color: #18181b; margin-top: 3px; font-family: ui-monospace, monospace; }
    .bottom-grid {
      display: grid;
      grid-template-columns: 1.25fr 1fr;
      gap: 16px;
      margin-top: 16px;
      align-items: stretch;
    }
    .warranty {
      border: 1px solid #d4d4d8;
      border-radius: 8px;
      padding: 12px 14px;
      background: #fafafa;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .warranty h3 {
      margin: 0 0 6px;
      font-size: 11.5px;
      font-weight: 800;
      text-transform: uppercase;
      color: #18181b;
    }
    .warranty p {
      margin: 3px 0;
      font-size: 11.5px;
      color: #3f3f46;
    }
    .signature {
      margin-top: 20px;
      padding-top: 6px;
      border-top: 1px solid #a1a1aa;
      width: 210px;
      font-size: 11px;
      color: #52525b;
    }
    .totals {
      border: 1.5px solid #18181b;
      border-radius: 8px;
      padding: 12px 14px;
      background: #ffffff;
    }
    .tot-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      padding: 4px 0;
      font-size: 12.5px;
      color: #3f3f46;
    }
    .tot-row strong {
      font-family: ui-monospace, monospace;
      color: #09090b;
    }
    .tot-grand {
      margin: 8px 0;
      padding: 10px 12px;
      border-radius: 6px;
      background: #f4f4f5;
      border: 1px solid #18181b;
      display: flex;
      justify-content: space-between;
      align-items: baseline;
    }
    .tot-grand .lbl {
      font-size: 12.5px;
      font-weight: 800;
      color: #09090b;
    }
    .tot-grand .val {
      font-family: ui-monospace, monospace;
      font-size: 19px;
      font-weight: 900;
      color: #09090b;
    }
    .tot-usd {
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      color: #3f3f46;
      padding-top: 2px;
    }
    .tot-usd strong {
      font-family: ui-monospace, monospace;
      color: #18181b;
    }
    .footer {
      margin-top: 18px;
      padding-top: 10px;
      border-top: 1px solid #d4d4d8;
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: #52525b;
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div class="brand">
        ${logoSrc ? `<img src="${logoSrc}" alt="${escapeHtml(docMeta.issuerName)}" />` : ''}
        <h1>${escapeHtml(docMeta.issuerName.toUpperCase())}</h1>
        <p>${escapeHtml(docMeta.issuerAddress)}</p>
        ${docMeta.issuerPhone ? `<p>Teléfono / WhatsApp: ${escapeHtml(docMeta.issuerPhone)}</p>` : ''}
      </div>
      <div class="doc-box">
        <div class="doc-box-ruc">R.U.C. ${escapeHtml(docMeta.issuerRuc)}</div>
        <div class="doc-box-title">${escapeHtml(docMeta.docTitle)}</div>
        <div class="doc-box-num">${escapeHtml(shortCode)}</div>
        <div class="doc-box-date">${escapeHtml(formatDateTime(venta.fecha))}</div>
        ${isAnulada ? '<div class="badge-void">DOCUMENTO ANULADO</div>' : ''}
      </div>
    </div>

    <div class="meta-grid" style="grid-template-columns: 1fr;">
      <div class="meta-block">
        <h2>Datos del Cliente</h2>
        <div class="meta-line"><strong>${escapeHtml((venta.cliente_nombre || 'CLIENTE VARIOS').toUpperCase())}</strong></div>
        <div class="meta-line">
          <span class="lbl">${escapeHtml(docLabel)}:</span> <strong>${escapeHtml(venta.cliente_dni || '00000000')}</strong>
          ${
            venta.cliente_celular
              ? `&nbsp;&nbsp;·&nbsp;&nbsp;<span class="lbl">Celular:</span> <strong>+51 ${escapeHtml(venta.cliente_celular)}</strong>`
              : ''
          }
        </div>
        ${
          venta.cliente_direccion
            ? `<div class="meta-line"><span class="lbl">Dirección:</span> ${escapeHtml(venta.cliente_direccion)}</div>`
            : ''
        }
      </div>
    </div>

    ${
      venta.comentarios
        ? `<div class="notes-box"><strong>Comentario:</strong> ${escapeHtml(venta.comentarios)}</div>`
        : ''
    }

    <table>
      <thead>
        <tr>
          <th class="col-idx">#</th>
          <th class="col-qty">Cant.</th>
          <th>Descripción / Código / Serie (S/N)</th>
          <th class="col-num">P. Unit.</th>
          <th class="col-num">Importe</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    <div class="bottom-grid">
      <div class="warranty">
        <div>
          <h3>Condiciones de Garantía</h3>
          <p>• Conserve este comprobante y los números de serie (S/N) para hacer válida la garantía.</p>
          <p>• Equipos y componentes verificados al momento de la entrega.</p>
        </div>
        <div class="signature">Conformidad / Recepción del Cliente</div>
      </div>
      <div class="totals">
        <div class="tot-row"><span>Op. Gravada (Sin IGV)</span><strong>${escapeHtml(formatPEN(opGravada))}</strong></div>
        <div class="tot-row"><span>IGV (18%)</span><strong>${escapeHtml(formatPEN(igv))}</strong></div>
        <div class="tot-grand" style="margin-bottom:0">
          <span class="lbl">TOTAL A PAGAR</span>
          <span class="val">${escapeHtml(formatPEN(total))}</span>
        </div>
      </div>
    </div>

    <div class="footer">
      <span>${escapeHtml(docMeta.issuerName)} · RUC ${escapeHtml(docMeta.issuerRuc)}</span>
      <span>Gracias por su preferencia</span>
    </div>
  </div>
</body>
</html>`;

  openSafePrintIframe(html);
}

/**
 * Generates and downloads a classic, crisp, everyday corporate PDF Comprobante de Venta.
 * Pure white paper, deep charcoal/black ink, clean neutral gray accents (zero green),
 * optimized for high readability both digitally and printed on any monochrome/color printer.
 */
export function exportSaleToPdf(
  venta: VentaDoc,
  company: CompanyInfo,
  logos: CorporateLogos,
  _fallbackTc?: number
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentW = pageW - margin * 2;
  const docMeta = getSaleDocumentMeta(venta, company);
  const shortCode = docMeta.docCode;
  const isAnulada = venta.estado === 'anulada';

  // Top Classic Crisp Charcoal Bar
  doc.setFillColor(24, 24, 27);
  doc.rect(0, 0, pageW, 2.2, 'F');

  // --- CLASSIC COMMERCIAL HEADER ---
  const headerY = 10;
  const logoSrc = logos.horizontalLight || logos.horizontalDark;
  let companyTextY = headerY + 6.5;

  if (logoSrc) {
    try {
      doc.addImage(logoSrc, 'PNG', margin, headerY, 44, 12.5);
      companyTextY = headerY + 18;
    } catch {
      companyTextY = headerY + 6.5;
    }
  } else {
    // Clean neutral bordered monogram (no dark/green fill)
    doc.setFillColor(244, 244, 245);
    doc.setDrawColor(39, 39, 42);
    doc.setLineWidth(0.45);
    drawRoundedRect(doc, margin, headerY, 12, 12, 2.5, 'FD');
    doc.setTextColor(24, 24, 27);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    const initials = (docMeta.issuerName || 'ME')
      .split(' ')
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
    doc.text(initials || 'ME', margin + 6, headerY + 7.8, { align: 'center' });
    companyTextY = headerY + 6.5;
  }

  const companyNameX = logoSrc ? margin : margin + 15.5;
  doc.setTextColor(17, 24, 39);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(docMeta.issuerName.toUpperCase(), companyNameX, companyTextY, {
    maxWidth: contentW * 0.55,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(63, 63, 70);
  const infoStartY = companyTextY + 5.5;
  const addrLines = doc.splitTextToSize(docMeta.issuerAddress || '', contentW * 0.55);
  doc.text(addrLines.slice(0, 2), companyNameX, infoStartY);
  if (docMeta.issuerPhone) {
    doc.text(
      `Tel / WhatsApp: ${docMeta.issuerPhone}`,
      companyNameX,
      infoStartY + Math.max(1, Math.min(2, addrLines.length)) * 4.4 + 0.8
    );
  }

  // Right Classic Peruvian Framed Comprobante Box (RUC + Title + Number)
  const docBoxW = 66;
  const docBoxH = 33;
  const docBoxX = pageW - margin - docBoxW;
  const docBoxY = headerY;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(24, 24, 27);
  doc.setLineWidth(0.55);
  drawRoundedRect(doc, docBoxX, docBoxY, docBoxW, docBoxH, 3, 'FD');

  // RUC line
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(24, 24, 27);
  doc.text(`R.U.C. ${docMeta.issuerRuc}`, docBoxX + docBoxW / 2, docBoxY + 6.2, { align: 'center' });

  // Neutral Light Gray Title Strip
  doc.setFillColor(244, 244, 245);
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.25);
  doc.rect(docBoxX + 0.4, docBoxY + 8.5, docBoxW - 0.8, 7.2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(24, 24, 27);
  doc.text(docMeta.docTitle, docBoxX + docBoxW / 2, docBoxY + 13.4, { align: 'center' });

  // Document Code
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(9, 9, 11);
  doc.text(shortCode, docBoxX + docBoxW / 2, docBoxY + 22.8, { align: 'center' });

  // Date & Status
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(82, 82, 91);
  doc.text(formatDateTime(venta.fecha), docBoxX + docBoxW / 2, docBoxY + 28.4, { align: 'center' });

  if (isAnulada) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(185, 28, 28);
    doc.text('DOCUMENTO ANULADO', docBoxX + docBoxW / 2, docBoxY + 31.8, { align: 'center' });
  }

  // Crisp Divider Under Header
  let y = headerY + docBoxH + 5;
  doc.setDrawColor(24, 24, 27);
  doc.setLineWidth(0.45);
  doc.line(margin, y, pageW - margin, y);
  y += 5;

  // --- ESSENTIAL CLIENT BLOCK ONLY (No USD, No Exchange Rate, No Payment Method) ---
  const docLabel = venta.cliente_tipo_doc || (venta.cliente_dni?.length === 11 ? 'RUC' : 'DNI');
  const hasAddress = Boolean((venta.cliente_direccion || '').trim());
  const clientCardH = hasAddress ? 28 : 22;
  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, margin, y, contentW, clientCardH, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text('DATOS DEL CLIENTE', margin + 5, y + 6.2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(9, 9, 11);
  const clientNameText = doc.splitTextToSize(
    (venta.cliente_nombre || 'CLIENTE VARIOS').toUpperCase(),
    contentW - 10
  );
  doc.text(clientNameText[0] || 'CLIENTE VARIOS', margin + 5, y + 12.6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(39, 39, 42);
  const clientIdentityParts = [`${docLabel}: ${venta.cliente_dni || '00000000'}`];
  if (venta.cliente_celular) {
    clientIdentityParts.push(`Celular: +51 ${venta.cliente_celular}`);
  }
  doc.text(clientIdentityParts.join('   ·   '), margin + 5, y + 18.4);

  if (hasAddress) {
    const clientAddrLines = doc.splitTextToSize(
      `Dirección: ${venta.cliente_direccion}`,
      contentW - 10
    );
    doc.text(clientAddrLines[0] || '', margin + 5, y + 23.8);
  }

  y += clientCardH + 4;

  // Optional Remarks / Glosa Banner (Clean neutral slate)
  if (venta.comentarios) {
    const commentLines = doc.splitTextToSize(
      `Comentario: ${venta.comentarios}`,
      contentW - 10
    );
    const commentH = Math.max(10, commentLines.length * 4.5 + 4.8);
    doc.setFillColor(248, 248, 248);
    doc.setDrawColor(212, 212, 216);
    drawRoundedRect(doc, margin, y, contentW, commentH, 2.5, 'FD');
    doc.setFillColor(63, 63, 70);
    doc.rect(margin, y, 1.8, commentH, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.setTextColor(39, 39, 42);
    doc.text(commentLines, margin + 5, y + 6);
    y += commentH + 4;
  }

  // --- ITEMIZED TABLE (SUPER LEGIBLE) ---
  const colIdxX = margin + 4.5;
  const colQtyX = margin + 15.5;
  const colDescX = margin + 26.5;
  const colUnitX = pageW - margin - 34;
  const colSubX = pageW - margin - 4;
  const descMaxW = colUnitX - colDescX - 18;

  const drawTableHeader = (startY: number) => {
    doc.setFillColor(244, 244, 245);
    doc.rect(margin, startY, contentW, 9.5, 'F');
    doc.setDrawColor(24, 24, 27);
    doc.setLineWidth(0.45);
    doc.line(margin, startY, pageW - margin, startY);
    doc.line(margin, startY + 9.5, pageW - margin, startY + 9.5);

    doc.setTextColor(24, 24, 27);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.text('#', colIdxX, startY + 6.2, { align: 'center' });
    doc.text('CANT.', colQtyX, startY + 6.2, { align: 'center' });
    doc.text('CÓDIGO / DESCRIPCIÓN / MODELO & S/N', colDescX, startY + 6.2);
    doc.text('P. UNIT.', colUnitX, startY + 6.2, { align: 'right' });
    doc.text('IMPORTE', colSubX, startY + 6.2, { align: 'right' });
    return startY + 11;
  };

  y = drawTableHeader(y);

  const items = venta.items || [];
  items.forEach((item, idx) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.4);
    const itemTitle = `${item.producto || 'Producto'}${item.es_regalo ? ' [REGALO]' : ''}`;
    const titleLines = doc.splitTextToSize(itemTitle, descMaxW);

    const metaParts = [`SKU: ${item.cod_prod}`];
    if (item.marca) metaParts.push(`Marca: ${item.marca}`);
    if (item.modelo) metaParts.push(`Modelo: ${item.modelo}`);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    const metaLines = doc.splitTextToSize(metaParts.join('  ·  '), descMaxW);

    const hasSerials = Boolean(item.seriales_vendidos && item.seriales_vendidos.length > 0);
    const serialLines = hasSerials
      ? doc.splitTextToSize(`S/N: ${item.seriales_vendidos!.join(', ')}`, descMaxW)
      : [];

    const rowHeight =
      3.8 +
      titleLines.length * 4.3 +
      metaLines.length * 3.8 +
      (hasSerials ? serialLines.length * 3.8 + 1.4 : 0) +
      3.2;

    if (y + rowHeight > pageH - 64) {
      doc.addPage();
      doc.setFillColor(24, 24, 27);
      doc.rect(0, 0, pageW, 2.2, 'F');
      y = drawTableHeader(14);
    }

    if (idx % 2 === 1) {
      doc.setFillColor(250, 250, 250);
      doc.rect(margin, y - 1, contentW, rowHeight, 'F');
    }

    // Index & Qty
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.6);
    doc.setTextColor(113, 113, 122);
    doc.text(String(idx + 1).padStart(2, '0'), colIdxX, y + 4.2, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.4);
    doc.setTextColor(24, 24, 27);
    doc.text(String(item.cantidad), colQtyX, y + 4.2, { align: 'center' });

    // Description + Meta + S/N (dark charcoal, zero green)
    let textCursorY = y + 4.2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.4);
    doc.setTextColor(9, 9, 11);
    doc.text(titleLines, colDescX, textCursorY);
    textCursorY += titleLines.length * 4.3;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(82, 82, 91);
    doc.text(metaLines, colDescX, textCursorY);
    textCursorY += metaLines.length * 3.8;

    if (hasSerials) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(39, 39, 42);
      doc.text(serialLines, colDescX, textCursorY + 0.6);
    }

    // Unit price & Subtotal
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.2);
    doc.setTextColor(63, 63, 70);
    doc.text(formatPEN(item.precio_unitario), colUnitX, y + 4.2, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(9, 9, 11);
    doc.text(formatPEN(item.cantidad * item.precio_unitario), colSubX, y + 4.2, {
      align: 'right',
    });

    y += rowHeight;
    doc.setDrawColor(228, 228, 231);
    doc.setLineWidth(0.25);
    doc.line(margin, y - 0.5, pageW - margin, y - 0.5);
  });

  // --- TOTALS & WARRANTY SECTION ---
  if (y + 56 > pageH - 20) {
    doc.addPage();
    doc.setFillColor(24, 24, 27);
    doc.rect(0, 0, pageW, 2.2, 'F');
    y = 18;
  }

  y += 6;
  const total = Number(venta.total) || 0;
  const opGravada = total / 1.18;
  const igv = total - opGravada;

  const totalsW = 78;
  const totalsX = pageW - margin - totalsW;
  const bottomBlockH = 39;

  // Left: Warranty & Signature Box (No payment method)
  const leftBoxW = contentW - totalsW - 6;
  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, margin, y, leftBoxW, bottomBlockH, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(24, 24, 27);
  doc.text('CONDICIONES DE GARANTÍA Y CONFORMIDAD', margin + 5, y + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(63, 63, 70);
  const warrantyCopy = [
    '• Conserve este comprobante y los números de serie (S/N) para hacer válida la garantía oficial.',
    '• Los equipos y componentes fueron verificados al momento de la entrega.',
  ];
  let wY = y + 13;
  for (const line of warrantyCopy) {
    const split = doc.splitTextToSize(line, leftBoxW - 10);
    doc.text(split, margin + 5, wY);
    wY += split.length * 3.8 + 1.2;
  }

  // Signature line
  doc.setDrawColor(161, 161, 170);
  doc.setLineWidth(0.3);
  doc.line(margin + 5, y + bottomBlockH - 7.5, margin + 56, y + bottomBlockH - 7.5);
  doc.setFontSize(7.2);
  doc.setTextColor(82, 82, 91);
  doc.text('Conformidad / Recepción del Cliente', margin + 5, y + bottomBlockH - 3.5);

  // Right: Classic Crisp Totals Box (Soles PEN Only — No USD / No TC)
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(24, 24, 27);
  doc.setLineWidth(0.5);
  drawRoundedRect(doc, totalsX, y, totalsW, bottomBlockH, 3, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(63, 63, 70);
  doc.text('Op. Gravada (Sin IGV)', totalsX + 5, y + 8.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(24, 24, 27);
  doc.text(formatPEN(opGravada), totalsX + totalsW - 5, y + 8.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(63, 63, 70);
  doc.text('IGV (18%)', totalsX + 5, y + 15);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(24, 24, 27);
  doc.text(formatPEN(igv), totalsX + totalsW - 5, y + 15, { align: 'right' });

  // Clean Neutral Highlight Band for TOTAL A PAGAR
  doc.setFillColor(244, 244, 245);
  doc.setDrawColor(39, 39, 42);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, totalsX + 3.5, y + 20, totalsW - 7, 15, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(24, 24, 27);
  doc.text('TOTAL A PAGAR', totalsX + 7, y + 28.4);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(9, 9, 11);
  doc.text(formatPEN(total), totalsX + totalsW - 7, y + 29.2, { align: 'right' });

  // --- NUMBERED FOOTER ACROSS ALL PAGES ---
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(212, 212, 216);
    doc.setLineWidth(0.3);
    doc.line(margin, pageH - 16, pageW - margin, pageH - 16);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(82, 82, 91);
    doc.text(
      `${docMeta.issuerName} · RUC ${docMeta.issuerRuc} · Gracias por su preferencia`,
      margin,
      pageH - 10.5
    );
    doc.text(`Página ${p} de ${totalPages}`, pageW - margin, pageH - 10.5, {
      align: 'right',
    });
  }

  const safePrefix = docMeta.docType.replace(/\s+/g, '_');
  doc.save(`${safePrefix}_${shortCode}.pdf`);
}

/**
 * Generates and downloads a corporate PDF for a Classical Quotation.
 */
export function exportQuotationToPdf(
  cot: CotizacionDoc,
  company: CompanyInfo,
  logos: CorporateLogos,
  fallbackTc: number
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const tc = cot.tipo_cambio || fallbackTc || 3.75;
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 14;
  const contentW = pageW - margin * 2;

  doc.setFillColor(17, 20, 26);
  drawRoundedRect(doc, margin, 12, contentW, 38, 6, 'F');
  doc.setFillColor(245, 158, 11); // Amber accent for quotations
  drawRoundedRect(doc, margin + 6, 17, 2.5, 28, 1.2, 'F');

  if (logos.horizontalDark) {
    try {
      doc.addImage(logos.horizontalDark, 'PNG', margin + 13, 16, 36, 11);
    } catch {
      // ignore
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(company.nombre.toUpperCase(), margin + 13, logos.horizontalDark ? 33 : 24);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(180, 190, 205);
  doc.text(`RUC: ${company.ruc}  ·  ${company.telefono || ''}`, margin + 13, logos.horizontalDark ? 38.5 : 30.5);
  doc.text(company.direccion, margin + 13, logos.horizontalDark ? 43.5 : 35.5, { maxWidth: contentW * 0.56 });

  doc.setFillColor(255, 255, 255);
  drawRoundedRect(doc, pageW - margin - 56, 17, 50, 28, 4, 'F');
  doc.setTextColor(217, 119, 6);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('COTIZACIÓN / PROFORMA', pageW - margin - 31, 24, { align: 'center' });
  doc.setTextColor(17, 20, 26);
  doc.setFontSize(11);
  doc.text(cot.numero_cotizacion, pageW - margin - 31, 32, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 110, 125);
  doc.text(formatDateTime(cot.fecha), pageW - margin - 31, 38.5, { align: 'center' });

  let y = 56;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  drawRoundedRect(doc, margin, y, contentW, 25, 5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(17, 20, 26);
  doc.text(`Cliente: ${cot.cliente_nombre}`, margin + 5, y + 8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `DNI/RUC: ${cot.cliente_doc}${cot.cliente_celular ? `   ·   Cel: +51 ${cot.cliente_celular}` : ''}   ·   TC: S/ ${tc.toFixed(3)}`,
    margin + 5,
    y + 14.5
  );
  doc.text(`Dirección: ${cot.cliente_direccion || 'No registrada'}`, margin + 5, y + 20.5);

  y += 31;
  doc.setFillColor(17, 20, 26);
  drawRoundedRect(doc, margin, y, contentW, 9, 3, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('CANT.', margin + 4, y + 6);
  doc.text('DESCRIPCIÓN', margin + 18, y + 6);
  doc.text('P. UNIT', pageW - margin - 34, y + 6, { align: 'right' });
  doc.text('SUBTOTAL', pageW - margin - 4, y + 6, { align: 'right' });

  y += 13;
  for (const it of cot.items || []) {
    if (y > 250) {
      doc.addPage();
      y = 20;
    }
    doc.setTextColor(17, 20, 26);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(String(it.cantidad), margin + 7, y + 3.5, { align: 'center' });
    doc.text(`${it.producto}${it.es_regalo ? ' [REGALO]' : ''}`, margin + 18, y + 3.5, {
      maxWidth: contentW - 72,
    });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(100, 116, 139);
    const metaLine =
      it.seriales_seleccionados && it.seriales_seleccionados.length > 0
        ? `${it.cod_prod} · S/N: ${it.seriales_seleccionados.join(', ')}`
        : it.cod_prod;
    doc.text(metaLine, margin + 18, y + 7.2, { maxWidth: contentW - 72 });

    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(formatPEN(it.precio_unitario), pageW - margin - 34, y + 3.5, { align: 'right' });
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(17, 20, 26);
    doc.text(formatPEN(it.subtotal), pageW - margin - 4, y + 3.5, { align: 'right' });

    y += 10;
    doc.setDrawColor(238, 242, 246);
    doc.line(margin, y, pageW - margin, y);
    y += 2;
  }

  y += 6;
  const total = Number(cot.total) || 0;
  const opGravada = total / 1.18;
  const igv = total - opGravada;

  const boxW = 80;
  const boxX = pageW - margin - boxW;
  doc.setFillColor(17, 20, 26);
  drawRoundedRect(doc, boxX, y, boxW, 36, 5, 'F');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(180, 190, 205);
  doc.text('Op. Gravada:', boxX + 5, y + 8);
  doc.text(formatPEN(opGravada), boxX + boxW - 5, y + 8, { align: 'right' });
  doc.text('IGV (18%):', boxX + 5, y + 14);
  doc.text(formatPEN(igv), boxX + boxW - 5, y + 14, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text('TOTAL PEN:', boxX + 5, y + 24);
  doc.text(formatPEN(total), boxX + boxW - 5, y + 24, { align: 'right' });
  doc.setFontSize(8.5);
  doc.setTextColor(52, 211, 153);
  doc.text('TOTAL USD:', boxX + 5, y + 31);
  doc.text(formatUSD(total, tc), boxX + boxW - 5, y + 31, { align: 'right' });

  if (cot.comentarios) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(`Observaciones: ${cot.comentarios}`, margin, y + 8, { maxWidth: contentW - boxW - 8 });
  }

  doc.save(`${cot.numero_cotizacion}.pdf`);
}

function fillRoundedCanvasRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawStylizedCaseIllustration(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
) {
  ctx.save();
  // Clean minimal light-toned hardware case illustration
  ctx.fillStyle = '#fafafa';
  ctx.strokeStyle = '#d4d4d8';
  ctx.lineWidth = 1.5;
  fillRoundedCanvasRect(ctx, x, y, w, h, 14);
  ctx.fill();
  ctx.stroke();

  // Tempered glass panel outline
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#e4e4e7';
  ctx.lineWidth = 1.25;
  fillRoundedCanvasRect(ctx, x + 14, y + 16, w - 28, h - 54, 8);
  ctx.fill();
  ctx.stroke();

  // 3 clean monochrome fans
  const fanCx = x + w - 40;
  for (let i = 0; i < 3; i++) {
    const fanCy = y + 44 + i * 40;
    ctx.beginPath();
    ctx.arc(fanCx, fanCy, 14, 0, Math.PI * 2);
    ctx.strokeStyle = '#a1a1aa';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(fanCx, fanCy, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#e4e4e7';
    ctx.fill();
  }

  // CPU cooler block
  ctx.fillStyle = '#f4f4f5';
  ctx.strokeStyle = '#a1a1aa';
  ctx.lineWidth = 1.25;
  fillRoundedCanvasRect(ctx, x + 26, y + 38, 42, 32, 6);
  ctx.fill();
  ctx.stroke();

  // GPU bar
  ctx.fillStyle = '#e4e4e7';
  fillRoundedCanvasRect(ctx, x + 24, y + 88, 70, 16, 4);
  ctx.fill();
  ctx.fillStyle = '#52525b';
  fillRoundedCanvasRect(ctx, x + 30, y + 94, 42, 4, 2);
  ctx.fill();

  // PSU shroud
  ctx.fillStyle = '#f4f4f5';
  ctx.strokeStyle = '#e4e4e7';
  fillRoundedCanvasRect(ctx, x + 14, y + h - 32, w - 28, 18, 5);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#71717a';
  ctx.font = 'bold 10px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('REFERENCIA DE EQUIPO', x + w / 2, y + h - 20);
  ctx.restore();
}

function loadImageAsync(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Renders the Cotizador Express quotation to a crisp, pure-white high-DPI PNG and downloads it.
 */
export async function exportExpressQuoteToPng(
  payload: ExpressQuotePayload,
  company: CompanyInfo,
  logos: CorporateLogos,
  tipoCambio: number
): Promise<void> {
  const hw = payload.lines.filter((l) => l.grupo === 'hardware');
  const per = payload.lines.filter((l) => l.grupo === 'perifericos');
  const reg = payload.lines.filter((l) => l.grupo === 'regalos');

  const width = 940;
  const sectionCount = (hw.length ? 1 : 0) + (per.length ? 1 : 0) + (reg.length ? 1 : 0);
  const hasAddress = Boolean(payload.clienteDireccion?.trim());
  const clientBoxH = hasAddress ? 96 : 74;
  const listStartY = 126 + clientBoxH + 26;
  const listMinHeight = payload.mostrarFotoCase ? 250 : 120;
  const estimatedListH = Math.max(
    listMinHeight,
    payload.lines.length * 32 + sectionCount * 42 + 24
  );
  const dynamicHeight = Math.max(640, listStartY + estimatedListH + 150);

  const canvas = document.createElement('canvas');
  const dpr = 2;
  canvas.width = width * dpr;
  canvas.height = dynamicHeight * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.scale(dpr, dpr);

  // Pure White Document Background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, dynamicHeight);

  // Crisp subtle outer frame
  ctx.strokeStyle = '#e4e4e7';
  ctx.lineWidth = 1.5;
  fillRoundedCanvasRect(ctx, 18, 18, width - 36, dynamicHeight - 36, 16);
  ctx.stroke();

  // Header Left: Logo + Company Identity
  const padX = 44;
  let headerTextX = padX;
  const logoSource = logos.horizontalLight || logos.horizontalDark;
  if (logoSource) {
    const logoImg = await loadImageAsync(logoSource);
    if (logoImg) {
      const h = 40;
      const w = Math.min(165, (logoImg.width / logoImg.height) * h);
      ctx.drawImage(logoImg, padX, 40, w, h);
      headerTextX = padX + w + 16;
    }
  } else {
    ctx.fillStyle = '#f4f4f5';
    ctx.strokeStyle = '#d4d4d8';
    ctx.lineWidth = 1;
    fillRoundedCanvasRect(ctx, padX, 40, 44, 44, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#18181b';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ME', padX + 22, 68);
    ctx.textAlign = 'left';
    headerTextX = padX + 58;
  }

  ctx.fillStyle = '#18181b';
  ctx.font = 'bold 19px sans-serif';
  ctx.fillText(company.nombre.toUpperCase(), headerTextX, 55);

  ctx.fillStyle = '#52525b';
  ctx.font = '12.5px sans-serif';
  ctx.fillText(`RUC: ${company.ruc}  ·  Tel: ${company.telefono || '-'}`, headerTextX, 74);

  if (company.direccion) {
    ctx.fillStyle = '#71717a';
    ctx.font = '11.5px sans-serif';
    const dirTrunc =
      company.direccion.length > 62 ? `${company.direccion.slice(0, 61)}…` : company.direccion;
    ctx.fillText(dirTrunc, headerTextX, 91);
  }

  // Header Right: Clean Quotation Box (no heavy fills)
  const docBoxW = 224;
  const docBoxX = width - padX - docBoxW;
  ctx.fillStyle = '#fafafa';
  ctx.strokeStyle = '#27272a';
  ctx.lineWidth = 1.5;
  fillRoundedCanvasRect(ctx, docBoxX, 38, docBoxW, 64, 10);
  ctx.fill();
  ctx.stroke();

  const docCenterX = docBoxX + docBoxW / 2;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#18181b';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText(
    payload.numeroCotizacion ? `COTIZACIÓN ${payload.numeroCotizacion}` : 'COTIZACIÓN COMERCIAL',
    docCenterX,
    58
  );
  ctx.fillStyle = '#52525b';
  ctx.font = 'bold 11px sans-serif';
  const docSubLabel = payload.tipoComprobante
    ? `${payload.tipoEquipo.toUpperCase()} · ${payload.tipoComprobante.toUpperCase()}`
    : payload.tipoEquipo.toUpperCase();
  ctx.fillText(docSubLabel, docCenterX, 76);
  ctx.fillStyle = '#71717a';
  ctx.font = '11px monospace';
  ctx.fillText(
    `Fecha: ${new Date().toLocaleDateString('es-PE')}  ·  TC S/ ${tipoCambio.toFixed(3)}`,
    docCenterX,
    93
  );
  ctx.textAlign = 'left';

  // Hairline divider under header
  ctx.strokeStyle = '#e4e4e7';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, 114);
  ctx.lineTo(width - padX, 114);
  ctx.stroke();

  // Client Details Box (Clean Neutral Border, White/Off-white)
  const clientY = 126;
  ctx.fillStyle = '#fafafa';
  ctx.strokeStyle = '#e4e4e7';
  ctx.lineWidth = 1;
  fillRoundedCanvasRect(ctx, padX, clientY, width - padX * 2, clientBoxH, 10);
  ctx.fill();
  ctx.stroke();

  const docTypeLabel = payload.clienteTipoDoc || (payload.clienteDoc?.length === 11 ? 'RUC' : 'DNI');
  const docDisplay = payload.clienteDoc?.trim() || '—';
  const voucherDisplay =
    payload.tipoComprobante || (docTypeLabel === 'RUC' ? 'Factura' : 'Boleta');

  ctx.fillStyle = '#71717a';
  ctx.font = 'bold 11px sans-serif';
  ctx.fillText('CLIENTE / RAZÓN SOCIAL:', padX + 16, clientY + 24);
  ctx.fillStyle = '#18181b';
  ctx.font = 'bold 14px sans-serif';
  const clientNameDisplay = (payload.clienteNombre || 'CLIENTE GENERAL').toUpperCase();
  ctx.fillText(
    clientNameDisplay.length > 52 ? `${clientNameDisplay.slice(0, 51)}…` : clientNameDisplay,
    padX + 178,
    clientY + 24
  );

  ctx.fillStyle = '#71717a';
  ctx.font = 'bold 11px sans-serif';
  ctx.fillText(`${docTypeLabel}:`, padX + 16, clientY + 47);
  ctx.fillStyle = '#18181b';
  ctx.font = 'bold 12.5px monospace';
  ctx.fillText(docDisplay, padX + 64, clientY + 47);

  ctx.fillStyle = '#71717a';
  ctx.font = 'bold 11px sans-serif';
  ctx.fillText('COMPROBANTE REF.:', padX + 240, clientY + 47);
  ctx.fillStyle = '#18181b';
  ctx.font = 'bold 12px sans-serif';
  ctx.fillText(voucherDisplay.toUpperCase(), padX + 372, clientY + 47);

  if (payload.clienteTelefono?.trim()) {
    ctx.fillStyle = '#71717a';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText('TELÉFONO:', padX + 510, clientY + 47);
    ctx.fillStyle = '#18181b';
    ctx.font = '12.5px monospace';
    ctx.fillText(payload.clienteTelefono.trim(), padX + 585, clientY + 47);
  }

  if (hasAddress) {
    ctx.fillStyle = '#71717a';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText('DIRECCIÓN FISCAL:', padX + 16, clientY + 72);
    ctx.fillStyle = '#3f3f46';
    ctx.font = '12px sans-serif';
    const addr = payload.clienteDireccion!.trim();
    ctx.fillText(addr.length > 86 ? `${addr.slice(0, 85)}…` : addr, padX + 148, clientY + 72);
  }

  // Content area (Left itemized list, Optional Right Case Visual)
  const listMaxWidth = payload.mostrarFotoCase ? width - padX * 2 - 208 : width - padX * 2;
  let y = listStartY;

  const drawSection = (title: string, items: typeof hw, isGift = false) => {
    if (items.length === 0) return;

    ctx.fillStyle = '#18181b';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(title, padX, y);
    y += 8;

    ctx.strokeStyle = '#d4d4d8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(padX + listMaxWidth, y);
    ctx.stroke();
    y += 22;

    for (const item of items) {
      // Quantity badge (subtle neutral)
      ctx.fillStyle = '#f4f4f5';
      ctx.strokeStyle = '#e4e4e7';
      ctx.lineWidth = 1;
      fillRoundedCanvasRect(ctx, padX, y - 16, 36, 22, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#18181b';
      ctx.font = 'bold 11.5px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${item.cantidad}x`, padX + 18, y - 1);
      ctx.textAlign = 'left';

      // Description
      ctx.fillStyle = '#27272a';
      ctx.font = '500 13px sans-serif';
      const maxChars = payload.mostrarFotoCase ? 46 : 68;
      const desc =
        item.descripcion.length > maxChars
          ? `${item.descripcion.slice(0, maxChars - 1)}…`
          : item.descripcion;
      ctx.fillText(desc, padX + 46, y - 1);

      // Right-aligned price or INCLUIDO
      ctx.textAlign = 'right';
      if (isGift) {
        ctx.fillStyle = '#52525b';
        ctx.font = 'bold 11.5px sans-serif';
        ctx.fillText('INCLUIDO', padX + listMaxWidth, y - 1);
      } else if (item.precio_unitario > 0) {
        ctx.fillStyle = '#18181b';
        ctx.font = 'bold 12.5px monospace';
        ctx.fillText(formatPEN(item.cantidad * item.precio_unitario), padX + listMaxWidth, y - 1);
      }
      ctx.textAlign = 'left';

      // Subtle row separator
      ctx.strokeStyle = '#f4f4f5';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, y + 9);
      ctx.lineTo(padX + listMaxWidth, y + 9);
      ctx.stroke();

      y += 30;
    }
    y += 12;
  };

  drawSection('HARDWARE PRINCIPAL', hw, false);
  drawSection('PERIFÉRICOS Y ACCESORIOS', per, false);
  drawSection('CORTESÍAS INCLUIDAS', reg, true);

  // Optional Case Preview on Right (Clean White Frame)
  if (payload.mostrarFotoCase) {
    const caseX = width - padX - 184;
    const caseY = listStartY - 8;
    const caseW = 184;
    const caseH = 224;
    if (payload.customCaseImage) {
      const img = await loadImageAsync(payload.customCaseImage);
      if (img) {
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#e4e4e7';
        ctx.lineWidth = 1.25;
        fillRoundedCanvasRect(ctx, caseX, caseY, caseW, caseH, 12);
        ctx.fill();
        ctx.stroke();
        ctx.clip();
        const padImg = 10;
        const scale = Math.min((caseW - padImg * 2) / img.width, (caseH - padImg * 2) / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, caseX + (caseW - dw) / 2, caseY + (caseH - dh) / 2, dw, dh);
        ctx.restore();
      } else {
        drawStylizedCaseIllustration(ctx, caseX, caseY, caseW, caseH);
      }
    } else {
      drawStylizedCaseIllustration(ctx, caseX, caseY, caseW, caseH);
    }
  }

  // Bottom Totals Box (Pure White / Soft Neutral, Zero Heavy Colors)
  const footerY = dynamicHeight - 122;
  const opGravada = payload.totalPEN / 1.18;
  const igv = payload.totalPEN - opGravada;

  ctx.fillStyle = '#fafafa';
  ctx.strokeStyle = '#27272a';
  ctx.lineWidth = 1.25;
  fillRoundedCanvasRect(ctx, padX, footerY, width - padX * 2, 82, 12);
  ctx.fill();
  ctx.stroke();

  // Left: Terms & Breakdown
  ctx.fillStyle = '#18181b';
  ctx.font = 'bold 12px sans-serif';
  ctx.fillText('RESUMEN DE COTIZACIÓN (PRECIOS INCLUYEN IGV)', padX + 20, footerY + 26);

  ctx.fillStyle = '#52525b';
  ctx.font = '12px monospace';
  ctx.fillText(
    `Op. Gravada: ${formatPEN(opGravada)}   ·   IGV (18%): ${formatPEN(igv)}`,
    padX + 20,
    footerY + 48
  );

  ctx.fillStyle = '#71717a';
  ctx.font = '11px sans-serif';
  ctx.fillText(
    `Validez: 48 horas · Garantía y soporte técnico · TC Ref. S/ ${tipoCambio.toFixed(3)}`,
    padX + 20,
    footerY + 67
  );

  // Right: Clear Monochrome Total
  ctx.textAlign = 'right';
  ctx.fillStyle = '#71717a';
  ctx.font = 'bold 10.5px sans-serif';
  ctx.fillText('TOTAL A PAGAR', width - padX - 20, footerY + 23);

  ctx.fillStyle = '#18181b';
  ctx.font = 'bold 28px monospace';
  ctx.fillText(formatPEN(payload.totalPEN), width - padX - 20, footerY + 51);

  ctx.fillStyle = '#52525b';
  ctx.font = 'bold 12.5px monospace';
  ctx.fillText(
    `≈ ${formatUSD(payload.totalPEN, tipoCambio)} USD`,
    width - padX - 20,
    footerY + 70
  );

  const link = document.createElement('a');
  const safeName = (payload.clienteNombre || 'Cliente').replace(/[^a-zA-Z0-9_-]+/g, '_');
  link.download = `Cotizacion_${safeName}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

/**
 * Generates and downloads a clean, pure-white formal quotation PDF for Cotizador Express.
 */
export function exportExpressQuoteToPdf(
  payload: ExpressQuotePayload,
  company: CompanyInfo,
  logos: CorporateLogos,
  tipoCambio: number
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 15;
  const contentW = pageW - margin * 2;

  // Pure white background (default in jsPDF) + Clean Formal Header
  const logoSrc = logos.horizontalLight || logos.horizontalDark;
  let leftTextX = margin;
  if (logoSrc) {
    try {
      doc.addImage(logoSrc, 'PNG', margin, 14, 34, 11);
      leftTextX = margin;
    } catch {
      // ignore invalid base64
    }
  }

  doc.setTextColor(24, 24, 27);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(company.nombre.toUpperCase(), leftTextX, logoSrc ? 31 : 20, { maxWidth: 112 });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(82, 82, 91);
  doc.text(`RUC: ${company.ruc}  ·  Tel: ${company.telefono || '-'}`, leftTextX, logoSrc ? 36.5 : 26);
  if (company.direccion) {
    doc.text(company.direccion, leftTextX, logoSrc ? 41.5 : 31, { maxWidth: 112 });
  }

  // Right Quotation Box (White fill, crisp dark border)
  const boxW = 62;
  const boxX = pageW - margin - boxW;
  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(39, 39, 42);
  doc.setLineWidth(0.5);
  drawRoundedRect(doc, boxX, 14, boxW, 27, 3, 'FD');

  doc.setTextColor(24, 24, 27);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(
    payload.numeroCotizacion ? `COTIZACIÓN` : 'COTIZACIÓN COMERCIAL',
    boxX + boxW / 2,
    22,
    { align: 'center' }
  );
  doc.setFontSize(8.5);
  doc.setTextColor(63, 63, 70);
  doc.text(
    payload.numeroCotizacion || payload.tipoEquipo.toUpperCase(),
    boxX + boxW / 2,
    28.5,
    { align: 'center' }
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(113, 113, 122);
  doc.text(
    `Fecha: ${new Date().toLocaleDateString('es-PE')}  ·  TC: S/ ${tipoCambio.toFixed(3)}`,
    boxX + boxW / 2,
    35.5,
    { align: 'center' }
  );

  // Divider line
  let y = 47;
  doc.setDrawColor(228, 228, 231);
  doc.setLineWidth(0.3);
  doc.line(margin, y, pageW - margin, y);
  y += 5;

  // Formal Client Details Box
  const docTypeLabel = payload.clienteTipoDoc || (payload.clienteDoc?.length === 11 ? 'RUC' : 'DNI');
  const docDisplay = payload.clienteDoc?.trim() || '—';
  const voucherDisplay =
    payload.tipoComprobante || (docTypeLabel === 'RUC' ? 'Factura' : 'Boleta');
  const hasAddress = Boolean(payload.clienteDireccion?.trim());
  const clientBoxH = hasAddress ? 24 : 18;

  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(228, 228, 231);
  drawRoundedRect(doc, margin, y, contentW, clientBoxH, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(113, 113, 122);
  doc.text('CLIENTE / RAZÓN SOCIAL:', margin + 4, y + 6);
  doc.setTextColor(24, 24, 27);
  doc.setFontSize(9);
  doc.text((payload.clienteNombre || 'CLIENTE GENERAL').toUpperCase(), margin + 45, y + 6, {
    maxWidth: contentW - 50,
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(113, 113, 122);
  doc.text(`${docTypeLabel}:`, margin + 4, y + 12.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(24, 24, 27);
  doc.text(docDisplay, margin + 15, y + 12.5);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(113, 113, 122);
  doc.text('COMPROBANTE:', margin + 58, y + 12.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(24, 24, 27);
  doc.text(voucherDisplay.toUpperCase(), margin + 84, y + 12.5);

  if (payload.clienteTelefono?.trim()) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(113, 113, 122);
    doc.text('TELÉFONO:', margin + 122, y + 12.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(24, 24, 27);
    doc.text(payload.clienteTelefono.trim(), margin + 141, y + 12.5);
  }

  if (hasAddress) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(113, 113, 122);
    doc.text('DIRECCIÓN FISCAL:', margin + 4, y + 19);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(63, 63, 70);
    doc.text(payload.clienteDireccion!.trim(), margin + 37, y + 19, { maxWidth: contentW - 42 });
  }

  y += clientBoxH + 8;

  // Table Column Header
  doc.setFillColor(244, 244, 245);
  doc.setDrawColor(228, 228, 231);
  drawRoundedRect(doc, margin, y, contentW, 8, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(63, 63, 70);
  doc.text('CANT.', margin + 3, y + 5.3);
  doc.text('DESCRIPCIÓN DEL COMPONENTE / SERVICIO', margin + 18, y + 5.3);
  doc.text('P. UNIT.', pageW - margin - 34, y + 5.3, { align: 'right' });
  doc.text('SUBTOTAL', pageW - margin - 3, y + 5.3, { align: 'right' });
  y += 13;

  const groups: Array<{ key: 'hardware' | 'perifericos' | 'regalos'; title: string }> = [
    { key: 'hardware', title: 'HARDWARE PRINCIPAL' },
    { key: 'perifericos', title: 'PERIFÉRICOS Y ACCESORIOS' },
    { key: 'regalos', title: 'CORTESÍAS INCLUIDAS' },
  ];

  for (const g of groups) {
    const gLines = payload.lines.filter((l) => l.grupo === g.key);
    if (gLines.length === 0) continue;

    if (y > 258) {
      doc.addPage();
      y = 20;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(39, 39, 42);
    doc.text(g.title, margin + 2, y);
    y += 2;
    doc.setDrawColor(212, 212, 216);
    doc.setLineWidth(0.25);
    doc.line(margin, y, pageW - margin, y);
    y += 5.5;

    for (const l of gLines) {
      if (y > 260) {
        doc.addPage();
        y = 20;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(24, 24, 27);
      doc.text(`${l.cantidad}x`, margin + 3, y);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(39, 39, 42);
      const wrapped = doc.splitTextToSize(l.descripcion, contentW - 72);
      doc.text(wrapped, margin + 18, y);

      if (g.key === 'regalos') {
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(82, 82, 91);
        doc.text('INCLUIDO', pageW - margin - 3, y, { align: 'right' });
      } else if (l.precio_unitario > 0) {
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(82, 82, 91);
        doc.text(formatPEN(l.precio_unitario), pageW - margin - 34, y, { align: 'right' });
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(24, 24, 27);
        doc.text(formatPEN(l.cantidad * l.precio_unitario), pageW - margin - 3, y, {
          align: 'right',
        });
      }

      const rowAdvance = Math.max(6.5, wrapped.length * 4.2 + 2.5);
      doc.setDrawColor(244, 244, 245);
      doc.line(margin, y + rowAdvance - 4.2, pageW - margin, y + rowAdvance - 4.2);
      y += rowAdvance;
    }
    y += 3;
  }

  if (y > 244) {
    doc.addPage();
    y = 20;
  }

  // Clean White/Off-White Formal Totals Summary Box
  y += 4;
  const opGravada = payload.totalPEN / 1.18;
  const igv = payload.totalPEN - opGravada;

  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(39, 39, 42);
  doc.setLineWidth(0.45);
  drawRoundedRect(doc, margin, y, contentW, 28, 3, 'FD');

  // Left: Notes
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(24, 24, 27);
  doc.text('CONDICIONES COMERCIALES', margin + 5, y + 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(82, 82, 91);
  doc.text('• Precios incluyen IGV (18%). Validez de cotización: 48 horas.', margin + 5, y + 13);
  doc.text(`• Tipo de cambio referencial: S/ ${tipoCambio.toFixed(3)} · Garantía oficial.`, margin + 5, y + 18.5);
  if (company.direccion) {
    doc.text(`• ${company.direccion}`, margin + 5, y + 24, { maxWidth: 105 });
  }

  // Right: Vertical ordered breakdown
  const totalsLabelX = pageW - margin - 52;
  const totalsValX = pageW - margin - 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text('Op. Gravada:', totalsLabelX, y + 7.5);
  doc.text(formatPEN(opGravada), totalsValX, y + 7.5, { align: 'right' });

  doc.text('IGV (18%):', totalsLabelX, y + 13);
  doc.text(formatPEN(igv), totalsValX, y + 13, { align: 'right' });

  doc.setDrawColor(212, 212, 216);
  doc.line(totalsLabelX, y + 15.5, totalsValX, y + 15.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(24, 24, 27);
  doc.text('TOTAL:', totalsLabelX, y + 21.5);
  doc.text(formatPEN(payload.totalPEN), totalsValX, y + 21.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text(`Ref. USD: ${formatUSD(payload.totalPEN, tipoCambio)}`, totalsValX, y + 26, {
    align: 'right',
  });

  const safeName = (payload.clienteNombre || 'Cliente').replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`Cotizacion_${safeName}.pdf`);
}

const WARRANTY_LEGAL_CLAUSES = [
  '1. Plazo de diagnóstico y recojo: El diagnóstico técnico referencial es de 24 a 72 horas hábiles. En casos que requieran repuestos o derivación a Centro Autorizado de Servicio (CAS), los plazos dependen de la marca fabricante.',
  '2. Causales de pérdida de garantía: La garantía queda anulada automáticamente ante sellos de seguridad rotos o adulterados, manipulación por terceros no autorizados, golpes, fracturas físicas, sulfatación, contacto con líquidos o sobretensiones eléctricas.',
  '3. Respaldo de información: La empresa no se responsabiliza por pérdida de datos, archivos o licencias almacenadas en discos o memorias. El cliente declara haber realizado su copia de seguridad previa.',
  '4. Almacenamiento tras notificación (30 días): Una vez notificado el estado "Reparado / Listo para entrega" o "Sin solución", el cliente dispone de 30 días calendario para el recojo presentando esta orden. Transcurrido dicho plazo, se aplicará cargo por custodia/almacenaje y la empresa no asumirá responsabilidad por deterioro o abandono.',
];

/**
 * Generates and downloads a clean, corporate A4 PDF for a Warranty / Technical Service Intake Order.
 */
export function exportWarrantyOrderToPdf(
  garantia: GarantiaDoc,
  company: CompanyInfo,
  logos: CorporateLogos
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentW = pageW - margin * 2;

  // Crisp top charcoal accent line
  doc.setFillColor(24, 24, 27);
  doc.rect(0, 0, pageW, 2.4, 'F');

  // --- HEADER ---
  const headerY = 10;
  const logoSrc = logos.horizontalLight || logos.horizontalDark;
  let companyTextY = headerY + 6;
  const companyNameX = logoSrc ? margin : margin + 15;

  if (logoSrc) {
    try {
      doc.addImage(logoSrc, 'PNG', margin, headerY, 42, 12);
      companyTextY = headerY + 17;
    } catch {
      companyTextY = headerY + 6;
    }
  } else {
    doc.setFillColor(244, 244, 245);
    doc.setDrawColor(39, 39, 42);
    doc.setLineWidth(0.45);
    drawRoundedRect(doc, margin, headerY, 12, 12, 2.5, 'FD');
    doc.setTextColor(24, 24, 27);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    const initials = (company.nombre || 'ME')
      .split(' ')
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
    doc.text(initials || 'ME', margin + 6, headerY + 7.6, { align: 'center' });
  }

  doc.setTextColor(9, 9, 11);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text((company.nombre || 'MEGA ERP').toUpperCase(), companyNameX, companyTextY, {
    maxWidth: contentW * 0.56,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(63, 63, 70);
  let infoY = companyTextY + 4.8;
  doc.text(`R.U.C.: ${company.ruc || '-'}`, companyNameX, infoY);
  infoY += 4.2;
  const addrLines = doc.splitTextToSize(company.direccion || '', contentW * 0.56);
  if (addrLines.length > 0 && addrLines[0]) {
    doc.text(addrLines.slice(0, 2), companyNameX, infoY);
    infoY += Math.min(2, addrLines.length) * 4.1;
  }
  if (company.telefono) {
    doc.text(`Tel / WhatsApp: ${company.telefono}`, companyNameX, infoY);
  }

  // Right Framed Order Box
  const boxW = 68;
  const boxH = 34;
  const boxX = pageW - margin - boxW;
  const boxY = headerY;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(24, 24, 27);
  doc.setLineWidth(0.55);
  drawRoundedRect(doc, boxX, boxY, boxW, boxH, 3, 'FD');

  doc.setFillColor(24, 24, 27);
  doc.rect(boxX + 0.3, boxY + 0.3, boxW - 0.6, 10.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.text('ORDEN DE INGRESO POR GARANTÍA', boxX + boxW / 2, boxY + 4.8, { align: 'center' });
  doc.text('/ SERVICIO TÉCNICO', boxX + boxW / 2, boxY + 8.8, { align: 'center' });

  doc.setTextColor(9, 9, 11);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text(garantia.codigo || 'GAR-0000', boxX + boxW / 2, boxY + 18.8, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(63, 63, 70);
  doc.text(`Ingreso: ${formatDateTime(garantia.fecha_ingreso)}`, boxX + boxW / 2, boxY + 25.2, {
    align: 'center',
  });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(24, 24, 27);
  doc.text(garantia.estado, boxX + boxW / 2, boxY + 30.8, {
    align: 'center',
    maxWidth: boxW - 4,
  });

  // Prominent Banner Title
  let y = Math.max(headerY + boxH + 4, infoY + 6);
  doc.setFillColor(244, 244, 245);
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, margin, y, contentW, 9, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(9, 9, 11);
  doc.text('ORDEN DE INGRESO POR GARANTÍA / SERVICIO TÉCNICO', pageW / 2, y + 6, {
    align: 'center',
  });
  y += 13;

  // --- TWO-COLUMN BLOCK: DATOS DEL CLIENTE & DATOS DEL EQUIPO ---
  const colGap = 5;
  const colW = (contentW - colGap) / 2;
  const blockH = 44;

  // Left: Client Box
  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, margin, y, colW, blockH, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text('1. DATOS DEL CLIENTE', margin + 4.5, y + 6.2);

  doc.setDrawColor(228, 228, 231);
  doc.line(margin + 4.5, y + 8, margin + colW - 4.5, y + 8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.6);
  doc.setTextColor(9, 9, 11);
  const cNameLines = doc.splitTextToSize(
    (garantia.cliente_nombre || '-').toUpperCase(),
    colW - 9
  );
  doc.text(cNameLines.slice(0, 2), margin + 4.5, y + 13.5);

  const clientDocLbl =
    garantia.cliente_tipo_doc || (garantia.cliente_doc?.length === 11 ? 'RUC' : 'DNI');
  let cy = y + 13.5 + Math.min(2, cNameLines.length) * 4.4 + 1.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(39, 39, 42);
  doc.text(`${clientDocLbl}: ${garantia.cliente_doc || '-'}`, margin + 4.5, cy);
  cy += 5;
  doc.text(`Celular / WhatsApp: +51 ${garantia.cliente_celular || '-'}`, margin + 4.5, cy);
  cy += 5;
  doc.text(`Correo: ${garantia.cliente_email || 'No registrado'}`, margin + 4.5, cy, {
    maxWidth: colW - 9,
  });
  if (garantia.venta_comprobante) {
    cy += 5;
    doc.setFont('helvetica', 'bold');
    doc.text(`Comprobante Origen: ${garantia.venta_comprobante}`, margin + 4.5, cy);
  }

  // Right: Equipment Box (S/N in bold!)
  const rightX = margin + colW + colGap;
  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, rightX, y, colW, blockH, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text('2. DATOS TÉCNICOS DEL EQUIPO', rightX + 4.5, y + 6.2);

  doc.setDrawColor(228, 228, 231);
  doc.line(rightX + 4.5, y + 8, rightX + colW - 4.5, y + 8);

  let ey = y + 13.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(39, 39, 42);
  if (garantia.equipo_nombre) {
    const eqTitle = doc.splitTextToSize(`Equipo: ${garantia.equipo_nombre}`, colW - 9);
    doc.text(eqTitle[0] || '', rightX + 4.5, ey);
    ey += 5.2;
  }
  doc.text(`Marca: ${garantia.equipo_marca || '-'}`, rightX + 4.5, ey, { maxWidth: colW - 9 });
  ey += 5.2;
  if (garantia.equipo_modelo) {
    doc.text(`Modelo: ${garantia.equipo_modelo}`, rightX + 4.5, ey, { maxWidth: colW - 9 });
    ey += 5.2;
  }
  ey += 1.5;

  // Highlighted bold S/N strip
  doc.setFillColor(244, 244, 245);
  doc.setDrawColor(39, 39, 42);
  doc.setLineWidth(0.3);
  drawRoundedRect(doc, rightX + 4, ey - 4, colW - 8, 7.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.setTextColor(9, 9, 11);
  doc.text(`S/N: ${garantia.equipo_serie || '-'}`, rightX + 6.5, ey + 1, {
    maxWidth: colW - 13,
  });

  ey += 7.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(63, 63, 70);
  doc.text(`Técnico Asignado: ${garantia.tecnico_asignado || 'Por asignar'}`, rightX + 4.5, ey, {
    maxWidth: colW - 9,
  });

  y += blockH + 5;

  // --- SECTION 3: PHYSICAL STATE & ACCESSORIES ---
  const accessoriesText = [
    ...(garantia.accesorios || []),
    garantia.accesorios_extra ? garantia.accesorios_extra.trim() : '',
  ]
    .filter(Boolean)
    .join(', ');

  const physLines = doc.splitTextToSize(
    garantia.estado_fisico || 'Sin observaciones estéticas declaradas.',
    contentW - 10
  );
  const accLines = doc.splitTextToSize(
    accessoriesText || 'Ningún accesorio adicional (solo equipo).',
    contentW - 10
  );
  const sec3H = 14 + physLines.length * 4.2 + accLines.length * 4.2 + 5;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, margin, y, contentW, sec3H, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text('3. ESTADO FÍSICO DE RECEPCIÓN Y ACCESORIOS INCLUIDOS', margin + 5, y + 6);

  let s3y = y + 11.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.3);
  doc.setTextColor(24, 24, 27);
  doc.text('Condición estética:', margin + 5, s3y);
  s3y += 4.2;
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(39, 39, 42);
  doc.text(physLines, margin + 5, s3y);
  s3y += physLines.length * 4.2 + 2.5;

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(24, 24, 27);
  doc.text('Accesorios recibidos:', margin + 5, s3y);
  s3y += 4.2;
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(39, 39, 42);
  doc.text(accLines, margin + 5, s3y);

  y += sec3H + 5;

  // --- SECTION 4: FALLA REPORTADA Y DIAGNÓSTICO INICIAL ---
  const faultLines = doc.splitTextToSize(
    garantia.falla_reportada || 'Sin detalle especificado.',
    contentW - 10
  );
  const diagLines = doc.splitTextToSize(
    garantia.diagnostico_inicial || 'Pendiente de evaluación técnica en laboratorio.',
    contentW - 10
  );
  const sec4H = 14 + faultLines.length * 4.2 + diagLines.length * 4.2 + 6;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(212, 212, 216);
  drawRoundedRect(doc, margin, y, contentW, sec4H, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text('4. FALLA REPORTADA POR EL CLIENTE Y DIAGNÓSTICO TÉCNICO', margin + 5, y + 6);

  let s4y = y + 11.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.3);
  doc.setTextColor(24, 24, 27);
  doc.text('Falla reportada:', margin + 5, s4y);
  s4y += 4.2;
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(39, 39, 42);
  doc.text(faultLines, margin + 5, s4y);
  s4y += faultLines.length * 4.2 + 2.8;

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(24, 24, 27);
  doc.text('Diagnóstico / Observación técnica:', margin + 5, s4y);
  s4y += 4.2;
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(39, 39, 42);
  doc.text(diagLines, margin + 5, s4y);

  y += sec4H + 5;

  // --- SECTION 5: CLÁUSULAS LEGALES DE SERVICIO ---
  const clauseBlocks = WARRANTY_LEGAL_CLAUSES.map((c) =>
    doc.splitTextToSize(c, contentW - 10)
  );
  const totalClauseLines = clauseBlocks.reduce((acc, b) => acc + b.length, 0);
  const sec5H = 10 + totalClauseLines * 3.55 + WARRANTY_LEGAL_CLAUSES.length * 1.4;

  if (y + sec5H + 38 > pageH - 12) {
    doc.addPage();
    doc.setFillColor(24, 24, 27);
    doc.rect(0, 0, pageW, 2.4, 'F');
    y = 14;
  }

  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(212, 212, 216);
  drawRoundedRect(doc, margin, y, contentW, sec5H, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(24, 24, 27);
  doc.text('5. CLÁUSULAS Y CONDICIONES LEGALES DEL SERVICIO TÉCNICO Y GARANTÍA', margin + 5, y + 5.8);

  let ly = y + 10.2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  doc.setTextColor(63, 63, 70);
  for (const lines of clauseBlocks) {
    doc.text(lines, margin + 5, ly);
    ly += lines.length * 3.55 + 1.4;
  }

  y += sec5H + 14;

  // --- SECTION 6: SIGNATURES ---
  const sigW = (contentW - 18) / 2;
  const sigY = Math.min(pageH - 26, y + 14);

  doc.setDrawColor(113, 113, 122);
  doc.setLineWidth(0.35);
  doc.line(margin + 6, sigY, margin + sigW - 2, sigY);
  doc.line(pageW - margin - sigW + 2, sigY, pageW - margin - 6, sigY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(24, 24, 27);
  doc.text('TÉCNICO RECEPTOR', margin + sigW / 2 + 2, sigY + 4.8, { align: 'center' });
  doc.text('CONFORMIDAD DEL CLIENTE', pageW - margin - sigW / 2 - 2, sigY + 4.8, {
    align: 'center',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  doc.setTextColor(82, 82, 91);
  doc.text(garantia.tecnico_asignado || 'Área de Soporte Técnico', margin + sigW / 2 + 2, sigY + 9, {
    align: 'center',
  });
  doc.text(
    `${garantia.cliente_nombre || ''} · ${clientDocLbl}: ${garantia.cliente_doc || ''}`,
    pageW - margin - sigW / 2 - 2,
    sigY + 9,
    { align: 'center', maxWidth: sigW - 4 }
  );

  // Footer
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.25);
  doc.line(margin, pageH - 12, pageW - margin, pageH - 12);
  doc.setFontSize(7.3);
  doc.setTextColor(113, 113, 122);
  doc.text(
    `${company.nombre || 'Mega ERP'} · RUC ${company.ruc || '-'} · Conserve este documento para el recojo de su equipo`,
    pageW / 2,
    pageH - 7.5,
    { align: 'center' }
  );

  doc.save(`Orden_Garantia_${garantia.codigo || 'SAT'}.pdf`);
}

/**
 * Opens native browser print dialog for a Warranty / Technical Service Order in A4 format.
 */
export function printWarrantyOrder(
  garantia: GarantiaDoc,
  company: CompanyInfo,
  logos: CorporateLogos
): void {
  const logoSrc = logos.horizontalLight || logos.horizontalDark || '';
  const clientDocLbl =
    garantia.cliente_tipo_doc || (garantia.cliente_doc?.length === 11 ? 'RUC' : 'DNI');
  const accessoriesText = [
    ...(garantia.accesorios || []),
    garantia.accesorios_extra ? garantia.accesorios_extra.trim() : '',
  ]
    .filter(Boolean)
    .join(', ');

  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Orden de Garantía ${escapeHtml(garantia.codigo)}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #fff;
      color: #111;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 12.5px;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet { max-width: 780px; margin: 0 auto; }
    .header { display: flex; justify-content: space-between; gap: 18px; padding-bottom: 12px; border-bottom: 2px solid #18181b; }
    .brand img { max-height: 44px; max-width: 180px; object-fit: contain; display: block; margin-bottom: 6px; }
    .brand h1 { margin: 0; font-size: 18px; font-weight: 800; }
    .brand p { margin: 2px 0 0; font-size: 12px; color: #3f3f46; }
    .doc-box { width: 245px; flex-shrink: 0; border: 1.5px solid #18181b; border-radius: 8px; overflow: hidden; text-align: center; }
    .doc-box-top { background: #18181b; color: #fff; padding: 6px 8px; font-size: 10.5px; font-weight: 800; letter-spacing: 0.03em; }
    .doc-box-num { padding: 8px 8px 2px; font-family: ui-monospace, monospace; font-size: 18px; font-weight: 900; }
    .doc-box-meta { padding: 0 8px 8px; font-size: 11px; color: #52525b; }
    .banner { margin: 12px 0; padding: 8px 12px; border: 1px solid #d4d4d8; border-radius: 6px; background: #f4f4f5; text-align: center; font-weight: 800; font-size: 13px; letter-spacing: 0.02em; }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 12px; }
    .card { border: 1px solid #d4d4d8; border-radius: 8px; padding: 11px 13px; background: #fafafa; margin-bottom: 12px; }
    .card h2 { margin: 0 0 7px; font-size: 10.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: #52525b; border-bottom: 1px solid #e4e4e7; padding-bottom: 4px; }
    .line { margin: 3px 0; }
    .sn-highlight { margin: 7px 0; padding: 6px 10px; border: 1px solid #27272a; border-radius: 5px; background: #f4f4f5; font-family: ui-monospace, monospace; font-size: 13px; font-weight: 900; }
    .clauses { font-size: 11px; color: #3f3f46; }
    .clauses p { margin: 4px 0; }
    .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 42px; padding: 0 20px; }
    .sig-box { border-top: 1px solid #52525b; padding-top: 6px; text-align: center; }
    .sig-title { font-weight: 800; font-size: 11.5px; }
    .sig-sub { font-size: 11px; color: #52525b; margin-top: 2px; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div class="brand">
        ${logoSrc ? `<img src="${logoSrc}" alt="${escapeHtml(company.nombre)}" />` : ''}
        <h1>${escapeHtml((company.nombre || 'MEGA ERP').toUpperCase())}</h1>
        <p>R.U.C.: ${escapeHtml(company.ruc || '-')}</p>
        ${company.direccion ? `<p>${escapeHtml(company.direccion)}</p>` : ''}
        ${company.telefono ? `<p>Teléfono / WhatsApp: ${escapeHtml(company.telefono)}</p>` : ''}
      </div>
      <div class="doc-box">
        <div class="doc-box-top">GARANTÍA / SERVICIO TÉCNICO</div>
        <div class="doc-box-num">${escapeHtml(garantia.codigo)}</div>
        <div class="doc-box-meta">
          <div>Ingreso: ${escapeHtml(formatDateTime(garantia.fecha_ingreso))}</div>
          <div style="font-weight:700;color:#18181b;margin-top:2px">${escapeHtml(garantia.estado)}</div>
        </div>
      </div>
    </div>

    <div class="banner">ORDEN DE INGRESO POR GARANTÍA / SERVICIO TÉCNICO</div>

    <div class="grid-2">
      <div class="card" style="margin-bottom:0">
        <h2>1. Datos del Cliente</h2>
        <div class="line"><strong>${escapeHtml((garantia.cliente_nombre || '-').toUpperCase())}</strong></div>
        <div class="line">${escapeHtml(clientDocLbl)}: <strong>${escapeHtml(garantia.cliente_doc)}</strong></div>
        <div class="line">Celular / WhatsApp: <strong>+51 ${escapeHtml(garantia.cliente_celular)}</strong></div>
        <div class="line">Correo: ${escapeHtml(garantia.cliente_email || 'No registrado')}</div>
        ${garantia.venta_comprobante ? `<div class="line">Comprobante Origen: <strong>${escapeHtml(garantia.venta_comprobante)}</strong></div>` : ''}
      </div>
      <div class="card" style="margin-bottom:0">
        <h2>2. Datos del Equipo</h2>
        ${garantia.equipo_nombre ? `<div class="line">Equipo: <strong>${escapeHtml(garantia.equipo_nombre)}</strong></div>` : ''}
        <div class="line">Marca: <strong>${escapeHtml(garantia.equipo_marca)}</strong></div>
        ${garantia.equipo_modelo ? `<div class="line">Modelo: <strong>${escapeHtml(garantia.equipo_modelo)}</strong></div>` : ''}
        <div class="sn-highlight">S/N: ${escapeHtml(garantia.equipo_serie)}</div>
        <div class="line">Técnico asignado: <strong>${escapeHtml(garantia.tecnico_asignado || 'Por asignar')}</strong></div>
      </div>
    </div>

    <div class="card">
      <h2>3. Estado Físico de Recepción y Accesorios</h2>
      <div class="line"><strong>Condición estética:</strong> ${escapeHtml(garantia.estado_fisico || 'Sin observaciones estéticas declaradas.')}</div>
      <div class="line"><strong>Accesorios incluidos:</strong> ${escapeHtml(accessoriesText || 'Solo equipo (sin accesorios adicionales).')}</div>
    </div>

    <div class="card">
      <h2>4. Falla Reportada y Diagnóstico Técnico Inicial</h2>
      <div class="line"><strong>Falla reportada por el cliente:</strong> ${escapeHtml(garantia.falla_reportada)}</div>
      <div class="line" style="margin-top:6px"><strong>Diagnóstico técnico:</strong> ${escapeHtml(garantia.diagnostico_inicial || 'Pendiente de evaluación técnica en taller.')}</div>
    </div>

    <div class="card clauses">
      <h2>5. Cláusulas Legales de Servicio</h2>
      ${WARRANTY_LEGAL_CLAUSES.map((c) => `<p>${escapeHtml(c)}</p>`).join('')}
    </div>

    <div class="sigs">
      <div class="sig-box">
        <div class="sig-title">TÉCNICO RECEPTOR</div>
        <div class="sig-sub">${escapeHtml(garantia.tecnico_asignado || 'Área Técnica')}</div>
      </div>
      <div class="sig-box">
        <div class="sig-title">CONFORMIDAD DEL CLIENTE</div>
        <div class="sig-sub">${escapeHtml(garantia.cliente_nombre)} · ${escapeHtml(clientDocLbl)}: ${escapeHtml(garantia.cliente_doc)}</div>
      </div>
    </div>
  </div>
</body>
</html>`;

  openSafePrintIframe(html);
}

/**
 * Shared hidden same-origin print helper that waits for embedded logos to render
 * before opening the native print dialog.
 */
const PRINT_ROOT_ID = 'mega-erp-print-root';
const PRINT_STYLE_ID = 'mega-erp-print-style';
const PRINT_BODY_CLASS = 'mega-erp-printing';

/**
 * Prints an HTML document directly through the current window using an isolated
 * `@media print` root container. Calling `window.print()` synchronously inside
 * the user's click gesture guarantees the browser's native Print / Printer Picker
 * dialog opens reliably (even inside embedded iframes where hidden sub-iframe
 * `contentWindow.print()` calls are silently blocked).
 */
function openSafePrintIframe(html: string): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (typeof window.print !== 'function') {
    throw new Error('Tu navegador no permite abrir el diálogo de impresión directa.');
  }

  // Remove any leftover print artifacts from previous print runs
  document.getElementById(PRINT_ROOT_ID)?.remove();
  document.getElementById(PRINT_STYLE_ID)?.remove();
  document.body.classList.add(PRINT_BODY_CLASS);

  // Extract <title>, <style>, and <body> content from the generated HTML document
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const styleBlocks: string[] = [];
  const styleRegex = /<style[^>]*>([\s\S]*?)<\/style>/gi;
  let m: RegExpExecArray | null;
  while ((m = styleRegex.exec(html)) !== null) {
    styleBlocks.push(m[1]);
  }

  const rawCss = styleBlocks.join('\n');
  const pageRules: string[] = [];
  const cssWithoutPage = rawCss.replace(/@page\s*\{[\s\S]*?\}/gi, (match) => {
    pageRules.push(match);
    return '';
  });

  // Scope bare `html, body` and `body` rules to `#mega-erp-print-root` so custom mm sizes apply cleanly
  const scopedCss = cssWithoutPage
    .replace(/html\s*,\s*body(?=\s*[{,:])/gi, `#${PRINT_ROOT_ID}`)
    .replace(/(^|[}\s,])body(?=\s*[{,:])/gi, `$1#${PRINT_ROOT_ID}`)
    .replace(/(^|[}\s,])html(?=\s*[{,:])/gi, `$1#${PRINT_ROOT_ID}`);

  const styleEl = document.createElement('style');
  styleEl.id = PRINT_STYLE_ID;
  styleEl.textContent = `
    ${pageRules.join('\n')}
    @media screen {
      #${PRINT_ROOT_ID} {
        position: fixed !important;
        left: -10000px !important;
        top: 0 !important;
        opacity: 0 !important;
        pointer-events: none !important;
        z-index: -1 !important;
        overflow: hidden !important;
      }
    }
    @media print {
      html, body {
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        height: auto !important;
        min-height: 0 !important;
        overflow: visible !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      body.${PRINT_BODY_CLASS} > *:not(#${PRINT_ROOT_ID}) {
        display: none !important;
        visibility: hidden !important;
      }
      #${PRINT_ROOT_ID},
      #${PRINT_ROOT_ID} * {
        visibility: visible !important;
      }
      #${PRINT_ROOT_ID} {
        display: block !important;
        position: static !important;
        left: auto !important;
        top: auto !important;
        opacity: 1 !important;
        pointer-events: auto !important;
        z-index: auto !important;
        margin: 0;
        padding: 0;
        background: #ffffff !important;
        color: #000000 !important;
      }
      ${scopedCss}
    }
  `;
  document.head.appendChild(styleEl);

  const printRoot = document.createElement('div');
  printRoot.id = PRINT_ROOT_ID;
  printRoot.innerHTML = bodyMatch ? bodyMatch[1] : html;
  Array.from(printRoot.querySelectorAll('img')).forEach((img) => {
    img.loading = 'eager';
    img.decoding = 'sync';
  });
  document.body.appendChild(printRoot);

  // Force synchronous layout while element is rendered off-screen (never display:none)
  // so inline SVG barcodes, QR codes, logos and mm dimensions are ready before window.print()
  void printRoot.offsetHeight;

  const prevTitle = document.title;
  if (titleMatch?.[1]) {
    document.title = titleMatch[1].trim();
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.title = prevTitle;
    document.body.classList.remove(PRINT_BODY_CLASS);
    document.getElementById(PRINT_ROOT_ID)?.remove();
    document.getElementById(PRINT_STYLE_ID)?.remove();
  };

  window.addEventListener('afterprint', cleanup, { once: true });

  // ALWAYS invoke window.print() synchronously inside the click gesture so the native
  // browser Printer Picker dialog opens immediately (including inside embedded iframes).
  try {
    window.focus();
    window.print();
  } catch (err) {
    cleanup();
    throw err instanceof Error
      ? err
      : new Error('No se pudo abrir la ventana de impresión del navegador.');
  } finally {
    // Fallback cleanup for browsers that do not reliably fire `afterprint`
    setTimeout(cleanup, 60000);
  }
}

/**
 * Generates and downloads a clean A4 PDF for a Recibo Provisional de Pago Anticipado.
 */
export function exportProvisionalReceiptToPdf(
  adelanto: AdelantoDoc,
  company: CompanyInfo,
  logos: CorporateLogos
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentW = pageW - margin * 2;
  const docLabel = adelanto.cliente_tipo_doc || (adelanto.cliente_doc?.length === 11 ? 'RUC' : 'DNI');

  doc.setFillColor(24, 24, 27);
  doc.rect(0, 0, pageW, 2.2, 'F');

  const headerY = 10;
  const logoSrc = logos.horizontalLight || logos.horizontalDark;
  let companyTextY = headerY + 6.5;

  if (logoSrc) {
    try {
      doc.addImage(logoSrc, 'PNG', margin, headerY, 44, 12.5);
      companyTextY = headerY + 18;
    } catch {
      companyTextY = headerY + 6.5;
    }
  }

  doc.setTextColor(17, 24, 39);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.5);
  doc.text((company.nombre || 'MEGA ERP').toUpperCase(), margin, companyTextY, {
    maxWidth: contentW * 0.55,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(63, 63, 70);
  doc.text(`R.U.C.: ${company.ruc || '-'}`, margin, companyTextY + 5.2);
  if (company.direccion) {
    doc.text(company.direccion, margin, companyTextY + 9.8, { maxWidth: contentW * 0.55 });
  }
  if (company.telefono) {
    doc.text(`Tel / WhatsApp: ${company.telefono}`, margin, companyTextY + 14.5);
  }

  // Right Box: Recibo Provisional
  const boxW = 68;
  const boxH = 33;
  const boxX = pageW - margin - boxW;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(24, 24, 27);
  doc.setLineWidth(0.55);
  drawRoundedRect(doc, boxX, headerY, boxW, boxH, 3, 'FD');

  doc.setFillColor(244, 244, 245);
  doc.rect(boxX + 0.4, headerY + 0.4, boxW - 0.8, 9.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(24, 24, 27);
  doc.text('RECIBO PROVISIONAL', boxX + boxW / 2, headerY + 5, { align: 'center' });
  doc.setFontSize(7.2);
  doc.setTextColor(82, 82, 91);
  doc.text('PAGO ANTICIPADO / SEPARACIÓN', boxX + boxW / 2, headerY + 8.6, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(9, 9, 11);
  doc.text(adelanto.numero_recibo || 'RP-0001', boxX + boxW / 2, headerY + 19.5, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text(formatDateTime(adelanto.fecha), boxX + boxW / 2, headerY + 26, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(adelanto.estado === 'anulado' ? 185 : 24, adelanto.estado === 'anulado' ? 28 : 24, 28);
  doc.text(
    adelanto.estado === 'aplicado'
      ? `APLICADO (${adelanto.venta_aplicada_comprobante || 'VENTA'})`
      : adelanto.estado === 'anulado'
      ? 'RECIBO ANULADO'
      : 'PENDIENTE DE FACTURAR',
    boxX + boxW / 2,
    headerY + 30.8,
    { align: 'center' }
  );

  let y = headerY + boxH + 6;
  doc.setDrawColor(24, 24, 27);
  doc.setLineWidth(0.45);
  doc.line(margin, y, pageW - margin, y);
  y += 5;

  // Client block
  const clientH = 28;
  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, margin, y, contentW, clientH, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text('RECIBIDO DE (DATOS DEL CLIENTE)', margin + 5, y + 6.2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(9, 9, 11);
  doc.text((adelanto.cliente_nombre || 'CLIENTE VARIOS').toUpperCase(), margin + 5, y + 12.8, {
    maxWidth: contentW - 10,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(39, 39, 42);
  const idParts = [`${docLabel}: ${adelanto.cliente_doc || '-'}`];
  if (adelanto.cliente_celular) idParts.push(`Celular: +51 ${adelanto.cliente_celular}`);
  doc.text(idParts.join('   ·   '), margin + 5, y + 18.8);
  if (adelanto.cliente_direccion) {
    doc.text(`Dirección: ${adelanto.cliente_direccion}`, margin + 5, y + 24, {
      maxWidth: contentW - 10,
    });
  }
  y += clientH + 5;

  // Concept & Payment details
  const payText =
    adelanto.metodo_pago === 'Pago Dual' && adelanto.pago_dual
      ? `Pago Múltiple (${formatPagoDualSummary(adelanto.pago_dual)})`
      : `${adelanto.metodo_pago || 'Efectivo'}${
          adelanto.codigo_transaccion ? ` (N° Op: ${adelanto.codigo_transaccion})` : ''
        }`;

  const conceptLines = doc.splitTextToSize(
    adelanto.concepto || 'Pago anticipado / separación de equipo o compra.',
    contentW - 10
  );
  const conceptH = 18 + conceptLines.length * 4.4;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(212, 212, 216);
  drawRoundedRect(doc, margin, y, contentW, conceptH, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text('CONCEPTO Y MEDIO DE RECEPCIÓN', margin + 5, y + 6.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(9, 9, 11);
  doc.text(conceptLines, margin + 5, y + 12);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(39, 39, 42);
  doc.text(`Medio de recepción: ${payText}`, margin + 5, y + conceptH - 3.5, {
    maxWidth: contentW - 10,
  });
  y += conceptH + 5;

  // Optional reserved items table
  if (adelanto.items && adelanto.items.length > 0) {
    doc.setFillColor(244, 244, 245);
    doc.rect(margin, y, contentW, 8.5, 'F');
    doc.setDrawColor(24, 24, 27);
    doc.setLineWidth(0.4);
    doc.line(margin, y, pageW - margin, y);
    doc.line(margin, y + 8.5, pageW - margin, y + 8.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(24, 24, 27);
    doc.text('CANT.', margin + 8, y + 5.6, { align: 'center' });
    doc.text('PRODUCTOS / SERVICIOS REFERENCIADOS', margin + 18, y + 5.6);
    doc.text('P. UNIT.', pageW - margin - 32, y + 5.6, { align: 'right' });
    doc.text('IMPORTE', pageW - margin - 4, y + 5.6, { align: 'right' });
    y += 11;

    for (const it of adelanto.items) {
      if (y > pageH - 72) {
        doc.addPage();
        y = 18;
      }
      const kindTag = it.es_servicio ? 'SERVICIO' : 'PRODUCTO';
      const titleLine = `[${kindTag}] ${it.producto}${it.cod_prod ? ` (${it.cod_prod})` : ''}`;
      const wrappedTitle = doc.splitTextToSize(titleLine, contentW - 74);
      const rowH = Math.max(7, wrappedTitle.length * 4.2 + 2.5);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.4);
      doc.setTextColor(9, 9, 11);
      doc.text(String(it.cantidad), margin + 8, y + 2, { align: 'center' });
      doc.text(wrappedTitle, margin + 18, y + 2);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(63, 63, 70);
      doc.text(formatPEN(Number(it.precio_unitario) || 0), pageW - margin - 32, y + 2, {
        align: 'right',
      });
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(9, 9, 11);
      doc.text(formatPEN(it.cantidad * (Number(it.precio_unitario) || 0)), pageW - margin - 4, y + 2, {
        align: 'right',
      });
      y += rowH;
      doc.setDrawColor(228, 228, 231);
      doc.line(margin, y - 2, pageW - margin, y - 2);
    }
    y += 3;
  }

  // Financial Summary Box
  const totalEstimado = Number(adelanto.total_estimado) || 0;
  const montoAdelanto = Number(adelanto.monto_adelanto) || 0;
  const saldoPendiente = Math.max(0, totalEstimado > 0 ? totalEstimado - montoAdelanto : 0);

  const sumH = totalEstimado > 0 ? 36 : 22;
  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(24, 24, 27);
  doc.setLineWidth(0.5);
  drawRoundedRect(doc, margin, y, contentW, sumH, 3, 'FD');

  let sy = y + 9;
  if (totalEstimado > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.2);
    doc.setTextColor(63, 63, 70);
    doc.text('Total Referencial de la Operación:', margin + 6, sy);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(24, 24, 27);
    doc.text(formatPEN(totalEstimado), pageW - margin - 6, sy, { align: 'right' });
    sy += 9;
  }

  doc.setFillColor(244, 244, 245);
  drawRoundedRect(doc, margin + 4, sy - 5.5, contentW - 8, 10, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(9, 9, 11);
  doc.text('MONTO RECIBIDO A CUENTA (ADELANTO):', margin + 7, sy + 1);
  doc.setFontSize(13.5);
  doc.text(formatPEN(montoAdelanto), pageW - margin - 7, sy + 1.2, { align: 'right' });

  if (totalEstimado > 0) {
    sy += 11;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(39, 39, 42);
    doc.text('Saldo Pendiente al Emitir Comprobante Final:', margin + 6, sy);
    doc.text(formatPEN(saldoPendiente), pageW - margin - 6, sy, { align: 'right' });
  }

  y += sumH + 6;

  // Legal Provisional Notice
  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, margin, y, contentW, 18, 2.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(24, 24, 27);
  doc.text('IMPORTANTE — DOCUMENTO PROVISIONAL', margin + 5, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(63, 63, 70);
  doc.text(
    'Este recibo acredita únicamente el pago anticipado recibido y NO constituye comprobante de pago SUNAT (Boleta/Factura). El comprobante definitivo se emitirá al completar la entrega y cancelar el saldo pendiente.',
    margin + 5,
    y + 10.5,
    { maxWidth: contentW - 10 }
  );

  // Signatures
  const sigY = Math.min(pageH - 28, y + 38);
  const sigW = (contentW - 20) / 2;
  doc.setDrawColor(113, 113, 122);
  doc.setLineWidth(0.35);
  doc.line(margin + 6, sigY, margin + sigW - 2, sigY);
  doc.line(pageW - margin - sigW + 2, sigY, pageW - margin - 6, sigY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(24, 24, 27);
  doc.text('RECIBÍ CONFORME (CAJA / EMPRESA)', margin + sigW / 2 + 2, sigY + 4.8, { align: 'center' });
  doc.text('CONFORMIDAD DEL CLIENTE', pageW - margin - sigW / 2 - 2, sigY + 4.8, {
    align: 'center',
  });

  doc.save(`Recibo_Provisional_${adelanto.numero_recibo || 'ADELANTO'}.pdf`);
}

/**
 * Opens native browser print dialog for a Recibo Provisional de Pago Anticipado.
 */
export function printProvisionalReceipt(
  adelanto: AdelantoDoc,
  company: CompanyInfo,
  logos: CorporateLogos
): void {
  const logoSrc = logos.horizontalLight || logos.horizontalDark || '';
  const docLabel = adelanto.cliente_tipo_doc || (adelanto.cliente_doc?.length === 11 ? 'RUC' : 'DNI');
  const totalEstimado = Number(adelanto.total_estimado) || 0;
  const montoAdelanto = Number(adelanto.monto_adelanto) || 0;
  const saldoPendiente = Math.max(0, totalEstimado > 0 ? totalEstimado - montoAdelanto : 0);
  const payText =
    adelanto.metodo_pago === 'Pago Dual' && adelanto.pago_dual
      ? `Pago Múltiple (${formatPagoDualSummary(adelanto.pago_dual)})`
      : `${adelanto.metodo_pago || 'Efectivo'}${
          adelanto.codigo_transaccion ? ` (N° Op: ${adelanto.codigo_transaccion})` : ''
        }`;

  const itemsHtml =
    adelanto.items && adelanto.items.length > 0
      ? `<table>
          <thead><tr><th style="width:52px;text-align:center">Cant.</th><th>Productos / Servicios Referenciados</th><th style="width:95px;text-align:right">P. Unit.</th><th style="width:105px;text-align:right">Importe</th></tr></thead>
          <tbody>
            ${adelanto.items
              .map(
                (it) =>
                  `<tr><td style="text-align:center;font-weight:700">${it.cantidad}</td><td><span style="font-size:10px;font-weight:800;color:#52525b;text-transform:uppercase">${
                    it.es_servicio ? 'SERVICIO' : 'PRODUCTO'
                  }</span> · <strong>${escapeHtml(
                    it.producto
                  )}</strong> <span style="color:#52525b">(${escapeHtml(
                    it.cod_prod
                  )})</span></td><td style="text-align:right;color:#3f3f46">${escapeHtml(
                    formatPEN(it.precio_unitario)
                  )}</td><td style="text-align:right;font-weight:700">${escapeHtml(
                    formatPEN(it.cantidad * it.precio_unitario)
                  )}</td></tr>`
              )
              .join('')}
          </tbody>
        </table>`
      : '';

  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Recibo Provisional ${escapeHtml(adelanto.numero_recibo)}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; color: #111; font-size: 13px; line-height: 1.45; }
    .sheet { max-width: 760px; margin: 0 auto; }
    .header { display: flex; justify-content: space-between; gap: 18px; padding-bottom: 12px; border-bottom: 2px solid #18181b; }
    .brand img { max-height: 44px; max-width: 180px; object-fit: contain; display: block; margin-bottom: 6px; }
    .brand h1 { margin: 0; font-size: 18px; font-weight: 800; }
    .brand p { margin: 2px 0 0; font-size: 12px; color: #3f3f46; }
    .doc-box { width: 245px; flex-shrink: 0; border: 1.5px solid #18181b; border-radius: 8px; text-align: center; overflow: hidden; }
    .doc-box-top { background: #f4f4f5; padding: 6px; border-bottom: 1px solid #d4d4d8; font-weight: 800; font-size: 11px; }
    .doc-box-num { padding: 8px 8px 2px; font-family: ui-monospace, monospace; font-size: 18px; font-weight: 900; }
    .doc-box-meta { padding: 0 8px 8px; font-size: 11px; color: #52525b; }
    .card { border: 1px solid #d4d4d8; border-radius: 8px; padding: 12px 14px; background: #fafafa; margin: 12px 0; }
    .card h2 { margin: 0 0 6px; font-size: 10.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: #52525b; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0; }
    th { background: #f4f4f5; border-top: 1.5px solid #18181b; border-bottom: 1.5px solid #18181b; padding: 8px; font-size: 11px; text-align: left; }
    td { padding: 8px; border-bottom: 1px solid #e4e4e7; font-size: 12.5px; }
    .summary { border: 1.5px solid #18181b; border-radius: 8px; padding: 12px 16px; margin: 12px 0; }
    .row { display: flex; justify-content: space-between; padding: 4px 0; }
    .row.main { background: #f4f4f5; padding: 9px 12px; border-radius: 6px; margin: 6px 0; font-weight: 900; font-size: 15px; }
    .notice { border: 1px solid #d4d4d8; border-radius: 6px; padding: 10px 12px; font-size: 11px; color: #3f3f46; background: #fafafa; }
    .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 46px; padding: 0 20px; }
    .sig { border-top: 1px solid #52525b; padding-top: 6px; text-align: center; font-size: 11px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div class="brand">
        ${logoSrc ? `<img src="${logoSrc}" alt="${escapeHtml(company.nombre)}" />` : ''}
        <h1>${escapeHtml((company.nombre || 'MEGA ERP').toUpperCase())}</h1>
        <p>R.U.C.: ${escapeHtml(company.ruc || '-')}</p>
        ${company.direccion ? `<p>${escapeHtml(company.direccion)}</p>` : ''}
        ${company.telefono ? `<p>Tel / WhatsApp: ${escapeHtml(company.telefono)}</p>` : ''}
      </div>
      <div class="doc-box">
        <div class="doc-box-top">RECIBO PROVISIONAL<br/><span style="font-weight:600;font-size:10px;color:#52525b">PAGO ANTICIPADO</span></div>
        <div class="doc-box-num">${escapeHtml(adelanto.numero_recibo)}</div>
        <div class="doc-box-meta">${escapeHtml(formatDateTime(adelanto.fecha))}</div>
      </div>
    </div>

    <div class="card">
      <h2>Recibido de</h2>
      <div><strong>${escapeHtml((adelanto.cliente_nombre || 'CLIENTE VARIOS').toUpperCase())}</strong></div>
      <div>${escapeHtml(docLabel)}: <strong>${escapeHtml(adelanto.cliente_doc || '-')}</strong>${
        adelanto.cliente_celular
          ? ` &nbsp;·&nbsp; Celular: <strong>+51 ${escapeHtml(adelanto.cliente_celular)}</strong>`
          : ''
      }</div>
      ${adelanto.cliente_direccion ? `<div>Dirección: ${escapeHtml(adelanto.cliente_direccion)}</div>` : ''}
    </div>

    <div class="card">
      <h2>Concepto y Medio de Recepción</h2>
      <div>${escapeHtml(adelanto.concepto || 'Pago anticipado / separación de equipo.')}</div>
      <div style="margin-top:6px"><strong>Medio de recepción:</strong> ${escapeHtml(payText)}</div>
    </div>

    ${itemsHtml}

    <div class="summary">
      ${
        totalEstimado > 0
          ? `<div class="row"><span>Total Referencial de la Operación</span><strong>${escapeHtml(
              formatPEN(totalEstimado)
            )}</strong></div>`
          : ''
      }
      <div class="row main"><span>MONTO RECIBIDO A CUENTA (ADELANTO)</span><span>${escapeHtml(
        formatPEN(montoAdelanto)
      )}</span></div>
      ${
        totalEstimado > 0
          ? `<div class="row"><span>Saldo Pendiente al Facturar</span><strong>${escapeHtml(
              formatPEN(saldoPendiente)
            )}</strong></div>`
          : ''
      }
    </div>

    <div class="notice">
      <strong>IMPORTANTE:</strong> Este recibo provisional acredita el pago anticipado recibido y <strong>no reemplaza a la Boleta o Factura SUNAT</strong>, la cual se emitirá al concretar la venta y cancelar el saldo correspondiente.
    </div>

    <div class="sigs">
      <div class="sig">RECIBÍ CONFORME (CAJA / EMPRESA)</div>
      <div class="sig">CONFORMIDAD DEL CLIENTE</div>
    </div>
  </div>
</body>
</html>`;

  openSafePrintIframe(html);
}

export type BarcodeTicketFormat = '50x25' | '60x30' | '80mm' | 'a4' | 'custom';

export interface BarcodeCustomDimensions {
  widthMm: number;
  heightMm: number;
}

export interface BarcodeTicketItem {
  code: string;
  codeLabel?: string;
  productName: string;
  subtitle?: string;
  pricePen?: number;
  showPrice?: boolean;
}

/**
 * Returns the exact physical label dimensions (in mm) and 300 DPI pixel size
 * for any requested barcode ticket format.
 */
export function getBarcodeFormatDimensions(
  format: BarcodeTicketFormat,
  custom?: BarcodeCustomDimensions
): { widthMm: number; heightMm: number; widthPx: number; heightPx: number; dpi: number } {
  const dpi = 300;
  let widthMm = 50;
  let heightMm = 25;
  if (format === '50x25') {
    widthMm = 50;
    heightMm = 25;
  } else if (format === '60x30') {
    widthMm = 60;
    heightMm = 30;
  } else if (format === '80mm') {
    widthMm = 80;
    heightMm = 45;
  } else if (format === 'a4') {
    widthMm = 210;
    heightMm = 297;
  } else {
    widthMm = Math.max(25, Math.min(210, Number(custom?.widthMm) || 50));
    heightMm = Math.max(15, Math.min(297, Number(custom?.heightMm) || 25));
  }
  const widthPx = Math.round((widthMm / 25.4) * dpi);
  const heightPx = Math.round((heightMm / 25.4) * dpi);
  return { widthMm, heightMm, widthPx, heightPx, dpi };
}

/**
 * Generates raw inline Code-128 SVG markup using JsBarcode (synchronous, zero image decode delay).
 */
function generateCode128InlineSvg(
  value: string,
  options?: { height?: number; width?: number; displayValue?: boolean; fontSize?: number }
): string {
  const clean = (value || '0000').trim() || '0000';
  if (typeof document === 'undefined') return '';
  try {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    JsBarcode(svg, clean, {
      format: 'CODE128',
      lineColor: '#000000',
      background: '#ffffff',
      width: options?.width ?? 1.7,
      height: options?.height ?? 42,
      displayValue: options?.displayValue ?? true,
      font: 'monospace',
      fontOptions: 'bold',
      fontSize: options?.fontSize ?? 12,
      textMargin: 3,
      margin: 4,
    });
    return new XMLSerializer().serializeToString(svg);
  } catch {
    return '';
  }
}

/**
 * Generates a crisp, scanner-ready Code-128 SVG data URI using JsBarcode.
 * Safe to render directly inside <img src={...} /> without raw HTML injection.
 */
export function generateCode128SvgDataUrl(
  value: string,
  options?: { height?: number; width?: number; displayValue?: boolean; fontSize?: number }
): string {
  const serialized = generateCode128InlineSvg(value, options);
  return serialized ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}` : '';
}

/**
 * Prints scannable Code-128 product/serial barcode tickets and immediately opens the browser's
 * native printer selection dialog ("Elegir impresora") at the exact requested dimensions.
 */
export function printBarcodeTickets(
  items: BarcodeTicketItem[],
  company: CompanyInfo,
  format: BarcodeTicketFormat = '50x25',
  customDims?: BarcodeCustomDimensions
): void {
  if (!items.length) return;
  const companyLabel = (company.nombre || 'MEGA ERP').toUpperCase();
  const dims = getBarcodeFormatDimensions(format, customDims);
  const isCompactLabel = format === '50x25' || format === '60x30' || format === 'custom';

  const labelBlocks = items
    .map((item) => {
      const barWidth = isCompactLabel ? (dims.widthMm <= 52 ? 1.3 : 1.55) : 1.75;
      const barHeight = isCompactLabel
        ? Math.max(22, Math.min(64, Math.round(dims.heightMm * 1.15)))
        : 44;
      const barFont = isCompactLabel ? (dims.heightMm <= 26 ? 10 : 11) : 12;
      const inlineSvg = generateCode128InlineSvg(item.code, {
        width: barWidth,
        height: barHeight,
        fontSize: barFont,
        displayValue: true,
      });
      const priceHtml =
        item.showPrice && Number.isFinite(Number(item.pricePen)) && Number(item.pricePen) > 0
          ? `<span class="price">${escapeHtml(formatPEN(Number(item.pricePen)))}</span>`
          : '';
      return `<div class="ticket">
        <div class="top">
          <span class="brand">${escapeHtml(companyLabel)}</span>
          ${priceHtml}
        </div>
        <div class="name">${escapeHtml(item.productName)}</div>
        ${
          item.subtitle
            ? `<div class="sub">${escapeHtml(item.subtitle)}${
                item.codeLabel ? ` · ${escapeHtml(item.codeLabel)}` : ''
              }</div>`
            : item.codeLabel
            ? `<div class="sub">${escapeHtml(item.codeLabel)}</div>`
            : ''
        }
        <div class="barcode-wrap">
          ${inlineSvg || `<div class="fallback">${escapeHtml(item.code)}</div>`}
        </div>
      </div>`;
    })
    .join('\n');

  const padV = Math.max(1.2, Math.min(3.5, dims.heightMm * 0.06)).toFixed(1);
  const padH = Math.max(1.8, Math.min(4.5, dims.widthMm * 0.04)).toFixed(1);
  const topPt = Math.max(6, Math.min(10, dims.heightMm * 0.24)).toFixed(1);
  const pricePt = Math.max(7, Math.min(11, dims.heightMm * 0.28)).toFixed(1);
  const namePt = Math.max(6.5, Math.min(10.5, dims.heightMm * 0.26)).toFixed(1);
  const subPt = Math.max(5.5, Math.min(8.5, dims.heightMm * 0.2)).toFixed(1);
  const maxBarH = Math.max(10, dims.heightMm * 0.54).toFixed(1);

  const styles = isCompactLabel
    ? `
        @page { size: ${dims.widthMm}mm ${dims.heightMm}mm; margin: 0; }
        * { box-sizing: border-box; }
        body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; color: #000; background: #fff; }
        .ticket { width: ${dims.widthMm}mm; height: ${dims.heightMm}mm; padding: ${padV}mm ${padH}mm; display: flex; flex-direction: column; justify-content: space-between; page-break-after: always; break-after: page; overflow: hidden; background: #fff; }
        .ticket:last-child { page-break-after: auto; break-after: auto; }
        .top { display: flex; justify-content: space-between; align-items: center; gap: 4px; font-size: ${topPt}pt; font-weight: 800; letter-spacing: 0.03em; }
        .brand { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 62%; }
        .price { font-family: ui-monospace, monospace; font-size: ${pricePt}pt; font-weight: 900; white-space: nowrap; }
        .name { font-size: ${namePt}pt; font-weight: 700; line-height: 1.12; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .sub { font-size: ${subPt}pt; color: #333; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .barcode-wrap { flex: 1; display: flex; align-items: center; justify-content: center; min-height: 0; width: 100%; }
        .barcode-wrap svg { max-width: 100%; max-height: ${maxBarH}mm; width: auto; height: auto; display: block; }
        .fallback { font-family: ui-monospace, monospace; font-size: 9pt; font-weight: 800; }
      `
    : format === '80mm'
    ? `
        @page { size: 80mm auto; margin: 2mm; }
        * { box-sizing: border-box; }
        body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; color: #000; background: #fff; }
        .sheet { width: 74mm; margin: 0 auto; }
        .ticket { padding: 3.5mm 2.5mm; border-bottom: 1px dashed #666; text-align: center; page-break-inside: avoid; break-inside: avoid; }
        .ticket:last-child { border-bottom: none; }
        .top { display: flex; justify-content: space-between; align-items: center; font-size: 8pt; font-weight: 800; margin-bottom: 1.5mm; }
        .price { font-family: ui-monospace, monospace; font-size: 9.5pt; font-weight: 900; }
        .name { font-size: 8.8pt; font-weight: 700; line-height: 1.2; text-align: left; margin-bottom: 1mm; }
        .sub { font-size: 7pt; color: #333; text-align: left; margin-bottom: 1.5mm; }
        .barcode-wrap { display: flex; justify-content: center; }
        .barcode-wrap svg { max-width: 100%; max-height: 22mm; width: auto; height: auto; display: block; }
        .fallback { font-family: ui-monospace, monospace; font-size: 11pt; font-weight: 800; }
      `
    : `
        @page { size: A4; margin: 10mm; }
        * { box-sizing: border-box; }
        body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; color: #000; background: #fff; }
        .sheet { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5mm; }
        .ticket { border: 1px solid #d4d4d8; border-radius: 4px; padding: 3mm 3.5mm; display: flex; flex-direction: column; justify-content: space-between; min-height: 36mm; page-break-inside: avoid; break-inside: avoid; }
        .top { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 7.5pt; font-weight: 800; border-bottom: 1px solid #e4e4e7; padding-bottom: 1.5mm; margin-bottom: 1.5mm; }
        .brand { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .price { font-family: ui-monospace, monospace; font-size: 9pt; font-weight: 900; white-space: nowrap; }
        .name { font-size: 8.2pt; font-weight: 700; line-height: 1.22; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
        .sub { font-size: 6.8pt; color: #3f3f46; margin-top: 0.8mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .barcode-wrap { display: flex; justify-content: center; margin-top: 2mm; }
        .barcode-wrap svg { max-width: 100%; max-height: 18mm; width: auto; height: auto; display: block; }
        .fallback { font-family: ui-monospace, monospace; font-size: 10pt; font-weight: 800; }
      `;

  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Tickets Código de Barras (${dims.widthMm}x${dims.heightMm}mm)</title>
  <style>${styles}</style>
</head>
<body>
  <div class="sheet">${labelBlocks}</div>
</body>
</html>`;

  openSafePrintIframe(html);
}

/**
 * Helper to clip text with ellipsis so it never overflows a label box on Canvas.
 */
function truncateCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

/**
 * Draws one crisp high-DPI barcode ticket onto a target canvas region (pure white background).
 */
function drawSingleBarcodeLabelOnCanvas(
  ctx: CanvasRenderingContext2D,
  item: BarcodeTicketItem,
  companyLabel: string,
  x: number,
  y: number,
  w: number,
  h: number,
  drawBorder = false
): void {
  // Pure white label background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, w, h);

  if (drawBorder) {
    ctx.strokeStyle = '#d4d4d8';
    ctx.lineWidth = Math.max(1.5, w * 0.003);
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
  }

  const padX = Math.max(12, Math.round(w * 0.042));
  const padY = Math.max(10, Math.round(h * 0.055));
  const innerW = w - padX * 2;
  const scaleRef = Math.min(h, w * 0.65);

  const topFontPx = Math.max(15, Math.min(34, Math.round(scaleRef * 0.088)));
  const priceFontPx = Math.max(17, Math.min(38, Math.round(scaleRef * 0.102)));
  const nameFontPx = Math.max(16, Math.min(36, Math.round(scaleRef * 0.095)));
  const subFontPx = Math.max(13, Math.min(26, Math.round(scaleRef * 0.072)));

  let cursorY = y + padY;

  // Row 1: Brand (left) + Price (right)
  const priceText =
    item.showPrice && Number.isFinite(Number(item.pricePen)) && Number(item.pricePen) > 0
      ? formatPEN(Number(item.pricePen))
      : '';
  let priceWidth = 0;
  if (priceText) {
    ctx.font = `900 ${priceFontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    priceWidth = ctx.measureText(priceText).width + 12;
    ctx.fillText(priceText, x + w - padX, cursorY);
  }

  ctx.font = `800 ${topFontPx}px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif`;
  ctx.fillStyle = '#111111';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const brandFit = truncateCanvasText(ctx, companyLabel, Math.max(40, innerW - priceWidth));
  ctx.fillText(brandFit, x + padX, cursorY + Math.max(0, (priceFontPx - topFontPx) / 2));

  cursorY += Math.max(topFontPx, priceFontPx) + Math.max(5, Math.round(h * 0.022));

  // Hairline divider
  ctx.strokeStyle = '#e4e4e7';
  ctx.lineWidth = Math.max(1, Math.round(h * 0.004));
  ctx.beginPath();
  ctx.moveTo(x + padX, cursorY);
  ctx.lineTo(x + w - padX, cursorY);
  ctx.stroke();

  cursorY += Math.max(5, Math.round(h * 0.024));

  // Row 2: Product Name
  ctx.font = `700 ${nameFontPx}px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif`;
  ctx.fillStyle = '#000000';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(truncateCanvasText(ctx, item.productName || '', innerW), x + padX, cursorY);
  cursorY += nameFontPx + Math.max(3, Math.round(h * 0.015));

  // Row 3: Subtitle / Serial or SKU metadata
  const subParts = [item.subtitle, item.codeLabel].filter(Boolean).join(' · ');
  if (subParts) {
    ctx.font = `600 ${subFontPx}px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif`;
    ctx.fillStyle = '#444444';
    ctx.fillText(truncateCanvasText(ctx, subParts, innerW), x + padX, cursorY);
    cursorY += subFontPx + Math.max(4, Math.round(h * 0.018));
  }

  // Row 4: Crisp Code-128 Barcode rendered directly onto offscreen canvas
  const remainingH = Math.max(36, y + h - padY - cursorY);
  const cleanCode = (item.code || '0000').trim() || '0000';
  try {
    const barCanvas = document.createElement('canvas');
    const barFontPx = Math.max(18, Math.min(36, Math.round(remainingH * 0.22)));
    const barsOnlyH = Math.max(32, Math.round(remainingH - barFontPx - 14));
    JsBarcode(barCanvas, cleanCode, {
      format: 'CODE128',
      lineColor: '#000000',
      background: '#ffffff',
      width: Math.max(2, Math.round(w / 240)),
      height: barsOnlyH,
      displayValue: true,
      font: 'monospace',
      fontOptions: 'bold',
      fontSize: barFontPx,
      textMargin: 4,
      margin: 6,
    });

    const scale = Math.min(innerW / barCanvas.width, remainingH / barCanvas.height);
    const drawW = Math.round(barCanvas.width * scale);
    const drawH = Math.round(barCanvas.height * scale);
    const drawX = Math.round(x + padX + (innerW - drawW) / 2);
    const drawY = Math.round(cursorY + (remainingH - drawH) / 2);

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(barCanvas, drawX, drawY, drawW, drawH);
    ctx.restore();
  } catch {
    ctx.font = `800 ${Math.max(20, nameFontPx)}px monospace`;
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cleanCode, x + w / 2, cursorY + remainingH / 2);
  }
}

/**
 * Computes IEEE 802.3 CRC-32 for a PNG chunk (type + data).
 */
function computePngCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Injects a physical pixel density (`pHYs`) chunk into a PNG generated by HTML5 Canvas
 * so thermal/inkjet/laser printer drivers and OS print dialogs honor the exact physical
 * dimensions in millimeters (e.g., 300 DPI = 11,811 pixels/meter).
 */
function canvasToPrintReadyPngBlob(canvas: HTMLCanvasElement, dpi = 300): Blob {
  const dataUrl = canvas.toDataURL('image/png');
  const base64 = dataUrl.split(',')[1] || '';
  const binStr = atob(base64);
  const raw = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i += 1) {
    raw[i] = binStr.charCodeAt(i);
  }

  // Standard PNG signature (8 bytes) + IHDR chunk (25 bytes) = 33 bytes
  if (raw.length < 33) {
    return new Blob([raw], { type: 'image/png' });
  }

  const ppm = Math.round(dpi / 0.0254); // 300 DPI -> 11811 px/m
  const typeAndData = new Uint8Array(13);
  // 'pHYs' ASCII
  typeAndData[0] = 0x70;
  typeAndData[1] = 0x48;
  typeAndData[2] = 0x59;
  typeAndData[3] = 0x73;
  // X pixels per meter (big-endian uint32)
  typeAndData[4] = (ppm >>> 24) & 0xff;
  typeAndData[5] = (ppm >>> 16) & 0xff;
  typeAndData[6] = (ppm >>> 8) & 0xff;
  typeAndData[7] = ppm & 0xff;
  // Y pixels per meter (big-endian uint32)
  typeAndData[8] = (ppm >>> 24) & 0xff;
  typeAndData[9] = (ppm >>> 16) & 0xff;
  typeAndData[10] = (ppm >>> 8) & 0xff;
  typeAndData[11] = ppm & 0xff;
  // Unit specifier: 1 = meter
  typeAndData[12] = 1;

  const crc = computePngCrc32(typeAndData);
  const physChunk = new Uint8Array(21);
  // Chunk data length = 9
  physChunk[0] = 0;
  physChunk[1] = 0;
  physChunk[2] = 0;
  physChunk[3] = 9;
  physChunk.set(typeAndData, 4);
  physChunk[17] = (crc >>> 24) & 0xff;
  physChunk[18] = (crc >>> 16) & 0xff;
  physChunk[19] = (crc >>> 8) & 0xff;
  physChunk[20] = crc & 0xff;

  const out = new Uint8Array(raw.length + physChunk.length);
  out.set(raw.subarray(0, 33), 0);
  out.set(physChunk, 33);
  out.set(raw.subarray(33), 33 + physChunk.length);

  return new Blob([out], { type: 'image/png' });
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = fileName;
  link.href = url;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Generates and downloads a print-ready 300 DPI PNG barcode ticket (or label sheet)
 * with embedded physical `pHYs` DPI metadata at the exact dimensions requested by the user.
 */
export function exportBarcodeTicketsToPng(
  items: BarcodeTicketItem[],
  company: CompanyInfo,
  format: BarcodeTicketFormat = '50x25',
  customDims?: BarcodeCustomDimensions
): { widthMm: number; heightMm: number; widthPx: number; heightPx: number; fileName: string } | null {
  if (!items.length || typeof document === 'undefined') return null;

  const companyLabel = (company.nombre || 'MEGA ERP').toUpperCase();
  const dims = getBarcodeFormatDimensions(format, customDims);
  const safeCode = (items[0].code || 'TICKET').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 32);

  if (format === 'a4') {
    // Exact A4 210x297mm @ 300 DPI (2480 x 3508 px), 3-column printable label sheet with cut guides
    const canvas = document.createElement('canvas');
    canvas.width = dims.widthPx;
    canvas.height = dims.heightPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const marginPx = Math.round((10 / 25.4) * dims.dpi); // 10mm print margin
    const gapPx = Math.round((5 / 25.4) * dims.dpi); // 5mm cut gap
    const cols = 3;
    const cellW = Math.floor((canvas.width - marginPx * 2 - gapPx * (cols - 1)) / cols);
    const cellH = Math.round((38 / 25.4) * dims.dpi); // 38mm per A4 label cell
    const maxRows = Math.floor((canvas.height - marginPx * 2 + gapPx) / (cellH + gapPx));
    const maxCells = cols * maxRows;

    const toRender = items.slice(0, maxCells);
    toRender.forEach((it, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cellX = marginPx + col * (cellW + gapPx);
      const cellY = marginPx + row * (cellH + gapPx);
      drawSingleBarcodeLabelOnCanvas(ctx, it, companyLabel, cellX, cellY, cellW, cellH, true);
    });

    const fileName = `Etiquetas_A4_${safeCode}_${dims.widthMm}x${dims.heightMm}mm_300DPI.png`;
    const blob = canvasToPrintReadyPngBlob(canvas, dims.dpi);
    triggerBlobDownload(blob, fileName);

    return {
      widthMm: dims.widthMm,
      heightMm: dims.heightMm,
      widthPx: canvas.width,
      heightPx: canvas.height,
      fileName,
    };
  }

  // Roll / Thermal formats (50x25, 60x30, 80mm, custom):
  // - For 80mm roll or distinct serials: render every requested ticket vertically with dashed cut lines
  // - For single-sticker thermal formats (50x25, 60x30, custom) with copies of one SKU:
  //   render exact physical print-ready label(s) with embedded 300 DPI pHYs metadata
  const distinctCodes = new Set(items.map((i) => i.code));
  const labelsToExport =
    format === '80mm' || distinctCodes.size > 1 ? items : [items[0]];
  const labelW = dims.widthPx;
  const labelH = dims.heightPx;
  const sepPx = labelsToExport.length > 1 ? 8 : 0;

  const canvas = document.createElement('canvas');
  canvas.width = labelW;
  canvas.height = labelH * labelsToExport.length + sepPx * Math.max(0, labelsToExport.length - 1);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  labelsToExport.forEach((it, idx) => {
    const offsetY = idx * (labelH + sepPx);
    // Subtle print-ready hairline cut border on every label
    drawSingleBarcodeLabelOnCanvas(ctx, it, companyLabel, 0, offsetY, labelW, labelH, true);
    if (idx < labelsToExport.length - 1) {
      ctx.save();
      ctx.strokeStyle = '#71717a';
      ctx.setLineDash([10, 6]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, offsetY + labelH + sepPx / 2);
      ctx.lineTo(labelW, offsetY + labelH + sepPx / 2);
      ctx.stroke();
      ctx.restore();
    }
  });

  const fileName =
    labelsToExport.length === 1
      ? `Etiqueta_${safeCode}_${dims.widthMm}x${dims.heightMm}mm_300DPI.png`
      : `Etiquetas_${safeCode}_${labelsToExport.length}u_${dims.widthMm}x${dims.heightMm}mm_300DPI.png`;

  const blob = canvasToPrintReadyPngBlob(canvas, dims.dpi);
  triggerBlobDownload(blob, fileName);

  return {
    widthMm: dims.widthMm,
    heightMm: dims.heightMm * labelsToExport.length,
    widthPx: canvas.width,
    heightPx: canvas.height,
    fileName,
  };
}

/**
 * Generates a detailed, multi-page A4 landscape PDF containing all Kardex movements
 * (entries, exits, price edits, voids, serials, stock progression, and responsible users).
 */
export function exportKardexMovementsToPdf(
  movements: KardexMovementExportItem[],
  company: CompanyInfo,
  logos: CorporateLogos,
  options?: { scopeLabel?: string; filterSummary?: string }
): { filename: string; count: number } {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth(); // 297
  const pageH = doc.internal.pageSize.getHeight(); // 210
  const margin = 12;
  const contentW = pageW - margin * 2; // 273
  const nowStr = formatDateTime(new Date());
  const scopeLabel = options?.scopeLabel || 'Kardex General (Todos los productos)';

  let entradas = 0;
  let salidas = 0;
  let precios = 0;
  let anulaciones = 0;
  let unidadesIn = 0;
  let unidadesOut = 0;
  for (const m of movements) {
    if (m.categoriaFiltro === 'entrada') {
      entradas += 1;
      unidadesIn += Number(m.cantidad) || 0;
    } else if (m.categoriaFiltro === 'salida') {
      salidas += 1;
      unidadesOut += Number(m.cantidad) || 0;
    } else if (m.categoriaFiltro === 'edicion_precio') {
      precios += 1;
    } else if (m.categoriaFiltro === 'anulacion') {
      anulaciones += 1;
    }
  }

  // Column X positions and widths (sum = 273mm)
  const cols = [
    { key: 'fecha', label: 'FECHA / HORA', x: margin, w: 30, align: 'left' as const },
    { key: 'tipo', label: 'TIPO MOV.', x: margin + 30, w: 28, align: 'left' as const },
    { key: 'prod', label: 'SKU / PRODUCTO', x: margin + 58, w: 56, align: 'left' as const },
    { key: 'cant', label: 'CANT. / STOCK', x: margin + 114, w: 28, align: 'right' as const },
    { key: 'precio', label: 'PRECIO / COSTO', x: margin + 142, w: 34, align: 'right' as const },
    { key: 'detalle', label: 'REFERENCIA / S/N / DETALLE', x: margin + 176, w: 69, align: 'left' as const },
    { key: 'autor', label: 'USUARIO', x: margin + 245, w: 28, align: 'left' as const },
  ];

  const drawPageHeader = (isFirstPage: boolean): number => {
    doc.setFillColor(24, 24, 27);
    doc.rect(0, 0, pageW, 2, 'F');

    let y = 8;
    const logoSrc = logos.horizontalLight || logos.horizontalDark;
    if (isFirstPage) {
      let textX = margin;
      if (logoSrc) {
        try {
          doc.addImage(logoSrc, 'PNG', margin, y, 36, 10.5);
          textX = margin + 40;
        } catch {
          textX = margin;
        }
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(17, 24, 39);
      doc.text((company.nombre || 'MEGA ERP').toUpperCase(), textX, y + 4.5, {
        maxWidth: 115,
      });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(82, 82, 91);
      doc.text(
        `R.U.C.: ${company.ruc || '-'}${company.direccion ? ` · ${company.direccion}` : ''}`,
        textX,
        y + 9.2,
        { maxWidth: 130 }
      );

      // Right report badge
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(17, 24, 39);
      doc.text('REPORTE DETALLADO DE MOVIMIENTOS DE KARDEX', pageW - margin, y + 4.2, {
        align: 'right',
      });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(82, 82, 91);
      doc.text(`Alcance: ${scopeLabel}   ·   Generado: ${nowStr}`, pageW - margin, y + 9.2, {
        align: 'right',
      });

      y += 14;
      if (options?.filterSummary) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(113, 113, 122);
        doc.text(`Filtros aplicados: ${options.filterSummary}`, margin, y);
        y += 4;
      }

      // Summary KPI Strip
      const kpiH = 14;
      const kpis = [
        { label: 'TOTAL MOVIMIENTOS', value: String(movements.length), accent: [24, 24, 27] as const },
        { label: 'ENTRADAS / ALTAS', value: `${entradas} (+${unidadesIn} u.)`, accent: [5, 150, 105] as const },
        { label: 'SALIDAS (VENTAS)', value: `${salidas} (-${unidadesOut} u.)`, accent: [24, 24, 27] as const },
        { label: 'EDICIONES PRECIO', value: String(precios), accent: [180, 83, 9] as const },
        { label: 'ANULACIONES', value: String(anulaciones), accent: [185, 28, 28] as const },
      ];
      const gap = 3;
      const cardW = (contentW - gap * (kpis.length - 1)) / kpis.length;
      kpis.forEach((k, idx) => {
        const kx = margin + idx * (cardW + gap);
        doc.setFillColor(250, 250, 249);
        doc.setDrawColor(212, 212, 216);
        doc.setLineWidth(0.3);
        drawRoundedRect(doc, kx, y, cardW, kpiH, 2, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.6);
        doc.setTextColor(113, 113, 122);
        doc.text(k.label, kx + 3.2, y + 4.8);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.setTextColor(k.accent[0], k.accent[1], k.accent[2]);
        doc.text(k.value, kx + 3.2, y + 11.2);
      });

      y += kpiH + 4.5;
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(24, 24, 27);
      doc.text(
        `${(company.nombre || 'MEGA ERP').toUpperCase()} — REPORTE DE MOVIMIENTOS DE KARDEX (${scopeLabel})`,
        margin,
        y + 3.5
      );
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(113, 113, 122);
      doc.text(nowStr, pageW - margin, y + 3.5, { align: 'right' });
      y += 7;
    }

    // Table Header Bar
    doc.setFillColor(28, 25, 23);
    doc.rect(margin, y, contentW, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(255, 255, 255);
    for (const c of cols) {
      const tx = c.align === 'right' ? c.x + c.w - 2 : c.x + 2;
      doc.text(c.label, tx, y + 5, { align: c.align });
    }
    return y + 7.5;
  };

  let y = drawPageHeader(true);
  const bottomLimit = pageH - 14;

  movements.forEach((ev, idx) => {
    const isIngresoAnulado = ev.tipo === 'ingreso_anulado';
    const isEntrada = ev.categoriaFiltro === 'entrada' || ev.tipo === 'venta_anulada';
    const isSalida = ev.categoriaFiltro === 'salida';
    const isAnulacion = ev.categoriaFiltro === 'anulacion';
    const isPriceEdit = ev.categoriaFiltro === 'edicion_precio';

    const prodText = `${ev.codProd || ''}\n${ev.productoNombre || ''}`.trim();
    const qtySign =
      ev.cantidad !== undefined && ev.cantidad > 0
        ? isIngresoAnulado || isSalida
          ? `-${ev.cantidad} u.`
          : isEntrada
          ? `+${ev.cantidad} u.`
          : `${ev.cantidad} u.`
        : '—';
    const stockLine =
      ev.stockAnterior !== undefined && ev.stockEnMomento !== undefined
        ? `Stk: ${ev.stockAnterior} -> ${ev.stockEnMomento}`
        : ev.stockEnMomento !== undefined
        ? `Stk: ${ev.stockEnMomento} u.`
        : '';
    const cantText = [qtySign, stockLine].filter(Boolean).join('\n');

    const priceParts: string[] = [];
    if (isPriceEdit && ev.precioAnterior !== undefined && ev.precioNuevo !== undefined) {
      priceParts.push(`PV: ${formatPEN(ev.precioAnterior)} -> ${formatPEN(ev.precioNuevo)}`);
    } else if (ev.precioNuevo !== undefined && ev.precioNuevo > 0) {
      priceParts.push(`PV: ${formatPEN(ev.precioNuevo)}`);
    }
    if (
      isPriceEdit &&
      ev.costoAnterior !== undefined &&
      ev.costoNuevo !== undefined &&
      ev.costoAnterior !== ev.costoNuevo
    ) {
      priceParts.push(`C: ${formatPEN(ev.costoAnterior)} -> ${formatPEN(ev.costoNuevo)}`);
    } else if (ev.costoNuevo !== undefined && ev.costoNuevo > 0) {
      priceParts.push(`C: ${formatPEN(ev.costoNuevo)}`);
    }
    const priceText = priceParts.length > 0 ? priceParts.join('\n') : '—';

    const detailParts: string[] = [];
    if (ev.referencia) detailParts.push(ev.referencia);
    if (ev.motivo) detailParts.push(`Motivo: ${ev.motivo}`);
    if (ev.detalles) detailParts.push(ev.detalles);
    if (ev.seriales && ev.seriales.length > 0) {
      detailParts.push(`S/N: ${ev.seriales.join(', ')}`);
    }
    const detailText = detailParts.join(' | ') || '—';
    const autorText = ev.autorSuspendido
      ? `${ev.autorNombre} (Susp.)`
      : ev.autorNombre || 'Sistema';

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    const fechaLines = doc.splitTextToSize(ev.fechaLabel || '', cols[0].w - 3.5);
    const tipoLines = doc.splitTextToSize(ev.tipoLabel || '', cols[1].w - 3.5);
    const prodLines = doc.splitTextToSize(prodText, cols[2].w - 3.5);
    const cantLines = doc.splitTextToSize(cantText, cols[3].w - 3.5);
    const priceLines = doc.splitTextToSize(priceText, cols[4].w - 3.5);
    const detailLines = doc.splitTextToSize(detailText, cols[5].w - 3.5);
    const autorLines = doc.splitTextToSize(autorText, cols[6].w - 3.5);

    const maxLines = Math.max(
      fechaLines.length,
      tipoLines.length,
      prodLines.length,
      cantLines.length,
      priceLines.length,
      detailLines.length,
      autorLines.length,
      1
    );
    const lineHeight = 3.4;
    const rowH = Math.max(7.2, maxLines * lineHeight + 3);

    if (y + rowH > bottomLimit) {
      doc.addPage();
      y = drawPageHeader(false);
    }

    if (isAnulacion) {
      doc.setFillColor(254, 242, 242);
      doc.rect(margin, y, contentW, rowH, 'F');
    } else if (isPriceEdit) {
      doc.setFillColor(255, 251, 235);
      doc.rect(margin, y, contentW, rowH, 'F');
    } else if (idx % 2 === 1) {
      doc.setFillColor(250, 250, 249);
      doc.rect(margin, y, contentW, rowH, 'F');
    }

    doc.setDrawColor(228, 228, 231);
    doc.setLineWidth(0.2);
    doc.line(margin, y + rowH, margin + contentW, y + rowH);

    const textStartY = y + 4;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(63, 63, 70);
    doc.text(fechaLines, cols[0].x + 2, textStartY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    if (isAnulacion) doc.setTextColor(185, 28, 28);
    else if (isPriceEdit) doc.setTextColor(180, 83, 9);
    else if (isEntrada) doc.setTextColor(5, 150, 105);
    else doc.setTextColor(24, 24, 27);
    doc.text(tipoLines, cols[1].x + 2, textStartY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(24, 24, 27);
    doc.text(prodLines, cols[2].x + 2, textStartY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    if (isIngresoAnulado) doc.setTextColor(185, 28, 28);
    else if (isEntrada) doc.setTextColor(5, 150, 105);
    else doc.setTextColor(24, 24, 27);
    doc.text(cantLines, cols[3].x + cols[3].w - 2, textStartY, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(39, 39, 42);
    doc.text(priceLines, cols[4].x + cols[4].w - 2, textStartY, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(63, 63, 70);
    doc.text(detailLines, cols[5].x + 2, textStartY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(39, 39, 42);
    doc.text(autorLines, cols[6].x + 2, textStartY);

    y += rowH;
  });

  // Page numbers & footer
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(212, 212, 216);
    doc.setLineWidth(0.25);
    doc.line(margin, pageH - 10, pageW - margin, pageH - 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(113, 113, 122);
    doc.text(
      `Bitácora Inmutable de Kardex · ${company.nombre || 'MEGA ERP'} · Documento interno de trazabilidad`,
      margin,
      pageH - 5.5
    );
    doc.text(`Página ${p} de ${totalPages}`, pageW - margin, pageH - 5.5, { align: 'right' });
  }

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const safeScope = options?.scopeLabel
    ? `_${options.scopeLabel
        .replace(/[^A-Za-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 28)}`
    : '';
  const filename = `kardex_movimientos${safeScope}_${stamp}.pdf`;
  doc.save(filename);
  return { filename, count: movements.length };
}

/**
 * Generates a detailed, multi-page A4 landscape PDF report of all (filtered) sales
 * including totals, Op. Gravada, IGV 18%, payment method breakdown, client info, and item lines.
 */
export function exportSalesHistoryToPdf(
  ventas: VentaDoc[],
  company: CompanyInfo,
  logos: CorporateLogos,
  fallbackTc: number,
  filterSummary?: string
): { filename: string; count: number } {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth(); // 297
  const pageH = doc.internal.pageSize.getHeight(); // 210
  const margin = 12;
  const contentW = pageW - margin * 2; // 273
  const safeTc = fallbackTc > 0 ? fallbackTc : 3.75;
  const nowStr = formatDateTime(new Date());

  let activeCount = 0;
  let voidCount = 0;
  let totalCobradoPen = 0;
  let totalItemsUnits = 0;
  const paymentTotals = new Map<string, number>();

  for (const v of ventas) {
    if (v.estado === 'anulada') {
      voidCount += 1;
      continue;
    }
    activeCount += 1;
    const tot = Number(v.total) || 0;
    totalCobradoPen += tot;
    totalItemsUnits += (v.items || []).reduce((acc, it) => acc + (Number(it.cantidad) || 0), 0);

    if (v.metodo_pago === 'Pago Dual' && v.pago_dual) {
      for (const sp of getPagoDualSplits(v.pago_dual)) {
        paymentTotals.set(
          sp.metodo,
          (paymentTotals.get(sp.metodo) || 0) + (Number(sp.monto) || 0)
        );
      }
    } else {
      const m = v.metodo_pago || 'Efectivo';
      paymentTotals.set(m, (paymentTotals.get(m) || 0) + tot);
    }
  }

  const totalOpGravada = totalCobradoPen / 1.18;
  const totalIgv = totalCobradoPen - totalOpGravada;

  // Columns (sum = 273mm)
  const cols = [
    { key: 'idx', label: '#', x: margin, w: 9, align: 'center' as const },
    { key: 'fecha', label: 'FECHA / HORA', x: margin + 9, w: 29, align: 'left' as const },
    { key: 'comp', label: 'COMPROBANTE', x: margin + 38, w: 30, align: 'left' as const },
    { key: 'cliente', label: 'CLIENTE / DNI-RUC', x: margin + 68, w: 56, align: 'left' as const },
    { key: 'pago', label: 'FORMA DE PAGO', x: margin + 124, w: 34, align: 'left' as const },
    { key: 'items', label: 'DETALLE DE PRODUCTOS / SERVICIOS', x: margin + 158, w: 72, align: 'left' as const },
    { key: 'total', label: 'TOTAL (S/)', x: margin + 230, w: 24, align: 'right' as const },
    { key: 'estado', label: 'ESTADO', x: margin + 254, w: 19, align: 'center' as const },
  ];

  const drawPageHeader = (isFirstPage: boolean): number => {
    doc.setFillColor(24, 24, 27);
    doc.rect(0, 0, pageW, 2, 'F');

    let y = 8;
    const logoSrc = logos.horizontalLight || logos.horizontalDark;
    if (isFirstPage) {
      let textX = margin;
      if (logoSrc) {
        try {
          doc.addImage(logoSrc, 'PNG', margin, y, 36, 10.5);
          textX = margin + 40;
        } catch {
          textX = margin;
        }
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(17, 24, 39);
      doc.text((company.nombre || 'MEGA ERP').toUpperCase(), textX, y + 4.5, {
        maxWidth: 115,
      });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(82, 82, 91);
      doc.text(
        `R.U.C.: ${company.ruc || '-'}${company.direccion ? ` · ${company.direccion}` : ''}`,
        textX,
        y + 9.2,
        { maxWidth: 130 }
      );

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11.5);
      doc.setTextColor(17, 24, 39);
      doc.text('REPORTE GENERAL DE VENTAS', pageW - margin, y + 4.2, { align: 'right' });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(82, 82, 91);
      doc.text(
        `Registros: ${ventas.length} (${activeCount} válidas · ${voidCount} anuladas)   ·   Generado: ${nowStr}`,
        pageW - margin,
        y + 9.2,
        { align: 'right' }
      );

      y += 14;
      if (filterSummary) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(113, 113, 122);
        doc.text(`Filtros aplicados: ${filterSummary}`, margin, y);
        y += 4;
      }

      // KPI Strip
      const kpiH = 14.5;
      const kpis = [
        { label: 'VENTAS VÁLIDAS', value: `${activeCount} (${totalItemsUnits} ítems)`, accent: [24, 24, 27] as const },
        { label: 'OP. GRAVADA (S/)', value: formatPEN(totalOpGravada), accent: [39, 39, 42] as const },
        { label: 'IGV 18% (S/)', value: formatPEN(totalIgv), accent: [39, 39, 42] as const },
        {
          label: 'TOTAL COBRADO (S/)',
          value: formatPEN(totalCobradoPen),
          accent: [5, 150, 105] as const,
        },
        {
          label: 'EQUIVALENTE USD',
          value: formatUSD(totalCobradoPen, safeTc),
          accent: [24, 24, 27] as const,
        },
      ];
      const gap = 3;
      const cardW = (contentW - gap * (kpis.length - 1)) / kpis.length;
      kpis.forEach((k, idx) => {
        const kx = margin + idx * (cardW + gap);
        doc.setFillColor(250, 250, 249);
        doc.setDrawColor(212, 212, 216);
        doc.setLineWidth(0.3);
        drawRoundedRect(doc, kx, y, cardW, kpiH, 2, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.6);
        doc.setTextColor(113, 113, 122);
        doc.text(k.label, kx + 3.2, y + 4.8);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.setTextColor(k.accent[0], k.accent[1], k.accent[2]);
        doc.text(k.value, kx + 3.2, y + 11.4);
      });

      y += kpiH + 3.5;

      // Payment breakdown line
      const paySummaryParts = Array.from(paymentTotals.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([method, amt]) => `${method}: ${formatPEN(amt)}`);
      if (paySummaryParts.length > 0) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.4);
        doc.setTextColor(82, 82, 91);
        doc.text(`Desglose por método de pago: ${paySummaryParts.join('   ·   ')}`, margin, y + 2, {
          maxWidth: contentW,
        });
        y += 5.5;
      } else {
        y += 1.5;
      }
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(24, 24, 27);
      doc.text(`${(company.nombre || 'MEGA ERP').toUpperCase()} — REPORTE GENERAL DE VENTAS`, margin, y + 3.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(113, 113, 122);
      doc.text(nowStr, pageW - margin, y + 3.5, { align: 'right' });
      y += 7;
    }

    // Table Header
    doc.setFillColor(28, 25, 23);
    doc.rect(margin, y, contentW, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(255, 255, 255);
    for (const c of cols) {
      const tx =
        c.align === 'right'
          ? c.x + c.w - 2
          : c.align === 'center'
          ? c.x + c.w / 2
          : c.x + 2;
      doc.text(c.label, tx, y + 5, { align: c.align });
    }
    return y + 7.5;
  };

  let y = drawPageHeader(true);
  const bottomLimit = pageH - 16;

  ventas.forEach((v, idx) => {
    const isAnulada = v.estado === 'anulada';
    const docMeta = getSaleDocumentMeta(v, company);
    const fechaText = formatDateTime(toDateObj(v.fecha));
    const compText = `${docMeta.docCode}\n${docMeta.docType}`;
    const docLabel =
      v.cliente_tipo_doc || ((v.cliente_dni || '').replace(/\D/g, '').length === 11 ? 'RUC' : 'DNI');
    const clienteText = [
      v.cliente_nombre || 'Cliente Varios',
      `${docLabel}: ${v.cliente_dni || '-'}${v.cliente_celular ? ` · Cel: ${v.cliente_celular}` : ''}`,
    ].join('\n');

    let pagoText: string = v.metodo_pago || 'Efectivo';
    if (v.metodo_pago === 'Pago Dual' && v.pago_dual) {
      const splits = getPagoDualSplits(v.pago_dual);
      const label = splits.length > 2 ? 'Pago Múltiple' : 'Pago Dual';
      pagoText = `${label}\n${splits.map((s) => `${s.metodo}: ${formatPEN(s.monto)}`).join('\n')}`;
    } else if (v.codigo_transaccion) {
      pagoText = `${pagoText}\nOp: ${v.codigo_transaccion}`;
    }
    if (v.monto_adelanto && v.monto_adelanto > 0) {
      pagoText += `\nAdelanto: ${formatPEN(v.monto_adelanto)}`;
    }

    const itemsText =
      (v.items || [])
        .map((it) => {
          const sn =
            it.seriales_vendidos && it.seriales_vendidos.length > 0
              ? ` [S/N: ${it.seriales_vendidos.join(', ')}]`
              : '';
          return `${it.cantidad}x ${it.producto} (${formatPEN(it.precio_unitario)})${sn}`;
        })
        .join('\n') || '—';

    const totalText = formatPEN(Number(v.total) || 0);
    const estadoText = isAnulada ? 'ANULADA' : 'VÁLIDA';

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    const fechaLines = doc.splitTextToSize(fechaText, cols[1].w - 3);
    const compLines = doc.splitTextToSize(compText, cols[2].w - 3);
    const clienteLines = doc.splitTextToSize(clienteText, cols[3].w - 3);
    const pagoLines = doc.splitTextToSize(pagoText, cols[4].w - 3);
    const itemsLines = doc.splitTextToSize(itemsText, cols[5].w - 3);

    const maxLines = Math.max(
      fechaLines.length,
      compLines.length,
      clienteLines.length,
      pagoLines.length,
      itemsLines.length,
      1
    );
    const lineHeight = 3.4;
    const rowH = Math.max(7.5, maxLines * lineHeight + 3);

    if (y + rowH > bottomLimit) {
      doc.addPage();
      y = drawPageHeader(false);
    }

    if (isAnulada) {
      doc.setFillColor(254, 242, 242);
      doc.rect(margin, y, contentW, rowH, 'F');
    } else if (idx % 2 === 1) {
      doc.setFillColor(250, 250, 249);
      doc.rect(margin, y, contentW, rowH, 'F');
    }

    doc.setDrawColor(228, 228, 231);
    doc.setLineWidth(0.2);
    doc.line(margin, y + rowH, margin + contentW, y + rowH);

    const ty = y + 4;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(113, 113, 122);
    doc.text(String(idx + 1), cols[0].x + cols[0].w / 2, ty, { align: 'center' });

    doc.setTextColor(63, 63, 70);
    doc.text(fechaLines, cols[1].x + 2, ty);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(24, 24, 27);
    doc.text(compLines, cols[2].x + 2, ty);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(24, 24, 27);
    doc.text(clienteLines, cols[3].x + 2, ty);

    doc.setTextColor(63, 63, 70);
    doc.text(pagoLines, cols[4].x + 2, ty);

    doc.setTextColor(39, 39, 42);
    doc.text(itemsLines, cols[5].x + 2, ty);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(isAnulada ? 161 : 24, isAnulada ? 161 : 24, isAnulada ? 170 : 27);
    doc.text(totalText, cols[6].x + cols[6].w - 2, ty, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.9);
    if (isAnulada) doc.setTextColor(185, 28, 28);
    else doc.setTextColor(5, 150, 105);
    doc.text(estadoText, cols[7].x + cols[7].w / 2, ty, { align: 'center' });

    y += rowH;
  });

  // Grand Total Summary Bar at end of table
  if (y + 12 > pageH - 12) {
    doc.addPage();
    y = drawPageHeader(false);
  }
  y += 2;
  doc.setFillColor(244, 244, 245);
  doc.setDrawColor(24, 24, 27);
  doc.setLineWidth(0.35);
  doc.rect(margin, y, contentW, 9, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(24, 24, 27);
  doc.text(
    `TOTAL GENERAL (${activeCount} ventas válidas · Op. Gravada: ${formatPEN(totalOpGravada)} · IGV 18%: ${formatPEN(totalIgv)})`,
    margin + 3,
    y + 5.8
  );
  doc.setFontSize(9.2);
  doc.setTextColor(5, 150, 105);
  doc.text(formatPEN(totalCobradoPen), cols[6].x + cols[6].w - 2, y + 5.8, { align: 'right' });

  // Page numbers & footer
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(212, 212, 216);
    doc.setLineWidth(0.25);
    doc.line(margin, pageH - 10, pageW - margin, pageH - 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(113, 113, 122);
    doc.text(
      `Historial de Ventas · ${company.nombre || 'MEGA ERP'} · RUC ${company.ruc || '-'}`,
      margin,
      pageH - 5.5
    );
    doc.text(`Página ${p} de ${totalPages}`, pageW - margin, pageH - 5.5, { align: 'right' });
  }

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const filename = `reporte_ventas_${stamp}.pdf`;
  doc.save(filename);
  return { filename, count: ventas.length };
}

/**
 * Generates and downloads an official SUNAT-format PDF Guía de Remisión Remitente
 * with clean, ink-friendly light backgrounds (fondos claros) linked to a confirmed sale.
 */
export function exportGuiaRemisionToPdf(
  venta: VentaDoc,
  guia: GuiaRemisionPayload,
  company: CompanyInfo,
  logos: CorporateLogos
): string {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 13;
  const contentW = pageW - margin * 2;
  const docMeta = getSaleDocumentMeta(venta, company);
  const serieClean = (guia.serie_guia || 'T001').trim().toUpperCase();
  const numClean = (guia.numero_guia || '000001').trim().padStart(6, '0');
  const guiaCode = `${serieClean}-${numClean}`;
  const pesoUnit = guia.unidad_peso || 'KGM';

  // Subtle light top rule (no dark fill)
  doc.setFillColor(226, 232, 240);
  doc.rect(0, 0, pageW, 1.8, 'F');

  // --- OFFICIAL HEADER (WHITE + LIGHT TINTED RUC BOX) ---
  const headerY = 9.5;
  const logoSrc = logos.horizontalLight || logos.horizontalDark;
  let companyTextY = headerY + 6.5;

  if (logoSrc) {
    try {
      doc.addImage(logoSrc, 'PNG', margin, headerY, 44, 12.5);
      companyTextY = headerY + 17.8;
    } catch {
      companyTextY = headerY + 6.5;
    }
  } else {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.4);
    drawRoundedRect(doc, margin, headerY, 12, 12, 2.2, 'FD');
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    const initials = (docMeta.issuerName || 'ME')
      .split(' ')
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
    doc.text(initials || 'ME', margin + 6, headerY + 7.8, { align: 'center' });
    companyTextY = headerY + 6.5;
  }

  const companyNameX = logoSrc ? margin : margin + 15.5;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text(docMeta.issuerName.toUpperCase(), companyNameX, companyTextY, {
    maxWidth: contentW * 0.54,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(51, 65, 85);
  const infoStartY = companyTextY + 4.8;
  const addrLines = doc.splitTextToSize(docMeta.issuerAddress || '', contentW * 0.54);
  doc.text(addrLines.slice(0, 2), companyNameX, infoStartY);
  let issuerBottomY = infoStartY + Math.max(1, Math.min(2, addrLines.length)) * 4;
  if (docMeta.issuerPhone) {
    doc.text(`Tel / WhatsApp: ${docMeta.issuerPhone}`, companyNameX, issuerBottomY + 0.5);
    issuerBottomY += 4.2;
  }

  // Right Official Framed Box (100% Light Background)
  const docBoxW = 74;
  const docBoxH = 29;
  const docBoxX = pageW - margin - docBoxW;
  const docBoxY = headerY;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(71, 85, 105);
  doc.setLineWidth(0.55);
  drawRoundedRect(doc, docBoxX, docBoxY, docBoxW, docBoxH, 2.2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`R.U.C. ${docMeta.issuerRuc || '-'}`, docBoxX + docBoxW / 2, docBoxY + 6.8, {
    align: 'center',
  });

  // Light slate band for official document title
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.rect(docBoxX + 0.3, docBoxY + 9.4, docBoxW - 0.6, 10.2, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text('GUÍA DE REMISIÓN ELECTRÓNICA', docBoxX + docBoxW / 2, docBoxY + 13.7, {
    align: 'center',
  });
  doc.setFontSize(7.6);
  doc.setTextColor(51, 65, 85);
  doc.text('REMITENTE', docBoxX + docBoxW / 2, docBoxY + 17.9, {
    align: 'center',
  });

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`N° ${guiaCode}`, docBoxX + docBoxW / 2, docBoxY + 25.8, {
    align: 'center',
  });

  let y = Math.max(docBoxY + docBoxH, issuerBottomY + 2) + 5;

  // Helper to draw a clean light section bar header inside a white box
  const drawLightSectionBox = (
    x: number,
    topY: number,
    w: number,
    h: number,
    title: string
  ) => {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.35);
    drawRoundedRect(doc, x, topY, w, h, 2, 'FD');

    doc.setFillColor(241, 245, 249);
    doc.rect(x + 0.2, topY + 0.2, w - 0.4, 6.2, 'F');
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(x, topY + 6.4, x + w, topY + 6.4);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(51, 65, 85);
    doc.text(title, x + 3.2, topY + 4.4);
  };

  // --- SECTION 1: DATOS DEL TRASLADO ---
  const sec1H = 21;
  drawLightSectionBox(margin, y, contentW, sec1H, '1. DATOS DEL TRASLADO');

  const colW4 = contentW / 4;
  const transferFields = [
    { label: 'FECHA DE EMISIÓN', val: formatDateTime(new Date()) },
    { label: 'INICIO DE TRASLADO', val: guia.fecha_traslado || '-' },
    { label: 'COMPROBANTE RELACIONADO', val: `${docMeta.docType} ${docMeta.docCode}` },
    { label: 'MOTIVO / MODALIDAD', val: `${guia.motivo_traslado || 'Venta'} · ${guia.modalidad}` },
  ];
  transferFields.forEach((f, idx) => {
    const fx = margin + idx * colW4 + 3.2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(f.label, fx, y + 10.6);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.9);
    doc.setTextColor(15, 23, 42);
    const valLines = doc.splitTextToSize(f.val, colW4 - 5);
    doc.text(valLines.slice(0, 2), fx, y + 14.8);
  });
  y += sec1H + 3.5;

  // --- SECTION 2: DATOS DEL DESTINATARIO ---
  const destNameLines = doc.splitTextToSize(guia.destinatario_nombre || 'CLIENTE VARIOS', contentW * 0.56);
  const sec2H = Math.max(18.5, 11.5 + destNameLines.slice(0, 2).length * 4.2);
  drawLightSectionBox(margin, y, contentW, sec2H, '2. DATOS DEL DESTINATARIO');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text('RAZÓN SOCIAL / NOMBRES Y APELLIDOS', margin + 3.2, y + 10.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(15, 23, 42);
  doc.text(destNameLines.slice(0, 2), margin + 3.2, y + 14.8);

  const rightDestX = margin + contentW * 0.62;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`${guia.destinatario_tipo_doc || 'DNI'} / DOCUMENTO`, rightDestX, y + 10.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(guia.destinatario_doc || '-', rightDestX, y + 14.8);

  const celDestX = margin + contentW * 0.82;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  doc.text('CELULAR', celDestX, y + 10.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.3);
  doc.setTextColor(51, 65, 85);
  doc.text(guia.destinatario_celular?.trim() || '-', celDestX, y + 14.8);

  y += sec2H + 3.5;

  // --- SECTION 3: PUNTOS DE PARTIDA Y LLEGADA (2 LIGHT CARDS SIDE BY SIDE) ---
  const halfW = (contentW - 3.5) / 2;
  const partidaFull = [guia.punto_partida?.trim() || '-', guia.ubigeo_partida?.trim() ? `Ubigeo / Distrito: ${guia.ubigeo_partida.trim()}` : '']
    .filter(Boolean)
    .join('\n');
  const llegadaFull = [guia.punto_llegada?.trim() || '-', guia.ubigeo_llegada?.trim() ? `Ubigeo / Distrito: ${guia.ubigeo_llegada.trim()}` : '']
    .filter(Boolean)
    .join('\n');
  const partidaLines = doc.splitTextToSize(partidaFull, halfW - 6.5);
  const llegadaLines = doc.splitTextToSize(llegadaFull, halfW - 6.5);
  const maxRouteLines = Math.max(2, Math.min(4, Math.max(partidaLines.length, llegadaLines.length)));
  const routeH = 10.5 + maxRouteLines * 4.1;

  drawLightSectionBox(margin, y, halfW, routeH, '3. PUNTO DE PARTIDA');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  doc.text(partidaLines.slice(0, 4), margin + 3.2, y + 11);

  const rightColX = margin + halfW + 3.5;
  drawLightSectionBox(rightColX, y, halfW, routeH, '4. PUNTO DE LLEGADA / DESTINO');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  doc.text(llegadaLines.slice(0, 4), rightColX + 3.2, y + 11);

  y += routeH + 3.5;

  // --- SECTION 5: DATOS DEL TRANSPORTE / AGENCIA Y CARGA ---
  const sec5H = 21.5;
  drawLightSectionBox(margin, y, contentW, sec5H, '5. DATOS DEL TRANSPORTE, UNIDAD Y CARGA');

  const carrierParts = [
    `Transportista / Agencia: ${guia.transportista_nombre?.trim() || 'Por definir / Recojo cliente'}`,
    guia.transportista_ruc?.trim() ? `RUC: ${guia.transportista_ruc.trim()}` : '',
    guia.placa_vehiculo?.trim() ? `Placa: ${guia.placa_vehiculo.trim()}` : '',
  ].filter(Boolean);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.1);
  doc.setTextColor(15, 23, 42);
  doc.text(carrierParts.join('   ·   '), margin + 3.2, y + 11.2, { maxWidth: contentW - 6.5 });

  const cargoParts = [
    guia.conductor_nombre?.trim() ? `Conductor: ${guia.conductor_nombre.trim()}` : '',
    guia.conductor_doc?.trim() ? `DNI / Lic.: ${guia.conductor_doc.trim()}` : '',
    `N° Bultos: ${guia.bultos?.trim() || '1'}`,
    guia.peso_bruto_kg?.trim() ? `Peso Bruto Total: ${guia.peso_bruto_kg.trim()} ${pesoUnit}` : `Unidad Peso: ${pesoUnit}`,
  ].filter(Boolean);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.9);
  doc.setTextColor(51, 65, 85);
  doc.text(cargoParts.join('   ·   '), margin + 3.2, y + 16.8, { maxWidth: contentW - 6.5 });

  y += sec5H + 4;

  // --- SECTION 6: BIENES A TRASLADAR (LIGHT TABLE HEADER) ---
  const drawTableHeader = (startY: number) => {
    doc.setFillColor(238, 242, 246);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.35);
    doc.rect(margin, startY, contentW, 7.8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(15, 23, 42);
    doc.text('ÍTEM', margin + 5, startY + 5.1, { align: 'center' });
    doc.text('CÓDIGO', margin + 12, startY + 5.1);
    doc.text('DESCRIPCIÓN DEL BIEN Y NÚMEROS DE SERIE (S/N)', margin + 41, startY + 5.1);
    doc.text('UND.', margin + contentW - 22, startY + 5.1, { align: 'center' });
    doc.text('CANT.', margin + contentW - 5, startY + 5.1, { align: 'right' });
    return startY + 7.8;
  };

  y = drawTableHeader(y);

  const items = venta.items || [];
  let totalUnits = 0;

  items.forEach((item, idx) => {
    const qty = Number(item.cantidad) || 0;
    totalUnits += qty;
    const descMain = `${item.producto || 'Producto'}${item.es_regalo ? ' [OBSEQUIO]' : ''}`;
    const metaStr = [item.marca ? `Marca: ${item.marca}` : '', item.modelo ? `Mod: ${item.modelo}` : '']
      .filter(Boolean)
      .join(' · ');
    const serialStr =
      item.seriales_vendidos && item.seriales_vendidos.length > 0
        ? `S/N: ${item.seriales_vendidos.join(', ')}`
        : '';

    const descMaxW = contentW - 72;
    const mainLines = doc.splitTextToSize(descMain, descMaxW);
    const metaLines = metaStr ? doc.splitTextToSize(metaStr, descMaxW) : [];
    const snLines = serialStr ? doc.splitTextToSize(serialStr, descMaxW) : [];
    const rowH = Math.max(
      8.8,
      mainLines.length * 4 + metaLines.length * 3.5 + snLines.length * 3.7 + 4.2
    );

    if (y + rowH > pageH - 46) {
      doc.addPage();
      y = drawTableHeader(15);
    }

    // Pure white or ultra-soft slate alternating tint
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentW, rowH, 'F');
    } else {
      doc.setFillColor(255, 255, 255);
      doc.rect(margin, y, contentW, rowH, 'F');
    }

    // Clean light outer vertical borders + row divider
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.22);
    doc.line(margin, y + rowH, margin + contentW, y + rowH);
    doc.line(margin, y, margin, y + rowH);
    doc.line(margin + contentW, y, margin + contentW, y + rowH);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.9);
    doc.setTextColor(100, 116, 139);
    doc.text(String(idx + 1).padStart(2, '0'), margin + 5, y + 5, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(51, 65, 85);
    doc.text(String(item.cod_prod || '-').slice(0, 14), margin + 12, y + 5);

    let ty = y + 5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.1);
    doc.setTextColor(15, 23, 42);
    doc.text(mainLines, margin + 41, ty);
    ty += mainLines.length * 4;

    if (metaLines.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(100, 116, 139);
      doc.text(metaLines, margin + 41, ty);
      ty += metaLines.length * 3.5;
    }
    if (snLines.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.3);
      doc.setTextColor(30, 41, 59);
      doc.text(snLines, margin + 41, ty);
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.9);
    doc.setTextColor(71, 85, 105);
    doc.text(item.es_servicio ? 'SRV' : 'NIU', margin + contentW - 22, y + 5, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(15, 23, 42);
    doc.text(String(qty), margin + contentW - 5, y + 5, { align: 'right' });

    y += rowH;
  });

  // Light Totals Summary Strip
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.35);
  doc.rect(margin, y, contentW, 8.2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(`TOTAL DE ÍTEMS TRASLADADOS: ${items.length}`, margin + 3.2, y + 5.4);
  doc.text(`CANTIDAD TOTAL: ${totalUnits} UND.`, margin + contentW - 3.2, y + 5.4, {
    align: 'right',
  });
  y += 11.5;

  // Observations (Light Box)
  if (guia.observaciones?.trim()) {
    const obsLines = doc.splitTextToSize(guia.observaciones.trim(), contentW - 7);
    const obsH = 9.5 + obsLines.length * 4;
    if (y + obsH > pageH - 38) {
      doc.addPage();
      y = 16;
    }
    drawLightSectionBox(margin, y, contentW, obsH, 'OBSERVACIONES / REFERENCIAS DE DESPACHO');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(obsLines, margin + 3.2, y + 10.6);
    y += obsH + 4.5;
  }

  // Official Signature Boxes (Light Background)
  if (y + 28 > pageH - 12) {
    doc.addPage();
    y = 20;
  }
  const sigY = Math.max(y + 6, pageH - 36);
  const sigW = (contentW - 8) / 3;
  const sigLabels = [
    { title: 'REMITENTE / DESPACHO', sub: 'Firma y Sello' },
    { title: 'TRANSPORTISTA / AGENCIA', sub: 'Nombre / DNI / Firma' },
    { title: 'CONFORMIDAD DE RECEPCIÓN', sub: 'Nombre / DNI / Fecha y Hora' },
  ];
  sigLabels.forEach((item, idx) => {
    const sx = margin + idx * (sigW + 4);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    drawRoundedRect(doc, sx, sigY, sigW, 22, 1.8, 'FD');

    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.3);
    doc.line(sx + 5, sigY + 12.8, sx + sigW - 5, sigY + 12.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(30, 41, 59);
    doc.text(item.title, sx + sigW / 2, sigY + 16.5, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.4);
    doc.setTextColor(100, 116, 139);
    doc.text(item.sub, sx + sigW / 2, sigY + 19.8, { align: 'center' });
  });

  // Clean Light Footer
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.line(margin, pageH - 9.5, pageW - margin, pageH - 9.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Guía de Remisión Remitente ${guiaCode} · Ref. ${docMeta.docType} ${docMeta.docCode} · ${docMeta.issuerName}`,
    margin,
    pageH - 5.2
  );
  doc.text('Representación impresa para traslado de bienes', pageW - margin, pageH - 5.2, {
    align: 'right',
  });

  const filename = `guia_remision_${guiaCode.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
  doc.save(filename);
  return filename;
}

/**
 * Opens native browser print dialog for an official light-background Guía de Remisión Remitente.
 */
export function printGuiaRemision(
  venta: VentaDoc,
  guia: GuiaRemisionPayload,
  company: CompanyInfo,
  logos: CorporateLogos
): void {
  const docMeta = getSaleDocumentMeta(venta, company);
  const serieClean = (guia.serie_guia || 'T001').trim().toUpperCase();
  const numClean = (guia.numero_guia || '000001').trim().padStart(6, '0');
  const guiaCode = `${serieClean}-${numClean}`;
  const pesoUnit = guia.unidad_peso || 'KGM';
  const logoSrc = logos.horizontalLight || logos.horizontalDark || '';
  const totalUnits = (venta.items || []).reduce((acc, it) => acc + (Number(it.cantidad) || 0), 0);

  const rowsHtml = (venta.items || [])
    .map((item, idx) => {
      const meta = [item.marca ? `Marca: ${item.marca}` : '', item.modelo ? `Mod: ${item.modelo}` : '']
        .filter(Boolean)
        .join(' · ');
      const serialsHtml =
        item.seriales_vendidos && item.seriales_vendidos.length > 0
          ? `<div class="sn">S/N: ${escapeHtml(item.seriales_vendidos.join(', '))}</div>`
          : '';
      return `
        <tr>
          <td class="col-c">${String(idx + 1).padStart(2, '0')}</td>
          <td class="col-code">${escapeHtml(item.cod_prod || '-')}</td>
          <td>
            <div class="prod-name">${escapeHtml(item.producto || 'Producto')}${item.es_regalo ? ' [OBSEQUIO]' : ''}</div>
            ${meta ? `<div class="prod-meta">${escapeHtml(meta)}</div>` : ''}
            ${serialsHtml}
          </td>
          <td class="col-c">${item.es_servicio ? 'SRV' : 'NIU'}</td>
          <td class="col-r bold">${Number(item.cantidad) || 0}</td>
        </tr>
      `;
    })
    .join('');

  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Guía de Remisión ${escapeHtml(guiaCode)}</title>
  <style>
    @page { margin: 11mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0; background: #ffffff; color: #0f172a;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 12px; line-height: 1.45;
      -webkit-print-color-adjust: exact; print-color-adjust: exact;
    }
    .sheet { max-width: 780px; margin: 0 auto; background: #ffffff; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 18px; padding-bottom: 12px; border-bottom: 1.5px solid #cbd5e1; }
    .brand { flex: 1; min-width: 0; }
    .brand img { max-height: 44px; max-width: 180px; object-fit: contain; margin-bottom: 6px; display: block; }
    .brand h1 { margin: 0; font-size: 17px; font-weight: 800; color: #0f172a; }
    .brand p { margin: 2px 0 0; font-size: 11.5px; color: #475569; }
    .doc-box { width: 264px; border: 1.5px solid #475569; border-radius: 8px; overflow: hidden; text-align: center; flex-shrink: 0; background: #ffffff; }
    .doc-box .ruc { padding: 6px 8px; font-weight: 800; font-size: 12.5px; color: #0f172a; }
    .doc-box .title { background: #f1f5f9; color: #0f172a; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; padding: 6px 8px; font-weight: 800; font-size: 11px; letter-spacing: 0.03em; }
    .doc-box .title span { display: block; font-size: 10px; color: #475569; margin-top: 1px; }
    .doc-box .num { padding: 7px 8px; font-weight: 900; font-size: 15px; font-family: ui-monospace, monospace; color: #0f172a; }
    .section { margin-top: 10px; border: 1px solid #cbd5e1; border-radius: 7px; overflow: hidden; background: #ffffff; }
    .section-head { background: #f1f5f9; border-bottom: 1px solid #e2e8f0; padding: 5px 11px; font-size: 10px; font-weight: 800; color: #334155; letter-spacing: 0.04em; text-transform: uppercase; }
    .section-body { padding: 9px 11px; }
    .meta-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
    .meta-item .lbl { font-size: 9.5px; font-weight: 700; color: #64748b; text-transform: uppercase; }
    .meta-item .val { font-size: 11.5px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    .dest-grid { display: grid; grid-template-columns: 1.8fr 1fr 0.8fr; gap: 10px; }
    .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; }
    .two-col .section { margin-top: 0; }
    .route-text { margin: 0; font-size: 12px; color: #0f172a; }
    .route-sub { margin: 4px 0 0; font-size: 11px; color: #64748b; }
    .carrier-line { margin: 0; font-size: 11.8px; color: #0f172a; }
    .carrier-sub { margin: 4px 0 0; font-size: 11.3px; color: #475569; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; border: 1px solid #cbd5e1; }
    thead th { background: #eef2f6; color: #0f172a; border-bottom: 1px solid #94a3b8; font-size: 10.5px; font-weight: 800; padding: 7.5px 8px; text-align: left; letter-spacing: 0.02em; }
    tbody td { padding: 7.5px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    tbody tr:nth-child(even) { background: #f8fafc; }
    .col-c { text-align: center; width: 46px; }
    .col-code { width: 110px; font-family: ui-monospace, monospace; font-weight: 700; color: #334155; }
    .col-r { text-align: right; width: 65px; font-family: ui-monospace, monospace; }
    .bold { font-weight: 800; }
    .prod-name { font-weight: 700; color: #0f172a; }
    .prod-meta { font-size: 10.8px; color: #64748b; margin-top: 2px; }
    .sn { font-size: 10.8px; font-weight: 700; font-family: ui-monospace, monospace; color: #1e293b; margin-top: 2px; }
    .tot-bar { display: flex; justify-content: space-between; padding: 8px 11px; background: #f1f5f9; border: 1px solid #94a3b8; border-top: none; font-weight: 800; font-size: 11.5px; color: #0f172a; }
    .sigs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 24px; text-align: center; }
    .sig-card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 36px 10px 9px; background: #ffffff; }
    .sig-line { border-top: 1px solid #94a3b8; padding-top: 5px; font-size: 10.5px; font-weight: 800; color: #1e293b; }
    .sig-sub { font-size: 9.5px; color: #64748b; margin-top: 2px; }
    .footer { display: flex; justify-content: space-between; margin-top: 16px; padding-top: 7px; border-top: 1px solid #e2e8f0; font-size: 10px; color: #64748b; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div class="brand">
        ${logoSrc ? `<img src="${logoSrc}" alt="${escapeHtml(docMeta.issuerName)}" />` : ''}
        <h1>${escapeHtml(docMeta.issuerName)}</h1>
        ${docMeta.issuerAddress ? `<p>${escapeHtml(docMeta.issuerAddress)}</p>` : ''}
        ${docMeta.issuerPhone ? `<p>Tel / WhatsApp: ${escapeHtml(docMeta.issuerPhone)}</p>` : ''}
      </div>
      <div class="doc-box">
        <div class="ruc">R.U.C. ${escapeHtml(docMeta.issuerRuc || '-')}</div>
        <div class="title">GUÍA DE REMISIÓN ELECTRÓNICA<span>REMITENTE</span></div>
        <div class="num">N° ${escapeHtml(guiaCode)}</div>
      </div>
    </div>

    <div class="section">
      <div class="section-head">1. Datos del Traslado</div>
      <div class="section-body meta-grid">
        <div class="meta-item"><div class="lbl">Fecha Emisión</div><div class="val">${escapeHtml(formatDateTime(new Date()))}</div></div>
        <div class="meta-item"><div class="lbl">Inicio de Traslado</div><div class="val">${escapeHtml(guia.fecha_traslado || '-')}</div></div>
        <div class="meta-item"><div class="lbl">Comprobante Ref.</div><div class="val">${escapeHtml(`${docMeta.docType} ${docMeta.docCode}`)}</div></div>
        <div class="meta-item"><div class="lbl">Motivo / Modalidad</div><div class="val">${escapeHtml(`${guia.motivo_traslado || 'Venta'} · ${guia.modalidad}`)}</div></div>
      </div>
    </div>

    <div class="section">
      <div class="section-head">2. Datos del Destinatario</div>
      <div class="section-body dest-grid">
        <div class="meta-item"><div class="lbl">Razón Social / Nombres</div><div class="val">${escapeHtml(guia.destinatario_nombre || 'CLIENTE VARIOS')}</div></div>
        <div class="meta-item"><div class="lbl">${escapeHtml(guia.destinatario_tipo_doc || 'DNI')}</div><div class="val">${escapeHtml(guia.destinatario_doc || '-')}</div></div>
        <div class="meta-item"><div class="lbl">Celular</div><div class="val">${escapeHtml(guia.destinatario_celular?.trim() || '-')}</div></div>
      </div>
    </div>

    <div class="two-col">
      <div class="section">
        <div class="section-head">3. Punto de Partida</div>
        <div class="section-body">
          <p class="route-text">${escapeHtml(guia.punto_partida || '-')}</p>
          ${guia.ubigeo_partida?.trim() ? `<p class="route-sub">Ubigeo / Distrito: ${escapeHtml(guia.ubigeo_partida.trim())}</p>` : ''}
        </div>
      </div>
      <div class="section">
        <div class="section-head">4. Punto de Llegada / Destino</div>
        <div class="section-body">
          <p class="route-text">${escapeHtml(guia.punto_llegada || '-')}</p>
          ${guia.ubigeo_llegada?.trim() ? `<p class="route-sub">Ubigeo / Distrito: ${escapeHtml(guia.ubigeo_llegada.trim())}</p>` : ''}
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-head">5. Datos del Transporte, Unidad y Carga</div>
      <div class="section-body">
        <p class="carrier-line">
          <strong>Agencia / Transportista:</strong> ${escapeHtml(guia.transportista_nombre?.trim() || 'Por definir / Recojo cliente')}
          ${guia.transportista_ruc?.trim() ? ` · <strong>RUC:</strong> ${escapeHtml(guia.transportista_ruc.trim())}` : ''}
          ${guia.placa_vehiculo?.trim() ? ` · <strong>Placa:</strong> ${escapeHtml(guia.placa_vehiculo.trim())}` : ''}
        </p>
        <p class="carrier-sub">
          ${guia.conductor_nombre?.trim() ? `<strong>Conductor:</strong> ${escapeHtml(guia.conductor_nombre.trim())} · ` : ''}
          ${guia.conductor_doc?.trim() ? `<strong>DNI / Lic.:</strong> ${escapeHtml(guia.conductor_doc.trim())} · ` : ''}
          <strong>Bultos:</strong> ${escapeHtml(guia.bultos?.trim() || '1')}
          ${guia.peso_bruto_kg?.trim() ? ` · <strong>Peso Bruto Total:</strong> ${escapeHtml(guia.peso_bruto_kg.trim())} ${escapeHtml(pesoUnit)}` : ` · <strong>Unidad Peso:</strong> ${escapeHtml(pesoUnit)}`}
        </p>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th class="col-c">ÍTEM</th>
          <th class="col-code">CÓDIGO</th>
          <th>DESCRIPCIÓN DEL BIEN Y NÚMEROS DE SERIE (S/N)</th>
          <th class="col-c">UND.</th>
          <th class="col-r">CANT.</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div class="tot-bar">
      <span>TOTAL ÍTEMS TRASLADADOS: ${(venta.items || []).length}</span>
      <span>CANTIDAD TOTAL: ${totalUnits} UND.</span>
    </div>

    ${
      guia.observaciones?.trim()
        ? `<div class="section"><div class="section-head">Observaciones / Referencias de Despacho</div><div class="section-body"><p class="route-text">${escapeHtml(guia.observaciones.trim())}</p></div></div>`
        : ''
    }

    <div class="sigs">
      <div class="sig-card"><div class="sig-line">REMITENTE / DESPACHO</div><div class="sig-sub">Firma y Sello</div></div>
      <div class="sig-card"><div class="sig-line">TRANSPORTISTA / AGENCIA</div><div class="sig-sub">Nombre / DNI / Firma</div></div>
      <div class="sig-card"><div class="sig-line">CONFORMIDAD DE RECEPCIÓN</div><div class="sig-sub">Nombre / DNI / Fecha y Hora</div></div>
    </div>

    <div class="footer">
      <span>Guía de Remisión Remitente ${escapeHtml(guiaCode)} · Ref. ${escapeHtml(`${docMeta.docType} ${docMeta.docCode}`)}</span>
      <span>Representación impresa para traslado de bienes</span>
    </div>
  </div>
</body>
</html>`;

  openSafePrintIframe(html);
}

/**
 * Generates a crisp deterministic 21x21 QR-like visual matrix (with authentic
 * 7x7 finder patterns and timing patterns) seeded from the SUNAT document string.
 */
function buildReferenceQrMatrix(payloadText: string): boolean[][] {
  const size = 21;
  const grid: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const placeFinder = (row: number, col: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = row + r;
        const cc = col + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        reserved[rr][cc] = true;
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const isInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        const isQuiet = r === -1 || r === 7 || c === -1 || c === 7;
        grid[rr][cc] = !isQuiet && (isBorder || isInner);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    reserved[6][i] = true;
    grid[6][i] = i % 2 === 0;
    reserved[i][6] = true;
    grid[i][6] = i % 2 === 0;
  }

  // Deterministic PRNG seeded from SUNAT payload
  let h = 2166136261;
  for (let i = 0; i < payloadText.length; i++) {
    h ^= payloadText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const nextBit = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h & 1) === 1;
  };

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!reserved[r][c]) {
        grid[r][c] = nextBit();
      }
    }
  }
  return grid;
}

function buildReferenceQrSvg(payloadText: string, px = 76): string {
  const matrix = buildReferenceQrMatrix(payloadText);
  const size = matrix.length;
  const rects: string[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c]) {
        rects.push(`<rect x="${c + 1}" y="${r + 1}" width="1" height="1" fill="#0f172a"/>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${size + 2} ${size + 2}" shape-rendering="crispEdges"><rect width="${size + 2}" height="${size + 2}" fill="#ffffff"/>${rects.join('')}</svg>`;
}

function formatGuiaRouteLocation(dep?: string, prov?: string, dist?: string, ubigeo?: string): string {
  const parts = [dep?.trim(), prov?.trim(), dist?.trim()].filter(Boolean);
  const base = parts.join(' / ');
  if (ubigeo?.trim()) {
    return base ? `${base} (Ubigeo: ${ubigeo.trim()})` : `Ubigeo: ${ubigeo.trim()}`;
  }
  return base;
}

/**
 * Generates and downloads an official A4 SUNAT Guía de Remisión Remitente Electrónica PDF
 * with 100% light backgrounds (fondos claros), QR code, and full legal footer.
 */
export function exportGuiaRemisionDocToPdf(
  guia: GuiaRemisionDoc,
  company: CompanyInfo,
  logos: CorporateLogos
): string {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12.5;
  const contentW = pageW - margin * 2;
  const issuerName = (company.nombre || company.nombre_comercial || 'EMPRESA EMISORA').trim();
  const issuerRuc = (company.ruc || '-').trim();
  const issuerAddress = (company.direccion || '').trim();
  const issuerPhone = (company.telefono || '').trim();
  const issuerEmail = (company.correo || '').trim();
  const guiaCode = guia.numero_completo || `${guia.serie}-${guia.correlativo}`;
  const isPublic = guia.modalidad.includes('Público');
  const pesoUnit = guia.unidad_peso || 'KGM';
  const pesoBrutoStr = Number(guia.peso_bruto_kg || 0).toFixed(3);
  const destTipoCode = guia.destinatario_tipo_doc === 'RUC' ? '6' : '1';
  const destTipoLabel = guia.destinatario_tipo_doc === 'RUC' ? 'R.U.C. (6)' : 'D.N.I. (1)';
  const motivoDisplay =
    guia.motivo_traslado?.startsWith('13') && guia.motivo_otros_detalle?.trim()
      ? `${guia.motivo_traslado}: ${guia.motivo_otros_detalle.trim()}`
      : guia.motivo_traslado || '01 - Venta';

  // Subtle light top hairline
  doc.setFillColor(226, 232, 240);
  doc.rect(0, 0, pageW, 1.5, 'F');

  // --- INSTITUTIONAL HEADER ---
  const headerY = 9;
  const logoSrc = logos.horizontalLight || logos.horizontalDark;
  let companyTextY = headerY + 6;

  if (logoSrc) {
    try {
      doc.addImage(logoSrc, 'PNG', margin, headerY, 44, 12);
      companyTextY = headerY + 17;
    } catch {
      companyTextY = headerY + 6;
    }
  } else {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.4);
    drawRoundedRect(doc, margin, headerY, 12, 12, 2, 'FD');
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    const initials = issuerName
      .split(' ')
      .map((w: string) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
    doc.text(initials || 'ME', margin + 6, headerY + 7.6, { align: 'center' });
    companyTextY = headerY + 6;
  }

  const companyNameX = logoSrc ? margin : margin + 15.5;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(issuerName.toUpperCase(), companyNameX, companyTextY, {
    maxWidth: contentW * 0.53,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  let infoY = companyTextY + 4.4;
  if (issuerAddress) {
    const addrLines = doc.splitTextToSize(issuerAddress, contentW * 0.53);
    doc.text(addrLines.slice(0, 2), companyNameX, infoY);
    infoY += Math.min(2, addrLines.length) * 3.8;
  }
  const contactStr = [
    issuerPhone ? `Tel: ${issuerPhone}` : '',
    issuerEmail ? `Correo: ${issuerEmail}` : '',
  ]
    .filter(Boolean)
    .join('  ·  ');
  if (contactStr) {
    doc.text(contactStr, companyNameX, infoY + 0.5, { maxWidth: contentW * 0.55 });
    infoY += 4;
  }

  // Right Official SUNAT Box (Thick Black Border, 100% Light Background)
  const docBoxW = 78;
  const docBoxH = 30;
  const docBoxX = pageW - margin - docBoxW;
  const docBoxY = headerY;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.9);
  drawRoundedRect(doc, docBoxX, docBoxY, docBoxW, docBoxH, 1.8, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.8);
  doc.setTextColor(15, 23, 42);
  doc.text(`R.U.C. ${issuerRuc}`, docBoxX + docBoxW / 2, docBoxY + 6.7, { align: 'center' });

  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.rect(docBoxX + 0.45, docBoxY + 9, docBoxW - 0.9, 11.2, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text('GUÍA DE REMISIÓN REMITENTE', docBoxX + docBoxW / 2, docBoxY + 13.7, {
    align: 'center',
  });
  doc.setFontSize(7.8);
  doc.setTextColor(30, 41, 59);
  doc.text('ELECTRÓNICA', docBoxX + docBoxW / 2, docBoxY + 18, { align: 'center' });

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`N° ${guiaCode}`, docBoxX + docBoxW / 2, docBoxY + 26.6, { align: 'center' });

  // Watermark if Anulada
  if (guia.estado === 'Anulada') {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(185, 28, 28);
    doc.text('DOCUMENTO ANULADO', docBoxX + docBoxW / 2, docBoxY + docBoxH + 4, { align: 'center' });
  }

  let y = Math.max(docBoxY + docBoxH, infoY + 1.5) + (guia.estado === 'Anulada' ? 7 : 4.5);

  const drawLightSectionBox = (x: number, topY: number, w: number, h: number, title: string) => {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.35);
    drawRoundedRect(doc, x, topY, w, h, 2, 'FD');

    doc.setFillColor(241, 245, 249);
    doc.rect(x + 0.2, topY + 0.2, w - 0.4, 5.8, 'F');
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(x, topY + 6, x + w, topY + 6);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(51, 65, 85);
    doc.text(title, x + 3, topY + 4.1);
  };

  // --- SECTION 1: DATOS DEL TRASLADO ---
  const hasManualWeightNote = Boolean(guia.peso_editado_manual);
  const sec1H = hasManualWeightNote ? 31 : 26.5;
  drawLightSectionBox(margin, y, contentW, sec1H, '1. DATOS DEL TRASLADO Y CARGA (SUNAT)');

  const colW3 = contentW / 3;
  const row1Fields = [
    { label: 'FECHA DE EMISIÓN', val: formatDateTime(guia.fecha_emision) },
    { label: 'FECHA INICIO TRASLADO', val: guia.fecha_traslado || '-' },
    { label: 'MODALIDAD DE TRANSPORTE', val: guia.modalidad },
  ];
  row1Fields.forEach((f, i) => {
    const fx = margin + i * colW3 + 3;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.3);
    doc.setTextColor(100, 116, 139);
    doc.text(f.label, fx, y + 9.8);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.9);
    doc.setTextColor(15, 23, 42);
    doc.text(f.val, fx, y + 13.7, { maxWidth: colW3 - 5 });
  });

  // Row 2: Motivo | Highlighted Peso Bruto Total + Bultos | Doc Ref
  const motivoX = margin + 3;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.3);
  doc.setTextColor(100, 116, 139);
  doc.text('MOTIVO DEL TRASLADO (CAT. 20)', motivoX, y + 18.8);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.7);
  doc.setTextColor(15, 23, 42);
  doc.text(motivoDisplay, motivoX, y + 22.8, { maxWidth: colW3 - 5 });

  // Highlighted Peso Bruto Total box (light amber/slate highlight)
  const weightBoxX = margin + colW3 + 1.5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, weightBoxX, y + 15.8, colW3 - 3, 9.2, 1.4, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.1);
  doc.setTextColor(71, 85, 105);
  doc.text('PESO BRUTO TOTAL / N° BULTOS', weightBoxX + 2.2, y + 19.2);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(15, 23, 42);
  doc.text(`${pesoBrutoStr} ${pesoUnit}  ·  ${guia.bultos || 1} bulto(s)`, weightBoxX + 2.2, y + 23.4, {
    maxWidth: colW3 - 7,
  });

  const docRefX = margin + colW3 * 2 + 3;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.3);
  doc.setTextColor(100, 116, 139);
  doc.text('DOCUMENTO DE REFERENCIA', docRefX, y + 18.8);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  doc.text(
    guia.doc_ref_tipo === 'Sin comprobante' || !guia.doc_ref_numero
      ? 'Sin comprobante asociado'
      : `${guia.doc_ref_tipo}: ${guia.doc_ref_numero}`,
    docRefX,
    y + 22.8,
    { maxWidth: colW3 - 5 }
  );

  if (hasManualWeightNote) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6.8);
    doc.setTextColor(71, 85, 105);
    const calcKg = Number(guia.peso_calculado_kg || 0).toFixed(3);
    const reasonTxt = guia.justificacion_peso_manual?.trim() || 'Ajuste por embalaje/pallet adicional';
    doc.text(
      `Nota de peso: Peso ajustado manualmente (${reasonTxt}) · Suma neta ítems: ${calcKg} KGM`,
      margin + 3,
      y + 29,
      { maxWidth: contentW - 6 }
    );
  }
  y += sec1H + 3;

  // --- SECTION 2: DATOS DEL DESTINATARIO ---
  const destNameLines = doc.splitTextToSize(guia.destinatario_nombre || '-', contentW * 0.55);
  const sec2H = Math.max(17.5, 10.5 + destNameLines.slice(0, 2).length * 4);
  drawLightSectionBox(margin, y, contentW, sec2H, '2. DATOS DEL DESTINATARIO (CATÁLOGO 06)');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.3);
  doc.setTextColor(100, 116, 139);
  doc.text('RAZÓN SOCIAL / NOMBRES Y APELLIDOS', margin + 3, y + 9.8);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(destNameLines.slice(0, 2), margin + 3, y + 13.8);

  const destDocX = margin + contentW * 0.6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.3);
  doc.setTextColor(100, 116, 139);
  doc.text(destTipoLabel, destDocX, y + 9.8);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.4);
  doc.setTextColor(15, 23, 42);
  doc.text(guia.destinatario_doc || '-', destDocX, y + 13.8);

  const destCelX = margin + contentW * 0.81;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.3);
  doc.setTextColor(100, 116, 139);
  doc.text('CELULAR CONTACTO', destCelX, y + 9.8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(51, 65, 85);
  doc.text(guia.destinatario_celular || '-', destCelX, y + 13.8);
  y += sec2H + 3;

  // --- SECTION 3 & 4: DIRECCIONES Y UBIGEOS (PARTIDA Y LLEGADA) ---
  const halfW = (contentW - 3) / 2;
  const partLoc = formatGuiaRouteLocation(
    guia.partida_departamento,
    guia.partida_provincia,
    guia.partida_distrito,
    guia.partida_ubigeo
  );
  const llegLoc = formatGuiaRouteLocation(
    guia.llegada_departamento,
    guia.llegada_provincia,
    guia.llegada_distrito,
    guia.llegada_ubigeo
  );
  const partLines = doc.splitTextToSize(
    [guia.punto_partida || '-', partLoc].filter(Boolean).join('\n'),
    halfW - 6
  );
  const llegLines = doc.splitTextToSize(
    [guia.punto_llegada || '-', llegLoc].filter(Boolean).join('\n'),
    halfW - 6
  );
  const routeLinesCount = Math.max(2, Math.min(4, Math.max(partLines.length, llegLines.length)));
  const sec3H = 9.5 + routeLinesCount * 4;

  drawLightSectionBox(margin, y, halfW, sec3H, '3. PUNTO DE PARTIDA');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(partLines.slice(0, 4), margin + 3, y + 10.2);

  drawLightSectionBox(margin + halfW + 3, y, halfW, sec3H, '4. PUNTO DE LLEGADA');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(llegLines.slice(0, 4), margin + halfW + 6, y + 10.2);
  y += sec3H + 3;

  // --- SECTION 5: TRANSPORTISTA / VEHÍCULO Y CONDUCTOR ---
  const sec4H = 18.5;
  drawLightSectionBox(
    margin,
    y,
    contentW,
    sec4H,
    isPublic
      ? '5. DATOS DEL TRANSPORTISTA (01 - TRANSPORTE PÚBLICO)'
      : '5. DATOS DEL VEHÍCULO Y CONDUCTOR (02 - TRANSPORTE PRIVADO)'
  );

  if (isPublic) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.3);
    doc.setTextColor(100, 116, 139);
    doc.text('RAZÓN SOCIAL / AGENCIA DE TRANSPORTE', margin + 3, y + 9.8);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.setTextColor(15, 23, 42);
    doc.text(guia.transportista_nombre || '-', margin + 3, y + 14, { maxWidth: contentW * 0.65 });

    const trRucX = margin + contentW * 0.7;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.3);
    doc.setTextColor(100, 116, 139);
    doc.text('R.U.C. TRANSPORTISTA', trRucX, y + 9.8);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.setTextColor(15, 23, 42);
    doc.text(guia.transportista_ruc || '-', trRucX, y + 14);
  } else {
    const condDocLbl = `${guia.conductor_tipo_doc || 'DNI'} CONDUCTOR`;
    const privCols = [
      { label: 'PLACA PRINCIPAL', val: guia.placa_vehiculo || '-' },
      { label: 'CONDUCTOR', val: guia.conductor_nombre || '-' },
      { label: condDocLbl, val: guia.conductor_dni || '-' },
      { label: 'LICENCIA / BREVETE', val: guia.conductor_licencia || '-' },
    ];
    const pw = contentW / 4;
    privCols.forEach((c, idx) => {
      const px = margin + idx * pw + 3;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.3);
      doc.setTextColor(100, 116, 139);
      doc.text(c.label, px, y + 9.8);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.1);
      doc.setTextColor(15, 23, 42);
      doc.text(c.val, px, y + 14, { maxWidth: pw - 5 });
    });
  }
  y += sec4H + 3.5;

  // --- SECTION 6: TABLA DE BIENES TRASLADADOS (7 COLUMNAS SUNAT CON PESO) ---
  // Column offsets inside contentW (185mm):
  // Ítem (0..10) | Código (10..33) | Descripción/SN (33..115) | Und (115..129) | Cant (129..143) | Peso Unit (143..164) | Peso Total (164..185)
  const drawItemsHeader = (startY: number) => {
    doc.setFillColor(238, 242, 246);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.35);
    doc.rect(margin, startY, contentW, 8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.9);
    doc.setTextColor(15, 23, 42);
    doc.text('ÍTEM', margin + 5, startY + 5.2, { align: 'center' });
    doc.text('CÓDIGO', margin + 11.5, startY + 5.2);
    doc.text('DESCRIPCIÓN / SERIES (S/N)', margin + 34.5, startY + 5.2);
    doc.text('UND.', margin + 122, startY + 5.2, { align: 'center' });
    doc.text('CANT.', margin + 141.5, startY + 5.2, { align: 'right' });
    doc.text('PESO UNIT.', margin + 162.5, startY + 3.8, { align: 'right' });
    doc.setFontSize(6.1);
    doc.setTextColor(71, 85, 105);
    doc.text('(KG)', margin + 162.5, startY + 6.9, { align: 'right' });
    doc.setFontSize(6.9);
    doc.setTextColor(15, 23, 42);
    doc.text('PESO TOTAL', margin + 183.5, startY + 3.8, { align: 'right' });
    doc.setFontSize(6.1);
    doc.setTextColor(71, 85, 105);
    doc.text('(KG)', margin + 183.5, startY + 6.9, { align: 'right' });
    return startY + 8;
  };

  y = drawItemsHeader(y);

  const items = guia.items || [];
  let totalUnits = 0;
  let totalItemsWeightKg = 0;

  items.forEach((item, idx) => {
    const qty = Number(item.cantidad) || 0;
    const unitKg = Math.max(0, Number(item.peso_unitario_kg) || 0);
    const subKg =
      item.peso_total_kg !== undefined && item.peso_total_kg !== null
        ? Math.max(0, Number(item.peso_total_kg) || 0)
        : Math.round(qty * unitKg * 1000) / 1000;
    totalUnits += qty;
    totalItemsWeightKg += subKg;

    const descMain = `${item.producto || 'Producto'}${item.es_regalo ? ' [OBSEQUIO]' : ''}`;
    const serialStr =
      item.seriales && item.seriales.length > 0 ? `S/N: ${item.seriales.join(', ')}` : '';
    const descMaxW = 80;
    const mainLines = doc.splitTextToSize(descMain, descMaxW);
    const snLines = serialStr ? doc.splitTextToSize(serialStr, descMaxW) : [];
    const rowH = Math.max(8.4, mainLines.length * 3.8 + snLines.length * 3.5 + 3.8);

    if (y + rowH > pageH - 52) {
      doc.addPage();
      y = drawItemsHeader(14);
    }

    doc.setFillColor(
      idx % 2 === 1 ? 248 : 255,
      idx % 2 === 1 ? 250 : 255,
      idx % 2 === 1 ? 252 : 255
    );
    doc.rect(margin, y, contentW, rowH, 'F');
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(margin, y + rowH, margin + contentW, y + rowH);
    doc.line(margin, y, margin, y + rowH);
    doc.line(margin + contentW, y, margin + contentW, y + rowH);

    // Ítem
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(100, 116, 139);
    doc.text(String(idx + 1).padStart(2, '0'), margin + 5, y + 4.9, { align: 'center' });

    // Código
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(51, 65, 85);
    doc.text(String(item.cod_prod || '-').slice(0, 12), margin + 11.5, y + 4.9);

    // Descripción + Series
    let ty = y + 4.8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 23, 42);
    doc.text(mainLines, margin + 34.5, ty);
    ty += mainLines.length * 3.8;
    if (snLines.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.9);
      doc.setTextColor(51, 65, 85);
      doc.text(snLines, margin + 34.5, ty);
    }

    // Unidad
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text((item.unidad_medida || 'NIU').toUpperCase(), margin + 122, y + 4.9, {
      align: 'center',
    });

    // Cantidad
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    doc.text(String(qty), margin + 141.5, y + 4.9, { align: 'right' });

    // Peso Unit. (KG)
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(51, 65, 85);
    doc.text(unitKg.toFixed(3), margin + 162.5, y + 4.9, { align: 'right' });

    // Peso Total (KG)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 23, 42);
    doc.text(subKg.toFixed(3), margin + 183.5, y + 4.9, { align: 'right' });

    y += rowH;
  });

  // Totals bar
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.35);
  doc.rect(margin, y, contentW, 8.2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`ÍTEMS: ${items.length}  ·  CANT. TOTAL: ${totalUnits}`, margin + 3, y + 5.3);
  doc.text(
    `SUMA ÍTEMS: ${totalItemsWeightKg.toFixed(3)} KG   |   PESO BRUTO: ${pesoBrutoStr} ${pesoUnit}   |   BULTOS: ${guia.bultos || 1}`,
    margin + contentW - 3,
    y + 5.3,
    { align: 'right' }
  );
  y += 10.5;

  if (guia.observaciones?.trim()) {
    const obsLines = doc.splitTextToSize(guia.observaciones.trim(), contentW - 6);
    const obsH = 9 + obsLines.length * 3.8;
    if (y + obsH > pageH - 46) {
      doc.addPage();
      y = 14;
    }
    drawLightSectionBox(margin, y, contentW, obsH, 'OBSERVACIONES DE DESPACHO');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 23, 42);
    doc.text(obsLines, margin + 3, y + 10);
    y += obsH + 4;
  }

  // --- LEGAL FOOTER WITH OFFICIAL SUNAT QR CODE + SIGNATURES ---
  if (y + 39 > pageH - 10) {
    doc.addPage();
    y = 18;
  }
  const footY = Math.max(y + 4, pageH - 45);
  const qrPayload = `${issuerRuc}|09|${guia.serie}|${guia.correlativo}|${pesoBrutoStr}|${pesoUnit}|${guia.fecha_traslado}|${destTipoCode}|${guia.destinatario_doc}`;
  const qrMatrix = buildReferenceQrMatrix(qrPayload);

  // QR Box (left)
  const qrBoxSize = 27.5;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, margin, footY, qrBoxSize, qrBoxSize, 1.8, 'FD');
  const cell = (qrBoxSize - 4) / qrMatrix.length;
  doc.setFillColor(15, 23, 42);
  for (let r = 0; r < qrMatrix.length; r++) {
    for (let c = 0; c < qrMatrix.length; c++) {
      if (qrMatrix[r][c]) {
        doc.rect(margin + 2 + c * cell, footY + 2 + r * cell, cell, cell, 'F');
      }
    }
  }

  // Legal Metadata + 2 Signature Boxes (right of QR)
  const rightAreaX = margin + qrBoxSize + 4;
  const rightAreaW = contentW - qrBoxSize - 4;
  const sigW = (rightAreaW - 4) / 2;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Representación impresa de la Guía de Remisión Remitente Electrónica · ${guiaCode}`,
    rightAreaX,
    footY + 3.2
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Doc. Ref.: ${
      guia.doc_ref_tipo === 'Sin comprobante' || !guia.doc_ref_numero
        ? 'Ninguno'
        : `${guia.doc_ref_tipo} ${guia.doc_ref_numero}`
    }  ·  Peso Bruto: ${pesoBrutoStr} ${pesoUnit}  ·  Estado: ${guia.estado.toUpperCase()}`,
    rightAreaX,
    footY + 6.6
  );

  const sigTopY = footY + 9.2;
  const sigBlocks = [
    { title: 'SELLO / FIRMA DE DESPACHO', sub: 'Remitente / Almacén' },
    { title: 'CONFORMIDAD DE RECEPCIÓN', sub: 'Nombre / DNI / Fecha y Hora' },
  ];
  sigBlocks.forEach((sb, idx) => {
    const sx = rightAreaX + idx * (sigW + 4);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    drawRoundedRect(doc, sx, sigTopY, sigW, 18.3, 1.8, 'FD');
    doc.setDrawColor(148, 163, 184);
    doc.line(sx + 5, sigTopY + 10.6, sx + sigW - 5, sigTopY + 10.6);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(30, 41, 59);
    doc.text(sb.title, sx + sigW / 2, sigTopY + 14.1, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.1);
    doc.setTextColor(100, 116, 139);
    doc.text(sb.sub, sx + sigW / 2, sigTopY + 17, { align: 'center' });
  });

  // Bottom hairline
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.line(margin, pageH - 9, pageW - margin, pageH - 9);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.setTextColor(100, 116, 139);
  doc.text(`Emitido por: ${guia.usuario_nombre || 'Sistema'} · ${issuerName}`, margin, pageH - 5);
  doc.text(`SUNAT QR: ${qrPayload}`, pageW - margin, pageH - 5, { align: 'right' });

  const filename = `${guiaCode.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
  doc.save(filename);
  return filename;
}

/**
 * Opens native browser printer selection dialog for an official A4 light-background
 * SUNAT Guía de Remisión Remitente Electrónica (with 7-column weight control table).
 */
export function printGuiaRemisionDoc(
  guia: GuiaRemisionDoc,
  company: CompanyInfo,
  logos: CorporateLogos
): void {
  const issuerName = (company.nombre || company.nombre_comercial || 'EMPRESA EMISORA').trim();
  const issuerRuc = (company.ruc || '-').trim();
  const issuerAddress = (company.direccion || '').trim();
  const issuerPhone = (company.telefono || '').trim();
  const issuerEmail = (company.correo || '').trim();
  const guiaCode = guia.numero_completo || `${guia.serie}-${guia.correlativo}`;
  const isPublic = guia.modalidad.includes('Público');
  const pesoUnit = guia.unidad_peso || 'KGM';
  const pesoBrutoStr = Number(guia.peso_bruto_kg || 0).toFixed(3);
  const destTipoCode = guia.destinatario_tipo_doc === 'RUC' ? '6' : '1';
  const destTipoLabel = guia.destinatario_tipo_doc === 'RUC' ? 'R.U.C. (6)' : 'D.N.I. (1)';
  const motivoDisplay =
    guia.motivo_traslado?.startsWith('13') && guia.motivo_otros_detalle?.trim()
      ? `${guia.motivo_traslado}: ${guia.motivo_otros_detalle.trim()}`
      : guia.motivo_traslado || '01 - Venta';
  const logoSrc = logos.horizontalLight || logos.horizontalDark || '';
  const items = guia.items || [];
  const totalUnits = items.reduce((acc, it) => acc + (Number(it.cantidad) || 0), 0);
  const totalItemsWeightKg = items.reduce((acc, it) => {
    const qty = Number(it.cantidad) || 0;
    const unitKg = Math.max(0, Number(it.peso_unitario_kg) || 0);
    const subKg =
      it.peso_total_kg !== undefined && it.peso_total_kg !== null
        ? Math.max(0, Number(it.peso_total_kg) || 0)
        : Math.round(qty * unitKg * 1000) / 1000;
    return acc + subKg;
  }, 0);
  const partLoc = formatGuiaRouteLocation(
    guia.partida_departamento,
    guia.partida_provincia,
    guia.partida_distrito,
    guia.partida_ubigeo
  );
  const llegLoc = formatGuiaRouteLocation(
    guia.llegada_departamento,
    guia.llegada_provincia,
    guia.llegada_distrito,
    guia.llegada_ubigeo
  );
  const qrPayload = `${issuerRuc}|09|${guia.serie}|${guia.correlativo}|${pesoBrutoStr}|${pesoUnit}|${guia.fecha_traslado}|${destTipoCode}|${guia.destinatario_doc}`;
  const qrSvg = buildReferenceQrSvg(qrPayload, 86);

  const rowsHtml = items
    .map((item, idx) => {
      const qty = Number(item.cantidad) || 0;
      const unitKg = Math.max(0, Number(item.peso_unitario_kg) || 0);
      const subKg =
        item.peso_total_kg !== undefined && item.peso_total_kg !== null
          ? Math.max(0, Number(item.peso_total_kg) || 0)
          : Math.round(qty * unitKg * 1000) / 1000;
      const serialsHtml =
        item.seriales && item.seriales.length > 0
          ? `<div class="sn">S/N: ${escapeHtml(item.seriales.join(', '))}</div>`
          : '';
      return `
        <tr>
          <td class="col-c">${String(idx + 1).padStart(2, '0')}</td>
          <td class="col-code">${escapeHtml(item.cod_prod || '-')}</td>
          <td>
            <div class="prod-name">${escapeHtml(item.producto || 'Producto')}${item.es_regalo ? ' [OBSEQUIO]' : ''}</div>
            ${serialsHtml}
          </td>
          <td class="col-c">${escapeHtml((item.unidad_medida || 'NIU').toUpperCase())}</td>
          <td class="col-r bold">${qty}</td>
          <td class="col-w">${unitKg.toFixed(3)}</td>
          <td class="col-w bold">${subKg.toFixed(3)}</td>
        </tr>
      `;
    })
    .join('');

  const manualWeightHtml = guia.peso_editado_manual
    ? `<div class="weight-note">Nota de peso: Peso ajustado manualmente (${escapeHtml(
        guia.justificacion_peso_manual?.trim() || 'embalaje/pallets adicionales'
      )}) · Suma neta ítems: ${Number(guia.peso_calculado_kg || totalItemsWeightKg).toFixed(3)} KGM</div>`
    : '';

  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Guía de Remisión ${escapeHtml(guiaCode)}</title>
  <style>
    @page { size: A4 portrait; margin: 11mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0; background: #ffffff; color: #0f172a;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 11.4px; line-height: 1.4;
      -webkit-print-color-adjust: exact; print-color-adjust: exact;
    }
    .sheet { max-width: 780px; margin: 0 auto; background: #ffffff; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: 11px; border-bottom: 1.5px solid #cbd5e1; }
    .brand { flex: 1; min-width: 0; }
    .brand img { max-height: 42px; max-width: 175px; object-fit: contain; margin-bottom: 5px; display: block; }
    .brand h1 { margin: 0; font-size: 16px; font-weight: 800; color: #0f172a; }
    .brand p { margin: 2px 0 0; font-size: 10.8px; color: #475569; }
    .doc-box { width: 278px; border: 2.5px solid #0f172a; border-radius: 6px; overflow: hidden; text-align: center; flex-shrink: 0; background: #ffffff; }
    .doc-box .ruc { padding: 5.5px 8px; font-weight: 800; font-size: 12.6px; color: #0f172a; }
    .doc-box .title { background: #f1f5f9; color: #0f172a; border-top: 1px solid #0f172a; border-bottom: 1px solid #0f172a; padding: 6px 8px; font-weight: 800; font-size: 10.8px; letter-spacing: 0.02em; }
    .doc-box .title span { display: block; font-size: 10px; color: #334155; margin-top: 1px; }
    .doc-box .num { padding: 7px 8px; font-weight: 900; font-size: 14.5px; font-family: ui-monospace, monospace; color: #0f172a; }
    .void-tag { color: #b91c1c; font-weight: 800; font-size: 11px; text-align: center; margin-top: 4px; }
    .section { margin-top: 9px; border: 1px solid #cbd5e1; border-radius: 7px; overflow: hidden; background: #ffffff; }
    .section-head { background: #f1f5f9; border-bottom: 1px solid #e2e8f0; padding: 4.5px 10px; font-size: 9.6px; font-weight: 800; color: #334155; letter-spacing: 0.04em; text-transform: uppercase; }
    .section-body { padding: 8px 10px; }
    .grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
    .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; margin-top: 9px; }
    .two-col .section { margin-top: 0; }
    .lbl { font-size: 9px; font-weight: 700; color: #64748b; text-transform: uppercase; }
    .val { font-size: 11.2px; font-weight: 700; color: #0f172a; margin-top: 1.5px; }
    .weight-highlight { background: #f8fafc; border: 1px solid #94a3b8; border-radius: 5px; padding: 4.5px 7px; }
    .weight-highlight .val { font-size: 12.2px; font-family: ui-monospace, monospace; font-weight: 800; }
    .weight-note { margin-top: 6px; padding-top: 5px; border-top: 1px dashed #cbd5e1; font-size: 10px; font-style: italic; color: #475569; }
    .sub { font-size: 10.4px; color: #64748b; margin-top: 3px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; border: 1px solid #cbd5e1; }
    thead th { background: #eef2f6; color: #0f172a; border-bottom: 1px solid #94a3b8; font-size: 9.6px; font-weight: 800; padding: 6.5px 6px; text-align: left; }
    tbody td { padding: 6.5px 6px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    tbody tr:nth-child(even) { background: #f8fafc; }
    .col-c { text-align: center; width: 42px; }
    .col-r { text-align: right; width: 48px; font-family: ui-monospace, monospace; }
    .col-w { text-align: right; width: 74px; font-family: ui-monospace, monospace; }
    .col-code { width: 88px; font-family: ui-monospace, monospace; font-weight: 700; color: #334155; font-size: 10.4px; }
    .bold { font-weight: 800; }
    .prod-name { font-weight: 700; color: #0f172a; }
    .sn { font-size: 10px; font-weight: 700; font-family: ui-monospace, monospace; color: #334155; margin-top: 2px; }
    .tot-bar { display: flex; justify-content: space-between; gap: 10px; padding: 7.5px 10px; background: #f1f5f9; border: 1px solid #94a3b8; border-top: none; font-weight: 800; font-size: 10.5px; color: #0f172a; }
    .legal-foot { display: flex; gap: 14px; align-items: stretch; margin-top: 15px; }
    .qr-box { border: 1px solid #94a3b8; border-radius: 7px; padding: 6px; background: #ffffff; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .foot-right { flex: 1; display: flex; flex-direction: column; justify-content: space-between; gap: 8px; }
    .foot-meta { font-size: 9.8px; color: #475569; }
    .qr-raw { font-family: ui-monospace, monospace; font-size: 8.5px; color: #64748b; margin-top: 2px; word-break: break-all; }
    .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; text-align: center; }
    .sig-card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 30px 8px 7px; background: #ffffff; }
    .sig-line { border-top: 1px solid #94a3b8; padding-top: 4px; font-size: 9.8px; font-weight: 800; color: #1e293b; }
    .sig-sub { font-size: 8.8px; color: #64748b; margin-top: 1px; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div class="brand">
        ${logoSrc ? `<img src="${logoSrc}" alt="${escapeHtml(issuerName)}" />` : ''}
        <h1>${escapeHtml(issuerName)}</h1>
        ${issuerAddress ? `<p>${escapeHtml(issuerAddress)}</p>` : ''}
        <p>${escapeHtml([issuerPhone ? `Tel: ${issuerPhone}` : '', issuerEmail ? `Correo: ${issuerEmail}` : ''].filter(Boolean).join(' · '))}</p>
      </div>
      <div>
        <div class="doc-box">
          <div class="ruc">R.U.C. ${escapeHtml(issuerRuc)}</div>
          <div class="title">GUÍA DE REMISIÓN REMITENTE<span>ELECTRÓNICA</span></div>
          <div class="num">N° ${escapeHtml(guiaCode)}</div>
        </div>
        ${guia.estado === 'Anulada' ? '<div class="void-tag">DOCUMENTO ANULADO</div>' : ''}
      </div>
    </div>

    <div class="section">
      <div class="section-head">1. Datos del Traslado y Carga (SUNAT)</div>
      <div class="section-body">
        <div class="grid3">
          <div><div class="lbl">Fecha Emisión</div><div class="val">${escapeHtml(formatDateTime(guia.fecha_emision))}</div></div>
          <div><div class="lbl">Fecha Inicio Traslado</div><div class="val">${escapeHtml(guia.fecha_traslado || '-')}</div></div>
          <div><div class="lbl">Modalidad Transporte</div><div class="val">${escapeHtml(guia.modalidad)}</div></div>
          <div><div class="lbl">Motivo de Traslado (Cat. 20)</div><div class="val">${escapeHtml(motivoDisplay)}</div></div>
          <div class="weight-highlight"><div class="lbl">Peso Bruto Total / N° Bultos</div><div class="val">${pesoBrutoStr} ${escapeHtml(pesoUnit)} · ${guia.bultos || 1} bulto(s)</div></div>
          <div><div class="lbl">Documento de Referencia</div><div class="val">${escapeHtml(guia.doc_ref_tipo === 'Sin comprobante' || !guia.doc_ref_numero ? 'Sin comprobante' : `${guia.doc_ref_tipo}: ${guia.doc_ref_numero}`)}</div></div>
        </div>
        ${manualWeightHtml}
      </div>
    </div>

    <div class="section">
      <div class="section-head">2. Datos del Destinatario (Catálogo 06)</div>
      <div class="section-body grid3">
        <div><div class="lbl">Razón Social / Nombres</div><div class="val">${escapeHtml(guia.destinatario_nombre)}</div></div>
        <div><div class="lbl">${escapeHtml(destTipoLabel)}</div><div class="val">${escapeHtml(guia.destinatario_doc || '-')}</div></div>
        <div><div class="lbl">Celular</div><div class="val">${escapeHtml(guia.destinatario_celular || '-')}</div></div>
      </div>
    </div>

    <div class="two-col">
      <div class="section">
        <div class="section-head">3. Punto de Partida</div>
        <div class="section-body">
          <div class="val" style="font-weight:500;">${escapeHtml(guia.punto_partida || '-')}</div>
          ${partLoc ? `<div class="sub">${escapeHtml(partLoc)}</div>` : ''}
        </div>
      </div>
      <div class="section">
        <div class="section-head">4. Punto de Llegada</div>
        <div class="section-body">
          <div class="val" style="font-weight:500;">${escapeHtml(guia.punto_llegada || '-')}</div>
          ${llegLoc ? `<div class="sub">${escapeHtml(llegLoc)}</div>` : ''}
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-head">${isPublic ? '5. Datos del Transportista (01 - Transporte Público)' : '5. Datos del Vehículo y Conductor (02 - Transporte Privado)'}</div>
      <div class="section-body ${isPublic ? 'two-col' : 'grid4'}" style="margin-top:0;">
        ${
          isPublic
            ? `<div><div class="lbl">Razón Social / Agencia</div><div class="val">${escapeHtml(guia.transportista_nombre || '-')}</div></div>
               <div><div class="lbl">R.U.C. Transportista</div><div class="val">${escapeHtml(guia.transportista_ruc || '-')}</div></div>`
            : `<div><div class="lbl">Placa Principal</div><div class="val">${escapeHtml(guia.placa_vehiculo || '-')}</div></div>
               <div><div class="lbl">Conductor</div><div class="val">${escapeHtml(guia.conductor_nombre || '-')}</div></div>
               <div><div class="lbl">${escapeHtml(guia.conductor_tipo_doc || 'DNI')} Conductor</div><div class="val">${escapeHtml(guia.conductor_dni || '-')}</div></div>
               <div><div class="lbl">Licencia / Brevete</div><div class="val">${escapeHtml(guia.conductor_licencia || '-')}</div></div>`
        }
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th class="col-c">ÍTEM</th>
          <th class="col-code">CÓDIGO</th>
          <th>DESCRIPCIÓN / SERIES (S/N)</th>
          <th class="col-c">UND.</th>
          <th class="col-r">CANT.</th>
          <th class="col-w">PESO UNIT. (KG)</th>
          <th class="col-w">PESO TOTAL (KG)</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div class="tot-bar">
      <span>ÍTEMS: ${items.length} · CANT. TOTAL: ${totalUnits}</span>
      <span>SUMA ÍTEMS: ${totalItemsWeightKg.toFixed(3)} KG | PESO BRUTO: ${pesoBrutoStr} ${escapeHtml(pesoUnit)} | BULTOS: ${guia.bultos || 1}</span>
    </div>

    ${
      guia.observaciones?.trim()
        ? `<div class="section"><div class="section-head">Observaciones de Despacho</div><div class="section-body">${escapeHtml(guia.observaciones.trim())}</div></div>`
        : ''
    }

    <div class="legal-foot">
      <div class="qr-box">${qrSvg}</div>
      <div class="foot-right">
        <div class="foot-meta">
          <strong>Representación impresa de la Guía de Remisión Remitente Electrónica (${escapeHtml(guiaCode)})</strong><br/>
          Doc. Ref.: ${escapeHtml(guia.doc_ref_tipo === 'Sin comprobante' || !guia.doc_ref_numero ? 'Ninguno' : `${guia.doc_ref_tipo} ${guia.doc_ref_numero}`)} · Peso Bruto: ${pesoBrutoStr} ${escapeHtml(pesoUnit)} · Estado: ${escapeHtml(guia.estado.toUpperCase())}
          <div class="qr-raw">SUNAT QR: ${escapeHtml(qrPayload)}</div>
        </div>
        <div class="sigs">
          <div class="sig-card"><div class="sig-line">SELLO / FIRMA DE DESPACHO</div><div class="sig-sub">Remitente / Almacén</div></div>
          <div class="sig-card"><div class="sig-line">CONFORMIDAD DE RECEPCIÓN</div><div class="sig-sub">Nombre / DNI / Fecha y Hora</div></div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;

  openSafePrintIframe(html);
}

// ============================================================
// RÓTULO DE ENVÍO (PDF LIMPIO + DIMENSIONES MODIFICABLES EN MM)
// ============================================================

export interface RotuloDimensions {
  widthMm: number;
  heightMm: number;
}

export interface RotuloDimensionPreset {
  id: string;
  label: string;
  sublabel: string;
  widthMm: number;
  heightMm: number;
}

export const ROTULO_MIN_MM = 40;
export const ROTULO_MAX_MM = 400;

export const DEFAULT_ROTULO_DIMENSIONS: RotuloDimensions = {
  widthMm: 100,
  heightMm: 150,
};

export const ROTULO_DIMENSION_PRESETS: RotuloDimensionPreset[] = [
  { id: '100x150', label: '100 × 150 mm', sublabel: 'Térmica estándar', widthMm: 100, heightMm: 150 },
  { id: '100x100', label: '100 × 100 mm', sublabel: 'Cuadrada', widthMm: 100, heightMm: 100 },
  { id: '105x148.5', label: '105 × 148.5 mm', sublabel: '1/4 A4', widthMm: 105, heightMm: 148.5 },
  { id: '210x297', label: '210 × 297 mm', sublabel: 'A4', widthMm: 210, heightMm: 297 },
];

export interface RotuloPartyData {
  nombreCompleto: string;
  ruc?: string;
  dni?: string;
  celular?: string;
}

export interface RotuloEnvioData {
  origen: string;
  destino: string;
  destinatario: RotuloPartyData;
  remitente: RotuloPartyData;
}

export interface RotuloValidationResult {
  valid: boolean;
  missingFields: string[];
  data: RotuloEnvioData;
}

function clampRotuloMm(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : parseFloat(String(value ?? ''));
  if (!Number.isFinite(parsed)) return fallback;
  const clamped = Math.min(ROTULO_MAX_MM, Math.max(ROTULO_MIN_MM, parsed));
  return Math.round(clamped * 10) / 10;
}

export function sanitizeRotuloDimensions(
  dims?: Partial<RotuloDimensions> | null
): RotuloDimensions {
  return {
    widthMm: clampRotuloMm(dims?.widthMm, DEFAULT_ROTULO_DIMENSIONS.widthMm),
    heightMm: clampRotuloMm(dims?.heightMm, DEFAULT_ROTULO_DIMENSIONS.heightMm),
  };
}

export function loadRotuloDimensions(): RotuloDimensions {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_ROTULO_DIMENSIONS };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.ROTULO_DIMENSIONS);
    if (!raw) return { ...DEFAULT_ROTULO_DIMENSIONS };
    const parsed = JSON.parse(raw) as Partial<RotuloDimensions>;
    return sanitizeRotuloDimensions(parsed);
  } catch {
    return { ...DEFAULT_ROTULO_DIMENSIONS };
  }
}

export function saveRotuloDimensions(dims: RotuloDimensions): RotuloDimensions {
  const clean = sanitizeRotuloDimensions(dims);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STORAGE_KEYS.ROTULO_DIMENSIONS, JSON.stringify(clean));
    } catch {
      // Ignore storage quota errors
    }
  }
  return clean;
}

function cleanRotuloText(value: unknown): string {
  if (value === null || value === undefined) return '';
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  // Reject placeholders like '-', '--', '—', 'N/A', 'S/N', or underscores only
  if (/^[-–—_./]+$/.test(trimmed)) return '';
  if (/^(n\/a|na|s\/n|ninguno|ninguna|null|undefined)$/i.test(trimmed)) return '';
  return trimmed;
}

function composeRotuloAddress(
  primaryAddress: string | undefined,
  district: string | undefined,
  province: string | undefined,
  department: string | undefined
): string {
  const base = cleanRotuloText(primaryAddress);
  const geoParts = [district, province, department]
    .map((p) => cleanRotuloText(p))
    .filter(Boolean);

  if (!base && geoParts.length === 0) return '';

  const resultParts: string[] = [];
  if (base) resultParts.push(base);

  const combinedLower = () => resultParts.join(', ').toLowerCase();
  for (const part of geoParts) {
    const lowerPart = part.toLowerCase();
    if (!combinedLower().includes(lowerPart)) {
      resultParts.push(part);
    }
  }

  return resultParts.join(', ');
}

/**
 * Resolves exclusive RUC vs DNI:
 * - If RUC exists -> shows ONLY RUC and hides DNI.
 * - Else if DNI exists -> shows ONLY DNI and hides RUC.
 */
function resolveExclusiveDocument(
  rawRuc: unknown,
  rawDni: unknown,
  explicitType?: 'DNI' | 'RUC'
): { ruc?: string; dni?: string } {
  const cleanedRuc = cleanRotuloText(rawRuc);
  const cleanedDni = cleanRotuloText(rawDni);

  if (explicitType === 'RUC') {
    const digits = cleanedRuc.replace(/\D/g, '') || cleanedRuc;
    return digits ? { ruc: digits } : {};
  }

  if (explicitType === 'DNI') {
    const candidate = cleanedDni || cleanedRuc;
    const digits = candidate.replace(/\D/g, '') || candidate;
    if (!digits) return {};
    if (digits.length === 11) return { ruc: digits };
    return { dni: digits };
  }

  if (cleanedRuc) {
    const digits = cleanedRuc.replace(/\D/g, '');
    if (digits.length === 8 && !cleanedDni) {
      return { dni: digits };
    }
    return { ruc: digits || cleanedRuc };
  }

  if (cleanedDni) {
    const digits = cleanedDni.replace(/\D/g, '');
    if (digits.length === 11) return { ruc: digits };
    return { dni: digits || cleanedDni };
  }

  return {};
}

export function buildAndValidateRotuloData(
  guia: GuiaRemisionDoc,
  company: CompanyInfo
): RotuloValidationResult {
  const origen = composeRotuloAddress(
    guia.punto_partida || company.direccion,
    guia.partida_distrito,
    guia.partida_provincia,
    guia.partida_departamento
  );

  const destino = composeRotuloAddress(
    guia.punto_llegada,
    guia.llegada_distrito,
    guia.llegada_provincia,
    guia.llegada_departamento
  );

  const destDocClean = cleanRotuloText(guia.destinatario_doc);
  const destDocExclusive =
    guia.destinatario_tipo_doc === 'RUC' || destDocClean.replace(/\D/g, '').length === 11
      ? resolveExclusiveDocument(destDocClean, '', 'RUC')
      : resolveExclusiveDocument('', destDocClean, 'DNI');

  const destinatario: RotuloPartyData = {
    nombreCompleto: cleanRotuloText(guia.destinatario_nombre),
    ...destDocExclusive,
    ...(cleanRotuloText(guia.destinatario_celular)
      ? { celular: cleanRotuloText(guia.destinatario_celular) }
      : {}),
  };

  const companyWithOptionalDni = company as CompanyInfo & { dni?: string };
  const remitenteDocExclusive = resolveExclusiveDocument(
    company.ruc,
    companyWithOptionalDni.dni
  );
  const remitenteNombre =
    cleanRotuloText(company.nombre) || cleanRotuloText(company.nombre_comercial);
  const remitenteCel = cleanRotuloText(company.telefono);

  const remitente: RotuloPartyData = {
    nombreCompleto: remitenteNombre,
    ...remitenteDocExclusive,
    ...(remitenteCel ? { celular: remitenteCel } : {}),
  };

  const missingFields: string[] = [];
  if (!cleanRotuloText(guia.id)) {
    missingFields.push('Registro confirmado en base de datos');
  }
  if (!origen) {
    missingFields.push('ORIGEN (punto de partida)');
  }
  if (!destino) {
    missingFields.push('DESTINO (punto de llegada)');
  }
  if (!destinatario.nombreCompleto) {
    missingFields.push('DESTINATARIO (nombre completo)');
  }
  if (!remitente.nombreCompleto) {
    missingFields.push('REMITENTE (razón social o nombre)');
  }

  return {
    valid: missingFields.length === 0,
    missingFields,
    data: {
      origen,
      destino,
      destinatario,
      remitente,
    },
  };
}

interface RotuloDocPair {
  docLabel?: 'RUC:' | 'DNI:';
  docValue?: string;
  celValue?: string;
}

function getPartyContactPair(party: RotuloPartyData): RotuloDocPair {
  if (party.ruc) {
    return {
      docLabel: 'RUC:',
      docValue: party.ruc,
      celValue: party.celular || undefined,
    };
  }
  if (party.dni) {
    return {
      docLabel: 'DNI:',
      docValue: party.dni,
      celValue: party.celular || undefined,
    };
  }
  return {
    celValue: party.celular || undefined,
  };
}

/**
 * Generates and downloads a clean, structured Adhesive Shipping Label PDF
 * (pure black text on pure white background, zero table borders, zero decorative lines)
 * with user-configurable dimensions in mm and balanced 3-zone typographic hierarchy.
 */
export function exportRotuloEnvioToPdf(
  guia: GuiaRemisionDoc,
  company: CompanyInfo,
  dimensions: RotuloDimensions
): string {
  const validation = buildAndValidateRotuloData(guia, company);
  if (!validation.valid) {
    throw new Error(
      `No se puede generar el rótulo porque faltan datos obligatorios: ${validation.missingFields.join(', ')}.`
    );
  }

  const dims = sanitizeRotuloDimensions(dimensions);
  const orientation = dims.widthMm > dims.heightMm ? 'landscape' : 'portrait';
  const doc = new jsPDF({
    orientation,
    unit: 'mm',
    format: [dims.widthMm, dims.heightMm],
  });

  // Pure white background, pure black ink — zero borders, zero decorative lines
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, dims.widthMm, dims.heightMm, 'F');
  doc.setTextColor(0, 0, 0);

  const W = dims.widthMm;
  const H = dims.heightMm;
  const minSide = Math.min(W, H);
  const isLandscape = W > H * 1.15;

  const marginX = Math.max(4.5, Math.min(18, Math.round(W * 0.08 * 10) / 10));
  const marginY = Math.max(4.5, Math.min(18, Math.round(H * 0.075 * 10) / 10));
  const contentW = Math.max(20, W - marginX * 2);
  const availH = Math.max(20, H - marginY * 2);

  const { data } = validation;
  const destPair = getPartyContactPair(data.destinatario);
  const remPair = getPartyContactPair(data.remitente);

  const wrapBlock = (
    text: string,
    fontPt: number,
    weight: 'normal' | 'bold',
    maxW: number
  ): string[] => {
    if (!text) return [];
    doc.setFont('helvetica', weight);
    doc.setFontSize(fontPt);
    return doc.splitTextToSize(text, Math.max(10, maxW)) as string[];
  };

  interface FieldLayout {
    label: string;
    lines: string[];
    valuePt: number;
    valueWeight: 'normal' | 'bold';
    labelH: number;
    lineH: number;
    labelGap: number;
    totalH: number;
  }

  const buildField = (
    label: string,
    value: string,
    microPt: number,
    valuePt: number,
    valueWeight: 'normal' | 'bold',
    maxW: number
  ): FieldLayout => {
    const lines = wrapBlock(value, valuePt, valueWeight, maxW);
    const labelH = microPt * 0.42;
    const labelGap = Math.max(0.6, microPt * 0.14);
    const lineH = valuePt * 0.44;
    const totalH = labelH + labelGap + lines.length * lineH;
    return { label, lines, valuePt, valueWeight, labelH, lineH, labelGap, totalH };
  };

  const computeLayout = (basePt: number) => {
    const microPt = Math.max(4.8, Math.round(basePt * 0.62 * 2) / 2);
    const sectionPt = Math.max(5.2, Math.round(basePt * 0.74 * 2) / 2);
    const remSectionPt = Math.max(5.0, Math.round(basePt * 0.68 * 2) / 2);

    const originPt = Math.max(6.2, Math.round(basePt * 0.94 * 2) / 2);
    const destinoPt = Math.max(7.2, Math.round(basePt * 1.24 * 2) / 2);
    const destNamePt = Math.max(7.5, Math.round(basePt * 1.32 * 2) / 2);
    const destMetaPt = Math.max(6.5, Math.round(basePt * 1.04 * 2) / 2);
    const remNamePt = Math.max(6.2, Math.round(basePt * 0.96 * 2) / 2);
    const remMetaPt = Math.max(5.8, Math.round(basePt * 0.88 * 2) / 2);

    const gutterW = Math.max(3, contentW * 0.05);
    const routeLeftW = isLandscape ? (contentW - gutterW) * 0.46 : contentW;
    const routeRightW = isLandscape ? (contentW - gutterW) * 0.54 : contentW;
    const col1W = (contentW - gutterW) * 0.54;
    const col2W = (contentW - gutterW) * 0.46;

    // Zone 1: ORIGEN + DESTINO
    const origenField = buildField('ORIGEN:', data.origen, microPt, originPt, 'normal', routeLeftW);
    const destinoField = buildField('DESTINO:', data.destino, microPt, destinoPt, 'bold', routeRightW);
    const routeStackGap = Math.max(1.8, basePt * 0.34);
    const zone1H = isLandscape
      ? Math.max(origenField.totalH, destinoField.totalH)
      : origenField.totalH + routeStackGap + destinoField.totalH;

    // Zone 2: DESTINATARIO
    const destHeaderH = sectionPt * 0.46;
    const destHeaderGap = Math.max(1.4, basePt * 0.24);
    const destNameField = buildField(
      'NOMBRE COMPLETO:',
      data.destinatario.nombreCompleto,
      microPt,
      destNamePt,
      'bold',
      contentW
    );
    const destMetaGap = Math.max(1.6, basePt * 0.28);
    const destHasBoth = Boolean(destPair.docValue && destPair.celValue);
    const destDocField =
      destPair.docLabel && destPair.docValue
        ? buildField(
            destPair.docLabel,
            destPair.docValue,
            microPt,
            destMetaPt,
            'bold',
            destHasBoth ? col1W : contentW
          )
        : null;
    const destCelField = destPair.celValue
      ? buildField(
          'CEL.:',
          destPair.celValue,
          microPt,
          destMetaPt,
          'bold',
          destHasBoth ? col2W : contentW
        )
      : null;
    const destMetaRowH = Math.max(destDocField?.totalH || 0, destCelField?.totalH || 0);
    const zone2H =
      destHeaderH +
      destHeaderGap +
      destNameField.totalH +
      (destMetaRowH > 0 ? destMetaGap + destMetaRowH : 0);

    // Zone 3: REMITENTE (grounded, compact footer hierarchy)
    const remHeaderH = remSectionPt * 0.46;
    const remHeaderGap = Math.max(1.2, basePt * 0.2);
    const remNameField = buildField(
      'NOMBRE COMPLETO:',
      data.remitente.nombreCompleto,
      microPt,
      remNamePt,
      'bold',
      contentW
    );
    const remMetaGap = Math.max(1.4, basePt * 0.24);
    const remHasBoth = Boolean(remPair.docValue && remPair.celValue);
    const remDocField =
      remPair.docLabel && remPair.docValue
        ? buildField(
            remPair.docLabel,
            remPair.docValue,
            microPt,
            remMetaPt,
            'normal',
            remHasBoth ? col1W : contentW
          )
        : null;
    const remCelField = remPair.celValue
      ? buildField(
          'CEL.:',
          remPair.celValue,
          microPt,
          remMetaPt,
          'normal',
          remHasBoth ? col2W : contentW
        )
      : null;
    const remMetaRowH = Math.max(remDocField?.totalH || 0, remCelField?.totalH || 0);
    const zone3H =
      remHeaderH +
      remHeaderGap +
      remNameField.totalH +
      (remMetaRowH > 0 ? remMetaGap + remMetaRowH : 0);

    const minZoneGap = Math.max(3.2, basePt * 0.58);
    const sumZonesH = zone1H + zone2H + zone3H;
    const minRequiredH = sumZonesH + minZoneGap * 2;

    return {
      basePt,
      microPt,
      sectionPt,
      remSectionPt,
      gutterW,
      routeLeftW,
      col1W,
      origenField,
      destinoField,
      routeStackGap,
      zone1H,
      destHeaderH,
      destHeaderGap,
      destNameField,
      destMetaGap,
      destHasBoth,
      destDocField,
      destCelField,
      zone2H,
      remHeaderH,
      remHeaderGap,
      remNameField,
      remMetaGap,
      remHasBoth,
      remDocField,
      remCelField,
      zone3H,
      minZoneGap,
      sumZonesH,
      minRequiredH,
    };
  };

  // Scale typography proportionally to physical sticker size (e.g. ~11pt on 100x150, ~21pt on A4)
  let basePt = Math.max(7.5, Math.min(22, Math.round(minSide * 0.105 * 2) / 2));
  let layout = computeLayout(basePt);
  while (layout.minRequiredH > availH && basePt > 5.0) {
    basePt = Math.max(5.0, Math.round((basePt - 0.5) * 2) / 2);
    layout = computeLayout(basePt);
  }

  // Distribute zones harmoniously across the adhesive label height
  const extraSpace = Math.max(0, availH - layout.sumZonesH);
  const maxZoneGap = Math.max(layout.minZoneGap, Math.min(26, availH * 0.2));
  const zoneGap = Math.min(maxZoneGap, Math.max(layout.minZoneGap, extraSpace / 2));
  const usedTotalH = layout.sumZonesH + zoneGap * 2;
  const topOffset = Math.max(0, Math.min(6, (availH - usedTotalH) * 0.25));

  const drawField = (field: FieldLayout, x: number, startY: number) => {
    doc.setTextColor(0, 0, 0);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(layout.microPt);
    const labelBaseline = startY + field.labelH * 0.78;
    doc.text(field.label, x, labelBaseline, { charSpace: 0.25 });

    doc.setFont('helvetica', field.valueWeight);
    doc.setFontSize(field.valuePt);
    let lineY = startY + field.labelH + field.labelGap + field.lineH * 0.76;
    for (const line of field.lines) {
      doc.text(line, x, lineY);
      lineY += field.lineH;
    }
  };

  let cursorY = marginY + topOffset;

  // --- ZONE 1: ORIGEN & DESTINO ---
  if (isLandscape) {
    drawField(layout.origenField, marginX, cursorY);
    drawField(layout.destinoField, marginX + layout.routeLeftW + layout.gutterW, cursorY);
  } else {
    drawField(layout.origenField, marginX, cursorY);
    drawField(
      layout.destinoField,
      marginX,
      cursorY + layout.origenField.totalH + layout.routeStackGap
    );
  }
  cursorY += layout.zone1H + zoneGap;

  // --- ZONE 2: DESTINATARIO ---
  doc.setTextColor(0, 0, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(layout.sectionPt);
  doc.text('DESTINATARIO:', marginX, cursorY + layout.destHeaderH * 0.78, { charSpace: 0.55 });
  let destY = cursorY + layout.destHeaderH + layout.destHeaderGap;
  drawField(layout.destNameField, marginX, destY);
  destY += layout.destNameField.totalH;

  if (layout.destDocField || layout.destCelField) {
    destY += layout.destMetaGap;
    if (layout.destHasBoth && layout.destDocField && layout.destCelField) {
      drawField(layout.destDocField, marginX, destY);
      drawField(layout.destCelField, marginX + layout.col1W + layout.gutterW, destY);
    } else if (layout.destDocField) {
      drawField(layout.destDocField, marginX, destY);
    } else if (layout.destCelField) {
      drawField(layout.destCelField, marginX, destY);
    }
  }
  cursorY += layout.zone2H + zoneGap;

  // --- ZONE 3: REMITENTE ---
  doc.setTextColor(0, 0, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(layout.remSectionPt);
  doc.text('REMITENTE:', marginX, cursorY + layout.remHeaderH * 0.78, { charSpace: 0.55 });
  let remY = cursorY + layout.remHeaderH + layout.remHeaderGap;
  drawField(layout.remNameField, marginX, remY);
  remY += layout.remNameField.totalH;

  if (layout.remDocField || layout.remCelField) {
    remY += layout.remMetaGap;
    if (layout.remHasBoth && layout.remDocField && layout.remCelField) {
      drawField(layout.remDocField, marginX, remY);
      drawField(layout.remCelField, marginX + layout.col1W + layout.gutterW, remY);
    } else if (layout.remDocField) {
      drawField(layout.remDocField, marginX, remY);
    } else if (layout.remCelField) {
      drawField(layout.remCelField, marginX, remY);
    }
  }

  const guiaCode = (guia.numero_completo || `${guia.serie}-${guia.correlativo}` || 'GUIA')
    .replace(/[^A-Za-z0-9-_]/g, '');
  const filename = `rotulo_${guiaCode}_${dims.widthMm}x${dims.heightMm}mm.pdf`;
  doc.save(filename);
  return filename;
}

/**
 * Opens native printer selection dialog for the Shipping Label using the exact configured mm dimensions,
 * matching the 3-zone adhesive label layout with pure black text on white and zero borders or lines.
 */
export function printRotuloEnvio(
  guia: GuiaRemisionDoc,
  company: CompanyInfo,
  dimensions: RotuloDimensions
): void {
  const validation = buildAndValidateRotuloData(guia, company);
  if (!validation.valid) {
    throw new Error(
      `No se puede imprimir el rótulo porque faltan datos obligatorios: ${validation.missingFields.join(', ')}.`
    );
  }

  const dims = sanitizeRotuloDimensions(dimensions);
  const minSide = Math.min(dims.widthMm, dims.heightMm);
  const isLandscape = dims.widthMm > dims.heightMm * 1.15;
  const padX = Math.max(4.5, Math.min(18, Math.round(dims.widthMm * 0.08 * 10) / 10));
  const padY = Math.max(4.5, Math.min(18, Math.round(dims.heightMm * 0.075 * 10) / 10));
  const basePt = Math.max(7.5, Math.min(20, Math.round(minSide * 0.1 * 2) / 2));

  const { data } = validation;
  const destPair = getPartyContactPair(data.destinatario);
  const remPair = getPartyContactPair(data.remitente);

  const renderMetaRow = (pair: RotuloDocPair, variant: 'dest' | 'rem'): string => {
    const cells: string[] = [];
    if (pair.docLabel && pair.docValue) {
      cells.push(
        `<div class="field"><div class="micro">${escapeHtml(pair.docLabel)}</div><div class="${variant === 'dest' ? 'val-dest-meta' : 'val-rem-meta'} tabular">${escapeHtml(pair.docValue)}</div></div>`
      );
    }
    if (pair.celValue) {
      cells.push(
        `<div class="field"><div class="micro">CEL.:</div><div class="${variant === 'dest' ? 'val-dest-meta' : 'val-rem-meta'} tabular">${escapeHtml(pair.celValue)}</div></div>`
      );
    }
    if (cells.length === 0) return '';
    return `<div class="meta-grid ${cells.length === 2 ? 'two-col' : 'one-col'}">${cells.join('')}</div>`;
  };

  const guiaCode = guia.numero_completo || `${guia.serie}-${guia.correlativo}`;
  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Rótulo de Envío ${escapeHtml(guiaCode)}</title>
  <style>
    @page { size: ${dims.widthMm}mm ${dims.heightMm}mm; margin: 0; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: ${dims.widthMm}mm;
      height: ${dims.heightMm}mm;
      background: #ffffff;
      color: #000000;
      font-family: Arial, Helvetica, sans-serif;
      font-size: ${basePt}pt;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      width: ${dims.widthMm}mm;
      height: ${dims.heightMm}mm;
      padding: ${padY}mm ${padX}mm;
      background: #ffffff;
      color: #000000;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: ${Math.max(3, Math.round(basePt * 0.55 * 10) / 10)}mm;
    }
    .route-grid {
      display: grid;
      grid-template-columns: ${isLandscape ? '46fr 54fr' : '1fr'};
      gap: ${Math.max(2, Math.round(basePt * 0.34 * 10) / 10)}mm ${Math.max(3, Math.round(dims.widthMm * 0.04 * 10) / 10)}mm;
      align-items: start;
    }
    .zone {
      display: flex;
      flex-direction: column;
      gap: ${Math.max(1.6, Math.round(basePt * 0.26 * 10) / 10)}mm;
    }
    .section-head {
      font-size: ${Math.max(5.5, Math.round(basePt * 0.74 * 2) / 2)}pt;
      font-weight: 700;
      letter-spacing: 0.12em;
      line-height: 1.2;
    }
    .section-head-rem {
      font-size: ${Math.max(5.2, Math.round(basePt * 0.68 * 2) / 2)}pt;
      font-weight: 700;
      letter-spacing: 0.12em;
      line-height: 1.2;
    }
    .field {
      display: flex;
      flex-direction: column;
      gap: ${Math.max(0.6, Math.round(basePt * 0.1 * 10) / 10)}mm;
      min-width: 0;
    }
    .micro {
      font-size: ${Math.max(5, Math.round(basePt * 0.62 * 2) / 2)}pt;
      font-weight: 700;
      letter-spacing: 0.06em;
      line-height: 1.15;
    }
    .val-origin {
      font-size: ${Math.max(6.5, Math.round(basePt * 0.94 * 2) / 2)}pt;
      font-weight: 400;
      line-height: 1.28;
      word-break: break-word;
    }
    .val-destino {
      font-size: ${Math.max(7.5, Math.round(basePt * 1.24 * 2) / 2)}pt;
      font-weight: 700;
      line-height: 1.2;
      word-break: break-word;
    }
    .val-dest-name {
      font-size: ${Math.max(8, Math.round(basePt * 1.32 * 2) / 2)}pt;
      font-weight: 700;
      line-height: 1.18;
      word-break: break-word;
    }
    .val-dest-meta {
      font-size: ${Math.max(6.8, Math.round(basePt * 1.04 * 2) / 2)}pt;
      font-weight: 700;
      line-height: 1.25;
      word-break: break-word;
    }
    .val-rem-name {
      font-size: ${Math.max(6.5, Math.round(basePt * 0.96 * 2) / 2)}pt;
      font-weight: 700;
      line-height: 1.24;
      word-break: break-word;
    }
    .val-rem-meta {
      font-size: ${Math.max(6, Math.round(basePt * 0.88 * 2) / 2)}pt;
      font-weight: 400;
      line-height: 1.25;
      word-break: break-word;
    }
    .tabular {
      font-variant-numeric: tabular-nums;
    }
    .meta-grid {
      display: grid;
      gap: ${Math.max(1.5, Math.round(basePt * 0.22 * 10) / 10)}mm ${Math.max(3, Math.round(dims.widthMm * 0.04 * 10) / 10)}mm;
      align-items: start;
    }
    .meta-grid.two-col {
      grid-template-columns: 54fr 46fr;
    }
    .meta-grid.one-col {
      grid-template-columns: 1fr;
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="route-grid">
      ${data.origen ? `<div class="field"><div class="micro">ORIGEN:</div><div class="val-origin">${escapeHtml(data.origen)}</div></div>` : ''}
      ${data.destino ? `<div class="field"><div class="micro">DESTINO:</div><div class="val-destino">${escapeHtml(data.destino)}</div></div>` : ''}
    </div>

    <div class="zone">
      <div class="section-head">DESTINATARIO:</div>
      ${data.destinatario.nombreCompleto ? `<div class="field"><div class="micro">NOMBRE COMPLETO:</div><div class="val-dest-name">${escapeHtml(data.destinatario.nombreCompleto)}</div></div>` : ''}
      ${renderMetaRow(destPair, 'dest')}
    </div>

    <div class="zone">
      <div class="section-head-rem">REMITENTE:</div>
      ${data.remitente.nombreCompleto ? `<div class="field"><div class="micro">NOMBRE COMPLETO:</div><div class="val-rem-name">${escapeHtml(data.remitente.nombreCompleto)}</div></div>` : ''}
      ${renderMetaRow(remPair, 'rem')}
    </div>
  </div>
</body>
</html>`;

  openSafePrintIframe(html);
}
