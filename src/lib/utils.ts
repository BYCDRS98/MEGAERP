import type {
  AlertSettings,
  ApiSettings,
  CompanyInfo,
  CorporateLogos,
  DateValue,
  ExpressLineCategory,
  ExpressQuoteLine,
  PagoDualDetalle,
  PagoSplitItem,
  ProductoDoc,
  RoundingRule,
  SaleDocumentType,
  SalesGoalSettings,
  VentaDoc,
} from '../types';

export const STORAGE_KEYS = {
  API_SETTINGS: 'mega_erp_api_settings',
  ROUNDING_RULE: 'mega_erp_rounding_rule',
  LOGOS: 'mega_erp_logos',
  COMPANY: 'mega_erp_company',
  TC_BACKUP: 'mega_erp_tc_backup',
  SIDEBAR_COLLAPSED: 'mega_erp_sidebar_collapsed',
  ALERT_SETTINGS: 'mega_erp_alert_settings',
  SALES_GOALS: 'mega_erp_sales_goals',
  ROTULO_DIMENSIONS: 'mega_erp_rotulo_dimensions',
};

export const DEFAULT_API_SETTINGS: ApiSettings = {
  tcToken: '',
  dniRucToken: '',
  tcProvider: 'auto',
  dniRucProvider: 'auto',
  manualTc: 3.75,
  autoFetchTc: true,
};

/**
 * Extracts a clean API token even if the user pastes a full URL containing `?token=...`
 * or a `Bearer <token>` header value. Preserves exact token case and symbols.
 */
export function extractCleanApiToken(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^bearer\s+/i.test(trimmed)) {
    return trimmed.replace(/^bearer\s+/i, '').trim();
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const fromQuery =
        parsed.searchParams.get('token') ||
        parsed.searchParams.get('api_token') ||
        parsed.searchParams.get('key');
      if (fromQuery) return fromQuery.trim();
    } catch {
      // fall through
    }
  }
  return trimmed.replace(/[\r\n]/g, '');
}

export const DEFAULT_COMPANY_INFO: CompanyInfo = {
  nombre: 'MEGA ERP TECH & HARDWARE S.A.C.',
  nombre_comercial: '',
  ruc: '20608429151',
  direccion: 'Av. Wilson 1245, Galería Compuplaza, Cercado de Lima',
  telefono: '+51 987 654 321',
  correo: '',
  serie_boleta: 'B001',
  serie_factura: 'F001',
  serie_nota: 'NV01',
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
        manualTc: Number(parsed.manualTc) > 0 ? Number(parsed.manualTc) : 3.75,
        autoFetchTc:
          typeof parsed.autoFetchTc === 'boolean'
            ? parsed.autoFetchTc
            : DEFAULT_API_SETTINGS.autoFetchTc,
        tcProvider: parsed.tcProvider || 'auto',
        dniRucProvider: parsed.dniRucProvider || 'auto',
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_API_SETTINGS;
}

export function saveApiSettings(settings: ApiSettings): void {
  // Persist only non-sensitive API preferences in localStorage; API tokens stay in Supabase DB + memory
  localStorage.setItem(
    STORAGE_KEYS.API_SETTINGS,
    JSON.stringify({
      manualTc: settings.manualTc,
      autoFetchTc: settings.autoFetchTc,
      tcProvider: settings.tcProvider || 'auto',
      dniRucProvider: settings.dniRucProvider || 'auto',
    })
  );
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

export function getBrandDisplayName(company?: Partial<CompanyInfo> | null): string {
  const custom = (company?.nombre_comercial || '').trim();
  return custom || 'Mega ERP';
}

export function getBrandMonogram(brandName: string): string {
  const clean = (brandName || '').trim();
  if (!clean) return 'ME';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] || ''}${words[1][0] || ''}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function getPagoDualSplits(pd?: PagoDualDetalle | null): PagoSplitItem[] {
  if (!pd) return [];
  if (Array.isArray(pd.pagos) && pd.pagos.length > 0) {
    return pd.pagos
      .map((p) => ({
        metodo: p.metodo,
        monto: Math.round((Number(p.monto) || 0) * 100) / 100,
        ...(p.codigo_operacion ? { codigo_operacion: String(p.codigo_operacion).trim() } : {}),
      }))
      .filter((p) => p.monto > 0);
  }
  const splits: PagoSplitItem[] = [];
  if (pd.metodo_1 && Number(pd.monto_1) > 0) {
    splits.push({
      metodo: pd.metodo_1,
      monto: Math.round((Number(pd.monto_1) || 0) * 100) / 100,
    });
  }
  if (pd.metodo_2 && Number(pd.monto_2) > 0) {
    splits.push({
      metodo: pd.metodo_2,
      monto: Math.round((Number(pd.monto_2) || 0) * 100) / 100,
      ...(pd.codigo_operacion_2 ? { codigo_operacion: String(pd.codigo_operacion_2).trim() } : {}),
    });
  }
  return splits;
}

export function formatPagoDualSummary(pd?: PagoDualDetalle | null): string {
  const splits = getPagoDualSplits(pd);
  if (splits.length === 0) return '';
  return splits.map((s) => `${s.metodo}: ${formatPEN(s.monto)}`).join(' + ');
}

export function getPagoDualOperationCodes(pd?: PagoDualDetalle | null): string {
  const splits = getPagoDualSplits(pd);
  const codes = splits
    .map((s) => (s.codigo_operacion || '').trim())
    .filter(Boolean);
  if (codes.length === 0 && pd?.codigo_operacion_2?.trim()) {
    return pd.codigo_operacion_2.trim();
  }
  return Array.from(new Set(codes)).join(' / ');
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  lowStockThreshold: 5,
  lowStockNotificationsEnabled: true,
};

export function loadAlertSettings(): AlertSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ALERT_SETTINGS);
    if (raw) {
      const parsed = JSON.parse(raw);
      const threshold = Number(parsed.lowStockThreshold);
      return {
        lowStockThreshold: Number.isFinite(threshold) && threshold >= 0 ? Math.floor(threshold) : 5,
        lowStockNotificationsEnabled: parsed.lowStockNotificationsEnabled !== false,
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_ALERT_SETTINGS;
}

export function saveAlertSettings(settings: AlertSettings): void {
  localStorage.setItem(STORAGE_KEYS.ALERT_SETTINGS, JSON.stringify(settings));
}

export const DEFAULT_SALES_GOAL_SETTINGS: SalesGoalSettings = {
  defaultMonthlyGoal: 0,
  monthlyGoals: {},
};

export function loadSalesGoalSettings(): SalesGoalSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SALES_GOALS);
    if (raw) {
      const parsed = JSON.parse(raw);
      const def = Number(parsed.defaultMonthlyGoal);
      const map: Record<string, number> = {};
      if (parsed.monthlyGoals && typeof parsed.monthlyGoals === 'object') {
        for (const [k, v] of Object.entries(parsed.monthlyGoals as Record<string, unknown>)) {
          const num = Number(v);
          if (Number.isFinite(num) && num >= 0) {
            map[k] = num;
          }
        }
      }
      return {
        defaultMonthlyGoal: Number.isFinite(def) && def >= 0 ? def : 0,
        monthlyGoals: map,
      };
    }
  } catch {
    // ignore
  }
  return DEFAULT_SALES_GOAL_SETTINGS;
}

export function saveSalesGoalSettings(settings: SalesGoalSettings): void {
  localStorage.setItem(STORAGE_KEYS.SALES_GOALS, JSON.stringify(settings));
}

export function getMonthKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function getGoalForMonth(settings: SalesGoalSettings, monthKey: string): number {
  if (monthKey in settings.monthlyGoals) {
    const val = Number(settings.monthlyGoals[monthKey]);
    if (Number.isFinite(val) && val > 0) return val;
  }
  return Number(settings.defaultMonthlyGoal) > 0 ? Number(settings.defaultMonthlyGoal) : 0;
}

export function isDateWithinRange(
  value: DateValue,
  dateFrom: string,
  dateTo: string
): boolean {
  if (!dateFrom && !dateTo) return true;
  const d = toDateObj(value);
  if (!d || d.getTime() <= 0) return false;
  if (dateFrom) {
    const [y, m, day] = dateFrom.split('-').map(Number);
    if (y && m && day) {
      const start = new Date(y, m - 1, day, 0, 0, 0, 0).getTime();
      if (d.getTime() < start) return false;
    }
  }
  if (dateTo) {
    const [y, m, day] = dateTo.split('-').map(Number);
    if (y && m && day) {
      const end = new Date(y, m - 1, day, 23, 59, 59, 999).getTime();
      if (d.getTime() > end) return false;
    }
  }
  return true;
}

export function isServiceProduct(
  prod?: Pick<ProductoDoc, 'tipo' | 'categoria'> | null
): boolean {
  if (!prod) return false;
  return prod.tipo === 'servicio' || prod.categoria === 'Servicios Técnicos';
}

export function getDefaultSeriesForDocType(
  docType: SaleDocumentType,
  company: CompanyInfo
): string {
  if (docType === 'Factura') {
    return (company.serie_factura || 'F001').trim().toUpperCase() || 'F001';
  }
  if (docType === 'Nota de Venta') {
    return (company.serie_nota || 'NV01').trim().toUpperCase() || 'NV01';
  }
  return (company.serie_boleta || 'B001').trim().toUpperCase() || 'B001';
}

export function getNextComprobanteNumber(ventas: VentaDoc[], serie: string): string {
  const cleanSerie = serie.trim().toUpperCase();
  let maxNum = 0;
  for (const v of ventas) {
    const vSerie = (v.serie_comprobante || '').trim().toUpperCase();
    if (vSerie === cleanSerie && v.numero_comprobante) {
      const parsed = parseInt(String(v.numero_comprobante).replace(/\D/g, ''), 10);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return String(maxNum + 1).padStart(6, '0');
}

export function getSaleDocumentMeta(venta: VentaDoc, fallbackCompany: CompanyInfo) {
  const docType = venta.tipo_comprobante;
  const docTitle =
    docType === 'Factura'
      ? 'FACTURA DE VENTA'
      : docType === 'Boleta'
      ? 'BOLETA DE VENTA'
      : docType === 'Nota de Venta'
      ? 'NOTA DE VENTA'
      : 'COMPROBANTE DE VENTA';

  const composedCode =
    venta.comprobante_completo ||
    (venta.serie_comprobante && venta.numero_comprobante
      ? `${venta.serie_comprobante}-${venta.numero_comprobante}`
      : venta.serie_comprobante
      ? venta.serie_comprobante
      : `V-${venta.id.slice(0, 8).toUpperCase()}`);

  return {
    docType: docType || 'Comprobante',
    docTitle,
    docCode: composedCode,
    issuerName: (venta.empresa_nombre || fallbackCompany.nombre || 'MEGA ERP').trim(),
    issuerRuc: (venta.empresa_ruc || fallbackCompany.ruc || '').trim(),
    issuerAddress: (venta.empresa_direccion || fallbackCompany.direccion || '').trim(),
    issuerPhone: (venta.empresa_telefono || fallbackCompany.telefono || '').trim(),
  };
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

export function formatDateTime(value: DateValue): string {
  const date = toDateObj(value);
  if (!date || Number.isNaN(date.getTime()) || date.getTime() <= 0) return '—';
  return date.toLocaleString('es-PE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function toDateObj(value: DateValue): Date {
  if (!value) return new Date(0);
  if (typeof value === 'number') return new Date(value);
  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
  }
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    if (typeof value.toDate === 'function') return value.toDate();
    if (typeof value.seconds === 'number') return new Date(value.seconds * 1000);
  }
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
 * Safely extracts a readable string message from any unknown error, JSON payload, or nested object.
 * Guarantees "[object Object]" is never surfaced to the user interface.
 */
export function extractErrorMessage(input: unknown, fallback = 'Error inesperado.'): string {
  if (input === null || input === undefined) return fallback;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    return trimmed && trimmed !== '[object Object]' ? trimmed : fallback;
  }
  if (input instanceof Error) {
    const msg = (input.message || '').trim();
    if (msg && msg !== '[object Object]') return msg;
    return fallback;
  }
  if (Array.isArray(input)) {
    const parts = input
      .map((item) => extractErrorMessage(item, ''))
      .filter(Boolean);
    return parts.length > 0 ? parts.join(' · ') : fallback;
  }
  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    for (const key of ['message', 'error', 'msg', 'detail', 'details', 'description', 'statusText']) {
      if (key in obj && obj[key] !== undefined && obj[key] !== null) {
        const extracted = extractErrorMessage(obj[key], '');
        if (extracted) return extracted;
      }
    }
    try {
      const serialized = JSON.stringify(obj);
      if (serialized && serialized !== '{}' && serialized !== '[]') {
        return serialized.length > 220 ? `${serialized.slice(0, 217)}...` : serialized;
      }
    } catch {
      // Ignore circular references
    }
  }
  return fallback;
}

/**
 * Safe fetch wrapper that always aborts with an explicit, human-readable Error
 * (prevents opaque "signal is aborted without reason" browser messages).
 */
async function fetchWithSafeTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 10000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error('Tiempo de espera agotado al conectar con el servicio.'));
  }, timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error('Tiempo de espera agotado al conectar con el servicio. Intenta nuevamente.');
    }
    const msg = extractErrorMessage(err, 'Error de red al conectar con el servicio.');
    if (
      (err instanceof Error && err.name === 'AbortError') ||
      msg.toLowerCase().includes('aborted')
    ) {
      throw new Error('La solicitud tardó demasiado y fue cancelada. Intenta nuevamente.');
    }
    throw new Error(msg);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Direct CORS-simple GET call for APISPERU (dniruc.apisperu.com returns Access-Control-Allow-Origin: *
 * on simple GET requests with ?token=..., whereas sending an Authorization header triggers a failing
 * OPTIONS preflight). Never routes tokens through untrusted third-party CORS proxies.
 */
export async function fetchWithCorsFallback(
  targetUrl: string,
  token?: string
): Promise<{ data: Record<string, unknown>; viaProxy: boolean }> {
  let urlWithToken = targetUrl;
  const cleanToken = token ? extractCleanApiToken(token) : '';
  if (cleanToken && !targetUrl.includes('token=')) {
    const sep = targetUrl.includes('?') ? '&' : '?';
    urlWithToken = `${targetUrl}${sep}token=${encodeURIComponent(cleanToken)}`;
  }

  const directRes = await fetchWithSafeTimeout(
    urlWithToken,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
      mode: 'cors',
    },
    9000
  );

  const json = (await directRes.json().catch(() => null)) as Record<string, unknown> | null;

  if (directRes.status === 401 || directRes.status === 403) {
    const detail = json ? extractErrorMessage(json.message ?? json.error, '') : '';
    throw new Error(detail || `Token inválido o expirado en APISPERU (${directRes.status}).`);
  }
  if (directRes.status === 404) {
    const detail = json ? extractErrorMessage(json.message ?? json.error, '') : '';
    throw new Error(detail || 'No se encontraron datos en APISPERU (404).');
  }
  if (!directRes.ok) {
    const detail = json ? extractErrorMessage(json.message ?? json.error, '') : '';
    throw new Error(detail || `APISPERU devolvió estado HTTP ${directRes.status}.`);
  }

  if (!json) {
    throw new Error('APISPERU devolvió una respuesta inválida.');
  }
  return { data: json, viaProxy: false };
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
  force = false,
  provider = 'auto'
): Promise<ExchangeRateResult> {
  const cleanToken = extractCleanApiToken(token);
  const cleanProvider = (provider || 'auto').trim().toLowerCase();

  // Primary path: Same-origin Express backend proxy (zero CORS, parallel allowlisted providers + SUNAT Oficial)
  let ownBackendResponded = false;
  let backendError: Error | null = null;
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (cleanToken) {
      headers['X-Api-Token'] = cleanToken;
    }
    if (cleanProvider && cleanProvider !== 'auto') {
      headers['X-Api-Provider'] = cleanProvider;
    }
    const params = new URLSearchParams();
    if (force) params.set('force', '1');
    if (cleanProvider && cleanProvider !== 'auto') params.set('provider', cleanProvider);
    const qs = params.toString();
    const url = qs ? `/api/tipo-cambio?${qs}` : '/api/tipo-cambio';

    const res = await fetchWithSafeTimeout(url, { method: 'GET', headers }, 12000);
    const isOwnBackend = res.headers.get('x-mega-erp-api') === '1';
    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const json = isJson
      ? ((await res.json().catch(() => null)) as Record<string, unknown> | null)
      : null;

    if (isJson && json) {
      if (res.ok) {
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
      if (isOwnBackend) {
        ownBackendResponded = true;
        if (json.error) {
          backendError = new Error(
            extractErrorMessage(
              json.error,
              'No se pudo obtener el Tipo de Cambio desde el servidor.'
            )
          );
        }
      }
    }
  } catch (err) {
    backendError = new Error(
      extractErrorMessage(err, 'No se pudo conectar con el servidor de Tipo de Cambio.')
    );
  }

  // Only short-circuit if OUR Express backend explicitly returned an error (not a gateway/proxy 404/401 JSON)
  if (ownBackendResponded && backendError) {
    throw backendError;
  }

  // Direct CORS-native browser fallback (works even on static/proxied deployments without Express):
  // 1. Direct CORS-simple APISPERU call if user configured a JWT token
  if (cleanToken && cleanToken.startsWith('eyJ')) {
    const endpoints = [
      `https://dniruc.apisperu.com/api/v1/tipo-de-cambio?token=${encodeURIComponent(cleanToken)}`,
      `https://dniruc.apisperu.com/api/v1/tipo-cambio?token=${encodeURIComponent(cleanToken)}`,
    ];
    for (const url of endpoints) {
      try {
        const { data } = await fetchWithCorsFallback(url, cleanToken);
        const venta = Number(data.precioVenta ?? data.venta ?? data.sell);
        const compra = Number(data.precioCompra ?? data.compra ?? data.buy ?? venta);
        if (Number.isFinite(venta) && venta > 0) {
          return {
            venta,
            compra: Number.isFinite(compra) && compra > 0 ? compra : venta,
            origen: 'api',
            fecha: String(data.fecha || new Date().toISOString().slice(0, 10)),
            source: 'APISPERU SUNAT',
            viaProxy: false,
          };
        }
      } catch {
        // Continue to CORS-native USD/PEN market backups
      }
    }
  }

  // 2. CORS-native USD/PEN live market rate backups (Access-Control-Allow-Origin: *)
  try {
    const erRes = await fetchWithSafeTimeout(
      'https://open.er-api.com/v6/latest/USD',
      { method: 'GET', headers: { Accept: 'application/json' }, mode: 'cors' },
      7000
    );
    if (erRes.ok) {
      const erJson = (await erRes.json().catch(() => null)) as Record<string, unknown> | null;
      const rates =
        erJson && typeof erJson.rates === 'object' && erJson.rates !== null
          ? (erJson.rates as Record<string, unknown>)
          : null;
      const pen = rates ? Number(rates.PEN) : NaN;
      if (Number.isFinite(pen) && pen > 0) {
        return {
          venta: Math.round(pen * 1000) / 1000,
          compra: Math.round(Math.max(0.1, pen - 0.015) * 1000) / 1000,
          origen: 'api',
          fecha: new Date().toISOString().slice(0, 10),
          source: 'Mercado USD/PEN',
          viaProxy: false,
        };
      }
    }
  } catch {
    // Try secondary CORS-native CDN backup
  }

  try {
    const cdnRes = await fetchWithSafeTimeout(
      'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
      { method: 'GET', headers: { Accept: 'application/json' }, mode: 'cors' },
      7000
    );
    if (cdnRes.ok) {
      const cdnJson = (await cdnRes.json().catch(() => null)) as Record<string, unknown> | null;
      const usdMap =
        cdnJson && typeof cdnJson.usd === 'object' && cdnJson.usd !== null
          ? (cdnJson.usd as Record<string, unknown>)
          : null;
      const pen = usdMap ? Number(usdMap.pen) : NaN;
      if (Number.isFinite(pen) && pen > 0) {
        return {
          venta: Math.round(pen * 1000) / 1000,
          compra: Math.round(Math.max(0.1, pen - 0.015) * 1000) / 1000,
          origen: 'api',
          fecha: String(cdnJson?.date || new Date().toISOString().slice(0, 10)),
          source: 'Mercado USD/PEN',
          viaProxy: false,
        };
      }
    }
  } catch {
    // All live backups failed
  }

  throw backendError || new Error('No se pudo obtener el Tipo de Cambio en vivo en este momento.');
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
  expectedType?: 'DNI' | 'RUC',
  options?: { force?: boolean; provider?: string }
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
  const cleanToken = extractCleanApiToken(token);
  const cleanProvider = (options?.provider || loadApiSettings().dniRucProvider || 'auto')
    .trim()
    .toLowerCase();

  // Primary path: Same-origin Express backend proxy (zero CORS, parallel providers + live RENIEC/SUNAT)
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (cleanToken) {
    headers['X-Api-Token'] = cleanToken;
  }
  if (cleanProvider && cleanProvider !== 'auto') {
    headers['X-Api-Provider'] = cleanProvider;
  }

  let ownBackendResponded = false;
  let backendError: Error | null = null;
  try {
    const params = new URLSearchParams();
    if (options?.force) params.set('force', '1');
    if (cleanProvider && cleanProvider !== 'auto') params.set('provider', cleanProvider);
    const qs = params.toString();
    const res = await fetchWithSafeTimeout(
      `/api/consulta/${tipo.toLowerCase()}/${doc}${qs ? `?${qs}` : ''}`,
      { method: 'GET', headers },
      12000
    );
    const isOwnBackend = res.headers.get('x-mega-erp-api') === '1';
    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const json = isJson
      ? ((await res.json().catch(() => null)) as Record<string, unknown> | null)
      : null;

    if (isJson && json) {
      if (res.ok && json.nombre) {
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
      if (isOwnBackend) {
        ownBackendResponded = true;
        if (json.error) {
          backendError = new Error(
            extractErrorMessage(json.error, `No se pudo consultar el ${tipo} ${doc}.`)
          );
        } else if (!res.ok) {
          backendError = new Error(`No se pudo consultar el ${tipo} ${doc} (HTTP ${res.status}).`);
        }
      }
    }
  } catch (err) {
    backendError = new Error(
      extractErrorMessage(err, `No se pudo consultar el ${tipo} ${doc}.`)
    );
  }

  // Only short-circuit if OUR Express backend explicitly returned a domain error (404/429/400)
  if (ownBackendResponded && backendError) {
    throw backendError;
  }

  // Secondary direct CORS-simple fallback (works directly in the browser when /api/consulta is absent or proxied)
  if (cleanToken) {
    const endpoint =
      tipo === 'DNI'
        ? `https://dniruc.apisperu.com/api/v1/dni/${doc}?token=${encodeURIComponent(cleanToken)}`
        : `https://dniruc.apisperu.com/api/v1/ruc/${doc}?token=${encodeURIComponent(cleanToken)}`;

    const { data, viaProxy } = await fetchWithCorsFallback(endpoint, cleanToken);
    if (data.success === false) {
      throw new Error(
        extractErrorMessage(
          data.message ?? data.error,
          `No se encontraron datos para el ${tipo} ${doc}.`
        )
      );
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

  throw (
    backendError ||
    new Error(
      `No se pudo consultar el ${tipo} ${doc}. Verifica tu conexión o configura tu token de APISPERU en Configuración → APIs.`
    )
  );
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

// ============================================================================
// SUNAT PERÚ — VALIDACIÓN DE RUC (MÓDULO 11) Y TRANSPORTISTAS VERIFICADOS
// ============================================================================

export interface SunatVerifiedCarrier {
  id: string;
  label: string;
  ruc: string;
  razonSocial: string;
  estadoSunat: 'ACTIVO';
  condicionSunat: 'HABIDO';
  domicilioFiscal: string;
}

export const SUNAT_VERIFIED_CARRIERS: readonly SunatVerifiedCarrier[] = [
  {
    id: 'shalom',
    label: 'Shalom',
    ruc: '20512528458',
    razonSocial: 'SHALOM EMPRESARIAL S.A.C.',
    estadoSunat: 'ACTIVO',
    condicionSunat: 'HABIDO',
    domicilioFiscal: 'Av. México Nro. 1187, La Victoria, Lima',
  },
  {
    id: 'olva',
    label: 'Olva Courier',
    ruc: '20100686814',
    razonSocial: 'OLVA COURIER S.A.C.',
    estadoSunat: 'ACTIVO',
    condicionSunat: 'HABIDO',
    domicilioFiscal: 'Av. Gral. Álvarez de Arenales Nro. 1775, Lince, Lima',
  },
  {
    id: 'marvisur',
    label: 'Marvisur',
    ruc: '20498189637',
    razonSocial: 'AREQUIPA EXPRESO MARVISUR E.I.R.L.',
    estadoSunat: 'ACTIVO',
    condicionSunat: 'HABIDO',
    domicilioFiscal: 'Cal. Garci Carbajal Nro. 511, Urb. IV Centenario, Arequipa',
  },
] as const;

/**
 * Validates a Peruvian SUNAT RUC using prefix rules (10, 15, 16, 17, 20)
 * and the official SUNAT Modulo-11 check digit algorithm.
 */
export function isValidPeruvianRuc(rawRuc: string): boolean {
  const ruc = (rawRuc || '').replace(/\D/g, '');
  if (!/^\d{11}$/.test(ruc)) return false;
  const prefix = ruc.slice(0, 2);
  if (!['10', '15', '16', '17', '20'].includes(prefix)) return false;

  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 10; i += 1) {
    sum += Number(ruc[i]) * weights[i];
  }
  const remainder = 11 - (sum % 11);
  const expectedDigit = remainder === 10 ? 0 : remainder === 11 ? 1 : remainder;
  return Number(ruc[10]) === expectedDigit;
}

export function findVerifiedSunatCarrierByRuc(rawRuc: string): SunatVerifiedCarrier | null {
  const clean = (rawRuc || '').replace(/\D/g, '');
  if (!clean) return null;
  return SUNAT_VERIFIED_CARRIERS.find((c) => c.ruc === clean) || null;
}

export function roundWeight3(value?: number | null): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 1000) / 1000;
}

export function formatWeight3(value?: number | null): string {
  return roundWeight3(value).toFixed(3);
}

/**
 * Estimates a realistic default unit weight (KG) by hardware category when a
 * catalog product does not yet have a custom peso_unitario_kg stored.
 */
export function getDefaultUnitWeightKg(category?: string, isService?: boolean): number {
  if (isService) return 0;
  const cat = (category || '').toLowerCase();
  if (cat.includes('laptop') || cat.includes('portátil')) return 2.2;
  if (cat.includes('impresora') || cat.includes('multifuncional')) return 5.5;
  if (cat.includes('monitor') || cat.includes('pantalla')) return 4.2;
  if (cat.includes('case') || cat.includes('pc') || cat.includes('gabinete') || cat.includes('ups')) return 7.5;
  if (cat.includes('fuente') || cat.includes('placa') || cat.includes('motherboard') || cat.includes('tarjeta de video') || cat.includes('gpu')) return 1.2;
  if (cat.includes('procesador') || cat.includes('cpu') || cat.includes('ram') || cat.includes('ssd') || cat.includes('almacenamiento') || cat.includes('disco')) return 0.25;
  if (cat.includes('perif') || cat.includes('mouse') || cat.includes('teclado') || cat.includes('audif') || cat.includes('regalo')) return 0.35;
  return 0.5;
}


