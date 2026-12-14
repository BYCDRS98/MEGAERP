import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Menu,
  CheckCircle2,
  AlertCircle,
  Info,
  AlertTriangle,
  X,
  Loader2,
  Copy,
  RefreshCw,
} from 'lucide-react';
import { isSupabaseMissingTableError, supabase } from './lib/supabase';
import {
  getRolePermissions,
  normalizeAuthEmail,
  resolveValidRole,
  syncUserSessionFromSupabase,
  type SessionSyncState,
  type UserPermissions,
} from './lib/authSyncService';
import { installGlobalUppercaseNormalizer } from './lib/inputCaseNormalizer';
import {
  createKardexMovementInSupabase,
  deleteKardexMovementInSupabase,
  fetchAdelantos,
  fetchBitacoraSistema,
  fetchClientes,
  fetchComprasWithDetalles,
  fetchConfiguracionMap,
  fetchCotizacionesWithDetalles,
  fetchGarantias,
  fetchGuiasRemision,
  fetchMovimientosKardex,
  fetchProductosWithSeries,
  fetchUsuarios,
  fetchVentasWithDetalles,
  mapMovimientoKardexRow,
  saveConfigSection,
  subscribeMegaErpRealtime,
} from './lib/supabaseService';
import schemaSqlRaw from '../supabase/schema.sql?raw';
import {
  DEFAULT_ALERT_SETTINGS,
  DEFAULT_API_SETTINGS,
  DEFAULT_COMPANY_INFO,
  DEFAULT_LOGOS,
  DEFAULT_SALES_GOAL_SETTINGS,
  STORAGE_KEYS,
  fetchApisPeruExchangeRate,
  getBrandDisplayName,
  isServiceProduct,
  loadAlertSettings,
  loadApiSettings,
  loadCompanyInfo,
  loadLogos,
  loadRoundingRule,
  loadSalesGoalSettings,
  saveAlertSettings,
  saveApiSettings,
  saveCompanyInfo,
  saveLogos,
  saveRoundingRule,
  saveSalesGoalSettings,
} from './lib/utils';
import { flushPendingSystemAuditEvents, recordSystemAuditEvent } from './lib/systemAudit';
import type {
  ActiveView,
  AdelantoDoc,
  AlertSettings,
  ApiSettings,
  ClienteDoc,
  CompanyInfo,
  CompraDoc,
  CorporateLogos,
  CotizacionDoc,
  GarantiaDoc,
  GuiaRemisionDoc,
  MovimientoKardexDoc,
  ProductoDoc,
  RoundingRule,
  SalesGoalSettings,
  SystemAuditLogDoc,
  TcSyncStatus,
  ToastMessage,
  UserRole,
  UsuarioDoc,
  VentaDoc,
} from './types';
import { LoginModal } from './components/LoginModal';
import { Sidebar } from './components/Sidebar';
import { ExchangeRateWidget } from './components/ExchangeRateWidget';
import { DashboardView } from './components/DashboardView';
import { POSView } from './components/POSView';
import { KardexView } from './components/KardexView';
import { CotizacionesView } from './components/CotizacionesView';
import { GarantiasView, computeWarrantyDays } from './components/GarantiasView';
import { SettingsView } from './components/SettingsView';
import { SystemResetModal } from './components/SystemResetModal';

const VIEW_TITLES: Record<ActiveView, { title: string; subtitle: string }> = {
  dashboard: {
    title: 'Dashboard Financiero',
    subtitle: 'Indicadores clave de ventas, utilidad bruta, inventario y cotizaciones en tiempo real',
  },
  pos: {
    title: 'Nueva Venta',
    subtitle: 'Facturación rápida con consulta DNI/RUC, servicios, historial y PDF empresarial',
  },
  kardex: {
    title: 'Kardex & Stock',
    subtitle: 'Catálogo de productos, movimientos Kardex en tiempo real, series S/N y compras',
  },
  cotizaciones: {
    title: 'Cotizaciones',
    subtitle: 'Emisión de proformas, cotizador express e historial de cotizaciones',
  },
  garantias: {
    title: 'Garantías',
    subtitle: 'Control de recepción de equipos, tiempos en taller, trazabilidad S/N, PDF y WhatsApp',
  },
  configuracion: {
    title: 'Configuración del Sistema',
    subtitle: 'Empresa, precios, usuarios, bitácora de sistema, Supabase y APIs',
  },
};

export default function App() {
  // Auth & DB synchronization state
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<UsuarioDoc | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [sessionSync, setSessionSync] = useState<SessionSyncState>({
    status: 'idle',
    permissions: null,
    counts: null,
    failedModules: [],
    error: null,
    syncedAt: null,
  });
  const pendingLoginToastRef = useRef(false);
  const dbVerifiedSessionRef = useRef(false);

  // Navigation & UI state
  const [activeView, setActiveView] = useState<ActiveView>('pos');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEYS.SIDEBAR_COLLAPSED) === 'true'
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingImportQuote, setPendingImportQuote] = useState<CotizacionDoc | null>(null);
  const [pendingPosProduct, setPendingPosProduct] = useState<ProductoDoc | null>(null);
  const [pendingQuoteProduct, setPendingQuoteProduct] = useState<ProductoDoc | null>(null);
  const [kardexTargetTab, setKardexTargetTab] = useState<'stock' | 'ingresos' | 'movimientos' | null>(null);
  const [posTargetTab, setPosTargetTab] = useState<'pos' | 'historial' | null>(null);
  const [quotesTargetTab, setQuotesTargetTab] = useState<'new' | 'express' | 'historial' | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Supabase connection & schema readiness
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [realtimeStatus, setRealtimeStatus] = useState<string>('IDLE');

  // Global Persisted Settings
  const [apiSettings, setApiSettings] = useState<ApiSettings>(() => loadApiSettings());
  const [roundingRule, setRoundingRule] = useState<RoundingRule>(() => loadRoundingRule());
  const [logos, setLogos] = useState<CorporateLogos>(() => loadLogos());
  const [company, setCompany] = useState<CompanyInfo>(() => loadCompanyInfo());
  const [alertSettings, setAlertSettings] = useState<AlertSettings>(() => loadAlertSettings());
  const [salesGoals, setSalesGoals] = useState<SalesGoalSettings>(() => loadSalesGoalSettings());

  // Live Exchange Rate state
  const [tipoCambio, setTipoCambio] = useState<number>(() => apiSettings.manualTc || 3.75);
  const [tipoCambioCompra, setTipoCambioCompra] = useState<number>(
    () => Math.max(0.1, (apiSettings.manualTc || 3.75) - 0.02)
  );
  const [tcSource, setTcSource] = useState<'api' | 'manual'>('manual');
  const [tcSourceLabel, setTcSourceLabel] = useState<string>('Manual');
  const [tcFecha, setTcFecha] = useState<string>('');
  const [tcStatus, setTcStatus] = useState<TcSyncStatus>('stale');
  const [tcLoading, setTcLoading] = useState(false);

  // Real-time Supabase PostgreSQL tables
  const [productos, setProductos] = useState<ProductoDoc[]>([]);
  const [movimientosKardex, setMovimientosKardex] = useState<MovimientoKardexDoc[]>([]);
  const [cotizaciones, setCotizaciones] = useState<CotizacionDoc[]>([]);
  const [ventas, setVentas] = useState<VentaDoc[]>([]);
  const [adelantos, setAdelantos] = useState<AdelantoDoc[]>([]);
  const [compras, setCompras] = useState<CompraDoc[]>([]);
  const [garantias, setGarantias] = useState<GarantiaDoc[]>([]);
  const [guiasRemision, setGuiasRemision] = useState<GuiaRemisionDoc[]>([]);
  const [clientes, setClientes] = useState<ClienteDoc[]>([]);
  const [usuarios, setUsuarios] = useState<UsuarioDoc[]>([]);
  const [systemLogs, setSystemLogs] = useState<SystemAuditLogDoc[]>([]);

  const lowStockInitialToastSent = useRef(false);
  const productosRef = useRef<ProductoDoc[]>([]);
  const movimientosRef = useRef<MovimientoKardexDoc[]>([]);
  const realtimeEventHooksRef = useRef<
    Array<(eventType: string, rowId: string) => void>
  >([]);

  useEffect(() => {
    productosRef.current = productos;
  }, [productos]);

  useEffect(() => {
    const brandName = getBrandDisplayName(company);
    document.title = `${brandName} — Gestión Comercial`;
  }, [company.nombre_comercial]);

  useEffect(() => {
    movimientosRef.current = movimientosKardex;
  }, [movimientosKardex]);

  // Global uppercase normalizer for user-entered/pasted text inputs (emails lowercase, passwords preserved)
  useEffect(() => {
    return installGlobalUppercaseNormalizer();
  }, []);

  const notify = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const syncExchangeRate = useCallback(
    async (overrideSettings?: ApiSettings, silent = false, force = false) => {
      const cfg = overrideSettings || apiSettings;
      if (!cfg.autoFetchTc && !force) {
        setTipoCambio(cfg.manualTc || 3.75);
        setTipoCambioCompra(Math.max(0.1, (cfg.manualTc || 3.75) - 0.02));
        setTcSource('manual');
        setTcSourceLabel('Manual');
        setTcStatus('stale');
        return;
      }

      setTcLoading(true);
      try {
        const res = await fetchApisPeruExchangeRate(cfg.tcToken, force, cfg.tcProvider);
        setTipoCambio(res.venta);
        setTipoCambioCompra(res.compra);
        setTcSource('api');
        setTcSourceLabel(res.source || 'SUNAT Oficial');
        setTcFecha(res.fecha || '');

        let nextStatus: TcSyncStatus = 'synced';
        if (res.fecha && /^\d{4}-\d{2}-\d{2}$/.test(res.fecha)) {
          const [fy, fm, fd] = res.fecha.split('-').map(Number);
          const rateDate = new Date(fy, fm - 1, fd);
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          const diffDays = Math.floor((today.getTime() - rateDate.getTime()) / (1000 * 60 * 60 * 24));
          if (diffDays > 1) {
            nextStatus = 'stale';
          }
        }
        setTcStatus(nextStatus);

        if (!silent) {
          notify({
            type: 'success',
            title: `Tipo de cambio actualizado (${res.source || 'SUNAT'})`,
            message: `Venta: S/ ${res.venta.toFixed(3)} · Compra: S/ ${res.compra.toFixed(3)}${res.fecha ? ` · ${res.fecha}` : ''}`,
          });
        }
      } catch (err) {
        setTipoCambio(cfg.manualTc || 3.75);
        setTipoCambioCompra(Math.max(0.1, (cfg.manualTc || 3.75) - 0.02));
        setTcSource('manual');
        setTcSourceLabel('Manual');
        setTcStatus('failed');
        if (!silent) {
          notify({
            type: 'warning',
            title: 'Respaldo manual aplicado',
            message:
              err instanceof Error
                ? `${err.message} Usando S/ ${(cfg.manualTc || 3.75).toFixed(3)}.`
                : 'No se pudo consultar el tipo de cambio en vivo.',
          });
        }
      } finally {
        setTcLoading(false);
      }
    },
    [apiSettings, notify]
  );

  useEffect(() => {
    syncExchangeRate(apiSettings, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Resolve active Supabase Auth user + strictly validate profile & role in `usuarios`
  const syncAuthSession = useCallback(async (authUser: { id: string; email?: string | null } | null) => {
    if (!authUser || !authUser.email) {
      setCurrentUser((prev) => {
        // Keep active DB-verified session in memory unless explicitly signed out
        if (prev && dbVerifiedSessionRef.current) return prev;
        return null;
      });
      setAuthReady(true);
      return;
    }

    const normalized = normalizeAuthEmail(authUser.email);
    try {
      const { data: profile, error } = await supabase
        .from('usuarios')
        .select('*')
        .or(`auth_uid.eq.${authUser.id},email.ilike.${normalized}`)
        .maybeSingle();

      if (error) {
        if (isSupabaseMissingTableError(error)) {
          setSchemaMissing(true);
          setCurrentUser({
            uid: authUser.id,
            nombre: normalized.split('@')[0].toUpperCase(),
            email: normalized,
            rol: 'admin',
            activo: true,
          });
          setAuthReady(true);
          return;
        }
        throw error;
      }

      if (!profile) {
        const { count } = await supabase
          .from('usuarios')
          .select('id', { count: 'exact', head: true });
        if ((count ?? 0) > 0) {
          await supabase.auth.signOut().catch(() => {});
          setCurrentUser(null);
          setAuthError('Esta cuenta fue eliminada o no tiene acceso autorizado al sistema.');
          setAuthReady(true);
          return;
        }
        const initialName = normalized.split('@')[0].toUpperCase();
        await supabase.from('usuarios').insert({
          auth_uid: authUser.id,
          nombre: initialName,
          email: normalized,
          rol: 'admin',
          activo: true,
        });
        setCurrentUser({
          uid: authUser.id,
          nombre: initialName,
          email: normalized,
          rol: 'admin',
          activo: true,
        });
      } else {
        if (profile.activo === false) {
          await supabase.auth.signOut().catch(() => {});
          setCurrentUser(null);
          setAuthError('Tu cuenta está suspendida por el administrador.');
          setAuthReady(true);
          return;
        }
        const resolvedRole = resolveValidRole(profile.rol);
        if (!resolvedRole) {
          await supabase.auth.signOut().catch(() => {});
          setCurrentUser(null);
          setAuthError('Tu cuenta no tiene un rol de permisos válido asignado en la base de datos.');
          setAuthReady(true);
          return;
        }
        setCurrentUser({
          uid: authUser.id,
          nombre: String(profile.nombre || normalized.split('@')[0].toUpperCase()),
          email: normalizeAuthEmail(String(profile.email || normalized)),
          rol: resolvedRole,
          activo: profile.activo !== false,
        });
      }
      setAuthError(null);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'No se pudo validar tu perfil y permisos en la base de datos.';
      setCurrentUser(null);
      setAuthError(`Error al validar sesión en Supabase: ${msg}`);
    } finally {
      setAuthReady(true);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      void syncAuthSession(data.session?.user ?? null);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'SIGNED_OUT') {
        setCurrentUser(null);
        setSessionSync({
          status: 'idle',
          permissions: null,
          counts: null,
          failedModules: [],
          error: null,
          syncedAt: null,
        });
        setAuthReady(true);
        return;
      }
      if (session?.user) {
        void syncAuthSession(session.user);
      }
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [syncAuthSession]);

  // Individual refresh loaders (used on initial load + Realtime updates)
  const reloadProductos = useCallback(async () => {
    try {
      const { productos: list } = await fetchProductosWithSeries();
      setProductos(list);
      setSchemaMissing(false);
    } catch (err) {
      if (isSupabaseMissingTableError(err)) setSchemaMissing(true);
    }
  }, []);

  const reloadKardex = useCallback(async () => {
    try {
      const list = await fetchMovimientosKardex();
      setMovimientosKardex(list);
      setSchemaMissing(false);
    } catch (err) {
      if (isSupabaseMissingTableError(err)) setSchemaMissing(true);
    }
  }, []);

  const reloadVentas = useCallback(async () => {
    try {
      const list = await fetchVentasWithDetalles();
      setVentas(list);
    } catch (err) {
      if (isSupabaseMissingTableError(err)) setSchemaMissing(true);
    }
  }, []);

  const reloadCotizaciones = useCallback(async () => {
    try {
      const list = await fetchCotizacionesWithDetalles();
      setCotizaciones(list);
    } catch (err) {
      if (isSupabaseMissingTableError(err)) setSchemaMissing(true);
    }
  }, []);

  const reloadCompras = useCallback(async () => {
    try {
      const list = await fetchComprasWithDetalles();
      setCompras(list);
    } catch (err) {
      if (isSupabaseMissingTableError(err)) setSchemaMissing(true);
    }
  }, []);

  const reloadClientes = useCallback(async () => {
    try {
      const list = await fetchClientes();
      setClientes(list);
    } catch (err) {
      if (isSupabaseMissingTableError(err)) setSchemaMissing(true);
    }
  }, []);

  const reloadAdelantos = useCallback(async () => {
    try {
      const list = await fetchAdelantos();
      setAdelantos(list);
    } catch (err) {
      if (isSupabaseMissingTableError(err)) setSchemaMissing(true);
    }
  }, []);

  const reloadGarantias = useCallback(async () => {
    try {
      const list = await fetchGarantias();
      setGarantias(list);
    } catch (err) {
      if (isSupabaseMissingTableError(err)) setSchemaMissing(true);
    }
  }, []);

  const reloadGuiasRemision = useCallback(async () => {
    try {
      const list = await fetchGuiasRemision();
      setGuiasRemision(list);
    } catch (err) {
      if (isSupabaseMissingTableError(err)) setSchemaMissing(true);
    }
  }, []);

  const reloadUsuarios = useCallback(async () => {
    try {
      const list = await fetchUsuarios();
      setUsuarios(list);
      if (currentUser) {
        const me = list.find(
          (u) => u.uid === currentUser.uid || u.email === currentUser.email
        );
        if (me) {
          if (me.activo === false) {
            void supabase.auth.signOut();
            setCurrentUser(null);
            setAuthError('Tu cuenta está suspendida por el administrador.');
          } else if (
            me.rol !== currentUser.rol ||
            me.nombre !== currentUser.nombre ||
            me.email !== currentUser.email
          ) {
            setCurrentUser(me);
          }
        }
      }
    } catch (err) {
      if (isSupabaseMissingTableError(err)) setSchemaMissing(true);
    }
  }, [currentUser]);

  const reloadBitacora = useCallback(async () => {
    if (!currentUser || currentUser.rol !== 'admin') {
      setSystemLogs([]);
      return;
    }
    try {
      const list = await fetchBitacoraSistema();
      setSystemLogs(list);
    } catch {
      // ignore if missing
    }
  }, [currentUser]);

  const applyConfiguracionMapToState = useCallback(
    (cfgMap: Record<string, Record<string, unknown>>) => {
      if (cfgMap.empresa) {
        const merged: CompanyInfo = {
          ...DEFAULT_COMPANY_INFO,
          ...loadCompanyInfo(),
          ...(cfgMap.empresa as Partial<CompanyInfo>),
        };
        setCompany(merged);
        saveCompanyInfo(merged);
      }
      if (cfgMap.alertas) {
        const remote = cfgMap.alertas as Partial<AlertSettings>;
        const merged: AlertSettings = {
          ...DEFAULT_ALERT_SETTINGS,
          ...loadAlertSettings(),
          ...remote,
          lowStockThreshold:
            Number.isFinite(Number(remote.lowStockThreshold)) &&
            Number(remote.lowStockThreshold) >= 0
              ? Math.floor(Number(remote.lowStockThreshold))
              : loadAlertSettings().lowStockThreshold,
        };
        setAlertSettings(merged);
        saveAlertSettings(merged);
      }
      if (cfgMap.metas) {
        const remote = cfgMap.metas as Partial<SalesGoalSettings>;
        const merged: SalesGoalSettings = {
          ...DEFAULT_SALES_GOAL_SETTINGS,
          ...loadSalesGoalSettings(),
          ...remote,
          monthlyGoals: {
            ...(loadSalesGoalSettings().monthlyGoals || {}),
            ...(remote.monthlyGoals || {}),
          },
        };
        setSalesGoals(merged);
        saveSalesGoalSettings(merged);
      }
      if (cfgMap.redondeo) {
        const rawRule = (cfgMap.redondeo as { rule?: unknown }).rule;
        if (rawRule === 'none' || rawRule === 'ceil' || rawRule === 'multiple5') {
          setRoundingRule(rawRule);
          saveRoundingRule(rawRule);
        }
      }
      if (cfgMap.logos) {
        const mergedLogos: CorporateLogos = {
          ...DEFAULT_LOGOS,
          ...(cfgMap.logos as Partial<CorporateLogos>),
        };
        setLogos(mergedLogos);
        saveLogos(mergedLogos);
      }
      let effectiveAutoFetchTc = apiSettings.autoFetchTc;
      if (cfgMap.apis) {
        const remoteApis = cfgMap.apis as Partial<ApiSettings>;
        const localPrefs = loadApiSettings();
        const mergedApis: ApiSettings = {
          ...DEFAULT_API_SETTINGS,
          ...localPrefs,
          ...remoteApis,
          tcToken: typeof remoteApis.tcToken === 'string' ? remoteApis.tcToken.trim() : '',
          dniRucToken:
            typeof remoteApis.dniRucToken === 'string' ? remoteApis.dniRucToken.trim() : '',
          tcProvider: remoteApis.tcProvider || localPrefs.tcProvider || 'auto',
          dniRucProvider: remoteApis.dniRucProvider || localPrefs.dniRucProvider || 'auto',
          manualTc:
            Number(remoteApis.manualTc) > 0
              ? Number(remoteApis.manualTc)
              : localPrefs.manualTc,
        };
        effectiveAutoFetchTc = mergedApis.autoFetchTc;
        setApiSettings(mergedApis);
        saveApiSettings(mergedApis);
      }
      if (cfgMap.parametros_generales) {
        const params = cfgMap.parametros_generales as {
          tipo_cambio?: number;
          stock_minimo?: number;
        };
        if (typeof params.tipo_cambio === 'number' && params.tipo_cambio > 0 && !effectiveAutoFetchTc) {
          setTipoCambio(params.tipo_cambio);
        }
      }
    },
    [apiSettings.autoFetchTc]
  );

  const reloadConfiguracion = useCallback(async () => {
    try {
      const cfgMap = await fetchConfiguracionMap();
      applyConfiguracionMapToState(cfgMap);
    } catch (err) {
      if (isSupabaseMissingTableError(err)) setSchemaMissing(true);
    }
  }, [applyConfiguracionMapToState]);

  const reloadAllSupabaseData = useCallback(
    async (options?: { notifySuccess?: boolean; targetUser?: UsuarioDoc }) => {
      const activeTarget = options?.targetUser || currentUser;
      if (!activeTarget) return;

      setSessionSync((prev) => ({
        ...prev,
        status: 'syncing',
        error: null,
      }));

      const syncResult = await syncUserSessionFromSupabase(activeTarget);

      if (syncResult.schemaMissing) {
        setSchemaMissing(true);
      } else {
        setSchemaMissing(false);
      }

      if (syncResult.profileError === 'suspended' || syncResult.profileError === 'not_found' || syncResult.profileError === 'invalid_role') {
        await supabase.auth.signOut().catch(() => {});
        setCurrentUser(null);
        setSessionSync({
          status: 'error',
          permissions: null,
          counts: null,
          failedModules: syncResult.failedModules,
          error: syncResult.error || 'Error validando perfil y permisos del usuario.',
          syncedAt: syncResult.syncedAt,
        });
        setAuthError(syncResult.error || 'Tu perfil no pudo ser validado en la base de datos.');
        return;
      }

      if (syncResult.user) {
        setCurrentUser((prev) => {
          if (
            prev &&
            prev.uid === syncResult.user!.uid &&
            prev.nombre === syncResult.user!.nombre &&
            prev.email === syncResult.user!.email &&
            prev.rol === syncResult.user!.rol &&
            prev.activo === syncResult.user!.activo
          ) {
            return prev;
          }
          return syncResult.user!;
        });
      }

      const payload = syncResult.data;
      if (payload) {
        if (payload.configuracion) applyConfiguracionMapToState(payload.configuracion);
        if (payload.productos) setProductos(payload.productos);
        if (payload.movimientosKardex) setMovimientosKardex(payload.movimientosKardex);
        if (payload.ventas) setVentas(payload.ventas);
        if (payload.cotizaciones) setCotizaciones(payload.cotizaciones);
        if (payload.compras) setCompras(payload.compras);
        if (payload.clientes) setClientes(payload.clientes);
        if (payload.adelantos) setAdelantos(payload.adelantos);
        if (payload.garantias) setGarantias(payload.garantias);
        if (payload.guiasRemision) setGuiasRemision(payload.guiasRemision);
        if (payload.usuarios) setUsuarios(payload.usuarios);
        if (payload.systemLogs) setSystemLogs(payload.systemLogs);
      }

      const resolvedPermissions =
        syncResult.permissions || getRolePermissions(syncResult.user?.rol || activeTarget.rol);

      setSessionSync({
        status: syncResult.ok ? 'synced' : 'error',
        permissions: resolvedPermissions,
        counts: syncResult.counts || null,
        failedModules: syncResult.failedModules,
        error: syncResult.ok ? null : syncResult.error || 'Error sincronizando datos desde Supabase.',
        syncedAt: syncResult.syncedAt,
      });

      const shouldNotifySuccess = options?.notifySuccess || pendingLoginToastRef.current;
      if (syncResult.ok && shouldNotifySuccess) {
        pendingLoginToastRef.current = false;
        const c = syncResult.counts;
        const roleLabel =
          resolvedPermissions.rol === 'admin'
            ? 'Administrador'
            : resolvedPermissions.rol === 'soporte'
            ? 'Soporte Técnico'
            : 'Vendedor';
        notify({
          type: 'success',
          title: 'Sesión iniciada y sincronizada',
          message: `${syncResult.user?.nombre || activeTarget.nombre} (${roleLabel}) · ${resolvedPermissions.allowedViews.length} módulos habilitados · ${c?.productos ?? 0} productos y ${c?.ventas ?? 0} ventas sincronizados.`,
        });
      } else if (!syncResult.ok) {
        pendingLoginToastRef.current = false;
        notify({
          type: 'error',
          title: 'Error de sincronización de sesión',
          message:
            syncResult.error ||
            'No se pudieron cargar todos los ítems y permisos desde la base de datos. Usa "Reintentar sincronización".',
        });
      }
    },
    [currentUser, applyConfiguracionMapToState, notify]
  );

  // Initial load + single managed Supabase Realtime subscription when authenticated
  useEffect(() => {
    if (!currentUser) {
      setSystemLogs([]);
      setRealtimeStatus('IDLE');
      setSessionSync({
        status: 'idle',
        permissions: null,
        counts: null,
        failedModules: [],
        error: null,
        syncedAt: null,
      });
      return;
    }

    void flushPendingSystemAuditEvents();
    void reloadAllSupabaseData({ targetUser: currentUser });

    const unsubscribe = subscribeMegaErpRealtime({
      onKardexChange: (payload) => {
        const eventType = payload.eventType;
        if (eventType === 'INSERT' && payload.new) {
          const mapped = mapMovimientoKardexRow(payload.new);
          setMovimientosKardex((prev) => {
            if (prev.some((m) => m.id === mapped.id)) {
              return prev.map((m) => (m.id === mapped.id ? mapped : m));
            }
            return [mapped, ...prev];
          });
          for (const hook of realtimeEventHooksRef.current) {
            hook('INSERT', mapped.id);
          }
        } else if (eventType === 'UPDATE' && payload.new) {
          const mapped = mapMovimientoKardexRow(payload.new);
          setMovimientosKardex((prev) =>
            prev.some((m) => m.id === mapped.id)
              ? prev.map((m) => (m.id === mapped.id ? mapped : m))
              : [mapped, ...prev]
          );
          for (const hook of realtimeEventHooksRef.current) {
            hook('UPDATE', mapped.id);
          }
        } else if (eventType === 'DELETE' && payload.old) {
          const deletedId = String(payload.old.id || '');
          if (deletedId) {
            setMovimientosKardex((prev) => prev.filter((m) => m.id !== deletedId));
            for (const hook of realtimeEventHooksRef.current) {
              hook('DELETE', deletedId);
            }
          }
        }
        // Keep stock_actual synced across POS & Almacén
        void reloadProductos();
      },
      onProductosChange: () => {
        void reloadProductos();
      },
      onVentasChange: () => {
        void reloadVentas();
      },
      onCotizacionesChange: () => {
        void reloadCotizaciones();
      },
      onComprasChange: () => {
        void reloadCompras();
      },
      onClientesChange: () => {
        void reloadClientes();
      },
      onConfiguracionChange: () => {
        void reloadConfiguracion();
        void reloadGuiasRemision();
      },
      onAdelantosChange: () => {
        void reloadAdelantos();
      },
      onGarantiasChange: () => {
        void reloadGarantias();
      },
      onUsuariosChange: () => {
        void reloadUsuarios();
      },
      onBitacoraChange: () => {
        void reloadBitacora();
      },
      onStatusChange: (status) => {
        setRealtimeStatus(status);
        if (status === 'SUBSCRIBED') {
          void reloadAllSupabaseData();
        }
      },
    });

    return () => {
      unsubscribe();
    };
  }, [
    currentUser?.uid,
    currentUser?.rol,
    reloadAllSupabaseData,
    reloadProductos,
    reloadVentas,
    reloadCotizaciones,
    reloadCompras,
    reloadClientes,
    reloadConfiguracion,
    reloadAdelantos,
    reloadGarantias,
    reloadGuiasRemision,
    reloadUsuarios,
    reloadBitacora,
  ]);

  // ============================================================================
  // GLOBAL CONSOLE TEST: window.testSupabaseRealtime()
  // ============================================================================
  useEffect(() => {
    const waitForKardexEvent = (
      expectedType: 'INSERT' | 'DELETE',
      targetId: string,
      timeoutMs = 7000
    ): Promise<boolean> => {
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          realtimeEventHooksRef.current = realtimeEventHooksRef.current.filter((h) => h !== handler);
          resolve(false);
        }, timeoutMs);

        const handler = (eventType: string, rowId: string) => {
          if (eventType === expectedType && rowId === targetId) {
            clearTimeout(timer);
            realtimeEventHooksRef.current = realtimeEventHooksRef.current.filter((h) => h !== handler);
            resolve(true);
          }
        };

        realtimeEventHooksRef.current.push(handler);
      });
    };

    window.testSupabaseRealtime = async () => {
      const steps: Record<string, unknown> = {};
      console.group('%c[Mega ERP · Supabase Realtime Test]', 'color:#10b981;font-weight:bold;');
      try {
        let targetProduct = productosRef.current.find(
          (p) => p.estado !== 'anulado' && !isServiceProduct(p)
        );
        let createdTempProductId: string | null = null;

        if (!targetProduct) {
          const { data: tmpProd, error: tmpErr } = await supabase
            .from('productos')
            .insert({
              cod_prod: `RT-PROBE-${Date.now().toString().slice(-4)}`,
              codigo_barras: 'RT-PROBE',
              producto: 'PRODUCTO PRUEBA REALTIME',
              tipo: 'producto',
              categoria: 'Otros',
              stock_actual: 10,
              stock_minimo: 2,
              costo_compra: 10,
              precio_venta: 15,
              estado: 'activo',
            })
            .select('*')
            .single();
          if (tmpErr || !tmpProd) {
            throw new Error(
              `No hay productos y no se pudo crear producto de prueba: ${tmpErr?.message || 'Error DB'}. Asegúrate de haber ejecutado supabase/schema.sql.`
            );
          }
          createdTempProductId = String(tmpProd.id);
          targetProduct = {
            id: createdTempProductId,
            cod_prod: String(tmpProd.cod_prod),
            producto: String(tmpProd.producto),
            stock_actual: 10,
            costo_compra: 10,
            precio_venta: 15,
            estado: 'activo',
          };
        }

        const initialStock = Number(targetProduct.stock_actual) || 0;
        steps.producto_prueba = `${targetProduct.cod_prod} · ${targetProduct.producto} (Stock inicial: ${initialStock})`;
        console.log('1) Insertando movimiento de prueba en movimientos_kardex...');

        let capturedInsertId = '';
        let realtimeInsertSeen = false;
        const earlyInsertListener = (ev: string, rowId: string) => {
          if (ev === 'INSERT') {
            if (!capturedInsertId || rowId === capturedInsertId) {
              realtimeInsertSeen = true;
            }
          }
        };
        realtimeEventHooksRef.current.push(earlyInsertListener);

        const { movement, saldo_resultante } = await createKardexMovementInSupabase({
          producto_id: targetProduct.id,
          tipo_movimiento: 'ENTRADA',
          motivo: 'PRUEBA REALTIME CONSOLA',
          cantidad: 1,
          costo_unitario: Number(targetProduct.costo_compra) || 0,
          referencia: 'TEST-WS',
          usuario_id: currentUser?.uid || 'console-test',
          usuario_nombre: currentUser?.nombre || 'Console Test',
        });
        capturedInsertId = movement.id;
        steps.paso1_insert = { id: movement.id, saldo_resultante };
        console.log('   ✔ Insertado en movimientos_kardex:', movement.id, 'Saldo:', saldo_resultante);

        console.log('2) Confirmando persistencia directa en PostgreSQL...');
        const { data: verifiedRow, error: verifyErr } = await supabase
          .from('movimientos_kardex')
          .select('id, producto_id, tipo_movimiento, cantidad, saldo_resultante')
          .eq('id', movement.id)
          .single();
        if (verifyErr || !verifiedRow) {
          throw new Error('No se encontró el movimiento recién insertado en la base de datos.');
        }
        steps.paso2_confirmacion_db = verifiedRow;
        console.log('   ✔ Confirmado en PostgreSQL:', verifiedRow);

        console.log('3) Verificando recepción del evento INSERT en Supabase Realtime y estado UI...');
        const capturedViaWs =
          realtimeInsertSeen ||
          movimientosRef.current.some((m) => m.id === movement.id) ||
          (await waitForKardexEvent('INSERT', movement.id, 6500));

        realtimeEventHooksRef.current = realtimeEventHooksRef.current.filter(
          (h) => h !== earlyInsertListener
        );

        // Allow microtask for React state render
        await new Promise((r) => setTimeout(r, 250));
        const renderedInUi = movimientosRef.current.some((m) => m.id === movement.id);
        steps.paso3_realtime_ui = { capturedViaWs, renderedInUi };
        console.log('   ✔ Evento WebSocket capturado:', capturedViaWs, '| Renderizado en UI:', renderedInUi);

        console.log('4) Eliminando registro de prueba y recalculando stock y saldos atómicamente...');
        const deleteWaitPromise = waitForKardexEvent('DELETE', movement.id, 6500);
        const { saldo_resultante: stockRestored } = await deleteKardexMovementInSupabase(
          movement.id
        );
        const deleteRealtimeSeen = await deleteWaitPromise;

        if (createdTempProductId) {
          await supabase.from('productos').delete().eq('id', createdTempProductId);
        }

        await reloadProductos();
        steps.paso4_limpieza_recalculo = {
          eliminado: true,
          realtimeDeleteCapturado: deleteRealtimeSeen,
          stock_inicial: initialStock,
          stock_final: stockRestored,
          recalculo_exacto: stockRestored === initialStock,
        };
        console.log('   ✔ Eliminado y stock restaurado:', steps.paso4_limpieza_recalculo);
        console.groupEnd();

        return {
          ok: Boolean(verifiedRow && capturedViaWs && renderedInUi && stockRestored === initialStock),
          steps,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error('✖ Error en testSupabaseRealtime:', message);
        console.groupEnd();
        return { ok: false, steps, error: message };
      }
    };

    return () => {
      delete window.testSupabaseRealtime;
    };
  }, [currentUser?.uid, currentUser?.nombre, reloadProductos]);

  const handleUpdateApiSettings = async (next: ApiSettings): Promise<boolean> => {
    const normalized: ApiSettings = {
      ...DEFAULT_API_SETTINGS,
      ...next,
      tcToken: (next.tcToken || '').trim(),
      dniRucToken: (next.dniRucToken || '').trim(),
      tcProvider: next.tcProvider || 'auto',
      dniRucProvider: next.dniRucProvider || 'auto',
      manualTc: Number(next.manualTc) > 0 ? Number(next.manualTc) : 3.75,
    };

    try {
      await saveConfigSection('apis', normalized as unknown as Record<string, unknown>);
      await saveConfigSection('parametros_generales', {
        tipo_cambio: normalized.manualTc || tipoCambio,
        moneda: 'PEN',
        stock_minimo: alertSettings.lowStockThreshold,
      });

      const prevTcToken = apiSettings.tcToken;
      const prevTcProvider = apiSettings.tcProvider;
      const prevAutoFetch = apiSettings.autoFetchTc;

      setApiSettings(normalized);
      saveApiSettings(normalized);

      if (!normalized.autoFetchTc) {
        setTipoCambio(normalized.manualTc || 3.75);
        setTipoCambioCompra(Math.max(0.1, (normalized.manualTc || 3.75) - 0.02));
        setTcSource('manual');
        setTcSourceLabel('Manual');
        setTcStatus('stale');
      } else if (
        !prevAutoFetch ||
        prevTcToken !== normalized.tcToken ||
        prevTcProvider !== normalized.tcProvider
      ) {
        void syncExchangeRate(normalized, true, true);
      }
      return true;
    } catch (err) {
      notify({
        type: 'error',
        title: 'Error al guardar APIs en Supabase',
        message: err instanceof Error ? err.message : 'Verifica la conexión con la base de datos.',
      });
      return false;
    }
  };

  const handleManualTcQuickUpdate = (newValue: number) => {
    const nextSettings: ApiSettings = {
      ...apiSettings,
      manualTc: newValue,
      autoFetchTc: false,
    };
    void handleUpdateApiSettings(nextSettings);
    setTipoCambio(newValue);
    setTipoCambioCompra(Math.max(0.1, newValue - 0.02));
    setTcSource('manual');
    setTcSourceLabel('Manual');
    setTcStatus('stale');
    notify({
      type: 'success',
      title: 'Tipo de cambio actualizado',
      message: `Nuevo valor global guardado en Supabase: S/ ${newValue.toFixed(3)}`,
    });
  };

  const handleUpdateAlertSettings = async (next: AlertSettings) => {
    const sanitized: AlertSettings = {
      lowStockThreshold: Math.max(0, Math.floor(Number(next.lowStockThreshold) || 0)),
      lowStockNotificationsEnabled: Boolean(next.lowStockNotificationsEnabled),
    };
    setAlertSettings(sanitized);
    saveAlertSettings(sanitized);
    try {
      await saveConfigSection('alertas', sanitized as unknown as Record<string, unknown>);
      await saveConfigSection('parametros_generales', {
        tipo_cambio: tipoCambio,
        moneda: 'PEN',
        stock_minimo: sanitized.lowStockThreshold,
      });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Error al guardar alertas en Supabase',
        message: err instanceof Error ? err.message : 'Verifica la conexión con la base de datos.',
      });
    }
  };

  const handleUpdateSalesGoals = async (next: SalesGoalSettings) => {
    setSalesGoals(next);
    saveSalesGoalSettings(next);
    try {
      await saveConfigSection('metas', next as unknown as Record<string, unknown>);
    } catch (err) {
      notify({
        type: 'error',
        title: 'Error al guardar metas en Supabase',
        message: err instanceof Error ? err.message : 'Verifica la conexión con la base de datos.',
      });
    }
  };

  const handleOpenModuleHistory = useCallback((target: 'pos' | 'kardex' | 'cotizaciones') => {
    if (target === 'pos') {
      setPosTargetTab('historial');
      setActiveView('pos');
    } else if (target === 'cotizaciones') {
      setQuotesTargetTab('historial');
      setActiveView('cotizaciones');
    } else {
      setKardexTargetTab('ingresos');
      setActiveView('kardex');
    }
  }, []);

  const handleUpdateRoundingRule = async (rule: RoundingRule) => {
    setRoundingRule(rule);
    saveRoundingRule(rule);
    try {
      await saveConfigSection('redondeo', { rule });
    } catch (err) {
      notify({
        type: 'error',
        title: 'Error al guardar regla de redondeo en Supabase',
        message: err instanceof Error ? err.message : 'Verifica la conexión con la base de datos.',
      });
    }
  };

  const handleUpdateLogos = async (next: CorporateLogos) => {
    setLogos(next);
    saveLogos(next);
    try {
      await saveConfigSection('logos', next as unknown as Record<string, unknown>);
    } catch (err) {
      notify({
        type: 'error',
        title: 'Error al guardar logos en Supabase',
        message: err instanceof Error ? err.message : 'Verifica la conexión con la base de datos.',
      });
    }
  };

  const handleUpdateCompany = async (next: CompanyInfo) => {
    setCompany(next);
    saveCompanyInfo(next);
    try {
      await saveConfigSection('empresa', next as unknown as Record<string, unknown>);
    } catch (err) {
      notify({
        type: 'error',
        title: 'Error al guardar empresa en Supabase',
        message: err instanceof Error ? err.message : 'Verifica la conexión con la base de datos.',
      });
    }
  };

  const handleToggleCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem(STORAGE_KEYS.SIDEBAR_COLLAPSED, String(next));
      return next;
    });
  };

  const handleLogout = async () => {
    if (currentUser) {
      await recordSystemAuditEvent({
        categoria: 'acceso',
        accion: 'cierre_sesion',
        severidad: 'info',
        actor_id: currentUser.uid,
        actor_nombre: currentUser.nombre,
        actor_email: currentUser.email,
        actor_rol: currentUser.rol,
        modulo: 'Autenticación',
        entidad_id: currentUser.uid,
        entidad_ref: currentUser.email,
        resumen: `Cierre de sesión: ${currentUser.nombre}`,
        detalle: `Sesión finalizada manualmente por ${currentUser.email}.`,
      });
    }
    dbVerifiedSessionRef.current = false;
    await supabase.auth.signOut().catch(() => {});
    setCurrentUser(null);
    setSessionSync({
      status: 'idle',
      permissions: null,
      counts: null,
      failedModules: [],
      error: null,
      syncedAt: null,
    });
    setSystemLogs([]);
    setActiveView('pos');
  };

  const handleCopySchemaSql = async () => {
    try {
      await navigator.clipboard.writeText(schemaSqlRaw);
      notify({
        type: 'success',
        title: 'SQL copiado al portapapeles',
        message: 'Pégalo en el SQL Editor de tu proyecto Supabase y ejecuta "Run".',
      });
    } catch {
      notify({
        type: 'warning',
        title: 'No se pudo copiar automáticamente',
        message: 'Abre el archivo supabase/schema.sql del proyecto y ejecútalo en Supabase.',
      });
    }
  };

  const rawLowStockCount = useMemo(
    () =>
      productos.filter(
        (p) =>
          p.estado !== 'anulado' &&
          !isServiceProduct(p) &&
          Number(p.stock_actual) <= alertSettings.lowStockThreshold
      ).length,
    [productos, alertSettings.lowStockThreshold]
  );

  const lowStockCount = alertSettings.lowStockNotificationsEnabled ? rawLowStockCount : 0;

  useEffect(() => {
    if (!currentUser || lowStockInitialToastSent.current) return;
    if (productos.length === 0) return;
    lowStockInitialToastSent.current = true;
    if (alertSettings.lowStockNotificationsEnabled && rawLowStockCount > 0) {
      notify({
        type: 'warning',
        title: `Alerta de stock bajo (${rawLowStockCount} ${rawLowStockCount === 1 ? 'producto' : 'productos'})`,
        message: `Hay artículos con ${alertSettings.lowStockThreshold} o menos unidades en Kardex.`,
      });
    }
  }, [
    currentUser,
    productos.length,
    alertSettings.lowStockNotificationsEnabled,
    alertSettings.lowStockThreshold,
    rawLowStockCount,
    notify,
  ]);

  const pendingQuotesCount = useMemo(
    () => cotizaciones.filter((c) => c.estado === 'pendiente').length,
    [cotizaciones]
  );

  const { activeWarrantiesCount, urgentWarrantiesCount } = useMemo(() => {
    const now = Date.now();
    let active = 0;
    let urgent = 0;
    for (const g of garantias) {
      if (g.estado === 'Entregado al cliente') continue;
      active += 1;
      if (computeWarrantyDays(g, now) > 5) urgent += 1;
    }
    return { activeWarrantiesCount: active, urgentWarrantiesCount: urgent };
  }, [garantias]);

  const allowedViews = useMemo<ActiveView[]>(() => {
    if (sessionSync.permissions?.allowedViews?.length) {
      return sessionSync.permissions.allowedViews;
    }
    return getRolePermissions(currentUser?.rol || 'vendedor').allowedViews;
  }, [sessionSync.permissions, currentUser?.rol]);

  const handleSelectView = useCallback(
    (nextView: ActiveView) => {
      if (!allowedViews.includes(nextView)) {
        notify({
          type: 'warning',
          title: 'Acceso restringido',
          message: 'Tu rol actual no cuenta con permisos para ingresar a esta sección.',
        });
        return;
      }
      setActiveView(nextView);
    },
    [allowedViews, notify]
  );

  useEffect(() => {
    if (currentUser && !allowedViews.includes(activeView)) {
      setActiveView(allowedViews[0] || 'pos');
    }
  }, [currentUser, activeView, allowedViews]);

  if (!authReady) {
    return (
      <div className="min-h-screen w-full bg-[#e8e6e2] flex items-center justify-center p-6">
        <div className="bg-white rounded-3xl px-8 py-6 shadow-xl border border-[#dedbd5] flex items-center gap-3 text-sm font-semibold text-[#1c1917]">
          <Loader2 className="w-5 h-5 animate-spin text-[#2c2825]" />
          Iniciando {getBrandDisplayName(company)}...
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <LoginModal
        logos={logos}
        company={company}
        externalError={authError}
        onAuthenticated={(u: UsuarioDoc, initialPermissions?: UserPermissions) => {
          setAuthError(null);
          dbVerifiedSessionRef.current = true;
          pendingLoginToastRef.current = true;
          setSessionSync({
            status: 'syncing',
            permissions: initialPermissions || getRolePermissions(u.rol),
            counts: null,
            failedModules: [],
            error: null,
            syncedAt: null,
          });
          setCurrentUser(u);
        }}
      />
    );
  }

  const headerMeta = VIEW_TITLES[activeView];

  return (
    <div className="h-screen w-screen bg-[#151412] flex overflow-hidden">
      <Sidebar
        activeView={activeView}
        onSelectView={handleSelectView}
        collapsed={sidebarCollapsed}
        onToggleCollapse={handleToggleCollapse}
        user={currentUser}
        onLogout={handleLogout}
        logos={logos}
        company={company}
        lowStockCount={lowStockCount}
        pendingQuotesCount={pendingQuotesCount}
        activeWarrantiesCount={activeWarrantiesCount}
        urgentWarrantiesCount={urgentWarrantiesCount}
        allowedViews={allowedViews}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <main className="flex-1 min-w-0 h-[calc(100vh-1rem)] md:h-[calc(100vh-1.25rem)] bg-[#f4f3f1] rounded-[1.75rem] md:rounded-[2.2rem] m-2 md:m-2.5 flex flex-col overflow-hidden shadow-2xl">
        <header className="px-5 md:px-7 py-4 border-b border-neutral-200/80 bg-[#f4f3f1]/90 backdrop-blur-sm flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden w-10 h-10 rounded-full bg-white border border-neutral-200 flex items-center justify-center text-[#1c1917] shrink-0 cursor-pointer"
              aria-label="Abrir menú"
            >
              <Menu className="w-5 h-5" />
            </button>

            {logos.horizontalLight && (
              <img
                src={logos.horizontalLight}
                alt={company.nombre}
                className="hidden sm:block h-7 max-w-[130px] object-contain pr-3 border-r border-neutral-200 shrink-0"
              />
            )}

            <div className="min-w-0">
              <h1 className="font-display text-lg md:text-xl font-extrabold text-[#1c1917] tracking-tight truncate leading-tight">
                {headerMeta.title}
              </h1>
              <p className="text-xs text-neutral-500 truncate hidden sm:block">
                {headerMeta.subtitle}
              </p>
            </div>
          </div>

          <ExchangeRateWidget
            tipoCambio={tipoCambio}
            tipoCambioCompra={tipoCambioCompra}
            source={tcSource}
            sourceLabel={tcSourceLabel}
            fecha={tcFecha}
            status={tcStatus}
            loading={tcLoading}
            onRefresh={() => syncExchangeRate(apiSettings, false, true)}
            onManualUpdate={handleManualTcQuickUpdate}
          />
        </header>

        {sessionSync.status === 'error' && sessionSync.error && !schemaMissing && (
          <div
            role="alert"
            className="mx-4 sm:mx-5 md:mx-7 mt-3 rounded-2xl bg-red-50 border border-red-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-red-900 shrink-0"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-bold">Error al sincronizar ítems y permisos desde la base de datos</p>
                <p className="text-red-700 leading-snug mt-0.5">{sessionSync.error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void reloadAllSupabaseData({ notifySuccess: true })}
              className="h-8 px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reintentar sincronización
            </button>
          </div>
        )}

        {schemaMissing && (
          <div className="mx-4 sm:mx-5 md:mx-7 mt-3 rounded-2xl bg-amber-50 border border-amber-300/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950 shrink-0">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <p className="leading-snug">
                <strong>Tablas de Supabase pendientes:</strong> copia el esquema SQL (<code className="font-mono">supabase/schema.sql</code>) y ejecútalo una sola vez en el <strong>SQL Editor</strong> de tu proyecto Supabase para activar la persistencia y WebSockets en tiempo real.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopySchemaSql}
                className="h-8 px-3 rounded-lg bg-[#2c2825] hover:bg-[#1c1917] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                Copiar SQL
              </button>
              <button
                type="button"
                onClick={() => void reloadAllSupabaseData({ notifySuccess: true })}
                className="h-8 px-3 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Verificar
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 md:p-7">
          {activeView === 'dashboard' && (
            <DashboardView
              ventas={ventas}
              compras={compras}
              productos={productos}
              cotizaciones={cotizaciones}
              tipoCambio={tipoCambio}
              alertSettings={alertSettings}
              salesGoals={salesGoals}
              onNavigate={handleSelectView}
              onOpenHistory={handleOpenModuleHistory}
            />
          )}

          {activeView === 'pos' && (
            <POSView
              productos={productos}
              cotizaciones={cotizaciones}
              ventas={ventas}
              garantias={garantias}
              guiasRemision={guiasRemision}
              adelantos={adelantos}
              clientes={clientes}
              tipoCambio={tipoCambio}
              roundingRule={roundingRule}
              dniRucToken={apiSettings.dniRucToken}
              currentUser={currentUser}
              company={company}
              logos={logos}
              pendingImportQuote={pendingImportQuote}
              onClearPendingImport={() => setPendingImportQuote(null)}
              pendingProduct={pendingPosProduct}
              onClearPendingProduct={() => setPendingPosProduct(null)}
              targetTab={posTargetTab}
              onClearTargetTab={() => setPosTargetTab(null)}
              onGuiasChanged={async () => {
                await Promise.all([
                  reloadGuiasRemision(),
                  reloadProductos(),
                  reloadKardex(),
                  reloadClientes(),
                ]);
              }}
              onNotify={notify}
            />
          )}

          {activeView === 'kardex' && (
            <KardexView
              productos={productos}
              movimientosKardex={movimientosKardex}
              ventas={ventas}
              compras={compras}
              cotizaciones={cotizaciones}
              usuarios={usuarios}
              tipoCambio={tipoCambio}
              roundingRule={roundingRule}
              dniRucToken={apiSettings.dniRucToken}
              currentUser={currentUser}
              company={company}
              logos={logos}
              alertSettings={alertSettings}
              targetTab={kardexTargetTab}
              onClearTargetTab={() => setKardexTargetTab(null)}
              onNotify={notify}
            />
          )}

          {activeView === 'cotizaciones' && (
            <CotizacionesView
              cotizaciones={cotizaciones}
              productos={productos}
              ventas={ventas}
              clientes={clientes}
              tipoCambio={tipoCambio}
              roundingRule={roundingRule}
              dniRucToken={apiSettings.dniRucToken}
              currentUser={currentUser}
              company={company}
              logos={logos}
              pendingProduct={pendingQuoteProduct}
              onClearPendingProduct={() => setPendingQuoteProduct(null)}
              targetTab={quotesTargetTab}
              onClearTargetTab={() => setQuotesTargetTab(null)}
              onImportToPos={(cot) => {
                setPendingImportQuote(cot);
                setPosTargetTab('pos');
                setActiveView('pos');
              }}
              onNotify={notify}
            />
          )}

          {activeView === 'garantias' && (
            <GarantiasView
              garantias={garantias}
              ventas={ventas}
              usuarios={usuarios}
              currentUser={currentUser}
              company={company}
              logos={logos}
              dniRucToken={apiSettings.dniRucToken}
              onNotify={notify}
            />
          )}

          {activeView === 'configuracion' && currentUser.rol === 'admin' && (
            <SettingsView
              apiSettings={apiSettings}
              onUpdateApiSettings={handleUpdateApiSettings}
              roundingRule={roundingRule}
              onUpdateRoundingRule={handleUpdateRoundingRule}
              logos={logos}
              onUpdateLogos={handleUpdateLogos}
              company={company}
              onUpdateCompany={handleUpdateCompany}
              alertSettings={alertSettings}
              onUpdateAlertSettings={handleUpdateAlertSettings}
              salesGoals={salesGoals}
              onUpdateSalesGoals={handleUpdateSalesGoals}
              productos={productos}
              ventas={ventas}
              compras={compras}
              adelantos={adelantos}
              cotizaciones={cotizaciones}
              garantias={garantias}
              usuarios={usuarios}
              systemLogs={systemLogs}
              currentUser={currentUser}
              realtimeConnected={realtimeStatus === 'SUBSCRIBED'}
              schemaReady={!schemaMissing}
              schemaSql={schemaSqlRaw}
              onRetrySupabaseSync={() => reloadAllSupabaseData({ notifySuccess: true })}
              onReloadUsuarios={reloadUsuarios}
              operationalCounts={{
                productos: productos.length,
                movimientos_kardex: movimientosKardex.length,
                compras: compras.length,
                ventas: ventas.length,
                adelantos: adelantos.length,
                cotizaciones: cotizaciones.length,
                garantias: garantias.length,
                bitacora_sistema: systemLogs.length,
                usuarios: usuarios.length,
              }}
              onOpenSystemReset={
                currentUser.rol === 'admin' ? () => setResetModalOpen(true) : undefined
              }
              onSyncExchangeRate={(cfg) => syncExchangeRate(cfg, false, true)}
              onNotify={notify}
            />
          )}
        </div>
      </main>

      {currentUser.rol === 'admin' && (
        <SystemResetModal
          open={resetModalOpen}
          counts={{
            productos: productos.length,
            movimientos_kardex: movimientosKardex.length,
            compras: compras.length,
            ventas: ventas.length,
            adelantos: adelantos.length,
            cotizaciones: cotizaciones.length,
            garantias: garantias.length,
            bitacora_sistema: systemLogs.length,
          }}
          onClose={() => setResetModalOpen(false)}
          onCompleted={() => {
            void reloadAllSupabaseData();
            setKardexTargetTab('stock');
            setActiveView('kardex');
          }}
          onNotify={notify}
        />
      )}

      {toasts.length > 0 && (
        <div className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="pointer-events-auto bg-[#1f1c19] text-white rounded-2xl shadow-2xl border border-white/10 px-4 py-3 flex items-start gap-3 view-enter"
            >
              <span className="mt-0.5 shrink-0">
                {t.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                {t.type === 'error' && <AlertCircle className="w-4 h-4 text-red-400" />}
                {t.type === 'warning' && <AlertTriangle className="w-4 h-4 text-amber-300" />}
                {t.type === 'info' && <Info className="w-4 h-4 text-neutral-300" />}
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold leading-snug">{t.title}</p>
                {t.message && (
                  <p className="text-[11px] text-neutral-300 mt-0.5 leading-snug">{t.message}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="text-neutral-400 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
