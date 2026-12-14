import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Bounded in-memory TTL cache to prevent upstream rate-limit (429) errors
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class TtlCache<T> {
  private store = new Map<string, CacheEntry<T>>();
  private maxEntries: number;

  constructor(maxEntries = 400) {
    this.maxEntries = maxEntries;
  }

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) this.store.delete(oldestKey);
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }
}

interface ExchangeRatePayload {
  venta: number;
  compra: number;
  fecha: string;
  source: string;
  origen: 'api';
}

interface LookupPayload {
  documento: string;
  tipo: 'DNI' | 'RUC';
  nombre: string;
  direccion: string;
  estado?: string;
  condicion?: string;
  source: string;
}

const tcCache = new TtlCache<ExchangeRatePayload>(10);
const docCache = new TtlCache<LookupPayload>(400);

const ALLOWED_API_PROVIDERS = new Set([
  'auto',
  'apisperu',
  'apiperu_dev',
  'apis_net_pe',
  'apidev_pe',
  'decolecta',
  'json_pe',
  'migo_pe',
]);

function sanitizeProvider(raw: unknown): string {
  if (typeof raw !== 'string') return 'auto';
  const clean = raw.trim().toLowerCase();
  return ALLOWED_API_PROVIDERS.has(clean) ? clean : 'auto';
}

function tokenFingerprint(token: string): string {
  if (!token) return 'public';
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 12);
}

function sanitizeToken(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || /[\r\n]/.test(trimmed)) {
    return '';
  }
  return trimmed;
}

let lastApisNetCallMs = 0;
let apisNetQueue: Promise<void> = Promise.resolve();

function waitApisNetSlot(): Promise<void> {
  const next = apisNetQueue.then(async () => {
    const waitMs = Math.max(0, 1150 - (Date.now() - lastApisNetCallMs));
    if (waitMs > 0) {
      await new Promise((r) => setTimeout(r, waitMs));
    }
    lastApisNetCallMs = Date.now();
  });
  apisNetQueue = next.catch(() => {});
  return next;
}

async function fetchJsonWithRetry(
  url: string,
  headers: Record<string, string>,
  retries = 2,
  options?: { method?: 'GET' | 'POST'; body?: Record<string, unknown> }
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  const isPublicApisNet = url.startsWith('https://api.apis.net.pe/v1/');
  const method = options?.method || 'GET';

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      if (isPublicApisNet) {
        await waitApisNetSlot();
      }
      const reqHeaders: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'MegaERP-Server/1.0',
        ...headers,
      };
      let bodyText: string | undefined;
      if (method === 'POST' && options?.body !== undefined) {
        reqHeaders['Content-Type'] = 'application/json';
        bodyText = JSON.stringify(options.body);
      }

      const res = await fetch(url, {
        method,
        headers: reqHeaders,
        body: bodyText,
        signal: AbortSignal.timeout(8000),
      });

      if (res.status === 429 && attempt < retries) {
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }

      const text = await res.text();
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
      return { ok: res.ok, status: res.status, data: parsed };
    } catch {
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      return { ok: false, status: 502, data: null };
    }
  }
  return { ok: false, status: 502, data: null };
}

function unwrapDataRecord(raw: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!raw) return null;
  if (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) {
    return raw.data as Record<string, unknown>;
  }
  return raw;
}

function extractExchangeRate(
  raw: Record<string, unknown> | null,
  source: string
): ExchangeRatePayload | null {
  const d = unwrapDataRecord(raw);
  if (!d) return null;
  const venta = Number(
    d.precioVenta ?? d.precio_venta ?? d.venta ?? d.sell ?? d.sale ?? d.sale_price
  );
  const compra = Number(
    d.precioCompra ?? d.precio_compra ?? d.compra ?? d.buy ?? d.purchase ?? d.buy_price ?? venta
  );
  if (!Number.isFinite(venta) || venta <= 0) return null;
  return {
    venta,
    compra: Number.isFinite(compra) && compra > 0 ? compra : venta,
    fecha: String(d.fecha || d.date || d.fecha_busqueda || new Date().toISOString().slice(0, 10)),
    source,
    origen: 'api',
  };
}

function cleanSunatField(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v).replace(/\s+/g, ' ').trim();
  if (
    !s ||
    s === '-' ||
    s === '--' ||
    s.toUpperCase() === 'SIN DATO' ||
    s.toUpperCase() === 'NO DISPONIBLE'
  ) {
    return '';
  }
  return s;
}

function buildAddressFromFields(data: Record<string, unknown>): string {
  const direct =
    cleanSunatField(data.direccion_completa) ||
    cleanSunatField(data.direccion) ||
    cleanSunatField(data.domicilioFiscal) ||
    cleanSunatField(data.domicilio_fiscal);

  let street = direct;
  if (!street) {
    const composed = [
      cleanSunatField(data.viaTipo),
      cleanSunatField(data.viaNombre),
      cleanSunatField(data.numero) ? `NRO ${cleanSunatField(data.numero)}` : '',
      cleanSunatField(data.interior) ? `INT ${cleanSunatField(data.interior)}` : '',
      cleanSunatField(data.manzana) ? `MZ ${cleanSunatField(data.manzana)}` : '',
      cleanSunatField(data.lote) ? `LT ${cleanSunatField(data.lote)}` : '',
      cleanSunatField(data.dpto) ? `DPTO ${cleanSunatField(data.dpto)}` : '',
      cleanSunatField(data.zonaCodigo),
      cleanSunatField(data.zonaTipo),
    ].filter(Boolean);
    street = composed.join(' ').trim();
  }

  const locationParts = [
    cleanSunatField(data.distrito),
    cleanSunatField(data.provincia),
    cleanSunatField(data.departamento),
  ].filter(Boolean);

  const resultParts: string[] = [];
  if (street) resultParts.push(street);
  const streetUpper = street.toUpperCase();
  for (const loc of locationParts) {
    const locUpper = loc.toUpperCase();
    if (
      !streetUpper.includes(locUpper) &&
      !resultParts.some((p) => p.toUpperCase() === locUpper)
    ) {
      resultParts.push(loc);
    }
  }
  return resultParts.join(', ');
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'mega-erp-api', timestamp: new Date().toISOString() });
  });

  // Live SUNAT Exchange Rate Endpoint (supports allowlisted token providers + free SUNAT v1 + open.er-api backup)
  app.get('/api/tipo-cambio', async (req: Request, res: Response) => {
    const headerToken = sanitizeToken(req.headers['x-api-token']);
    const envToken = sanitizeToken(process.env.APISPERU_TC_TOKEN || process.env.APISPERU_TOKEN);
    const activeToken = headerToken || envToken;
    const provider = sanitizeProvider(req.query.provider ?? req.headers['x-api-provider']);
    const forceRefresh = req.query.force === '1';
    const cacheKey = `tc:${provider}:${tokenFingerprint(activeToken)}`;

    if (!forceRefresh) {
      const cached = tcCache.get(cacheKey);
      if (cached) {
        res.json({ ...cached, cached: true });
        return;
      }
    }

    const shouldTry = (id: string) => provider === 'auto' || provider === id;
    const todayIso = new Date().toISOString().slice(0, 10);

    // 1. If user or server configured a token, try vetted Peruvian exchange-rate providers
    if (activeToken) {
      if (shouldTry('apisperu')) {
        const apisperuUrls = [
          `https://dniruc.apisperu.com/api/v1/tipo-de-cambio?token=${encodeURIComponent(activeToken)}`,
          `https://dniruc.apisperu.com/api/v1/tipo-cambio?token=${encodeURIComponent(activeToken)}`,
        ];
        for (const url of apisperuUrls) {
          const result = await fetchJsonWithRetry(url, { Authorization: `Bearer ${activeToken}` }, 0);
          if (result.ok) {
            const payload = extractExchangeRate(result.data, 'APISPERU SUNAT');
            if (payload) {
              tcCache.set(cacheKey, payload, 20 * 60 * 1000);
              res.json({ ...payload, cached: false });
              return;
            }
          }
        }
      }

      if (shouldTry('apiperu_dev')) {
        const apiperuDev = await fetchJsonWithRetry(
          'https://apiperu.dev/api/tipo_de_cambio',
          { Authorization: `Bearer ${activeToken}` },
          0,
          { method: 'POST', body: { fecha: todayIso } }
        );
        if (apiperuDev.ok && apiperuDev.data?.success !== false) {
          const payload = extractExchangeRate(apiperuDev.data, 'SUNAT (apiperu.dev)');
          if (payload) {
            tcCache.set(cacheKey, payload, 20 * 60 * 1000);
            res.json({ ...payload, cached: false });
            return;
          }
        }
      }

      if (shouldTry('apis_net_pe')) {
        const apisNetV2 = await fetchJsonWithRetry(
          'https://api.apis.net.pe/v2/sunat/tipo-cambio',
          { Authorization: `Bearer ${activeToken}` },
          0
        );
        if (apisNetV2.ok) {
          const payload = extractExchangeRate(apisNetV2.data, 'SUNAT (apis.net.pe v2)');
          if (payload) {
            tcCache.set(cacheKey, payload, 20 * 60 * 1000);
            res.json({ ...payload, cached: false });
            return;
          }
        }
      }

      if (shouldTry('apidev_pe')) {
        const apidevRes = await fetchJsonWithRetry(
          'https://api.apidev.pe/api/tipo-cambio',
          { Authorization: `Bearer ${activeToken}` },
          0
        );
        if (apidevRes.ok && apidevRes.data?.success !== false) {
          const payload = extractExchangeRate(apidevRes.data, 'SUNAT (apidev.pe)');
          if (payload) {
            tcCache.set(cacheKey, payload, 20 * 60 * 1000);
            res.json({ ...payload, cached: false });
            return;
          }
        }
      }

      if (shouldTry('decolecta')) {
        const decoRes = await fetchJsonWithRetry(
          'https://api.decolecta.com/v1/tipo-cambio/sunat',
          { Authorization: `Bearer ${activeToken}` },
          0
        );
        if (decoRes.ok) {
          const payload = extractExchangeRate(decoRes.data, 'SUNAT (Decolecta)');
          if (payload) {
            tcCache.set(cacheKey, payload, 20 * 60 * 1000);
            res.json({ ...payload, cached: false });
            return;
          }
        }
      }

      if (shouldTry('json_pe')) {
        const jsonPeRes = await fetchJsonWithRetry(
          'https://api.json.pe/api/tipo-de-cambio',
          { Authorization: `Bearer ${activeToken}` },
          0,
          { method: 'POST', body: {} }
        );
        if (jsonPeRes.ok && jsonPeRes.data?.success !== false) {
          const payload = extractExchangeRate(jsonPeRes.data, 'SUNAT (json.pe)');
          if (payload) {
            tcCache.set(cacheKey, payload, 20 * 60 * 1000);
            res.json({ ...payload, cached: false });
            return;
          }
        }
      }

      if (shouldTry('migo_pe')) {
        const migoRes = await fetchJsonWithRetry(
          'https://api.migo.pe/api/v1/exchange/latest',
          {},
          0,
          { method: 'POST', body: { token: activeToken } }
        );
        if (migoRes.ok && migoRes.data?.success !== false) {
          const payload = extractExchangeRate(migoRes.data, 'SUNAT (Migo.pe)');
          if (payload) {
            tcCache.set(cacheKey, payload, 20 * 60 * 1000);
            res.json({ ...payload, cached: false });
            return;
          }
        }
      }
    }

    // 2. Official free SUNAT public endpoint (works immediately with zero token)
    const sunatPublic = await fetchJsonWithRetry(
      'https://api.apis.net.pe/v1/tipo-cambio-sunat',
      {},
      1
    );
    if (sunatPublic.ok && sunatPublic.data) {
      const venta = Number(sunatPublic.data.venta ?? sunatPublic.data.precioVenta);
      const compra = Number(sunatPublic.data.compra ?? sunatPublic.data.precioCompra ?? venta);
      if (Number.isFinite(venta) && venta > 0) {
        const payload: ExchangeRatePayload = {
          venta,
          compra: Number.isFinite(compra) && compra > 0 ? compra : venta,
          fecha: String(sunatPublic.data.fecha || new Date().toISOString().slice(0, 10)),
          source: 'SUNAT Oficial',
          origen: 'api',
        };
        tcCache.set(cacheKey, payload, 20 * 60 * 1000);
        res.json({ ...payload, cached: false });
        return;
      }
    }

    // 3. Global live USD/PEN market rate backup
    const erApi = await fetchJsonWithRetry('https://open.er-api.com/v6/latest/USD', {}, 0);
    if (erApi.ok && erApi.data && typeof erApi.data.rates === 'object' && erApi.data.rates !== null) {
      const rates = erApi.data.rates as Record<string, unknown>;
      const pen = Number(rates.PEN);
      if (Number.isFinite(pen) && pen > 0) {
        const venta = Math.round(pen * 1000) / 1000;
        const compra = Math.round(Math.max(0.1, pen - 0.015) * 1000) / 1000;
        const payload: ExchangeRatePayload = {
          venta,
          compra,
          fecha: new Date().toISOString().slice(0, 10),
          source: 'Mercado USD/PEN',
          origen: 'api',
        };
        tcCache.set(cacheKey, payload, 20 * 60 * 1000);
        res.json({ ...payload, cached: false });
        return;
      }
    }

    res.status(502).json({
      error: 'No se pudo obtener el tipo de cambio en vivo desde SUNAT en este momento.',
    });
  });

  // Live RENIEC (DNI) & SUNAT (RUC) Lookup Endpoint
  app.get('/api/consulta/:tipo/:numero', async (req: Request, res: Response) => {
    const rawTipo = String(req.params.tipo || '').toLowerCase();
    const numero = String(req.params.numero || '').trim();

    if (rawTipo !== 'dni' && rawTipo !== 'ruc') {
      res.status(400).json({ error: 'Tipo de documento inválido. Usa "dni" o "ruc".' });
      return;
    }

    if (rawTipo === 'dni' && !/^\d{8}$/.test(numero)) {
      res.status(400).json({ error: 'Un DNI debe tener exactamente 8 dígitos numéricos.' });
      return;
    }

    if (rawTipo === 'ruc' && !/^\d{11}$/.test(numero)) {
      res.status(400).json({ error: 'Un RUC debe tener exactamente 11 dígitos numéricos.' });
      return;
    }

    const tipoUpper: 'DNI' | 'RUC' = rawTipo === 'dni' ? 'DNI' : 'RUC';
    const headerToken = sanitizeToken(req.headers['x-api-token']);
    const envToken = sanitizeToken(process.env.APISPERU_DNI_TOKEN || process.env.APISPERU_TOKEN);
    const activeToken = headerToken || envToken;
    const provider = sanitizeProvider(req.query.provider ?? req.headers['x-api-provider']);
    const forceRefresh = req.query.force === '1';
    const cacheKey = `${rawTipo}:${numero}:${provider}:${tokenFingerprint(activeToken)}`;

    if (!forceRefresh) {
      const cached = docCache.get(cacheKey);
      if (cached) {
        res.json({ ...cached, cached: true });
        return;
      }
    }

    const shouldTry = (id: string) => provider === 'auto' || provider === id;

    // 1. If token is configured, try allowlisted Peruvian DNI/RUC providers
    if (activeToken) {
      if (shouldTry('apisperu')) {
        const apisperuUrl = `https://dniruc.apisperu.com/api/v1/${rawTipo}/${numero}?token=${encodeURIComponent(activeToken)}`;
        const apRes = await fetchJsonWithRetry(
          apisperuUrl,
          { Authorization: `Bearer ${activeToken}` },
          0
        );
        if (apRes.ok && apRes.data && apRes.data.success !== false) {
          if (tipoUpper === 'DNI') {
            const nombre = [
              apRes.data.nombres,
              apRes.data.apellidoPaterno,
              apRes.data.apellidoMaterno,
            ]
              .filter(Boolean)
              .join(' ')
              .trim();
            if (nombre) {
              const payload: LookupPayload = {
                documento: numero,
                tipo: 'DNI',
                nombre,
                direccion: buildAddressFromFields(apRes.data),
                source: 'APISPERU RENIEC',
              };
              docCache.set(cacheKey, payload, 24 * 60 * 60 * 1000);
              res.json({ ...payload, cached: false });
              return;
            }
          } else {
            const nombre = String(apRes.data.razonSocial || apRes.data.nombre || '').trim();
            if (nombre) {
              const payload: LookupPayload = {
                documento: numero,
                tipo: 'RUC',
                nombre,
                direccion: buildAddressFromFields(apRes.data),
                estado: apRes.data.estado ? String(apRes.data.estado) : undefined,
                condicion: apRes.data.condicion ? String(apRes.data.condicion) : undefined,
                source: 'APISPERU SUNAT',
              };
              docCache.set(cacheKey, payload, 24 * 60 * 60 * 1000);
              res.json({ ...payload, cached: false });
              return;
            }
          }
        }
      }

      if (shouldTry('apiperu_dev')) {
        const devUrl =
          tipoUpper === 'DNI' ? 'https://apiperu.dev/api/dni' : 'https://apiperu.dev/api/ruc';
        const devBody = tipoUpper === 'DNI' ? { dni: numero } : { ruc: numero };
        const devRes = await fetchJsonWithRetry(
          devUrl,
          { Authorization: `Bearer ${activeToken}` },
          0,
          { method: 'POST', body: devBody }
        );
        const d = unwrapDataRecord(devRes.data);
        if (devRes.ok && devRes.data?.success !== false && d) {
          const nombre =
            tipoUpper === 'DNI'
              ? String(
                  d.nombre_completo ||
                    [d.nombres, d.apellido_paterno, d.apellido_materno].filter(Boolean).join(' ')
                ).trim()
              : String(d.nombre_o_razon_social || d.razon_social || d.nombre || '').trim();
          if (nombre) {
            const payload: LookupPayload = {
              documento: numero,
              tipo: tipoUpper,
              nombre,
              direccion: buildAddressFromFields(d),
              estado: d.estado ? String(d.estado) : undefined,
              condicion: d.condicion ? String(d.condicion) : undefined,
              source: tipoUpper === 'DNI' ? 'apiperu.dev RENIEC' : 'apiperu.dev SUNAT',
            };
            docCache.set(cacheKey, payload, 24 * 60 * 60 * 1000);
            res.json({ ...payload, cached: false });
            return;
          }
        }
      }

      if (shouldTry('apis_net_pe')) {
        const v2Url =
          tipoUpper === 'DNI'
            ? `https://api.apis.net.pe/v2/reniec/dni?numero=${numero}`
            : `https://api.apis.net.pe/v2/sunat/ruc?numero=${numero}`;
        const v2Res = await fetchJsonWithRetry(v2Url, { Authorization: `Bearer ${activeToken}` }, 0);
        if (v2Res.ok && v2Res.data) {
          const nombre =
            tipoUpper === 'DNI'
              ? String(
                  v2Res.data.nombreCompleto ||
                    [v2Res.data.nombres, v2Res.data.apellidoPaterno, v2Res.data.apellidoMaterno]
                      .filter(Boolean)
                      .join(' ')
                ).trim()
              : String(v2Res.data.razonSocial || v2Res.data.nombre || '').trim();
          if (nombre) {
            const payload: LookupPayload = {
              documento: numero,
              tipo: tipoUpper,
              nombre,
              direccion: buildAddressFromFields(v2Res.data),
              estado: v2Res.data.estado ? String(v2Res.data.estado) : undefined,
              condicion: v2Res.data.condicion ? String(v2Res.data.condicion) : undefined,
              source: tipoUpper === 'DNI' ? 'RENIEC (v2)' : 'SUNAT (v2)',
            };
            docCache.set(cacheKey, payload, 24 * 60 * 60 * 1000);
            res.json({ ...payload, cached: false });
            return;
          }
        }
      }

      if (shouldTry('decolecta')) {
        const decoUrl =
          tipoUpper === 'DNI'
            ? `https://api.decolecta.com/v1/reniec/dni?numero=${numero}`
            : `https://api.decolecta.com/v1/sunat/ruc?numero=${numero}`;
        const decoRes = await fetchJsonWithRetry(
          decoUrl,
          { Authorization: `Bearer ${activeToken}` },
          0
        );
        const d = unwrapDataRecord(decoRes.data);
        if (decoRes.ok && d) {
          const nombre =
            tipoUpper === 'DNI'
              ? String(
                  d.full_name ||
                    d.nombreCompleto ||
                    [d.first_name || d.nombres, d.first_last_name || d.apellidoPaterno, d.second_last_name || d.apellidoMaterno]
                      .filter(Boolean)
                      .join(' ')
                ).trim()
              : String(d.razon_social || d.razonSocial || d.nombre || '').trim();
          if (nombre) {
            const payload: LookupPayload = {
              documento: numero,
              tipo: tipoUpper,
              nombre,
              direccion: buildAddressFromFields(d),
              estado: d.estado ? String(d.estado) : undefined,
              condicion: d.condicion ? String(d.condicion) : undefined,
              source: tipoUpper === 'DNI' ? 'Decolecta RENIEC' : 'Decolecta SUNAT',
            };
            docCache.set(cacheKey, payload, 24 * 60 * 60 * 1000);
            res.json({ ...payload, cached: false });
            return;
          }
        }
      }
    }

    // 2. Public live RENIEC / SUNAT endpoint (works out of the box with zero token)
    const publicUrl =
      tipoUpper === 'DNI'
        ? `https://api.apis.net.pe/v1/dni?numero=${numero}`
        : `https://api.apis.net.pe/v1/ruc?numero=${numero}`;

    const pubRes = await fetchJsonWithRetry(publicUrl, {}, 1);
    if (pubRes.ok && pubRes.data) {
      const nombre =
        tipoUpper === 'DNI'
          ? String(
              pubRes.data.nombre ||
                [pubRes.data.nombres, pubRes.data.apellidoPaterno, pubRes.data.apellidoMaterno]
                  .filter(Boolean)
                  .join(' ')
            ).trim()
          : String(pubRes.data.nombre || pubRes.data.razonSocial || '').trim();

      if (nombre) {
        const payload: LookupPayload = {
          documento: numero,
          tipo: tipoUpper,
          nombre,
          direccion: buildAddressFromFields(pubRes.data),
          estado: pubRes.data.estado ? String(pubRes.data.estado) : undefined,
          condicion: pubRes.data.condicion ? String(pubRes.data.condicion) : undefined,
          source: tipoUpper === 'DNI' ? 'RENIEC Oficial' : 'SUNAT Oficial',
        };
        docCache.set(cacheKey, payload, 24 * 60 * 60 * 1000);
        res.json({ ...payload, cached: false });
        return;
      }
    }

    if (pubRes.status === 404 || pubRes.status === 422) {
      res.status(404).json({
        error: `No se encontró ningún registro oficial para el ${tipoUpper} ${numero}.`,
      });
      return;
    }

    if (pubRes.status === 429) {
      res.status(429).json({
        error:
          'Límite temporal de consultas alcanzado. Espera unos segundos o configura tu token personal de APISPERU en Configuración.',
      });
      return;
    }

    res.status(502).json({
      error: `No se pudo consultar el ${tipoUpper} ${numero} en este momento. Intenta nuevamente.`,
    });
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Mega ERP server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Mega ERP server:', err);
  process.exit(1);
});
