import type { Timestamp } from 'firebase/firestore';
import type {
  ApiSettings,
  CompanyInfo,
  CorporateLogos,
  ExpressLineCategory,
  ExpressQuoteLine,
  ProductoDoc,
  RoundingRule,
} from '../types';

export const STORAGE_KEYS = {
  API_SETTINGS: 'mega_erp_api_settings',
  ROUNDING_RULE: 'mega_erp_rounding_rule',
  LOGOS: 'mega_erp_logos',
  COMPANY: 'mega_erp_company',
  TC_BACKUP: 'mega_erp_tc_backup',
  SIDEBAR_COLLAPSED: 'mega_erp_sidebar_collapsed',
};

export const DEFAULT_API_SETTINGS: ApiSettings = {
  tcToken: '',
  dniRucToken: '',
  manualTc: 3.75,
  autoFetchTc: true,
};

export const DEFAULT_COMPANY_INFO: CompanyInfo = {
  nombre: 'MEGA ERP TECH & HARDWARE S.A.C.',
  ruc: '20608429151',
  direccion: 'Av. Wilson 1245, Galería Compuplaza, Cercado de Lima',
  telefono: '+51 987 654 321',
};

export const DEFAULT_LOGOS: CorporateLogos = {
  horizontalLight: '',
  horizontalDark: '',
  isotipo: '',
};

export function loadApiSettings(): ApiSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.API_SETTINGS);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_API_SETTINGS,
        ...parsed,
        manualTc: Number(parsed.manualTc) > 0 ? Number(parsed.manualTc) : 3.75,
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_API_SETTINGS;
}

export function saveApiSettings(settings: ApiSettings): void {
  localStorage.setItem(STORAGE_KEYS.API_SETTINGS, JSON.stringify(settings));
}

export function loadRoundingRule(): RoundingRule {
  const val = localStorage.getItem(STORAGE_KEYS.ROUNDING_RULE);
  if (val === 'none' || val === 'ceil' || val === 'multiple5') return val;
  return 'none';
}

export function saveRoundingRule(rule: RoundingRule): void {
  localStorage.setItem(STORAGE_KEYS.ROUNDING_RULE, rule);
}

export function loadLogos(): CorporateLogos {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.LOGOS);
    if (raw) return { ...DEFAULT_LOGOS, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return DEFAULT_LOGOS;
}

export function saveLogos(logos: CorporateLogos): void {
  localStorage.setItem(STORAGE_KEYS.LOGOS, JSON.stringify(logos));
}

export function loadCompanyInfo(): CompanyInfo {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.COMPANY);
    if (raw) return { ...DEFAULT_COMPANY_INFO, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return DEFAULT_COMPANY_INFO;
}

export function saveCompanyInfo(info: CompanyInfo): void {
  localStorage.setItem(STORAGE_KEYS.COMPANY, JSON.stringify(info));
}

export function applyRoundingRule(price: number, rule: RoundingRule): number {
  const safe = Number.isFinite(price) && price > 0 ? price : 0;
  if (rule === 'ceil') {
    return Math.ceil(safe);
  }
  if (rule === 'multiple5') {
    return Math.ceil(safe / 5) * 5;
  }
  return Math.round(safe * 100) / 100;
}

export function formatPEN(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `S/ ${safe.toLocaleString('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatUSD(amountPEN: number, tc: number): string {
  const safeTc = tc > 0 ? tc : 3.75;
  const usd = (Number.isFinite(amountPEN) ? amountPEN : 0) / safeTc;
  return `$ ${usd.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatRawUSD(amountUSD: number): string {
  const safe = Number.isFinite(amountUSD) ? amountUSD : 0;
  return `$ ${safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateTime(value: Timestamp | Date | number | null | undefined): string {
  if (!value) return '—';
  let date: Date;
  if (typeof value === 'number') {
    date = new Date(value);
  } else if (value instanceof Date) {
    date = value;
  } else if (typeof (value as Timestamp).toDate === 'function') {
    date = (value as Timestamp).toDate();
  } else {
    return '—';
  }
  return date.toLocaleString('es-PE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function toDateObj(value: Timestamp | Date | number | null | undefined): Date {
  if (!value) return new Date(0);
  if (typeof value === 'number') return new Date(value);
  if (value instanceof Date) return value;
  if (typeof (value as Timestamp).toDate === 'function') return (value as Timestamp).toDate();
  return new Date(0);
}

/**
 * Parses factory serial numbers from multiline or comma/semicolon-separated input.
 */
export function parseSerialNumbers(raw: string): string[] {
  if (!raw || !raw.trim()) return [];
  const parts = raw
    .split(/[\n,;]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  return Array.from(new Set(parts));
}

/**
 * Robust HTTP fetch with automatic CORS proxy fallback (solves "TypeError: Failed to fetch").
 * 1. Tries direct fetch with Authorization: Bearer <token> & Accept: application/json
 * 2. If blocked by CORS or network error, seamlessly retries via corsproxy.io & allorigins.win
 */
export async function fetchWithCorsFallback(
  targetUrl: string,
  token?: string
): Promise<{ data: Record<string, unknown>; viaProxy: boolean }> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }

  // Attempt 1: Direct call with Bearer token
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const directRes = await fetch(targetUrl, {
      method: 'GET',
      headers,
      mode: 'cors',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (directRes.ok) {
      const json = (await directRes.json()) as Record<string, unknown>;
      return { data: json, viaProxy: false };
    }
    // If server explicitly returned 401/403/404 with JSON, surface the real API status
    if (directRes.status === 401 || directRes.status === 403) {
      throw new Error(`Token inválido o expirado en APISPERU (${directRes.status}).`);
    }
    if (directRes.status === 404) {
      throw new Error(`Recurso no encontrado en APISPERU (404).`);
    }
  } catch (err) {
    // Re-throw explicit auth errors immediately without wasting proxy calls
    if (err instanceof Error && err.message.includes('Token inválido')) {
      throw err;
    }
    // Otherwise fall through to transparent CORS proxies (TypeError: Failed to fetch, CORS block, etc.)
  }

  // Ensure query token is present in URL for proxy relays that strip Authorization headers
  let urlWithToken = targetUrl;
  if (token && token.trim() && !targetUrl.includes('token=')) {
    const sep = targetUrl.includes('?') ? '&' : '?';
    urlWithToken = `${targetUrl}${sep}token=${encodeURIComponent(token.trim())}`;
  }

  const proxies = [
    (u: string) => `https://corsproxy.io/?${encodeURIComponent(u)}`,
    (u: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
  ];

  let lastError: unknown = null;

  for (const buildProxyUrl of proxies) {
    try {
      const proxyUrl = buildProxyUrl(urlWithToken);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const proxyRes = await fetch(proxyUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!proxyRes.ok) {
        if (proxyRes.status === 401 || proxyRes.status === 403) {
          throw new Error(`APISPERU rechazó el token (${proxyRes.status}).`);
        }
        lastError = new Error(`Proxy devolvió estado HTTP ${proxyRes.status}`);
        continue;
      }

      const text = await proxyRes.text();
      const json = JSON.parse(text) as Record<string, unknown>;
      return { data: json, viaProxy: true };
    } catch (proxyErr) {
      lastError = proxyErr;
    }
  }

  throw new Error(
    lastError instanceof Error
      ? `No se pudo conectar con APISPERU (directo ni vía proxy CORS): ${lastError.message}`
      : 'Error de red/CORS al consultar APISPERU.'
  );
}

export interface ExchangeRateResult {
  venta: number;
  compra: number;
  origen: 'api' | 'manual';
  fecha?: string;
  source?: string;
  viaProxy?: boolean;
  cached?: boolean;
}

export async function fetchApisPeruExchangeRate(
  token = '',
  force = false
): Promise<ExchangeRateResult> {
  const cleanToken = (token || '').trim();

  // Primary path: Same-origin Express backend proxy (zero CORS, works with or without APISPERU token via official SUNAT)
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (cleanToken) {
      headers['X-Api-Token'] = cleanToken;
    }
    const url = force ? '/api/tipo-cambio?force=1' : '/api/tipo-cambio';
    const res = await fetch(url, { method: 'GET', headers });
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;

    if (res.ok && json) {
      const venta = Number(json.venta);
      const compra = Number(json.compra ?? venta);
      if (Number.isFinite(venta) && venta > 0) {
        return {
          venta,
          compra: Number.isFinite(compra) && compra > 0 ? compra : venta,
          origen: 'api',
          fecha: String(json.fecha || new Date().toISOString().slice(0, 10)),
          source: String(json.source || 'SUNAT Oficial'),
          cached: Boolean(json.cached),
        };
      }
    }

    if (res.status >= 400 && res.status !== 404 && json?.error) {
      throw new Error(String(json.error));
    }
  } catch (serverErr) {
    // If no token was provided and server route failed, surface the error directly
    if (!cleanToken) {
      throw serverErr instanceof Error
        ? serverErr
        : new Error('No se pudo consultar el Tipo de Cambio SUNAT en vivo.');
    }
  }

  // Fallback path if backend route is unavailable and user provided an explicit APISPERU token
  const endpoints = [
    `https://dniruc.apisperu.com/api/v1/tipo-de-cambio?token=${encodeURIComponent(cleanToken)}`,
    `https://dniruc.apisperu.com/api/v1/tipo-cambio?token=${encodeURIComponent(cleanToken)}`,
  ];

  let lastErr: unknown = null;
  for (const url of endpoints) {
    try {
      const { data, viaProxy } = await fetchWithCorsFallback(url, cleanToken);
      const venta = Number(data.precioVenta ?? data.venta ?? data.sell);
      const compra = Number(data.precioCompra ?? data.compra ?? data.buy ?? venta);
      if (Number.isFinite(venta) && venta > 0) {
        return {
          venta,
          compra: Number.isFinite(compra) && compra > 0 ? compra : venta,
          origen: 'api',
          fecha: String(data.fecha || new Date().toISOString().slice(0, 10)),
          source: 'APISPERU SUNAT',
          viaProxy,
        };
      }
      if (data.success === false && data.message) {
        lastErr = new Error(String(data.message));
      }
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('No se pudo obtener el Tipo de Cambio en vivo.');
}

export interface DocumentLookupResult {
  documento: string;
  tipo: 'DNI' | 'RUC';
  nombre: string;
  direccion: string;
  estado?: string;
  condicion?: string;
  source?: string;
  simulated?: boolean;
  viaProxy?: boolean;
  cached?: boolean;
}

export async function lookupDniOrRuc(
  rawDoc: string,
  token = '',
  expectedType?: 'DNI' | 'RUC'
): Promise<DocumentLookupResult> {
  const doc = rawDoc.replace(/\D/g, '');
  if (expectedType === 'DNI' && doc.length !== 8) {
    throw new Error('Un DNI debe tener exactamente 8 dígitos.');
  }
  if (expectedType === 'RUC' && doc.length !== 11) {
    throw new Error('Un RUC debe tener exactamente 11 dígitos.');
  }
  if (doc.length !== 8 && doc.length !== 11) {
    throw new Error('Ingresa un DNI (8 dígitos) o RUC (11 dígitos) válido.');
  }

  const tipo: 'DNI' | 'RUC' = doc.length === 8 ? 'DNI' : 'RUC';
  const cleanToken = (token || '').trim();

  // Primary path: Same-origin Express backend proxy (zero CORS, live RENIEC/SUNAT with or without token)
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (cleanToken) {
    headers['X-Api-Token'] = cleanToken;
  }

  let serverFailedWith404Route = false;
  try {
    const res = await fetch(`/api/consulta/${tipo.toLowerCase()}/${doc}`, {
      method: 'GET',
      headers,
    });
    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const json = isJson ? ((await res.json().catch(() => null)) as Record<string, unknown> | null) : null;

    if (res.ok && json && json.nombre) {
      return {
        documento: String(json.documento || doc),
        tipo,
        nombre: String(json.nombre),
        direccion: String(json.direccion || ''),
        estado: json.estado ? String(json.estado) : undefined,
        condicion: json.condicion ? String(json.condicion) : undefined,
        source: String(json.source || (tipo === 'DNI' ? 'RENIEC Oficial' : 'SUNAT Oficial')),
        simulated: false,
        cached: Boolean(json.cached),
      };
    }

    if (res.status === 404 && !isJson) {
      serverFailedWith404Route = true;
    } else if (json?.error) {
      throw new Error(String(json.error));
    } else if (!res.ok) {
      throw new Error(`No se pudo consultar el ${tipo} ${doc} (HTTP ${res.status}).`);
    }
  } catch (err) {
    if (!serverFailedWith404Route && !cleanToken) {
      throw err instanceof Error
        ? err
        : new Error(`No se pudo consultar el ${tipo} ${doc}.`);
    }
  }

  // Secondary browser fallback only if Express route is absent and user provided an APISPERU token
  if (cleanToken) {
    const endpoint =
      tipo === 'DNI'
        ? `https://dniruc.apisperu.com/api/v1/dni/${doc}?token=${encodeURIComponent(cleanToken)}`
        : `https://dniruc.apisperu.com/api/v1/ruc/${doc}?token=${encodeURIComponent(cleanToken)}`;

    const { data, viaProxy } = await fetchWithCorsFallback(endpoint, cleanToken);
    if (data.success === false) {
      throw new Error(String(data.message || `No se encontraron datos para el ${tipo} ${doc}.`));
    }

    if (tipo === 'DNI') {
      const fullName = [data.nombres, data.apellidoPaterno, data.apellidoMaterno]
        .filter(Boolean)
        .join(' ')
        .trim();
      if (!fullName) {
        throw new Error(`No se encontró titular para el DNI ${doc}.`);
      }
      const dir = [data.direccion, data.distrito, data.provincia]
        .filter(Boolean)
        .join(', ')
        .trim();
      return {
        documento: doc,
        tipo,
        nombre: fullName,
        direccion: dir || '',
        source: 'APISPERU RENIEC',
        simulated: false,
        viaProxy,
      };
    } else {
      const razon = String(data.razonSocial || data.nombre || '').trim();
      if (!razon) {
        throw new Error(`No se encontró razón social para el RUC ${doc}.`);
      }
      const dirParts = [data.direccion, data.distrito, data.provincia, data.departamento]
        .filter((v) => v && String(v).trim() && String(v).trim() !== '-')
        .map((v) => String(v).trim());
      return {
        documento: doc,
        tipo,
        nombre: razon,
        direccion: dirParts.join(', ') || '',
        estado: data.estado ? String(data.estado) : undefined,
        condicion: data.condicion ? String(data.condicion) : undefined,
        source: 'APISPERU SUNAT',
        simulated: false,
        viaProxy,
      };
    }
  }

  throw new Error(`No se encontraron resultados para el ${tipo} ${doc}.`);
}

/**
 * Classifies an express quote line into Hardware, Periféricos, or Regalos.
 */
export function classifyExpressLine(description: string): ExpressLineCategory {
  const lower = description.toLowerCase();
  if (
    /(regalo|obsequio|gratis|cortes[ií]a|windows|office|ensamblaje|armado|instalaci[oó]n|antivirus|pasta t[eé]rmica|mochila de regalo)/.test(
      lower
    )
  ) {
    return 'regalos';
  }
  if (
    /(monitor|teclado|mouse|aud[ií]fono|headset|webcam|c[aá]mara|parlante|micr[oó]fono|mousepad|pad|estabilizador|ups|impresora|silla|adaptador wifi|antena|cable hdmi|hub usb)/.test(
      lower
    )
  ) {
    return 'perifericos';
  }
  return 'hardware';
}

/**
 * Parses pasted ERP/proforma text lines such as:
 *   "(1) PROCESADOR AMD RYZEN 5 5600"
 *   "(2) MEMORIA RAM DDR4 8GB 3200MHZ KINGSTON - S/ 110"
 *   "1x MONITOR ASUS TUF 24 180HZ S/ 590"
 * Matches optional catalog products for suggested unit prices when none is specified in text.
 */
export function parseExpressPasteText(
  rawText: string,
  catalog: ProductoDoc[],
  tipoCambio: number
): ExpressQuoteLine[] {
  const rawLines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 2);

  const activeCatalog = catalog.filter((p) => p.estado !== 'anulado');

  return rawLines.map((line, index) => {
    let working = line.replace(/^[-•*▪►]+\s*/, '').trim();
    let cantidad = 1;

    // Extract leading quantity patterns: (1), [2], 2x, 2 x, 2 unid, 2 -
    const qtyMatch = working.match(/^(?:\((\d+)\)|\[(\d+)\]|(\d+)\s*[xX×]|(\d+)\s*[-–])\s*(.+)$/);
    if (qtyMatch) {
      cantidad = Math.max(1, parseInt(qtyMatch[1] || qtyMatch[2] || qtyMatch[3] || qtyMatch[4], 10) || 1);
      working = qtyMatch[5].trim();
    }

    // Extract optional trailing price: "S/ 450.00", "S/. 450", "$ 120", "USD 120"
    let precioUnitario = 0;
    const priceMatch = working.match(/(?:[-–|]\s*)?(S\/\.?|PEN|\$|USD)\s*([\d,]+(?:\.\d{1,2})?)\s*$/i);
    if (priceMatch) {
      const currency = priceMatch[1].toUpperCase();
      const rawNum = parseFloat(priceMatch[2].replace(/,/g, '')) || 0;
      precioUnitario = currency.includes('$') || currency === 'USD' ? rawNum * tipoCambio : rawNum;
      working = working.slice(0, priceMatch.index).replace(/[-–|:\s]+$/, '').trim();
    }

    // If no price in text, attempt smart match against existing catalog
    if (precioUnitario === 0 && activeCatalog.length > 0) {
      const words = working
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 3);
      let bestMatch: ProductoDoc | null = null;
      let bestScore = 0;
      for (const prod of activeCatalog) {
        const hay = `${prod.cod_prod} ${prod.marca || ''} ${prod.producto}`.toLowerCase();
        const score = words.reduce((acc, w) => acc + (hay.includes(w) ? 1 : 0), 0);
        if (score >= 2 && score > bestScore) {
          bestScore = score;
          bestMatch = prod;
        }
      }
      if (bestMatch) {
        precioUnitario = Number(bestMatch.precio_venta) || 0;
      }
    }

    const grupo = classifyExpressLine(working);
    if (grupo === 'regalos') {
      precioUnitario = 0;
    }

    return {
      id: `exp-${Date.now()}-${index}`,
      cantidad,
      descripcion: working.toUpperCase(),
      precio_unitario: Math.round(precioUnitario * 100) / 100,
      grupo,
    };
  });
}
