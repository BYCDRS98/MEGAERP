import 'dotenv/config';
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
  retries = 2
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  const isPublicApisNet = url.startsWith('https://api.apis.net.pe/v1/');

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      if (isPublicApisNet) {
        await waitApisNetSlot();
      }
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'MegaERP-Server/1.0',
          ...headers,
        },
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

  // Live SUNAT Exchange Rate Endpoint (supports APISPERU token, apis.net.pe v2 token, free SUNAT v1, and open.er-api backup)
  app.get('/api/tipo-cambio', async (req: Request, res: Response) => {
    const headerToken = sanitizeToken(req.headers['x-api-token']);
    const envToken = sanitizeToken(process.env.APISPERU_TC_TOKEN || process.env.APISPERU_TOKEN);
    const activeToken = headerToken || envToken;
    const forceRefresh = req.query.force === '1';
    const cacheKey = activeToken ? 'tc:token' : 'tc:public';

    if (!forceRefresh) {
      const cached = tcCache.get(cacheKey);
      if (cached) {
        res.json({ ...cached, cached: true });
        return;
      }
    }

    // 1. If user or server configured a token, try APISPERU & apis.net.pe v2 first
    if (activeToken) {
      const apisperuUrls = [
        `https://dniruc.apisperu.com/api/v1/tipo-de-cambio?token=${encodeURIComponent(activeToken)}`,
        `https://dniruc.apisperu.com/api/v1/tipo-cambio?token=${encodeURIComponent(activeToken)}`,
      ];

      for (const url of apisperuUrls) {
        const result = await fetchJsonWithRetry(url, { Authorization: `Bearer ${activeToken}` }, 0);
        if (result.ok && result.data) {
          const venta = Number(result.data.precioVenta ?? result.data.venta ?? result.data.sell);
          const compra = Number(result.data.precioCompra ?? result.data.compra ?? result.data.buy ?? venta);
          if (Number.isFinite(venta) && venta > 0) {
            const payload: ExchangeRatePayload = {
              venta,
              compra: Number.isFinite(compra) && compra > 0 ? compra : venta,
              fecha: String(result.data.fecha || new Date().toISOString().slice(0, 10)),
              source: 'APISPERU SUNAT',
              origen: 'api',
            };
            tcCache.set(cacheKey, payload, 20 * 60 * 1000);
            res.json({ ...payload, cached: false });
            return;
          }
        }
      }

      const apisNetV2 = await fetchJsonWithRetry(
        'https://api.apis.net.pe/v2/sunat/tipo-cambio',
        { Authorization: `Bearer ${activeToken}` },
        0
      );
      if (apisNetV2.ok && apisNetV2.data) {
        const venta = Number(apisNetV2.data.precioVenta ?? apisNetV2.data.venta);
        const compra = Number(apisNetV2.data.precioCompra ?? apisNetV2.data.compra ?? venta);
        if (Number.isFinite(venta) && venta > 0) {
          const payload: ExchangeRatePayload = {
            venta,
            compra: Number.isFinite(compra) && compra > 0 ? compra : venta,
            fecha: String(apisNetV2.data.fecha || new Date().toISOString().slice(0, 10)),
            source: 'SUNAT (apis.net.pe v2)',
            origen: 'api',
          };
          tcCache.set(cacheKey, payload, 20 * 60 * 1000);
          res.json({ ...payload, cached: false });
          return;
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
    const cacheKey = `${rawTipo}:${numero}`;
    const cached = docCache.get(cacheKey);
    if (cached) {
      res.json({ ...cached, cached: true });
      return;
    }

    const headerToken = sanitizeToken(req.headers['x-api-token']);
    const envToken = sanitizeToken(process.env.APISPERU_DNI_TOKEN || process.env.APISPERU_TOKEN);
    const activeToken = headerToken || envToken;

    // 1. If token is configured, try APISPERU & apis.net.pe v2
    if (activeToken) {
      const apisperuUrl = `https://dniruc.apisperu.com/api/v1/${rawTipo}/${numero}?token=${encodeURIComponent(activeToken)}`;
      const apRes = await fetchJsonWithRetry(apisperuUrl, { Authorization: `Bearer ${activeToken}` }, 0);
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
