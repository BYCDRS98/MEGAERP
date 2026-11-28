import { jsPDF } from 'jspdf';
import type {
  CompanyInfo,
  CorporateLogos,
  CotizacionDoc,
  ExpressQuotePayload,
  VentaDoc,
} from '../types';
import { formatDateTime, formatPEN, formatUSD } from './utils';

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
  fallbackTc: number
): void {
  const tc = venta.tipo_cambio || fallbackTc || 3.75;
  const shortCode = `V-${venta.id.slice(0, 8).toUpperCase()}`;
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
            <div class="prod-name">${escapeHtml(item.producto || 'Producto')}</div>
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
  <title>Comprobante ${escapeHtml(shortCode)}</title>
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
        ${logoSrc ? `<img src="${logoSrc}" alt="${escapeHtml(company.nombre)}" />` : ''}
        <h1>${escapeHtml((company.nombre || 'MEGA ERP').toUpperCase())}</h1>
        <p>${escapeHtml(company.direccion || '')}</p>
        ${company.telefono ? `<p>Teléfono / WhatsApp: ${escapeHtml(company.telefono)}</p>` : ''}
      </div>
      <div class="doc-box">
        <div class="doc-box-ruc">R.U.C. ${escapeHtml(company.ruc)}</div>
        <div class="doc-box-title">COMPROBANTE DE VENTA</div>
        <div class="doc-box-num">${escapeHtml(shortCode)}</div>
        <div class="doc-box-date">${escapeHtml(formatDateTime(venta.fecha))}</div>
        ${isAnulada ? '<div class="badge-void">DOCUMENTO ANULADO</div>' : ''}
      </div>
    </div>

    <div class="meta-grid">
      <div class="meta-block">
        <h2>Datos del Cliente</h2>
        <div class="meta-line"><strong>${escapeHtml((venta.cliente_nombre || 'CLIENTE VARIOS').toUpperCase())}</strong></div>
        <div class="meta-line"><span class="lbl">${escapeHtml(docLabel)}:</span> <strong>${escapeHtml(venta.cliente_dni || '00000000')}</strong></div>
        <div class="meta-line"><span class="lbl">Dirección:</span> ${escapeHtml(venta.cliente_direccion || 'No especificada')}</div>
      </div>
      <div class="meta-block">
        <h2>Detalle de Operación</h2>
        <div class="meta-line"><span class="lbl">Forma de Pago:</span> <strong>${escapeHtml(venta.metodo_pago || 'Efectivo')}</strong></div>
        ${
          venta.codigo_transaccion
            ? `<div class="meta-line"><span class="lbl">N° Operación:</span> <strong>${escapeHtml(venta.codigo_transaccion)}</strong></div>`
            : ''
        }
        <div class="meta-line"><span class="lbl">Moneda / TC:</span> Soles (PEN) · S/ ${tc.toFixed(3)}</div>
        ${
          venta.cotizacion_origen_num
            ? `<div class="meta-line"><span class="lbl">Ref. Cotización:</span> <strong>${escapeHtml(venta.cotizacion_origen_num)}</strong></div>`
            : ''
        }
      </div>
    </div>

    ${
      venta.comentarios
        ? `<div class="notes-box"><strong>Observaciones / Glosa:</strong> ${escapeHtml(venta.comentarios)}</div>`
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
        <div class="tot-grand">
          <span class="lbl">TOTAL A PAGAR</span>
          <span class="val">${escapeHtml(formatPEN(total))}</span>
        </div>
        <div class="tot-usd">
          <span>Ref. Dólares (TC ${tc.toFixed(3)})</span>
          <strong>${escapeHtml(formatUSD(total, tc))}</strong>
        </div>
      </div>
    </div>

    <div class="footer">
      <span>${escapeHtml(company.nombre)} · RUC ${escapeHtml(company.ruc)}</span>
      <span>Gracias por su preferencia</span>
    </div>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const docRef = iframe.contentDocument || win?.document;
  if (!win || !docRef) {
    document.body.removeChild(iframe);
    window.print();
    return;
  }

  docRef.open();
  docRef.write(html);
  docRef.close();

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 300);
  };

  win.onafterprint = cleanup;

  const triggerPrint = () => {
    try {
      win.focus();
      win.print();
    } finally {
      setTimeout(cleanup, 60000);
    }
  };

  const imgs = Array.from(docRef.images || []);
  if (imgs.length === 0) {
    setTimeout(triggerPrint, 120);
  } else {
    let remaining = imgs.length;
    let triggered = false;
    const done = () => {
      remaining -= 1;
      if (remaining <= 0 && !triggered) {
        triggered = true;
        setTimeout(triggerPrint, 80);
      }
    };
    imgs.forEach((img) => {
      if (img.complete) {
        done();
      } else {
        img.onload = done;
        img.onerror = done;
      }
    });
    setTimeout(() => {
      if (!triggered) {
        triggered = true;
        triggerPrint();
      }
    }, 900);
  }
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
  fallbackTc: number
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const tc = venta.tipo_cambio || fallbackTc || 3.75;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentW = pageW - margin * 2;
  const shortCode = `V-${venta.id.slice(0, 8).toUpperCase()}`;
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
    const initials = (company.nombre || 'ME')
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
  doc.text((company.nombre || 'MEGA ERP').toUpperCase(), companyNameX, companyTextY, {
    maxWidth: contentW * 0.55,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(63, 63, 70);
  const infoStartY = companyTextY + 5.5;
  const addrLines = doc.splitTextToSize(company.direccion || '', contentW * 0.55);
  doc.text(addrLines.slice(0, 2), companyNameX, infoStartY);
  if (company.telefono) {
    doc.text(
      `Tel / WhatsApp: ${company.telefono}`,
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
  doc.text(`R.U.C. ${company.ruc}`, docBoxX + docBoxW / 2, docBoxY + 6.2, { align: 'center' });

  // Neutral Light Gray Title Strip
  doc.setFillColor(244, 244, 245);
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.25);
  doc.rect(docBoxX + 0.4, docBoxY + 8.5, docBoxW - 0.8, 7.2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(24, 24, 27);
  doc.text('COMPROBANTE DE VENTA', docBoxX + docBoxW / 2, docBoxY + 13.4, { align: 'center' });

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

  // --- CLIENT & OPERATION 2-COLUMN BOX (CLASSIC NEUTRAL) ---
  const clientCardH = 33;
  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, margin, y, contentW, clientCardH, 3, 'FD');

  const splitX = margin + contentW * 0.57;
  doc.setDrawColor(212, 212, 216);
  doc.line(splitX, y + 4, splitX, y + clientCardH - 4);

  // Left: Client
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text('DATOS DEL CLIENTE', margin + 5, y + 6.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.4);
  doc.setTextColor(9, 9, 11);
  const clientNameText = doc.splitTextToSize(
    (venta.cliente_nombre || 'CLIENTE VARIOS').toUpperCase(),
    contentW * 0.52
  );
  doc.text(clientNameText[0] || 'CLIENTE VARIOS', margin + 5, y + 13.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(39, 39, 42);
  const docLabel = venta.cliente_tipo_doc || (venta.cliente_dni?.length === 11 ? 'RUC' : 'DNI');
  doc.text(`${docLabel}: ${venta.cliente_dni || '00000000'}`, margin + 5, y + 19.5);

  const clientAddrLines = doc.splitTextToSize(
    `Dirección: ${venta.cliente_direccion || 'No especificada'}`,
    contentW * 0.52
  );
  doc.text(clientAddrLines.slice(0, 2), margin + 5, y + 25);

  // Right: Operation
  const rightColX = splitX + 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(82, 82, 91);
  doc.text('DETALLE DE OPERACIÓN', rightColX, y + 6.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.4);
  doc.setTextColor(9, 9, 11);
  doc.text(`Forma de Pago: ${venta.metodo_pago || 'Efectivo'}`, rightColX, y + 13.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(39, 39, 42);
  if (venta.codigo_transaccion) {
    doc.text(`N° Operación: ${venta.codigo_transaccion}`, rightColX, y + 19.2);
    doc.text(
      `TC Ref: S/ ${tc.toFixed(3)}${
        venta.cotizacion_origen_num ? `  ·  Cot: ${venta.cotizacion_origen_num}` : ''
      }`,
      rightColX,
      y + 25
    );
  } else {
    doc.text(`Moneda: Soles (PEN)  ·  TC: S/ ${tc.toFixed(3)}`, rightColX, y + 19.2);
    doc.text(
      venta.cotizacion_origen_num
        ? `Ref. Cotización: ${venta.cotizacion_origen_num}`
        : `Total unidades: ${(venta.items || []).reduce((a, b) => a + (Number(b.cantidad) || 0), 0)} u.`,
      rightColX,
      y + 25
    );
  }

  y += clientCardH + 4;

  // Optional Remarks / Glosa Banner (Clean neutral slate)
  if (venta.comentarios) {
    const commentLines = doc.splitTextToSize(
      `Observaciones / Glosa: ${venta.comentarios}`,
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
    const titleLines = doc.splitTextToSize(item.producto || 'Producto', descMaxW);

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

  const totalsW = 80;
  const totalsX = pageW - margin - totalsW;
  const bottomBlockH = 46;

  // Left: Warranty & Signature Box
  const leftBoxW = contentW - totalsW - 6;
  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(212, 212, 216);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, margin, y, leftBoxW, bottomBlockH, 3, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.6);
  doc.setTextColor(24, 24, 27);
  doc.text('CONDICIONES DE GARANTÍA Y CONFORMIDAD', margin + 5, y + 7.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(63, 63, 70);
  const warrantyCopy = [
    `• Forma de pago: ${venta.metodo_pago || 'Efectivo'}${
      venta.codigo_transaccion ? ` (N° Op: ${venta.codigo_transaccion})` : ''
    }.`,
    '• Conserve este comprobante y los números de serie (S/N) para hacer válida la garantía oficial y soporte técnico.',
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
  doc.line(margin + 5, y + bottomBlockH - 8, margin + 56, y + bottomBlockH - 8);
  doc.setFontSize(7.2);
  doc.setTextColor(82, 82, 91);
  doc.text('Conformidad / Recepción del Cliente', margin + 5, y + bottomBlockH - 4);

  // Right: Classic Crisp Totals Box (White + Neutral Light Gray Band, Black Ink)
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
  doc.text('IGV (18%)', totalsX + 5, y + 14.8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(24, 24, 27);
  doc.text(formatPEN(igv), totalsX + totalsW - 5, y + 14.8, { align: 'right' });

  // Clean Neutral Highlight Band for TOTAL A PAGAR
  doc.setFillColor(244, 244, 245);
  doc.setDrawColor(39, 39, 42);
  doc.setLineWidth(0.35);
  drawRoundedRect(doc, totalsX + 3.5, y + 19.2, totalsW - 7, 15, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(24, 24, 27);
  doc.text('TOTAL A PAGAR', totalsX + 7, y + 27.6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(9, 9, 11);
  doc.text(formatPEN(total), totalsX + totalsW - 7, y + 28.4, { align: 'right' });

  // USD Reference line (classic neutral charcoal, zero green)
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(82, 82, 91);
  doc.text(`Ref. USD (TC ${tc.toFixed(3)})`, totalsX + 5, y + 40.8);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.setTextColor(24, 24, 27);
  doc.text(formatUSD(total, tc), totalsX + totalsW - 5, y + 40.8, { align: 'right' });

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
      `${company.nombre} · RUC ${company.ruc} · Gracias por su preferencia`,
      margin,
      pageH - 10.5
    );
    doc.text(`Página ${p} de ${totalPages}`, pageW - margin, pageH - 10.5, {
      align: 'right',
    });
  }

  doc.save(`Comprobante_${shortCode}.pdf`);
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
  doc.text(`DNI/RUC: ${cot.cliente_doc}   ·   TC: S/ ${tc.toFixed(3)}`, margin + 5, y + 14.5);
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
    doc.text(it.producto, margin + 18, y + 3.5, { maxWidth: contentW - 72 });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(100, 116, 139);
    doc.text(it.cod_prod, margin + 18, y + 7.2);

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
  // Outer case body
  ctx.fillStyle = '#1b202b';
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  fillRoundedCanvasRect(ctx, x, y, w, h, 18);
  ctx.fill();
  ctx.stroke();

  // Tempered glass panel
  ctx.fillStyle = '#0f131a';
  fillRoundedCanvasRect(ctx, x + 16, y + 18, w - 32, h - 46, 10);
  ctx.fill();

  // 3 RGB / Emerald front fans
  const fanCx = x + w - 42;
  for (let i = 0; i < 3; i++) {
    const fanCy = y + 48 + i * 44;
    ctx.beginPath();
    ctx.arc(fanCx, fanCy, 16, 0, Math.PI * 2);
    ctx.strokeStyle = i === 1 ? '#f59e0b' : '#10b981';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(fanCx, fanCy, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#334155';
    ctx.fill();
  }

  // GPU & CPU Cooler block
  ctx.fillStyle = '#1e293b';
  fillRoundedCanvasRect(ctx, x + 28, y + 42, 46, 36, 8);
  ctx.fill();
  ctx.strokeStyle = '#10b981';
  ctx.lineWidth = 2;
  ctx.stroke();

  // GPU bar
  ctx.fillStyle = '#273244';
  fillRoundedCanvasRect(ctx, x + 26, y + 96, 74, 20, 6);
  ctx.fill();
  ctx.fillStyle = '#10b981';
  fillRoundedCanvasRect(ctx, x + 32, y + 104, 48, 4, 2);
  ctx.fill();

  // PSU shroud
  ctx.fillStyle = '#151922';
  fillRoundedCanvasRect(ctx, x + 16, y + h - 46, w - 32, 22, 6);
  ctx.fill();

  ctx.fillStyle = '#94a3b8';
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('CASE GAMING', x + w / 2, y + h - 31);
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
 * Renders the Cotizador Express visual card to a high-DPI PNG data URL and downloads it.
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

  const width = 920;
  const sectionCount = (hw.length ? 1 : 0) + (per.length ? 1 : 0) + (reg.length ? 1 : 0);
  const dynamicHeight = Math.max(
    560,
    255 + payload.lines.length * 32 + sectionCount * 42 + (payload.nota ? 42 : 0)
  );

  const canvas = document.createElement('canvas');
  const dpr = 2;
  canvas.width = width * dpr;
  canvas.height = dynamicHeight * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.scale(dpr, dpr);

  // Outer Dark Canvas Background
  ctx.fillStyle = '#11141a';
  ctx.fillRect(0, 0, width, dynamicHeight);

  // Subtle decorative glow orbs
  const g1 = ctx.createRadialGradient(width - 120, 90, 10, width - 120, 90, 260);
  g1.addColorStop(0, 'rgba(16, 185, 129, 0.22)');
  g1.addColorStop(1, 'rgba(17, 20, 26, 0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, width, dynamicHeight);

  const g2 = ctx.createRadialGradient(120, dynamicHeight - 80, 10, 120, dynamicHeight - 80, 240);
  g2.addColorStop(0, 'rgba(245, 158, 11, 0.14)');
  g2.addColorStop(1, 'rgba(17, 20, 26, 0)');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, width, dynamicHeight);

  // Header
  let headerTextX = 42;
  if (logos.horizontalDark) {
    const logoImg = await loadImageAsync(logos.horizontalDark);
    if (logoImg) {
      const h = 38;
      const w = Math.min(180, (logoImg.width / logoImg.height) * h);
      ctx.drawImage(logoImg, 42, 34, w, h);
      headerTextX = 42 + w + 18;
    }
  } else {
    ctx.fillStyle = '#10b981';
    fillRoundedCanvasRect(ctx, 42, 34, 42, 42, 12);
    ctx.fill();
    ctx.fillStyle = '#11141a';
    ctx.font = 'bold 17px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MC', 63, 61);
    ctx.textAlign = 'left';
    headerTextX = 98;
  }

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText(company.nombre.toUpperCase(), headerTextX, 52);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '13px sans-serif';
  ctx.fillText(`RUC ${company.ruc}  ·  ${company.telefono || company.direccion}`, headerTextX, 72);

  // Equipment Type Pill Top Right
  ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.5)';
  ctx.lineWidth = 1.5;
  fillRoundedCanvasRect(ctx, width - 228, 36, 186, 36, 18);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#34d399';
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(payload.tipoEquipo.toUpperCase(), width - 135, 59);
  ctx.textAlign = 'left';

  // Client Banner
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  fillRoundedCanvasRect(ctx, 42, 96, width - 84, 44, 14);
  ctx.fill();
  ctx.fillStyle = '#94a3b8';
  ctx.font = '12px sans-serif';
  ctx.fillText('COTIZACIÓN PREPARADA PARA:', 58, 122);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 15px sans-serif';
  ctx.fillText((payload.clienteNombre || 'CLIENTE ESPECIAL').toUpperCase(), 246, 122);

  // Content area (Left list, Optional Right Case Visual)
  const listMaxWidth = payload.mostrarFotoCase ? width - 290 : width - 84;
  let y = 166;

  const drawSection = (title: string, color: string, items: typeof hw) => {
    if (items.length === 0) return;
    ctx.fillStyle = color;
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(title, 42, y);
    y += 10;

    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(42, y);
    ctx.lineTo(42 + listMaxWidth, y);
    ctx.stroke();
    y += 22;

    for (const item of items) {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      fillRoundedCanvasRect(ctx, 42, y - 16, 34, 22, 6);
      ctx.fill();

      ctx.fillStyle = color;
      ctx.font = 'bold 12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${item.cantidad}x`, 59, y - 1);
      ctx.textAlign = 'left';

      ctx.fillStyle = '#f8fafc';
      ctx.font = '500 13.5px sans-serif';
      const maxChars = payload.mostrarFotoCase ? 56 : 82;
      const desc =
        item.descripcion.length > maxChars
          ? `${item.descripcion.slice(0, maxChars - 1)}…`
          : item.descripcion;
      ctx.fillText(desc, 86, y - 1);
      y += 30;
    }
    y += 10;
  };

  drawSection('HARDWARE PRINCIPAL', '#34d399', hw);
  drawSection('PERIFÉRICOS Y MONITOR', '#fbbf24', per);
  drawSection('REGALOS Y OBSEQUIOS INCLUIDOS', '#38bdf8', reg);

  // Optional Case Preview on Right
  if (payload.mostrarFotoCase) {
    const caseX = width - 224;
    const caseY = 162;
    const caseW = 182;
    const caseH = 228;
    if (payload.customCaseImage) {
      const img = await loadImageAsync(payload.customCaseImage);
      if (img) {
        ctx.save();
        fillRoundedCanvasRect(ctx, caseX, caseY, caseW, caseH, 18);
        ctx.clip();
        ctx.fillStyle = '#181c26';
        ctx.fillRect(caseX, caseY, caseW, caseH);
        const scale = Math.min(caseW / img.width, caseH / img.height);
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

  // Bottom Total Bar
  const footerY = dynamicHeight - 92;
  ctx.fillStyle = '#10b981';
  fillRoundedCanvasRect(ctx, 42, footerY, width - 84, 62, 18);
  ctx.fill();

  ctx.fillStyle = '#064e3b';
  ctx.font = 'bold 12px sans-serif';
  ctx.fillText('INVERSIÓN TOTAL DEL EQUIPO (INC. IGV)', 64, footerY + 24);
  ctx.font = '12px sans-serif';
  ctx.fillText(`TC Referencial: S/ ${tipoCambio.toFixed(3)} · Garantía y Soporte Técnico`, 64, footerY + 44);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#062c22';
  ctx.font = 'bold 28px monospace';
  ctx.fillText(formatPEN(payload.totalPEN), width - 64, footerY + 34);
  ctx.font = 'bold 13px monospace';
  ctx.fillText(`≈ ${formatUSD(payload.totalPEN, tipoCambio)} USD`, width - 64, footerY + 52);

  const link = document.createElement('a');
  link.download = `Cotizacion_Express_${(payload.clienteNombre || 'MegaERP').replace(/\s+/g, '_')}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

/**
 * Generates and downloads a corporate PDF for an Express Quote.
 */
export function exportExpressQuoteToPdf(
  payload: ExpressQuotePayload,
  company: CompanyInfo,
  logos: CorporateLogos,
  tipoCambio: number
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 14;
  const contentW = pageW - margin * 2;

  doc.setFillColor(17, 20, 26);
  drawRoundedRect(doc, margin, 12, contentW, 34, 6, 'F');
  doc.setFillColor(16, 185, 129);
  drawRoundedRect(doc, margin + 6, 16.5, 2.5, 25, 1.2, 'F');

  if (logos.horizontalDark) {
    try {
      doc.addImage(logos.horizontalDark, 'PNG', margin + 13, 15, 34, 10);
    } catch {
      // ignore
    }
  }

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(company.nombre.toUpperCase(), margin + 13, logos.horizontalDark ? 31 : 24);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(180, 190, 205);
  doc.text(`RUC: ${company.ruc}  ·  ${company.telefono || ''}`, margin + 13, logos.horizontalDark ? 37 : 31);

  doc.setFillColor(16, 185, 129);
  drawRoundedRect(doc, pageW - margin - 52, 18, 46, 12, 6, 'F');
  doc.setTextColor(17, 20, 26);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text(payload.tipoEquipo.toUpperCase(), pageW - margin - 29, 25.5, { align: 'center' });

  let y = 52;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  drawRoundedRect(doc, margin, y, contentW, 16, 4, 'FD');
  doc.setTextColor(17, 20, 26);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`Proforma Express para: ${payload.clienteNombre || 'Cliente Especial'}`, margin + 5, y + 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Fecha: ${new Date().toLocaleDateString('es-PE')}   ·   TC: S/ ${tipoCambio.toFixed(3)}`,
    margin + 5,
    y + 12.5
  );

  y += 23;

  const groups: Array<{ key: 'hardware' | 'perifericos' | 'regalos'; title: string; rgb: [number, number, number] }> = [
    { key: 'hardware', title: 'HARDWARE PRINCIPAL', rgb: [16, 185, 129] },
    { key: 'perifericos', title: 'PERIFÉRICOS Y ACCESORIOS', rgb: [217, 119, 6] },
    { key: 'regalos', title: 'REGALOS Y OBSEQUIOS INCLUIDOS', rgb: [2, 132, 199] },
  ];

  for (const g of groups) {
    const gLines = payload.lines.filter((l) => l.grupo === g.key);
    if (gLines.length === 0) continue;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(g.rgb[0], g.rgb[1], g.rgb[2]);
    doc.text(g.title, margin, y);
    y += 3;
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y, pageW - margin, y);
    y += 6;

    for (const l of gLines) {
      if (y > 250) {
        doc.addPage();
        y = 20;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(17, 20, 26);
      doc.text(`${l.cantidad}x`, margin + 2, y);
      doc.setFont('helvetica', 'normal');
      doc.text(l.descripcion, margin + 12, y, { maxWidth: contentW - 44 });
      if (l.precio_unitario > 0) {
        doc.setFont('helvetica', 'bold');
        doc.text(formatPEN(l.cantidad * l.precio_unitario), pageW - margin - 2, y, { align: 'right' });
      } else if (g.key === 'regalos') {
        doc.setTextColor(16, 185, 129);
        doc.setFont('helvetica', 'bold');
        doc.text('INCLUIDO', pageW - margin - 2, y, { align: 'right' });
      }
      y += 7;
    }
    y += 4;
  }

  y += 4;
  doc.setFillColor(17, 20, 26);
  drawRoundedRect(doc, margin, y, contentW, 24, 5, 'F');
  doc.setTextColor(180, 190, 205);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('TOTAL INVERSIÓN (INCLUYE IGV):', margin + 6, y + 10);
  doc.text(`Válido por 48 horas · ${company.direccion}`, margin + 6, y + 17);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(formatPEN(payload.totalPEN), pageW - margin - 6, y + 11, { align: 'right' });
  doc.setTextColor(52, 211, 153);
  doc.setFontSize(9.5);
  doc.text(`≈ ${formatUSD(payload.totalPEN, tipoCambio)} USD`, pageW - margin - 6, y + 18, { align: 'right' });

  doc.save(`Cotizacion_Express_${(payload.clienteNombre || 'MegaERP').replace(/\s+/g, '_')}.pdf`);
}
