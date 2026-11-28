import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Menu, CheckCircle2, AlertCircle, Info, AlertTriangle, X, Loader2 } from 'lucide-react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, doc, getDoc, onSnapshot, setDoc } from 'firebase/firestore';
import { auth, db, isAllowedEmail } from './lib/firebase';
import {
  STORAGE_KEYS,
  fetchApisPeruExchangeRate,
  loadApiSettings,
  loadCompanyInfo,
  loadLogos,
  loadRoundingRule,
  saveApiSettings,
  saveCompanyInfo,
  saveLogos,
  saveRoundingRule,
} from './lib/utils';
import type {
  ActiveView,
  ApiSettings,
  CompanyInfo,
  CompraDoc,
  CorporateLogos,
  CotizacionDoc,
  ProductoDoc,
  RoundingRule,
  ToastMessage,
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
import { SettingsView } from './components/SettingsView';

const VIEW_TITLES: Record<ActiveView, { title: string; subtitle: string }> = {
  dashboard: {
    title: 'Dashboard Financiero',
    subtitle: 'Indicadores clave de ventas, utilidad bruta, inventario y cotizaciones',
  },
  pos: {
    title: 'Nueva Venta',
    subtitle: 'Facturación rápida con consulta DNI/RUC, cotizaciones y PDF empresarial',
  },
  kardex: {
    title: 'Kardex & Stock',
    subtitle: 'Catálogo, ingresos de proveedores, historial de ventas y cotizaciones',
  },
  cotizaciones: {
    title: 'Cotizaciones',
    subtitle: 'Emisión de proformas, conversión USD/PEN y cotizador express',
  },
  configuracion: {
    title: 'Configuración del Sistema',
    subtitle: 'Empresa, reglas de redondeo, logotipos, cuentas de usuario y APIs',
  },
};

export default function App() {
  // Auth state
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<UsuarioDoc | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // Navigation & UI state (POS first per operational sidebar hierarchy)
  const [activeView, setActiveView] = useState<ActiveView>('pos');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => localStorage.getItem(STORAGE_KEYS.SIDEBAR_COLLAPSED) === 'true'
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingImportQuote, setPendingImportQuote] = useState<CotizacionDoc | null>(null);
  const [pendingPosProduct, setPendingPosProduct] = useState<ProductoDoc | null>(null);
  const [pendingQuoteProduct, setPendingQuoteProduct] = useState<ProductoDoc | null>(null);
  const [pendingKardexRestock, setPendingKardexRestock] = useState<ProductoDoc | null>(null);
  const [kardexTargetTab, setKardexTargetTab] = useState<
    'stock' | 'ingresos' | 'ventas' | 'cotizaciones' | null
  >(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Global Persisted Settings
  const [apiSettings, setApiSettings] = useState<ApiSettings>(() => loadApiSettings());
  const [roundingRule, setRoundingRule] = useState<RoundingRule>(() => loadRoundingRule());
  const [logos, setLogos] = useState<CorporateLogos>(() => loadLogos());
  const [company, setCompany] = useState<CompanyInfo>(() => loadCompanyInfo());

  // Live Exchange Rate state
  const [tipoCambio, setTipoCambio] = useState<number>(() => apiSettings.manualTc || 3.75);
  const [tipoCambioCompra, setTipoCambioCompra] = useState<number>(
    () => Math.max(0.1, (apiSettings.manualTc || 3.75) - 0.02)
  );
  const [tcSource, setTcSource] = useState<'api' | 'manual'>('manual');
  const [tcSourceLabel, setTcSourceLabel] = useState<string>('Manual');
  const [tcFecha, setTcFecha] = useState<string>('');
  const [tcLoading, setTcLoading] = useState(false);

  // Real-time Firestore collections
  const [productos, setProductos] = useState<ProductoDoc[]>([]);
  const [cotizaciones, setCotizaciones] = useState<CotizacionDoc[]>([]);
  const [ventas, setVentas] = useState<VentaDoc[]>([]);
  const [compras, setCompras] = useState<CompraDoc[]>([]);
  const [usuarios, setUsuarios] = useState<UsuarioDoc[]>([]);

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
        return;
      }

      setTcLoading(true);
      try {
        const res = await fetchApisPeruExchangeRate(cfg.tcToken, force);
        setTipoCambio(res.venta);
        setTipoCambioCompra(res.compra);
        setTcSource('api');
        setTcSourceLabel(res.source || 'SUNAT Oficial');
        setTcFecha(res.fecha || '');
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

  // Fetch TC on system load
  useEffect(() => {
    syncExchangeRate(apiSettings, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Firebase Auth observer + strict whitelist & activo validation
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser || !fbUser.email) {
        setCurrentUser(null);
        setAuthReady(true);
        return;
      }

      const normalized = fbUser.email.toLowerCase();
      if (!isAllowedEmail(normalized)) {
        await signOut(auth);
        setCurrentUser(null);
        setAuthError('Acceso denegado: este correo no tiene permisos para ingresar al sistema.');
        setAuthReady(true);
        return;
      }

      try {
        const userRef = doc(db, 'usuario', fbUser.uid);
        const snap = await getDoc(userRef);
        if (!snap.exists()) {
          const initialProfile = {
            nombre: normalized.split('@')[0].toUpperCase(),
            email: normalized,
            rol: 'admin' as const,
            clave_acceso: '123',
            activo: true,
          };
          await setDoc(userRef, initialProfile);
          setCurrentUser({ uid: fbUser.uid, ...initialProfile });
        } else {
          const data = snap.data();
          if (data.activo === false) {
            await signOut(auth);
            setCurrentUser(null);
            setAuthError('Tu cuenta está desactivada por el administrador.');
            setAuthReady(true);
            return;
          }
          setCurrentUser({
            uid: fbUser.uid,
            nombre: data.nombre || normalized.split('@')[0].toUpperCase(),
            email: data.email || normalized,
            rol: data.rol === 'vendedor' ? 'vendedor' : 'admin',
            clave_acceso: data.clave_acceso || '123',
            activo: data.activo !== false,
          });
        }
        setAuthError(null);
      } catch {
        // Fallback if Firestore read briefly fails
        setCurrentUser({
          uid: fbUser.uid,
          nombre: normalized.split('@')[0].toUpperCase(),
          email: normalized,
          rol: 'admin',
          clave_acceso: '123',
          activo: true,
        });
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsub();
  }, []);

  // Real-time Firestore subscriptions when authenticated
  useEffect(() => {
    if (!currentUser) return;

    const unsubProductos = onSnapshot(
      collection(db, 'productos'),
      (snap) => {
        setProductos(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ProductoDoc, 'id'>),
          }))
        );
      },
      (err) => notify({ type: 'error', title: 'Error leyendo productos', message: err.message })
    );

    const unsubCotizaciones = onSnapshot(
      collection(db, 'cotizaciones'),
      (snap) => {
        setCotizaciones(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CotizacionDoc, 'id'>),
          }))
        );
      },
      (err) => notify({ type: 'error', title: 'Error leyendo cotizaciones', message: err.message })
    );

    const unsubVentas = onSnapshot(
      collection(db, 'venta'),
      (snap) => {
        setVentas(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<VentaDoc, 'id'>),
          }))
        );
      },
      (err) => notify({ type: 'error', title: 'Error leyendo ventas', message: err.message })
    );

    const unsubCompras = onSnapshot(
      collection(db, 'compras'),
      (snap) => {
        setCompras(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CompraDoc, 'id'>),
          }))
        );
      },
      (err) => notify({ type: 'error', title: 'Error leyendo compras', message: err.message })
    );

    const unsubUsuarios = onSnapshot(
      collection(db, 'usuario'),
      (snap) => {
        const list = snap.docs.map((d) => ({
          uid: d.id,
          ...(d.data() as Omit<UsuarioDoc, 'uid'>),
        }));
        setUsuarios(list);

        // Live enforcement if admin deactivates current user or changes role
        const me = list.find((u) => u.uid === currentUser.uid);
        if (me) {
          if (me.activo === false) {
            signOut(auth);
            setCurrentUser(null);
            setAuthError('Tu cuenta está desactivada por el administrador.');
          } else if (me.rol !== currentUser.rol || me.nombre !== currentUser.nombre) {
            setCurrentUser(me);
          }
        }
      },
      (err) => notify({ type: 'error', title: 'Error leyendo usuarios', message: err.message })
    );

    return () => {
      unsubProductos();
      unsubCotizaciones();
      unsubVentas();
      unsubCompras();
      unsubUsuarios();
    };
  }, [currentUser?.uid, notify]);

  const handleUpdateApiSettings = (next: ApiSettings) => {
    setApiSettings(next);
    saveApiSettings(next);
    if (!next.autoFetchTc) {
      setTipoCambio(next.manualTc || 3.75);
      setTipoCambioCompra(Math.max(0.1, (next.manualTc || 3.75) - 0.02));
      setTcSource('manual');
      setTcSourceLabel('Manual');
    } else if (!apiSettings.autoFetchTc && next.autoFetchTc) {
      syncExchangeRate(next, false, true);
    }
  };

  const handleManualTcQuickUpdate = (newValue: number) => {
    const nextSettings: ApiSettings = {
      ...apiSettings,
      manualTc: newValue,
      autoFetchTc: false,
    };
    handleUpdateApiSettings(nextSettings);
    setTipoCambio(newValue);
    setTipoCambioCompra(Math.max(0.1, newValue - 0.02));
    setTcSource('manual');
    setTcSourceLabel('Manual');
    notify({
      type: 'success',
      title: 'Tipo de cambio actualizado',
      message: `Nuevo valor global: S/ ${newValue.toFixed(3)}`,
    });
  };

  // Cross-module relational navigation helpers
  const handleSellProductInPos = useCallback((prod: ProductoDoc) => {
    setPendingPosProduct(prod);
    setActiveView('pos');
  }, []);

  const handleQuoteProduct = useCallback((prod: ProductoDoc) => {
    setPendingQuoteProduct(prod);
    setActiveView('cotizaciones');
  }, []);

  const handleRestockProduct = useCallback((prod: ProductoDoc) => {
    setPendingKardexRestock(prod);
    setKardexTargetTab('stock');
    setActiveView('kardex');
  }, []);

  const handleOpenModuleHistory = useCallback((target: 'pos' | 'kardex') => {
    if (target === 'pos') {
      setKardexTargetTab('ventas');
      setActiveView('kardex');
    } else {
      setKardexTargetTab('ingresos');
      setActiveView('kardex');
    }
  }, []);

  const handleUpdateRoundingRule = (rule: RoundingRule) => {
    setRoundingRule(rule);
    saveRoundingRule(rule);
  };

  const handleUpdateLogos = (next: CorporateLogos) => {
    setLogos(next);
    saveLogos(next);
  };

  const handleUpdateCompany = (next: CompanyInfo) => {
    setCompany(next);
    saveCompanyInfo(next);
  };

  const handleToggleCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem(STORAGE_KEYS.SIDEBAR_COLLAPSED, String(next));
      return next;
    });
  };

  const handleLogout = async () => {
    await signOut(auth);
    setCurrentUser(null);
    setActiveView('pos');
  };

  const lowStockCount = useMemo(
    () => productos.filter((p) => p.estado !== 'anulado' && Number(p.stock_actual) <= 5).length,
    [productos]
  );

  const pendingQuotesCount = useMemo(
    () => cotizaciones.filter((c) => c.estado === 'pendiente').length,
    [cotizaciones]
  );

  if (!authReady) {
    return (
      <div className="min-h-screen w-full bg-[#e8e6e2] flex items-center justify-center p-6">
        <div className="bg-white rounded-3xl px-8 py-6 shadow-xl border border-[#dedbd5] flex items-center gap-3 text-sm font-semibold text-[#1c1917]">
          <Loader2 className="w-5 h-5 animate-spin text-[#2c2825]" />
          Iniciando Mega ERP...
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
        onAuthenticated={(u) => {
          setAuthError(null);
          setCurrentUser(u);
        }}
      />
    );
  }

  const headerMeta = VIEW_TITLES[activeView];

  return (
    <div className="h-screen w-screen bg-[#151412] flex overflow-hidden">
      {/* Left Integrated Dark Sidebar */}
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        collapsed={sidebarCollapsed}
        onToggleCollapse={handleToggleCollapse}
        user={currentUser}
        onLogout={handleLogout}
        logos={logos}
        company={company}
        lowStockCount={lowStockCount}
        pendingQuotesCount={pendingQuotesCount}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      {/* Right Main Content Canvas (Warm Alabaster rounded-[2.2rem] encapsulated inside full-screen dark shell) */}
      <main className="flex-1 min-w-0 h-[calc(100vh-1rem)] md:h-[calc(100vh-1.25rem)] bg-[#f4f3f1] rounded-[1.75rem] md:rounded-[2.2rem] m-2 md:m-2.5 flex flex-col overflow-hidden shadow-2xl">
          {/* Top Inner Header Bar */}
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

            {/* Permanent SUNAT Exchange Rate Capsule Widget */}
            <ExchangeRateWidget
              tipoCambio={tipoCambio}
              tipoCambioCompra={tipoCambioCompra}
              source={tcSource}
              sourceLabel={tcSourceLabel}
              fecha={tcFecha}
              loading={tcLoading}
              onRefresh={() => syncExchangeRate(apiSettings, false, true)}
              onManualUpdate={handleManualTcQuickUpdate}
            />
          </header>

          {/* Scrollable Active Module Viewport */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 md:p-7">
            {activeView === 'dashboard' && (
              <DashboardView
                ventas={ventas}
                compras={compras}
                productos={productos}
                cotizaciones={cotizaciones}
                tipoCambio={tipoCambio}
                onNavigate={setActiveView}
                onRestockProduct={handleRestockProduct}
                onOpenHistory={handleOpenModuleHistory}
              />
            )}

            {activeView === 'pos' && (
              <POSView
                productos={productos}
                cotizaciones={cotizaciones}
                ventas={ventas}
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
                onRestockProduct={handleRestockProduct}
                onNotify={notify}
              />
            )}

            {activeView === 'kardex' && (
              <KardexView
                productos={productos}
                ventas={ventas}
                compras={compras}
                cotizaciones={cotizaciones}
                tipoCambio={tipoCambio}
                roundingRule={roundingRule}
                dniRucToken={apiSettings.dniRucToken}
                currentUser={currentUser}
                company={company}
                logos={logos}
                pendingRestockProduct={pendingKardexRestock}
                onClearPendingRestock={() => setPendingKardexRestock(null)}
                targetTab={kardexTargetTab}
                onClearTargetTab={() => setKardexTargetTab(null)}
                onSellInPos={handleSellProductInPos}
                onQuoteProduct={handleQuoteProduct}
                onImportToPos={(cot) => {
                  setPendingImportQuote(cot);
                  setActiveView('pos');
                }}
                onNotify={notify}
              />
            )}

            {activeView === 'cotizaciones' && (
              <CotizacionesView
                cotizaciones={cotizaciones}
                productos={productos}
                ventas={ventas}
                tipoCambio={tipoCambio}
                roundingRule={roundingRule}
                dniRucToken={apiSettings.dniRucToken}
                currentUser={currentUser}
                company={company}
                logos={logos}
                pendingProduct={pendingQuoteProduct}
                onClearPendingProduct={() => setPendingQuoteProduct(null)}
                onImportToPos={(cot) => {
                  setPendingImportQuote(cot);
                  setActiveView('pos');
                }}
                onNotify={notify}
              />
            )}

            {activeView === 'configuracion' && (
              <SettingsView
                apiSettings={apiSettings}
                onUpdateApiSettings={handleUpdateApiSettings}
                roundingRule={roundingRule}
                onUpdateRoundingRule={handleUpdateRoundingRule}
                logos={logos}
                onUpdateLogos={handleUpdateLogos}
                company={company}
                onUpdateCompany={handleUpdateCompany}
                usuarios={usuarios}
                currentUser={currentUser}
                onSyncExchangeRate={(cfg) => syncExchangeRate(cfg, false, true)}
                onNotify={notify}
              />
            )}
          </div>
        </main>

      {/* Floating Toast Notification Stack */}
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
