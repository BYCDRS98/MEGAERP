import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Eye,
  EyeOff,
  Check,
  RotateCcw,
  Upload,
  Trash2,
  Loader2,
  Zap,
  Database,
  Sliders,
  Image as ImageIcon,
  Building2,
  Users,
  KeyRound,
  Save,
  Search,
  UserPlus,
  Edit3,
  Mail,
  X,
  AlertTriangle,
  Download,
  Bell,
  Target,
  Ban,
  ShieldCheck,
  ScrollText,
  Copy,
  RefreshCw,
  Wifi,
  WifiOff,
  Terminal,
} from 'lucide-react';
import {
  SUPABASE_URL,
  createEphemeralAuthClient,
  supabase,
} from '../lib/supabase';
import {
  createAndVerifySystemUser,
  normalizeAuthEmail,
  normalizeAuthPassword,
  normalizeUserDisplayName,
  syncUpdatedUserCredentials,
  verifyExistingUserPassword,
} from '../lib/authSyncService';
import { wipeSupabaseTable } from '../lib/supabaseService';
import { recordSystemAuditEvent } from '../lib/systemAudit';
import { SystemAuditLogView } from './SystemAuditLogView';
import type {
  AdelantoDoc,
  AlertSettings,
  ApiProviderId,
  ApiSettings,
  CompanyInfo,
  CompraDoc,
  CorporateLogos,
  CotizacionDoc,
  GarantiaDoc,
  ProductoDoc,
  RoundingRule,
  SalesGoalSettings,
  SystemAuditLogDoc,
  ToastMessage,
  UserRole,
  UsuarioDoc,
  VentaDoc,
} from '../types';
import {
  applyRoundingRule,
  extractCleanApiToken,
  extractErrorMessage,
  fetchApisPeruExchangeRate,
  formatPEN,
  getGoalForMonth,
  getMonthKey,
  isServiceProduct,
  lookupDniOrRuc,
  toDateObj,
} from '../lib/utils';

const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

interface SettingsViewProps {
  apiSettings: ApiSettings;
  onUpdateApiSettings: (next: ApiSettings) => void | Promise<boolean | void>;
  roundingRule: RoundingRule;
  onUpdateRoundingRule: (rule: RoundingRule) => void;
  logos: CorporateLogos;
  onUpdateLogos: (next: CorporateLogos) => void;
  company: CompanyInfo;
  onUpdateCompany: (next: CompanyInfo) => void | Promise<void>;
  alertSettings: AlertSettings;
  onUpdateAlertSettings: (next: AlertSettings) => void | Promise<void>;
  salesGoals: SalesGoalSettings;
  onUpdateSalesGoals: (next: SalesGoalSettings) => void | Promise<void>;
  productos: ProductoDoc[];
  ventas: VentaDoc[];
  compras: CompraDoc[];
  adelantos: AdelantoDoc[];
  cotizaciones: CotizacionDoc[];
  garantias: GarantiaDoc[];
  usuarios: UsuarioDoc[];
  systemLogs: SystemAuditLogDoc[];
  currentUser: UsuarioDoc;
  operationalCounts: {
    productos: number;
    compras: number;
    ventas: number;
    adelantos: number;
    cotizaciones: number;
    garantias: number;
    bitacora_sistema: number;
    usuarios: number;
    movimientos_kardex?: number;
  };
  realtimeConnected?: boolean;
  schemaReady?: boolean;
  schemaSql?: string;
  onRetrySupabaseSync?: () => Promise<void>;
  onReloadUsuarios?: () => Promise<void>;
  onOpenSystemReset?: () => void;
  onSyncExchangeRate: (overrideSettings?: ApiSettings) => Promise<void>;
  onNotify: (toast: Omit<ToastMessage, 'id'>) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  apiSettings,
  onUpdateApiSettings,
  roundingRule,
  onUpdateRoundingRule,
  logos,
  onUpdateLogos,
  company,
  onUpdateCompany,
  alertSettings,
  onUpdateAlertSettings,
  salesGoals,
  onUpdateSalesGoals,
  productos,
  ventas,
  compras,
  adelantos,
  cotizaciones,
  garantias,
  usuarios,
  systemLogs,
  currentUser,
  operationalCounts,
  realtimeConnected = false,
  schemaReady = true,
  schemaSql = '',
  onRetrySupabaseSync,
  onReloadUsuarios,
  onOpenSystemReset,
  onSyncExchangeRate,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<
    'empresa' | 'precios' | 'alertas' | 'metas' | 'usuarios' | 'bitacora' | 'respaldo' | 'apis'
  >('empresa');
  const [showTcToken, setShowTcToken] = useState(false);
  const [showDniToken, setShowDniToken] = useState(false);
  const [testingTc, setTestingTc] = useState(false);
  const [tcTestResult, setTcTestResult] = useState<string | null>(null);
  const [testingDni, setTestingDni] = useState(false);
  const [testDocInput, setTestDocInput] = useState('20100047218');
  const [dniTestResult, setDniTestResult] = useState<string | null>(null);
  const [savingApis, setSavingApis] = useState(false);
  const [apiSaveFeedback, setApiSaveFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [apiDraft, setApiDraft] = useState<ApiSettings>(() => ({
    ...apiSettings,
    tcProvider: apiSettings.tcProvider || 'auto',
    dniRucProvider: apiSettings.dniRucProvider || 'auto',
  }));
  const [retryingSupabase, setRetryingSupabase] = useState(false);
  const [runningRealtimeTest, setRunningRealtimeTest] = useState(false);

  useEffect(() => {
    setApiDraft({
      ...apiSettings,
      tcProvider: apiSettings.tcProvider || 'auto',
      dniRucProvider: apiSettings.dniRucProvider || 'auto',
    });
  }, [
    apiSettings.tcToken,
    apiSettings.dniRucToken,
    apiSettings.tcProvider,
    apiSettings.dniRucProvider,
    apiSettings.manualTc,
    apiSettings.autoFetchTc,
  ]);

  const hasUnsavedApiChanges = useMemo(() => {
    return (
      extractCleanApiToken(apiDraft.tcToken) !== extractCleanApiToken(apiSettings.tcToken) ||
      extractCleanApiToken(apiDraft.dniRucToken) !==
        extractCleanApiToken(apiSettings.dniRucToken) ||
      (apiDraft.tcProvider || 'auto') !== (apiSettings.tcProvider || 'auto') ||
      (apiDraft.dniRucProvider || 'auto') !== (apiSettings.dniRucProvider || 'auto') ||
      Number(apiDraft.manualTc) !== Number(apiSettings.manualTc) ||
      Boolean(apiDraft.autoFetchTc) !== Boolean(apiSettings.autoFetchTc)
    );
  }, [apiDraft, apiSettings]);

  const sampleBasePrice = 42.35;
  const sampleRounded = applyRoundingRule(sampleBasePrice, roundingRule);

  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const isAdmin = currentUser.rol === 'admin';
  const activeAdminCount = usuarios.filter((u) => u.rol === 'admin' && u.activo !== false).length;

  // Add New User Modal State
  const [addUserModalOpen, setAddUserModalOpen] = useState(false);
  const [newUserNombre, setNewUserNombre] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserConfirmPassword, setNewUserConfirmPassword] = useState('');
  const [newUserRol, setNewUserRol] = useState<UserRole>('vendedor');
  const [showNewUserPass, setShowNewUserPass] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [createUserError, setCreateUserError] = useState<string | null>(null);
  const [lastCreatedUserConfirmation, setLastCreatedUserConfirmation] = useState<string | null>(
    null
  );

  // Edit Existing User Modal State
  const [editingUser, setEditingUser] = useState<UsuarioDoc | null>(null);
  const [editNombre, setEditNombre] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRol, setEditRol] = useState<UserRole>('vendedor');
  const [editCurrentPassword, setEditCurrentPassword] = useState('');
  const [editNewPassword, setEditNewPassword] = useState('');
  const [editConfirmPassword, setEditConfirmPassword] = useState('');
  const [showEditCurrentPass, setShowEditCurrentPass] = useState(false);
  const [showEditNewPass, setShowEditNewPass] = useState(false);
  const [savingEditUser, setSavingEditUser] = useState(false);
  const [editUserError, setEditUserError] = useState<string | null>(null);

  // Suspend Existing User Modal State (Users are never physically deleted to preserve traceability)
  const [suspendingUser, setSuspendingUser] = useState<UsuarioDoc | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [suspendingInProgress, setSuspendingInProgress] = useState(false);

  // Local JSON Backup (Export / Import) State (Admin only)
  const [exportingBackup, setExportingBackup] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState<string>(
    () => localStorage.getItem('mega_erp_last_backup_at') || ''
  );
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingBackupImport, setPendingBackupImport] = useState<{
    fileName: string;
    generadoEn?: string;
    generadoPor?: string;
    empresaNombre?: string;
    empresaData?: Partial<CompanyInfo>;
    alertasData?: Partial<AlertSettings>;
    metasData?: Partial<SalesGoalSettings>;
    productos: Array<Record<string, unknown>>;
    producto_series?: Array<Record<string, unknown>>;
    movimientos_kardex?: Array<Record<string, unknown>>;
    clientes?: Array<Record<string, unknown>>;
    ventas: Array<Record<string, unknown>>;
    venta_detalles?: Array<Record<string, unknown>>;
    cotizaciones: Array<Record<string, unknown>>;
    cotizacion_detalles?: Array<Record<string, unknown>>;
    compras: Array<Record<string, unknown>>;
    compra_detalles?: Array<Record<string, unknown>>;
    adelantos: Array<Record<string, unknown>>;
    garantias: Array<Record<string, unknown>>;
    bitacora_sistema: Array<Record<string, unknown>>;
    usuarios: Array<Record<string, unknown>>;
  } | null>(null);
  const [importBackupMode, setImportBackupMode] = useState<'merge' | 'replace'>('merge');
  const [restoreCompanyFromBackup, setRestoreCompanyFromBackup] = useState(false);
  const [importingBackup, setImportingBackup] = useState(false);
  const [importProgressText, setImportProgressText] = useState('');

  // Company Info Editable Draft State
  const [companyDraft, setCompanyDraft] = useState<CompanyInfo>(() => ({
    ...company,
    nombre_comercial: company.nombre_comercial || '',
    correo: company.correo || '',
    serie_boleta: company.serie_boleta || 'B001',
    serie_factura: company.serie_factura || 'F001',
    serie_nota: company.serie_nota || 'NV01',
  }));
  const [savingCompany, setSavingCompany] = useState(false);
  const [lookingUpCompanyRuc, setLookingUpCompanyRuc] = useState(false);

  // Stock Alert Settings Draft State
  const [alertThresholdDraft, setAlertThresholdDraft] = useState<string>(
    String(alertSettings.lowStockThreshold ?? 5)
  );
  const [alertEnabledDraft, setAlertEnabledDraft] = useState<boolean>(
    alertSettings.lowStockNotificationsEnabled !== false
  );
  const [savingAlerts, setSavingAlerts] = useState(false);

  React.useEffect(() => {
    setAlertThresholdDraft(String(alertSettings.lowStockThreshold ?? 5));
    setAlertEnabledDraft(alertSettings.lowStockNotificationsEnabled !== false);
  }, [alertSettings]);

  const parsedAlertThreshold = Math.max(0, Math.floor(Number(alertThresholdDraft) || 0));
  const alertsDirty =
    parsedAlertThreshold !== alertSettings.lowStockThreshold ||
    alertEnabledDraft !== alertSettings.lowStockNotificationsEnabled;

  const lowStockPreviewProducts = useMemo(() => {
    return productos
      .filter(
        (p) =>
          p.estado !== 'anulado' &&
          !isServiceProduct(p) &&
          Number(p.stock_actual) <= parsedAlertThreshold
      )
      .sort((a, b) => Number(a.stock_actual) - Number(b.stock_actual));
  }, [productos, parsedAlertThreshold]);

  // Monthly Sales Goals Draft State
  const currentYear = new Date().getFullYear();
  const [goalYear, setGoalYear] = useState<number>(currentYear);
  const [defaultGoalDraft, setDefaultGoalDraft] = useState<string>(
    salesGoals.defaultMonthlyGoal > 0 ? String(salesGoals.defaultMonthlyGoal) : ''
  );
  const [monthlyGoalsDraft, setMonthlyGoalsDraft] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(salesGoals.monthlyGoals || {})) {
      if (Number(v) > 0) out[k] = String(v);
    }
    return out;
  });
  const [savingGoals, setSavingGoals] = useState(false);

  React.useEffect(() => {
    setDefaultGoalDraft(
      salesGoals.defaultMonthlyGoal > 0 ? String(salesGoals.defaultMonthlyGoal) : ''
    );
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(salesGoals.monthlyGoals || {})) {
      if (Number(v) > 0) out[k] = String(v);
    }
    setMonthlyGoalsDraft(out);
  }, [salesGoals]);

  const salesTotalsByMonthKey = useMemo(() => {
    const map: Record<string, number> = {};
    for (const v of ventas) {
      if (v.estado === 'anulada') continue;
      const d = toDateObj(v.fecha);
      if (d.getTime() <= 0) continue;
      const key = getMonthKey(d);
      map[key] = (map[key] || 0) + (Number(v.total) || 0);
    }
    return map;
  }, [ventas]);

  const currentMonthKey = getMonthKey(new Date());
  const currentMonthSalesTotal = salesTotalsByMonthKey[currentMonthKey] || 0;
  const activeCurrentMonthGoal = getGoalForMonth(salesGoals, currentMonthKey);
  const currentMonthGoalPct =
    activeCurrentMonthGoal > 0
      ? Math.min(100, Math.round((currentMonthSalesTotal / activeCurrentMonthGoal) * 100))
      : 0;

  const handleSaveAlertSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAlerts(true);
    try {
      const next: AlertSettings = {
        lowStockThreshold: parsedAlertThreshold,
        lowStockNotificationsEnabled: alertEnabledDraft,
      };
      await onUpdateAlertSettings(next);
      onNotify({
        type: 'success',
        title: 'Alertas de stock actualizadas',
        message: next.lowStockNotificationsEnabled
          ? `Notificaciones activas con umbral global ≤ ${next.lowStockThreshold} unidades.`
          : `Notificaciones de stock bajo desactivadas (umbral guardado: ${next.lowStockThreshold} u.).`,
      });
    } finally {
      setSavingAlerts(false);
    }
  };

  const handleSaveSalesGoals = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGoals(true);
    try {
      const parsedDefault = Math.max(0, Number(defaultGoalDraft) || 0);
      const cleanedMap: Record<string, number> = {};
      for (const [key, rawVal] of Object.entries(monthlyGoalsDraft)) {
        const num = Number(rawVal);
        if (rawVal.trim() !== '' && Number.isFinite(num) && num > 0) {
          cleanedMap[key] = Math.round(num * 100) / 100;
        }
      }
      const next: SalesGoalSettings = {
        defaultMonthlyGoal: Math.round(parsedDefault * 100) / 100,
        monthlyGoals: cleanedMap,
      };
      await onUpdateSalesGoals(next);
      onNotify({
        type: 'success',
        title: 'Metas de venta guardadas',
        message:
          parsedDefault > 0
            ? `Meta mensual base: ${formatPEN(parsedDefault)} · ${Object.keys(cleanedMap).length} mes(es) personalizados.`
            : `${Object.keys(cleanedMap).length} meta(s) mensuales configuradas.`,
      });
    } finally {
      setSavingGoals(false);
    }
  };

  React.useEffect(() => {
    setCompanyDraft({
      ...company,
      nombre_comercial: company.nombre_comercial || '',
      correo: company.correo || '',
      serie_boleta: company.serie_boleta || 'B001',
      serie_factura: company.serie_factura || 'F001',
      serie_nota: company.serie_nota || 'NV01',
    });
  }, [company]);

  const companyDirty =
    companyDraft.nombre !== (company.nombre || '') ||
    (companyDraft.nombre_comercial || '') !== (company.nombre_comercial || '') ||
    companyDraft.ruc !== (company.ruc || '') ||
    companyDraft.direccion !== (company.direccion || '') ||
    companyDraft.telefono !== (company.telefono || '') ||
    (companyDraft.correo || '') !== (company.correo || '') ||
    (companyDraft.serie_boleta || 'B001') !== (company.serie_boleta || 'B001') ||
    (companyDraft.serie_factura || 'F001') !== (company.serie_factura || 'F001') ||
    (companyDraft.serie_nota || 'NV01') !== (company.serie_nota || 'NV01');

  const handleLookupCompanyRuc = async () => {
    const cleanRuc = (companyDraft.ruc || '').replace(/\D/g, '');
    if (cleanRuc.length !== 11) {
      onNotify({
        type: 'warning',
        title: 'RUC inválido',
        message: 'Ingresa un RUC de 11 dígitos para consultar en SUNAT.',
      });
      return;
    }
    setLookingUpCompanyRuc(true);
    try {
      const res = await lookupDniOrRuc(cleanRuc, apiSettings.dniRucToken, 'RUC');
      setCompanyDraft((prev) => ({
        ...prev,
        ruc: res.documento,
        nombre: res.nombre || prev.nombre,
        direccion: res.direccion || prev.direccion,
      }));
      onNotify({
        type: 'success',
        title: 'Datos SUNAT cargados',
        message: `${res.nombre}. Presiona "Guardar Datos de Empresa" para confirmar.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'No se pudo consultar el RUC',
        message: err instanceof Error ? err.message : 'Verifica el número de RUC.',
      });
    } finally {
      setLookingUpCompanyRuc(false);
    }
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyDraft.nombre.trim()) {
      onNotify({
        type: 'error',
        title: 'Razón social requerida',
        message: 'Ingresa el nombre o razón social de tu empresa.',
      });
      return;
    }
    setSavingCompany(true);
    try {
      const cleaned: CompanyInfo = {
        nombre: companyDraft.nombre.trim(),
        nombre_comercial: (companyDraft.nombre_comercial || '').trim(),
        ruc: (companyDraft.ruc || '').replace(/\D/g, '').slice(0, 11),
        direccion: (companyDraft.direccion || '').trim(),
        telefono: (companyDraft.telefono || '').trim(),
        correo: (companyDraft.correo || '').trim(),
        serie_boleta: (companyDraft.serie_boleta || 'B001').trim().toUpperCase() || 'B001',
        serie_factura: (companyDraft.serie_factura || 'F001').trim().toUpperCase() || 'F001',
        serie_nota: (companyDraft.serie_nota || 'NV01').trim().toUpperCase() || 'NV01',
      };
      await onUpdateCompany(cleaned);
      onNotify({
        type: 'success',
        title: 'Datos de empresa guardados',
        message: `${cleaned.nombre} · Boleta ${cleaned.serie_boleta} · Factura ${cleaned.serie_factura}`,
      });
    } finally {
      setSavingCompany(false);
    }
  };

  const handleSaveApiSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSavingApis(true);
    setApiSaveFeedback(null);
    try {
      const cleaned: ApiSettings = {
        tcToken: extractCleanApiToken(apiDraft.tcToken),
        dniRucToken: extractCleanApiToken(apiDraft.dniRucToken),
        tcProvider: apiDraft.tcProvider || 'auto',
        dniRucProvider: apiDraft.dniRucProvider || 'auto',
        manualTc:
          Number.isFinite(Number(apiDraft.manualTc)) && Number(apiDraft.manualTc) > 0
            ? Number(apiDraft.manualTc)
            : 3.75,
        autoFetchTc: Boolean(apiDraft.autoFetchTc),
      };
      setApiDraft(cleaned);

      const saved = await onUpdateApiSettings(cleaned);
      if (saved === false) {
        setApiSaveFeedback({
          type: 'error',
          message: 'No se pudo guardar en Supabase. Revisa tu conexión e intenta nuevamente.',
        });
        return;
      }

      const configuredLabels: string[] = [];
      if (cleaned.dniRucToken) configuredLabels.push('API DNI/RUC');
      if (cleaned.tcToken) configuredLabels.push('API Tipo de Cambio');
      const summary =
        configuredLabels.length > 0
          ? `${configuredLabels.join(' y ')} guardadas en Supabase.`
          : 'Configuración de APIs guardada en Supabase (modo oficial sin token).';

      setApiSaveFeedback({ type: 'success', message: summary });
      onNotify({
        type: 'success',
        title: 'APIs guardadas correctamente',
        message: summary,
      });
    } catch (err) {
      const msg = extractErrorMessage(err, 'Error al guardar APIs.');
      setApiSaveFeedback({ type: 'error', message: msg });
      onNotify({ type: 'error', title: 'Error al guardar APIs', message: msg });
    } finally {
      setSavingApis(false);
    }
  };

  const handleTestTcConnection = async () => {
    setTestingTc(true);
    setTcTestResult(null);
    try {
      const cleanToken = extractCleanApiToken(apiDraft.tcToken);
      const provider = apiDraft.tcProvider || 'auto';
      const res = await fetchApisPeruExchangeRate(cleanToken, true, provider);
      setTcTestResult(
        `OK (${res.source || 'SUNAT Oficial'}): Venta S/ ${res.venta.toFixed(3)} · Compra S/ ${res.compra.toFixed(3)}${res.fecha ? ` · ${res.fecha}` : ''}`
      );
      onNotify({
        type: 'success',
        title: `Tipo de cambio conectado (${res.source || 'SUNAT'})`,
        message: `Venta: S/ ${res.venta.toFixed(3)} · Compra: S/ ${res.compra.toFixed(3)}`,
      });
      await onSyncExchangeRate({
        ...apiDraft,
        tcToken: cleanToken,
        tcProvider: provider,
      });
    } catch (err) {
      const msg = extractErrorMessage(err, 'Error de conexión al consultar Tipo de Cambio.');
      setTcTestResult(`Error: ${msg}`);
      onNotify({ type: 'error', title: 'Fallo al consultar TC', message: msg });
    } finally {
      setTestingTc(false);
    }
  };

  const handleTestDniConnection = async () => {
    const cleanDoc = testDocInput.replace(/\D/g, '');
    if (cleanDoc.length !== 8 && cleanDoc.length !== 11) {
      setDniTestResult('Error: Ingresa un DNI (8 dígitos) o RUC (11 dígitos) para probar.');
      return;
    }
    setTestingDni(true);
    setDniTestResult(null);
    try {
      const expected = cleanDoc.length === 8 ? 'DNI' : 'RUC';
      const cleanToken = extractCleanApiToken(apiDraft.dniRucToken);
      const provider = apiDraft.dniRucProvider || 'auto';
      const res = await lookupDniOrRuc(cleanDoc, cleanToken, expected, {
        force: true,
        provider,
      });
      const meta = [res.estado, res.condicion].filter(Boolean).join(' · ');
      setDniTestResult(
        `OK (${res.source || 'SUNAT/RENIEC'}): ${res.nombre}${meta ? ` [${meta}]` : ''}${res.direccion ? ` — ${res.direccion}` : ''}`
      );
      onNotify({
        type: 'success',
        title: `${res.tipo} verificado en vivo`,
        message: res.nombre,
      });
    } catch (err) {
      const msg = extractErrorMessage(err, 'Error en consulta DNI/RUC.');
      setDniTestResult(`Error: ${msg}`);
      onNotify({ type: 'error', title: 'Error API DNI/RUC', message: msg });
    } finally {
      setTestingDni(false);
    }
  };

  const handleCopySupabaseSql = async () => {
    if (!schemaSql) {
      onNotify({
        type: 'warning',
        title: 'Esquema SQL no disponible',
        message: 'Abre el archivo /supabase/schema.sql en el proyecto para copiar el script.',
      });
      return;
    }
    try {
      await navigator.clipboard.writeText(schemaSql);
      onNotify({
        type: 'success',
        title: 'SQL copiado al portapapeles',
        message: 'Pégalo y ejecútalo en el SQL Editor de tu proyecto Supabase.',
      });
    } catch {
      onNotify({
        type: 'warning',
        title: 'No se pudo copiar automáticamente',
        message: 'Abre /supabase/schema.sql y cópialo manualmente.',
      });
    }
  };

  const handleVerifySupabaseSync = async () => {
    if (!onRetrySupabaseSync) return;
    setRetryingSupabase(true);
    try {
      await onRetrySupabaseSync();
      onNotify({
        type: 'success',
        title: 'Sincronización verificada',
        message: 'Datos y canal Supabase Realtime actualizados correctamente.',
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error de conexión Supabase',
        message: err instanceof Error ? err.message : 'Verifica que las tablas estén creadas.',
      });
    } finally {
      setRetryingSupabase(false);
    }
  };

  const handleRunRealtimeDiagnostic = async () => {
    if (typeof window.testSupabaseRealtime !== 'function') {
      onNotify({
        type: 'warning',
        title: 'Prueba no disponible aún',
        message: 'Inicia sesión y ejecuta window.testSupabaseRealtime() desde la consola.',
      });
      return;
    }
    setRunningRealtimeTest(true);
    try {
      const result = await window.testSupabaseRealtime();
      if (result.ok) {
        onNotify({
          type: 'success',
          title: 'Prueba Supabase Realtime exitosa',
          message:
            'Inserción, captura WebSocket en vivo, limpieza y recálculo confirmados. Revisa la consola para ver cada paso.',
        });
      } else {
        onNotify({
          type: 'warning',
          title: 'Resultado de prueba Realtime',
          message: result.error || 'Revisa la consola del navegador para ver el detalle.',
        });
      }
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error ejecutando prueba Realtime',
        message: err instanceof Error ? err.message : 'Revisa la consola del navegador.',
      });
    } finally {
      setRunningRealtimeTest(false);
    }
  };

  const updateUsuarioRow = async (u: UsuarioDoc, patch: Record<string, unknown>) => {
    const cleanEmail = (u.email || '').trim().toLowerCase();
    const { data, error } = await supabase
      .from('usuarios')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('auth_uid', u.uid)
      .select('id');
    if (error) throw error;
    if (!data || data.length === 0) {
      const { error: emailErr } = await supabase
        .from('usuarios')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('email', cleanEmail);
      if (emailErr) throw emailErr;
    }
  };

  const handleLogoUpload = (
    slot: keyof CorporateLogos,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1.5 * 1024 * 1024) {
      onNotify({
        type: 'error',
        title: 'Archivo demasiado grande',
        message: 'Usa una imagen menor a 1.5 MB (PNG, SVG o WebP).',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = String(reader.result || '');
      onUpdateLogos({ ...logos, [slot]: base64 });
      onNotify({
        type: 'success',
        title: 'Logotipo actualizado',
        message: 'Aplicado en tiempo real en Sidebar, Header y PDFs.',
      });
    };
    reader.readAsDataURL(file);
  };

  const openAddUserModal = () => {
    setNewUserNombre('');
    setNewUserEmail('');
    setNewUserPassword('');
    setNewUserConfirmPassword('');
    setNewUserRol('vendedor');
    setShowNewUserPass(false);
    setCreateUserError(null);
    setAddUserModalOpen(true);
  };

  const closeAddUserModal = () => {
    setAddUserModalOpen(false);
    setNewUserPassword('');
    setNewUserConfirmPassword('');
    setCreateUserError(null);
  };

  const openEditUserModal = (u: UsuarioDoc) => {
    setEditingUser(u);
    setEditNombre(u.nombre || '');
    setEditEmail(u.email || '');
    setEditRol(u.rol);
    setEditCurrentPassword('');
    setEditNewPassword('');
    setEditConfirmPassword('');
    setShowEditCurrentPass(false);
    setShowEditNewPass(false);
    setEditUserError(null);
  };

  const closeEditUserModal = () => {
    setEditingUser(null);
    setEditCurrentPassword('');
    setEditNewPassword('');
    setEditConfirmPassword('');
    setEditUserError(null);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateUserError(null);

    if (!isAdmin) {
      const msg = 'Solo un administrador puede agregar nuevos usuarios al sistema.';
      setCreateUserError(msg);
      onNotify({ type: 'error', title: 'Permiso requerido', message: msg });
      return;
    }

    const cleanName = normalizeUserDisplayName(newUserNombre);
    const cleanEmail = normalizeAuthEmail(newUserEmail);
    const cleanPassword = normalizeAuthPassword(newUserPassword);
    const cleanConfirm = normalizeAuthPassword(newUserConfirmPassword);
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    setNewUserNombre(cleanName);
    setNewUserEmail(cleanEmail);

    if (!cleanName) {
      const msg = 'Ingresa el nombre completo del usuario.';
      setCreateUserError(msg);
      onNotify({ type: 'error', title: 'Nombre requerido', message: msg });
      return;
    }
    if (!emailPattern.test(cleanEmail)) {
      const msg = 'Ingresa una dirección de correo electrónico válida (sin espacios).';
      setCreateUserError(msg);
      onNotify({ type: 'error', title: 'Correo inválido', message: msg });
      return;
    }
    if (usuarios.some((u) => normalizeAuthEmail(u.email) === cleanEmail)) {
      const msg = `El correo ${cleanEmail} ya existe en la lista de usuarios.`;
      setCreateUserError(msg);
      onNotify({ type: 'error', title: 'Correo ya registrado', message: msg });
      return;
    }
    if (cleanPassword.length < 6) {
      const msg = 'La contraseña debe tener al menos 6 caracteres.';
      setCreateUserError(msg);
      onNotify({ type: 'error', title: 'Contraseña demasiado corta', message: msg });
      return;
    }
    if (cleanPassword !== cleanConfirm) {
      const msg = 'Verifica que ambas contraseñas sean idénticas.';
      setCreateUserError(msg);
      onNotify({ type: 'error', title: 'Las contraseñas no coinciden', message: msg });
      return;
    }

    setCreatingUser(true);
    try {
      const result = await createAndVerifySystemUser({
        nombre: cleanName,
        email: cleanEmail,
        password: cleanPassword,
        rol: newUserRol,
      });

      if (!result.ok || !result.verifiedInDb || !result.user) {
        const detailedError = result.error || result.message;
        setCreateUserError(detailedError);
        onNotify({
          type: 'error',
          title: 'Error al crear y validar usuario',
          message: detailedError,
        });
        return;
      }

      const createdUser = result.user;
      if (onReloadUsuarios) {
        await onReloadUsuarios();
      } else if (onRetrySupabaseSync) {
        await onRetrySupabaseSync();
      }

      void recordSystemAuditEvent({
        categoria: 'usuarios_seguridad',
        accion: 'usuario_creado',
        severidad: 'info',
        actor_id: currentUser.uid,
        actor_nombre: currentUser.nombre,
        actor_email: currentUser.email,
        actor_rol: currentUser.rol,
        modulo: 'Usuarios y Seguridad',
        entidad_id: createdUser.uid,
        entidad_ref: createdUser.email,
        resumen: `Nueva cuenta creada y verificada en BD: ${createdUser.nombre} (${createdUser.email})`,
        detalle: `Rol asignado: ${createdUser.rol}. Validación de persistencia en Supabase satisfactoria.`,
        valor_nuevo: `Activo (${createdUser.rol})`,
      });

      setLastCreatedUserConfirmation(
        `Usuario ${createdUser.nombre} (${createdUser.email}) creado y confirmado en la base de datos con rol "${createdUser.rol}". Ya puede iniciar sesión inmediatamente.`
      );
      onNotify({
        type: 'success',
        title: 'Usuario creado y validado en BD',
        message: `${createdUser.nombre} (${createdUser.email}) ya está activo y listo para iniciar sesión.`,
      });
      closeAddUserModal();
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : 'No se pudo crear el usuario. Verifica tu conexión e intenta nuevamente.';
      setCreateUserError(message);
      onNotify({ type: 'error', title: 'Error al crear cuenta', message });
    } finally {
      setCreatingUser(false);
    }
  };

  const handleRoleChange = async (u: UsuarioDoc, newRole: UserRole) => {
    if (!isAdmin) return;
    if (u.uid === currentUser.uid && newRole !== 'admin' && activeAdminCount <= 1) {
      onNotify({
        type: 'warning',
        title: 'Acción bloqueada',
        message: 'Debe quedar al menos un administrador activo en el sistema.',
      });
      return;
    }
    setSavingUserId(u.uid);
    try {
      await updateUsuarioRow(u, { rol: newRole });
      await syncUpdatedUserCredentials({
        authUid: u.uid,
        previousEmail: u.email,
        newEmail: u.email,
        rol: newRole,
      });
      if (onReloadUsuarios) {
        await onReloadUsuarios();
      }
      void recordSystemAuditEvent({
        categoria: 'usuarios_seguridad',
        accion: 'rol_modificado',
        severidad: newRole === 'admin' || u.rol === 'admin' ? 'critico' : 'advertencia',
        actor_id: currentUser.uid,
        actor_nombre: currentUser.nombre,
        actor_email: currentUser.email,
        actor_rol: currentUser.rol,
        modulo: 'Usuarios y Seguridad',
        entidad_id: u.uid,
        entidad_ref: u.email,
        resumen: `Cambio de rol en ${u.nombre} (${u.email})`,
        detalle: `Permisos actualizados de "${u.rol}" a "${newRole}".`,
        valor_anterior: u.rol,
        valor_nuevo: newRole,
      });
      onNotify({
        type: 'success',
        title: 'Rol actualizado',
        message: `${u.nombre} ahora tiene rol "${newRole}".`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al cambiar rol',
        message: err instanceof Error ? err.message : 'Verifica Supabase.',
      });
    } finally {
      setSavingUserId(null);
    }
  };

  const handleToggleUserActive = async (u: UsuarioDoc) => {
    if (!isAdmin) return;
    if (u.activo) {
      openSuspendUserModal(u);
      return;
    }
    setSavingUserId(u.uid);
    try {
      await updateUsuarioRow(u, {
        activo: true,
        motivo_suspension: '',
      });
      void recordSystemAuditEvent({
        categoria: 'usuarios_seguridad',
        accion: 'usuario_reactivado',
        severidad: 'advertencia',
        actor_id: currentUser.uid,
        actor_nombre: currentUser.nombre,
        actor_email: currentUser.email,
        actor_rol: currentUser.rol,
        modulo: 'Usuarios y Seguridad',
        entidad_id: u.uid,
        entidad_ref: u.email,
        resumen: `Cuenta reactivada: ${u.nombre} (${u.email})`,
        detalle: 'Se restableció el acceso al sistema para este usuario.',
        valor_anterior: 'Suspendido',
        valor_nuevo: `Activo (${u.rol})`,
      });
      onNotify({
        type: 'success',
        title: 'Usuario reactivado',
        message: `${u.nombre} (${u.email}) volvió a estar activo y puede iniciar sesión.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al reactivar usuario',
        message: err instanceof Error ? err.message : 'Verifica Supabase.',
      });
    } finally {
      setSavingUserId(null);
    }
  };

  const handleSaveUserChanges = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setEditUserError(null);

    const isSelf = editingUser.uid === currentUser.uid;
    if (!isAdmin && !isSelf) {
      const msg = 'Solo un administrador puede modificar otras cuentas.';
      setEditUserError(msg);
      onNotify({ type: 'error', title: 'Permiso restringido', message: msg });
      return;
    }

    const cleanName = normalizeUserDisplayName(editNombre);
    const cleanEmail = normalizeAuthEmail(editEmail);
    const originalEmail = normalizeAuthEmail(editingUser.email);
    const cleanNewPass = normalizeAuthPassword(editNewPassword);
    const cleanConfirmPass = normalizeAuthPassword(editConfirmPassword);
    const cleanCurrentPass = normalizeAuthPassword(editCurrentPassword);
    const emailChanged = cleanEmail !== originalEmail;
    const passwordChanged = cleanNewPass.length > 0;
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!cleanName) {
      const msg = 'Ingresa el nombre del usuario.';
      setEditUserError(msg);
      onNotify({ type: 'error', title: 'Nombre requerido', message: msg });
      return;
    }
    if (!emailPattern.test(cleanEmail)) {
      const msg = 'Ingresa una dirección de correo electrónico válida.';
      setEditUserError(msg);
      onNotify({ type: 'error', title: 'Correo inválido', message: msg });
      return;
    }
    if (
      emailChanged &&
      usuarios.some(
        (u) => u.uid !== editingUser.uid && normalizeAuthEmail(u.email) === cleanEmail
      )
    ) {
      const msg = `Ya existe otro usuario con el correo ${cleanEmail}.`;
      setEditUserError(msg);
      onNotify({ type: 'error', title: 'Correo ya registrado', message: msg });
      return;
    }
    if (isSelf && editRol !== 'admin' && editingUser.rol === 'admin' && activeAdminCount <= 1) {
      const msg = 'Debe quedar al menos un administrador activo en el sistema.';
      setEditUserError(msg);
      onNotify({ type: 'warning', title: 'Acción bloqueada', message: msg });
      return;
    }
    if (passwordChanged && cleanNewPass.length < 6) {
      const msg = 'La nueva contraseña debe tener al menos 6 caracteres.';
      setEditUserError(msg);
      onNotify({ type: 'error', title: 'Contraseña demasiado corta', message: msg });
      return;
    }
    if (passwordChanged && cleanNewPass !== cleanConfirmPass) {
      const msg = 'Confirma correctamente la nueva contraseña.';
      setEditUserError(msg);
      onNotify({ type: 'error', title: 'Las contraseñas no coinciden', message: msg });
      return;
    }
    if ((emailChanged || passwordChanged) && !cleanCurrentPass && !isAdmin) {
      const msg =
        'Por seguridad, ingresa la contraseña actual de esta cuenta para modificar el correo o la clave.';
      setEditUserError(msg);
      onNotify({ type: 'warning', title: 'Contraseña actual requerida', message: msg });
      return;
    }

    setSavingEditUser(true);
    try {
      let emailPendingVerification = false;
      let emailUpdatedDirectly = false;

      if (emailChanged || passwordChanged) {
        if (cleanCurrentPass) {
          const validCurrent = await verifyExistingUserPassword(originalEmail, cleanCurrentPass);
          if (!validCurrent) {
            throw new Error('La contraseña actual ingresada es incorrecta.');
          }
        }

        const ephemeral = createEphemeralAuthClient();
        try {
          const { error: authSignInErr } = cleanCurrentPass
            ? await ephemeral.auth.signInWithPassword({
                email: originalEmail,
                password: cleanCurrentPass,
              })
            : { error: new Error('admin_override') };

          if (!authSignInErr) {
            if (isSelf) {
              await ephemeral.auth.signOut().catch(() => {});
              const { data: updData, error: updErr } = await supabase.auth.updateUser({
                ...(emailChanged ? { email: cleanEmail } : {}),
                ...(passwordChanged ? { password: cleanNewPass } : {}),
              });
              if (updErr) throw updErr;
              if (emailChanged) {
                if (updData.user?.email?.toLowerCase() === cleanEmail) {
                  emailUpdatedDirectly = true;
                } else {
                  emailPendingVerification = true;
                }
              }
            } else {
              const { data: updData, error: updErr } = await ephemeral.auth.updateUser({
                ...(emailChanged ? { email: cleanEmail } : {}),
                ...(passwordChanged ? { password: cleanNewPass } : {}),
              });
              if (updErr) throw updErr;
              if (emailChanged) {
                if (updData.user?.email?.toLowerCase() === cleanEmail) {
                  emailUpdatedDirectly = true;
                } else {
                  emailPendingVerification = true;
                }
              }
            }
          } else if (emailChanged) {
            // DB-verified account: apply normalized email directly in public.usuarios + credentials map
            emailUpdatedDirectly = true;
          }
        } finally {
          await ephemeral.auth.signOut().catch(() => {});
        }
      }

      const nextRole: UserRole = isAdmin ? editRol : editingUser.rol;
      const profilePatch: Record<string, unknown> = {
        nombre: cleanName,
      };
      if (isAdmin) {
        profilePatch.rol = nextRole;
      }
      if (emailUpdatedDirectly) {
        profilePatch.email = cleanEmail;
      }

      await updateUsuarioRow(editingUser, profilePatch);
      await syncUpdatedUserCredentials({
        authUid: editingUser.uid,
        previousEmail: originalEmail,
        newEmail: emailUpdatedDirectly ? cleanEmail : originalEmail,
        newPassword: passwordChanged ? cleanNewPass : undefined,
        rol: nextRole,
      });

      if (onReloadUsuarios) {
        await onReloadUsuarios();
      }

      const details: string[] = [];
      if (cleanName !== editingUser.nombre || (isAdmin && nextRole !== editingUser.rol)) {
        details.push('perfil actualizado');
      }
      if (passwordChanged) {
        details.push('contraseña actualizada');
      }
      if (emailUpdatedDirectly) {
        details.push(`correo cambiado a ${cleanEmail}`);
      } else if (emailPendingVerification) {
        details.push(`enlace de verificación enviado a ${cleanEmail}`);
      }

      onNotify({
        type: 'success',
        title: 'Cuenta modificada y sincronizada',
        message:
          details.length > 0
            ? `${cleanName}: ${details.join(' · ')}.`
            : `Cambios guardados para ${cleanName}.`,
      });
      closeEditUserModal();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'No se pudieron guardar los cambios de la cuenta.';
      onNotify({ type: 'error', title: 'No se pudo modificar la cuenta', message });
    } finally {
      setSavingEditUser(false);
    }
  };

  const handleSendResetEmail = async (u: UsuarioDoc) => {
    setSavingUserId(u.uid);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(u.email, {
        redirectTo: window.location.origin,
      });
      if (error) throw error;
      void recordSystemAuditEvent({
        categoria: 'acceso',
        accion: 'recuperacion_clave_admin',
        severidad: 'advertencia',
        actor_id: currentUser.uid,
        actor_nombre: currentUser.nombre,
        actor_email: currentUser.email,
        actor_rol: currentUser.rol,
        modulo: 'Usuarios y Seguridad',
        entidad_id: u.uid,
        entidad_ref: u.email,
        resumen: `Envío de restablecimiento de clave a ${u.nombre} (${u.email})`,
        detalle: `Iniciado por administrador ${currentUser.nombre}.`,
      });
      onNotify({
        type: 'success',
        title: 'Enlace de recuperación enviado',
        message: `Se envió un correo seguro de restablecimiento a ${u.email}.`,
      });
    } catch {
      onNotify({
        type: 'error',
        title: 'Error al enviar correo',
        message: 'No se pudo enviar el enlace de recuperación. Intenta nuevamente.',
      });
    } finally {
      setSavingUserId(null);
    }
  };

  const openSuspendUserModal = (u: UsuarioDoc) => {
    if (!isAdmin) return;
    if (u.uid === currentUser.uid) {
      onNotify({
        type: 'warning',
        title: 'Acción bloqueada',
        message: 'No puedes suspender tu propia cuenta mientras tienes la sesión activa.',
      });
      return;
    }
    if (u.rol === 'admin' && u.activo !== false && activeAdminCount <= 1) {
      onNotify({
        type: 'warning',
        title: 'Acción bloqueada',
        message: 'Debe quedar al menos un administrador activo en el sistema.',
      });
      return;
    }
    setSuspendingUser(u);
    setSuspendReason('');
  };

  const closeSuspendUserModal = () => {
    setSuspendingUser(null);
    setSuspendReason('');
  };

  const handleSuspendUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendingUser || !isAdmin) return;
    if (suspendingUser.uid === currentUser.uid) return;

    const cleanReason = suspendReason.trim() || 'Suspensión administrativa de acceso';
    setSuspendingInProgress(true);
    try {
      await updateUsuarioRow(suspendingUser, {
        activo: false,
        suspendido_por: currentUser.nombre,
        suspendido_fecha: new Date().toISOString(),
        motivo_suspension: cleanReason,
      });

      void recordSystemAuditEvent({
        categoria: 'usuarios_seguridad',
        accion: 'usuario_suspendido',
        severidad: 'critico',
        actor_id: currentUser.uid,
        actor_nombre: currentUser.nombre,
        actor_email: currentUser.email,
        actor_rol: currentUser.rol,
        modulo: 'Usuarios y Seguridad',
        entidad_id: suspendingUser.uid,
        entidad_ref: suspendingUser.email,
        resumen: `Cuenta suspendida: ${suspendingUser.nombre} (${suspendingUser.email})`,
        detalle: cleanReason,
        valor_anterior: `Activo (${suspendingUser.rol})`,
        valor_nuevo: 'Suspendido',
      });

      onNotify({
        type: 'warning',
        title: 'Cuenta suspendida',
        message: `${suspendingUser.nombre} (${suspendingUser.email}) ya no podrá ingresar al sistema. Su registro se conserva para trazabilidad.`,
      });
      closeSuspendUserModal();
    } catch (err: unknown) {
      onNotify({
        type: 'error',
        title: 'Error al suspender cuenta',
        message:
          err instanceof Error ? err.message : 'No se pudo suspender la cuenta. Intenta nuevamente.',
      });
    } finally {
      setSuspendingInProgress(false);
    }
  };

  const serializeBackupValue = (val: unknown): unknown => {
    if (val === null || val === undefined) return val;
    if (typeof val === 'object') {
      const maybeTs = val as { toDate?: () => Date };
      if (typeof maybeTs.toDate === 'function') {
        try {
          return maybeTs.toDate().toISOString();
        } catch {
          return null;
        }
      }
      if (val instanceof Date) {
        return val.toISOString();
      }
      if (Array.isArray(val)) {
        return val.map((item) => serializeBackupValue(item));
      }
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        out[k] = serializeBackupValue(v);
      }
      return out;
    }
    return val;
  };

  const handleDownloadJsonBackup = async () => {
    if (!isAdmin) {
      onNotify({
        type: 'error',
        title: 'Permiso restringido',
        message: 'Solo un administrador puede descargar copias de seguridad de la base de datos.',
      });
      return;
    }

    setExportingBackup(true);
    try {
      const fetchSafeTable = async (tableName: string) => {
        try {
          const { data, error } = await supabase.from(tableName).select('*');
          if (error || !data) return [];
          return data.map((row) => serializeBackupValue(row) as Record<string, unknown>);
        } catch {
          return [];
        }
      };

      const [
        productosData,
        seriesData,
        movimientosData,
        clientesData,
        ventasData,
        ventaDetallesData,
        cotizacionesData,
        cotizacionDetallesData,
        comprasData,
        compraDetallesData,
        adelantosData,
        garantiasData,
        bitacoraData,
        usuariosData,
        configDocsData,
      ] = await Promise.all([
        fetchSafeTable('productos'),
        fetchSafeTable('producto_series'),
        fetchSafeTable('movimientos_kardex'),
        fetchSafeTable('clientes'),
        fetchSafeTable('ventas'),
        fetchSafeTable('venta_detalles'),
        fetchSafeTable('cotizaciones'),
        fetchSafeTable('cotizacion_detalles'),
        fetchSafeTable('compras'),
        fetchSafeTable('compra_detalles'),
        fetchSafeTable('adelantos'),
        fetchSafeTable('garantias'),
        fetchSafeTable('bitacora_sistema'),
        fetchSafeTable('usuarios'),
        fetchSafeTable('configuracion'),
      ]);

      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(
        now.getHours()
      )}${pad(now.getMinutes())}`;

      const payload = {
        metadata: {
          sistema: 'Mega ERP',
          motor: 'Supabase PostgreSQL',
          version: '3.0',
          generado_en: now.toISOString(),
          generado_por: {
            nombre: currentUser.nombre,
            email: currentUser.email,
          },
          empresa: {
            nombre: company.nombre,
            nombre_comercial: company.nombre_comercial || '',
            ruc: company.ruc,
            direccion: company.direccion,
            telefono: company.telefono,
            correo: company.correo || '',
            serie_boleta: company.serie_boleta || 'B001',
            serie_factura: company.serie_factura || 'F001',
            serie_nota: company.serie_nota || 'NV01',
          },
          configuracion_activa: {
            alertas: alertSettings,
            metas: salesGoals,
            redondeo: roundingRule,
          },
          totales: {
            productos: productosData.length,
            producto_series: seriesData.length,
            movimientos_kardex: movimientosData.length,
            clientes: clientesData.length,
            ventas: ventasData.length,
            cotizaciones: cotizacionesData.length,
            compras: comprasData.length,
            adelantos: adelantosData.length,
            garantias: garantiasData.length,
            bitacora_sistema: bitacoraData.length,
            usuarios: usuariosData.length,
            configuracion: configDocsData.length,
          },
        },
        datos: {
          productos: productosData,
          producto_series: seriesData,
          movimientos_kardex: movimientosData,
          clientes: clientesData,
          ventas: ventasData,
          venta_detalles: ventaDetallesData,
          cotizaciones: cotizacionesData,
          cotizacion_detalles: cotizacionDetallesData,
          compras: comprasData,
          compra_detalles: compraDetallesData,
          adelantos: adelantosData,
          garantias: garantiasData,
          bitacora_sistema: bitacoraData,
          usuarios: usuariosData,
          configuracion: configDocsData,
        },
      };

      const jsonText = JSON.stringify(payload, null, 2);
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `respaldo_completo_mega_erp_${stamp}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      const formattedNow = now.toLocaleString('es-PE', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
      localStorage.setItem('mega_erp_last_backup_at', formattedNow);
      setLastBackupAt(formattedNow);

      const totalExported =
        productosData.length +
        seriesData.length +
        movimientosData.length +
        clientesData.length +
        ventasData.length +
        cotizacionesData.length +
        comprasData.length +
        adelantosData.length +
        garantiasData.length +
        bitacoraData.length +
        usuariosData.length;

      onNotify({
        type: 'success',
        title: 'Respaldo completo descargado',
        message: `${totalExported} registros totales exportados desde Supabase PostgreSQL.`,
      });
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al generar respaldo',
        message:
          err instanceof Error
            ? err.message
            : 'No se pudo exportar la base de datos. Intenta nuevamente.',
      });
    } finally {
      setExportingBackup(false);
    }
  };

  const deserializeBackupValue = (val: unknown): unknown => {
    if (val === undefined || val === null) return null;
    if (Array.isArray(val)) {
      return val
        .filter((item) => item !== undefined)
        .map((item) => deserializeBackupValue(item));
    }
    if (typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      // Convert legacy { seconds, nanoseconds } timestamp objects into standard ISO strings
      if (
        typeof obj.seconds === 'number' &&
        typeof obj.nanoseconds === 'number' &&
        Object.keys(obj).length <= 2
      ) {
        return new Date(obj.seconds * 1000).toISOString();
      }
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (v !== undefined) {
          out[k] = deserializeBackupValue(v);
        }
      }
      return out;
    }
    return val;
  };

  const extractRecordArray = (raw: unknown): Array<Record<string, unknown>> => {
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (item): item is Record<string, unknown> =>
        item !== null && typeof item === 'object' && !Array.isArray(item)
    );
  };

  const handleSelectBackupFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input immediately so the same file can be re-selected if needed
    e.target.value = '';
    if (!file) return;

    if (!isAdmin) {
      onNotify({
        type: 'error',
        title: 'Permiso restringido',
        message: 'Solo un administrador puede importar copias de seguridad.',
      });
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      onNotify({
        type: 'error',
        title: 'Archivo demasiado grande',
        message: 'El respaldo JSON no puede superar los 15 MB.',
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || '').trim();
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('El archivo no contiene un objeto JSON válido.');
        }

        const datos =
          parsed.datos && typeof parsed.datos === 'object' && !Array.isArray(parsed.datos)
            ? (parsed.datos as Record<string, unknown>)
            : parsed;

        const hasKnownKey =
          'productos' in datos ||
          'ventas' in datos ||
          'venta' in datos ||
          'cotizaciones' in datos ||
          'compras' in datos ||
          'adelantos' in datos ||
          'garantias' in datos ||
          'bitacora_sistema' in datos;

        if (!hasKnownKey) {
          throw new Error(
            'El archivo JSON no coincide con el formato de copia de seguridad de Mega ERP.'
          );
        }

        const productos = extractRecordArray(datos.productos);
        const producto_series = extractRecordArray(datos.producto_series);
        const movimientos_kardex = extractRecordArray(datos.movimientos_kardex);
        const clientesArr = extractRecordArray(datos.clientes);
        const ventas = extractRecordArray(datos.ventas ?? datos.venta);
        const venta_detalles = extractRecordArray(datos.venta_detalles);
        const cotizaciones = extractRecordArray(datos.cotizaciones);
        const cotizacion_detalles = extractRecordArray(datos.cotizacion_detalles);
        const compras = extractRecordArray(datos.compras);
        const compra_detalles = extractRecordArray(datos.compra_detalles);
        const adelantosArr = extractRecordArray(datos.adelantos);
        const garantiasArr = extractRecordArray(datos.garantias);
        const bitacoraArr = extractRecordArray(datos.bitacora_sistema);
        const usuariosArr = extractRecordArray(datos.usuarios ?? datos.usuario);

        const totalRecords =
          productos.length +
          producto_series.length +
          movimientos_kardex.length +
          clientesArr.length +
          ventas.length +
          cotizaciones.length +
          compras.length +
          adelantosArr.length +
          garantiasArr.length +
          bitacoraArr.length;

        const meta =
          parsed.metadata && typeof parsed.metadata === 'object' && !Array.isArray(parsed.metadata)
            ? (parsed.metadata as Record<string, unknown>)
            : undefined;
        const empresaRaw =
          meta?.empresa && typeof meta.empresa === 'object' && !Array.isArray(meta.empresa)
            ? (meta.empresa as Record<string, unknown>)
            : undefined;
        const cfgActivaRaw =
          meta?.configuracion_activa &&
          typeof meta.configuracion_activa === 'object' &&
          !Array.isArray(meta.configuracion_activa)
            ? (meta.configuracion_activa as Record<string, unknown>)
            : undefined;
        const generadoPorRaw =
          meta?.generado_por &&
          typeof meta.generado_por === 'object' &&
          !Array.isArray(meta.generado_por)
            ? (meta.generado_por as Record<string, unknown>)
            : undefined;

        if (totalRecords === 0 && !empresaRaw) {
          onNotify({
            type: 'warning',
            title: 'Respaldo vacío',
            message: 'El archivo JSON seleccionado no contiene registros para restaurar.',
          });
          return;
        }

        let formattedDate: string | undefined;
        if (typeof meta?.generado_en === 'string') {
          const d = new Date(meta.generado_en);
          if (!Number.isNaN(d.getTime())) {
            formattedDate = d.toLocaleString('es-PE', {
              day: '2-digit',
              month: '2-digit',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            });
          }
        }

        const empresaData: Partial<CompanyInfo> | undefined = empresaRaw
          ? {
              nombre: typeof empresaRaw.nombre === 'string' ? empresaRaw.nombre : undefined,
              nombre_comercial:
                typeof empresaRaw.nombre_comercial === 'string'
                  ? empresaRaw.nombre_comercial
                  : undefined,
              ruc: typeof empresaRaw.ruc === 'string' ? empresaRaw.ruc : undefined,
              direccion:
                typeof empresaRaw.direccion === 'string' ? empresaRaw.direccion : undefined,
              telefono:
                typeof empresaRaw.telefono === 'string' ? empresaRaw.telefono : undefined,
              correo: typeof empresaRaw.correo === 'string' ? empresaRaw.correo : undefined,
              serie_boleta:
                typeof empresaRaw.serie_boleta === 'string'
                  ? empresaRaw.serie_boleta
                  : undefined,
              serie_factura:
                typeof empresaRaw.serie_factura === 'string'
                  ? empresaRaw.serie_factura
                  : undefined,
              serie_nota:
                typeof empresaRaw.serie_nota === 'string' ? empresaRaw.serie_nota : undefined,
            }
          : undefined;

        const alertasData =
          cfgActivaRaw?.alertas && typeof cfgActivaRaw.alertas === 'object'
            ? (cfgActivaRaw.alertas as Partial<AlertSettings>)
            : undefined;
        const metasData =
          cfgActivaRaw?.metas && typeof cfgActivaRaw.metas === 'object'
            ? (cfgActivaRaw.metas as Partial<SalesGoalSettings>)
            : undefined;

        setImportBackupMode('merge');
        setRestoreCompanyFromBackup(false);
        setImportProgressText('');
        setPendingBackupImport({
          fileName: file.name,
          generadoEn: formattedDate,
          generadoPor:
            typeof generadoPorRaw?.nombre === 'string'
              ? generadoPorRaw.nombre
              : typeof generadoPorRaw?.email === 'string'
              ? generadoPorRaw.email
              : undefined,
          empresaNombre: empresaData?.nombre,
          empresaData,
          alertasData,
          metasData,
          productos,
          producto_series,
          movimientos_kardex,
          clientes: clientesArr,
          ventas,
          venta_detalles,
          cotizaciones,
          cotizacion_detalles,
          compras,
          compra_detalles,
          adelantos: adelantosArr,
          garantias: garantiasArr,
          bitacora_sistema: bitacoraArr,
          usuarios: usuariosArr,
        });
      } catch (err) {
        onNotify({
          type: 'error',
          title: 'Archivo de respaldo inválido',
          message:
            err instanceof Error
              ? err.message
              : 'No se pudo leer el archivo JSON seleccionado.',
        });
      }
    };
    reader.onerror = () => {
      onNotify({
        type: 'error',
        title: 'Error de lectura',
        message: 'No se pudo leer el archivo seleccionado.',
      });
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleConfirmImportBackup = async () => {
    if (!pendingBackupImport || !isAdmin) return;

    setImportingBackup(true);
    try {
      const BATCH_LIMIT = 200;

      if (importBackupMode === 'replace') {
        setImportProgressText('Limpiando tablas operativas en Supabase...');
        const tablesToClear = [
          'movimientos_kardex',
          'venta_detalles',
          'ventas',
          'cotizacion_detalles',
          'cotizaciones',
          'compra_detalles',
          'compras',
          'adelantos',
          'garantias',
          'bitacora_sistema',
          'producto_series',
          'productos',
          'clientes',
        ] as const;
        for (const tableName of tablesToClear) {
          await wipeSupabaseTable(tableName);
        }
      }

      const tablesToWrite: Array<{
        table: string;
        label: string;
        records: Array<Record<string, unknown>>;
      }> = [
        { table: 'clientes', label: 'clientes', records: pendingBackupImport.clientes || [] },
        { table: 'productos', label: 'productos', records: pendingBackupImport.productos },
        {
          table: 'producto_series',
          label: 'series S/N',
          records: pendingBackupImport.producto_series || [],
        },
        { table: 'compras', label: 'compras', records: pendingBackupImport.compras },
        {
          table: 'compra_detalles',
          label: 'detalles de compra',
          records: pendingBackupImport.compra_detalles || [],
        },
        {
          table: 'cotizaciones',
          label: 'cotizaciones',
          records: pendingBackupImport.cotizaciones,
        },
        {
          table: 'cotizacion_detalles',
          label: 'detalles de cotización',
          records: pendingBackupImport.cotizacion_detalles || [],
        },
        { table: 'adelantos', label: 'adelantos', records: pendingBackupImport.adelantos },
        { table: 'ventas', label: 'ventas', records: pendingBackupImport.ventas },
        {
          table: 'venta_detalles',
          label: 'detalles de venta',
          records: pendingBackupImport.venta_detalles || [],
        },
        {
          table: 'movimientos_kardex',
          label: 'movimientos Kardex',
          records: pendingBackupImport.movimientos_kardex || [],
        },
        { table: 'garantias', label: 'garantías', records: pendingBackupImport.garantias },
        {
          table: 'bitacora_sistema',
          label: 'bitácora de sistema',
          records: pendingBackupImport.bitacora_sistema,
        },
      ];

      let restoredTotal = 0;
      for (const group of tablesToWrite) {
        if (group.records.length === 0) continue;
        setImportProgressText(`Restaurando ${group.label} (${group.records.length})...`);

        for (let i = 0; i < group.records.length; i += BATCH_LIMIT) {
          const slice = group.records
            .slice(i, i + BATCH_LIMIT)
            .map((raw) => deserializeBackupValue(raw) as Record<string, unknown>);
          const { error: upsertErr } = await supabase
            .from(group.table)
            .upsert(slice, { onConflict: 'id' });
          if (upsertErr) throw upsertErr;
          restoredTotal += slice.length;
        }
      }

      if (restoreCompanyFromBackup) {
        if (pendingBackupImport.empresaData?.nombre) {
          setImportProgressText('Restaurando datos de empresa y configuración...');
          await onUpdateCompany({
            ...company,
            nombre: pendingBackupImport.empresaData.nombre || company.nombre,
            nombre_comercial:
              pendingBackupImport.empresaData.nombre_comercial ?? company.nombre_comercial,
            ruc: pendingBackupImport.empresaData.ruc ?? company.ruc,
            direccion: pendingBackupImport.empresaData.direccion ?? company.direccion,
            telefono: pendingBackupImport.empresaData.telefono ?? company.telefono,
            correo: pendingBackupImport.empresaData.correo ?? company.correo,
            serie_boleta:
              pendingBackupImport.empresaData.serie_boleta || company.serie_boleta || 'B001',
            serie_factura:
              pendingBackupImport.empresaData.serie_factura || company.serie_factura || 'F001',
            serie_nota:
              pendingBackupImport.empresaData.serie_nota || company.serie_nota || 'NV01',
          });
        }
        if (pendingBackupImport.alertasData) {
          await onUpdateAlertSettings({
            ...alertSettings,
            ...pendingBackupImport.alertasData,
          });
        }
        if (pendingBackupImport.metasData) {
          await onUpdateSalesGoals({
            ...salesGoals,
            ...pendingBackupImport.metasData,
          });
        }
      }

      onNotify({
        type: 'success',
        title: 'Copia de seguridad restaurada',
        message: `${restoredTotal} registros importados correctamente (${
          importBackupMode === 'replace' ? 'modo reemplazo total' : 'modo combinar/actualizar'
        }).`,
      });
      setPendingBackupImport(null);
    } catch (err) {
      onNotify({
        type: 'error',
        title: 'Error al importar respaldo',
        message:
          err instanceof Error
            ? err.message
            : 'No se pudo completar la restauración del archivo JSON.',
      });
    } finally {
      setImportingBackup(false);
      setImportProgressText('');
    }
  };

  if (!isAdmin) {
    return (
      <div className="view-enter max-w-xl mx-auto mt-10 bg-white rounded-3xl p-8 border border-neutral-200 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <h2 className="font-display text-lg font-bold text-[#1c1917]">
          Acceso Restringido
        </h2>
        <p className="text-xs text-neutral-600 leading-relaxed">
          La sección de Configuración del Sistema está habilitada únicamente para cuentas con rol <strong>Administrador</strong>.
        </p>
      </div>
    );
  }

  return (
    <div className="view-enter max-w-6xl mx-auto space-y-5">
      {/* Clean Horizontal Settings Navigation */}
      <div className="bg-white rounded-2xl p-1.5 border border-neutral-200/80 shadow-2xs flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'empresa' as const, label: 'Empresa y Marca', icon: Building2 },
            { id: 'precios' as const, label: 'Precios y Redondeo', icon: Sliders },
            { id: 'alertas' as const, label: 'Alertas', icon: Bell },
            { id: 'metas' as const, label: 'Metas de Venta', icon: Target },
            {
              id: 'usuarios' as const,
              label: `Usuarios (${usuarios.length})`,
              icon: Users,
            },
            ...(isAdmin
              ? [
                  {
                    id: 'bitacora' as const,
                    label: 'Bitácora de Sistema',
                    icon: ScrollText,
                  },
                  { id: 'respaldo' as const, label: 'Respaldo y Datos', icon: Database },
                ]
              : []),
            { id: 'apis' as const, label: 'APIs y Supabase', icon: Zap },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`h-10 px-4 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-[#2c2825] text-white shadow-2xs'
                  : 'text-neutral-600 hover:text-[#1c1917] hover:bg-[#f7f6f4]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB: BITÁCORA DE SISTEMA (ADMIN ONLY) */}
      {activeTab === 'bitacora' && isAdmin && (
        <SystemAuditLogView
          currentUser={currentUser}
          systemLogs={systemLogs}
          productos={productos}
          ventas={ventas}
          compras={compras}
          adelantos={adelantos}
          cotizaciones={cotizaciones}
          usuarios={usuarios}
          onNotify={onNotify}
        />
      )}

      {/* TAB 1: EMPRESA Y MARCA (BALANCED 7/5 GRID) */}
      {activeTab === 'empresa' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Datos de Empresa */}
          <section className="lg:col-span-7 bg-white rounded-[26px] p-6 border border-neutral-200/80 shadow-2xs space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-neutral-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#f7f6f4] border border-neutral-200/80 text-[#1c1917] flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-[#1c1917]">
                    Datos de Empresa y Series
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Identidad fiscal usada en comprobantes, tickets y cotizaciones
                  </p>
                </div>
              </div>
              {companyDirty && (
                <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-800 whitespace-nowrap shrink-0">
                  Sin guardar
                </span>
              )}
            </div>

            <form onSubmit={handleSaveCompany} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Nombre en el Menú / Marca del Sistema
                  </label>
                  <input
                    type="text"
                    value={companyDraft.nombre_comercial || ''}
                    onChange={(e) =>
                      setCompanyDraft((prev) => ({
                        ...prev,
                        nombre_comercial: e.target.value,
                      }))
                    }
                    placeholder="Ej. Mega ERP"
                    maxLength={40}
                    className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                  <p className="text-[11px] text-neutral-400 mt-1">
                    Se muestra en la cabecera del menú lateral, en la pantalla de inicio de sesión y en la pestaña del navegador. Si lo dejas vacío se usará "Mega ERP".
                  </p>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    RUC de la Empresa (11 dígitos)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={companyDraft.ruc}
                      onChange={(e) =>
                        setCompanyDraft((prev) => ({
                          ...prev,
                          ruc: e.target.value.replace(/\D/g, '').slice(0, 11),
                        }))
                      }
                      placeholder="Ej. 20608429151"
                      className="flex-1 h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    />
                    <button
                      type="button"
                      disabled={lookingUpCompanyRuc || companyDraft.ruc.length !== 11}
                      onClick={handleLookupCompanyRuc}
                      className="h-10 px-3.5 rounded-xl bg-[#f7f6f4] hover:bg-[#2c2825] hover:text-white border border-neutral-300 hover:border-[#2c2825] text-[#1c1917] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 shrink-0 whitespace-nowrap transition-colors"
                    >
                      {lookingUpCompanyRuc ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Search className="w-3.5 h-3.5" />
                      )}
                      Consultar SUNAT
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Razón Social / Nombre de Empresa *
                  </label>
                  <input
                    type="text"
                    required
                    value={companyDraft.nombre}
                    onChange={(e) =>
                      setCompanyDraft((prev) => ({ ...prev, nombre: e.target.value }))
                    }
                    placeholder="Ej. MEGA ERP TECH & HARDWARE S.A.C."
                    className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Teléfono / WhatsApp
                  </label>
                  <input
                    type="text"
                    value={companyDraft.telefono}
                    onChange={(e) =>
                      setCompanyDraft((prev) => ({ ...prev, telefono: e.target.value }))
                    }
                    placeholder="+51 999 999 999"
                    className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Correo Comercial (opcional)
                  </label>
                  <input
                    type="email"
                    value={companyDraft.correo || ''}
                    onChange={(e) =>
                      setCompanyDraft((prev) => ({ ...prev, correo: e.target.value }))
                    }
                    placeholder="ventas@tuempresa.com"
                    className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Dirección Fiscal
                  </label>
                  <input
                    type="text"
                    value={companyDraft.direccion}
                    onChange={(e) =>
                      setCompanyDraft((prev) => ({ ...prev, direccion: e.target.value }))
                    }
                    placeholder="Dirección completa de tu tienda u oficina"
                    className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                </div>

                <div className="sm:col-span-2 pt-3 border-t border-neutral-100">
                  <p className="text-[11px] font-bold text-[#1c1917] mb-2">
                    Series por Defecto en Nueva Venta
                  </p>
                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-semibold text-neutral-500 mb-1">
                        Serie Boleta
                      </label>
                      <input
                        type="text"
                        maxLength={8}
                        value={companyDraft.serie_boleta || ''}
                        onChange={(e) =>
                          setCompanyDraft((prev) => ({
                            ...prev,
                            serie_boleta: e.target.value.toUpperCase(),
                          }))
                        }
                        placeholder="B001"
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs font-bold uppercase text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-neutral-500 mb-1">
                        Serie Factura
                      </label>
                      <input
                        type="text"
                        maxLength={8}
                        value={companyDraft.serie_factura || ''}
                        onChange={(e) =>
                          setCompanyDraft((prev) => ({
                            ...prev,
                            serie_factura: e.target.value.toUpperCase(),
                          }))
                        }
                        placeholder="F001"
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs font-bold uppercase text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-neutral-500 mb-1">
                        Serie Nota Venta
                      </label>
                      <input
                        type="text"
                        maxLength={8}
                        value={companyDraft.serie_nota || ''}
                        onChange={(e) =>
                          setCompanyDraft((prev) => ({
                            ...prev,
                            serie_nota: e.target.value.toUpperCase(),
                          }))
                        }
                        placeholder="NV01"
                        className="w-full h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs font-bold uppercase text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="submit"
                  disabled={savingCompany}
                  className="h-10 px-5 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {savingCompany ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  Guardar Datos de Empresa
                </button>
                {companyDirty && (
                  <button
                    type="button"
                    onClick={() =>
                      setCompanyDraft({
                        ...company,
                        nombre_comercial: company.nombre_comercial || '',
                        correo: company.correo || '',
                        serie_boleta: company.serie_boleta || 'B001',
                        serie_factura: company.serie_factura || 'F001',
                        serie_nota: company.serie_nota || 'NV01',
                      })
                    }
                    className="h-10 px-4 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Descartar
                  </button>
                )}
              </div>
            </form>
          </section>

          {/* Logotipos Corporativos */}
          <section className="lg:col-span-5 bg-white rounded-[26px] p-6 border border-neutral-200/80 shadow-2xs space-y-4">
            <div className="flex items-center gap-2.5 pb-3 border-b border-neutral-100">
              <div className="w-9 h-9 rounded-xl bg-[#f7f6f4] border border-neutral-200/80 text-[#1c1917] flex items-center justify-center shrink-0">
                <ImageIcon className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-display text-sm font-bold text-[#1c1917]">
                  Logotipos Corporativos
                </h3>
                <p className="text-xs text-neutral-500">
                  Actualizan cabecera, tickets, PDFs y cotizaciones al instante
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {(
                [
                  {
                    key: 'horizontalLight' as const,
                    label: 'Logo Horizontal Claro',
                    desc: 'Header, Tickets y PDFs en fondo blanco',
                    tintedBg: false,
                  },
                  {
                    key: 'horizontalDark' as const,
                    label: 'Logo Horizontal Alterno',
                    desc: 'Sidebar y pantalla de inicio',
                    tintedBg: true,
                  },
                  {
                    key: 'isotipo' as const,
                    label: 'Isotipo Compacto',
                    desc: 'Menú lateral contraído',
                    tintedBg: true,
                  },
                ]
              ).map((slot) => {
                const currentSrc = logos[slot.key];
                return (
                  <div
                    key={slot.key}
                    className="rounded-2xl border border-neutral-200/90 p-3.5 flex items-center justify-between gap-3 bg-[#faf9f7]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-20 h-14 rounded-xl border flex items-center justify-center p-1.5 shrink-0 overflow-hidden ${
                          slot.tintedBg
                            ? 'bg-[#e7e5e0] border-neutral-300/90'
                            : 'bg-white border-neutral-200'
                        }`}
                      >
                        {currentSrc ? (
                          <img
                            src={currentSrc}
                            alt={slot.label}
                            className="max-h-full max-w-full object-contain"
                          />
                        ) : (
                          <span className="text-[10px] font-medium text-neutral-400">
                            Vacío
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#1c1917] truncate">{slot.label}</p>
                        <p className="text-[11px] text-neutral-500 truncate">{slot.desc}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <label className="h-8 px-3 rounded-xl bg-white hover:bg-[#2c2825] hover:text-white border border-neutral-200 hover:border-[#2c2825] text-[#1c1917] text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap">
                        <Upload className="w-3 h-3" />
                        <span>Subir</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => handleLogoUpload(slot.key, e)}
                          className="hidden"
                        />
                      </label>
                      {currentSrc && (
                        <button
                          type="button"
                          onClick={() => onUpdateLogos({ ...logos, [slot.key]: '' })}
                          title="Quitar logotipo"
                          className="w-8 h-8 rounded-xl bg-white hover:bg-red-50 border border-neutral-200 hover:border-red-200 text-neutral-500 hover:text-red-600 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: PRECIOS Y REDONDEO */}
      {activeTab === 'precios' && (
        <section className="max-w-4xl bg-white rounded-[26px] p-6 border border-neutral-200/80 shadow-2xs space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-neutral-100">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#f7f6f4] border border-neutral-200/80 text-[#1c1917] flex items-center justify-center shrink-0">
                <Sliders className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-display text-sm font-bold text-[#1c1917]">
                  Reglas de Redondeo de Precios
                </h3>
                <p className="text-xs text-neutral-500">
                  Aplicada globalmente en Nueva Venta, Kardex y Cotizaciones
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#f7f6f4] border border-neutral-200 px-3.5 py-2 text-right shrink-0">
              <p className="text-[10px] text-neutral-500">Vista previa en vivo</p>
              <p className="font-mono-num text-xs font-bold text-[#1c1917]">
                {formatPEN(sampleBasePrice)} →{' '}
                <span className="text-emerald-700">{formatPEN(sampleRounded)}</span>
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            {(
              [
                {
                  id: 'none' as const,
                  title: 'Sin redondeo',
                  formula: 'Exacto (2 decimales)',
                  preview: formatPEN(applyRoundingRule(sampleBasePrice, 'none')),
                },
                {
                  id: 'ceil' as const,
                  title: 'Entero superior',
                  formula: 'Redondea al sol siguiente',
                  preview: formatPEN(applyRoundingRule(sampleBasePrice, 'ceil')),
                },
                {
                  id: 'multiple5' as const,
                  title: 'Múltiplo de 5',
                  formula: 'Ajusta al múltiplo de S/ 5',
                  preview: formatPEN(applyRoundingRule(sampleBasePrice, 'multiple5')),
                },
              ]
            ).map((opt) => {
              const selected = roundingRule === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onUpdateRoundingRule(opt.id);
                    onNotify({ type: 'success', title: `Regla activa: ${opt.title}` });
                  }}
                  className={`text-left p-5 rounded-2xl border transition-all cursor-pointer ${
                    selected
                      ? 'border-[#2c2825] bg-[#faf9f7] ring-1 ring-[#2c2825]'
                      : 'border-neutral-200 bg-white hover:border-neutral-400 hover:bg-[#faf9f7]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-bold text-[#1c1917]">{opt.title}</p>
                    {selected && (
                      <span className="w-5 h-5 rounded-full bg-[#2c2825] text-white flex items-center justify-center shrink-0">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-neutral-500 mt-1">{opt.formula}</p>
                  <p className="font-mono-num text-xl font-extrabold text-[#1c1917] mt-4">
                    {opt.preview}
                  </p>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* TAB: ALERTAS DE STOCK BAJO */}
      {activeTab === 'alertas' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <section className="lg:col-span-7 bg-white rounded-[26px] p-6 border border-neutral-200/80 shadow-2xs space-y-5">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-neutral-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#f7f6f4] border border-neutral-200/80 text-[#1c1917] flex items-center justify-center shrink-0">
                  <Bell className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-[#1c1917]">
                    Alertas de Stock Bajo
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Define el umbral mínimo global para todos los productos y controla las notificaciones
                  </p>
                </div>
              </div>
              {alertsDirty && (
                <span className="text-[11px] font-semibold text-amber-700 whitespace-nowrap">
                  Cambios sin guardar
                </span>
              )}
            </div>

            <form onSubmit={handleSaveAlertSettings} className="space-y-5">
              {/* Toggle Notifications */}
              <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200 p-4 flex items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-bold text-[#1c1917]">
                    Notificaciones de stock bajo
                  </p>
                  <p className="text-[11px] text-neutral-500 mt-0.5">
                    {alertEnabledDraft
                      ? 'Muestra alertas en el menú lateral, Dashboard, Kardex y avisos al iniciar.'
                      : 'Las notificaciones y avisos de stock bajo están silenciados en todo el ERP.'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={alertEnabledDraft}
                  onClick={() => setAlertEnabledDraft((prev) => !prev)}
                  className={`w-12 h-7 rounded-full p-1 transition-colors cursor-pointer shrink-0 ${
                    alertEnabledDraft ? 'bg-[#2c2825]' : 'bg-neutral-300'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                      alertEnabledDraft ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Global Stock Minimum Threshold */}
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold text-neutral-700">
                  Umbral mínimo de stock global (unidades)
                </label>
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="number"
                    min="0"
                    max="9999"
                    step="1"
                    value={alertThresholdDraft}
                    onChange={(e) => setAlertThresholdDraft(e.target.value)}
                    className="w-36 h-11 px-4 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-base font-extrabold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[2, 3, 5, 10, 15, 20].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAlertThresholdDraft(String(preset))}
                        className={`h-9 px-3 rounded-xl border text-xs font-mono-num font-bold transition-colors cursor-pointer ${
                          parsedAlertThreshold === preset
                            ? 'bg-[#2c2825] border-[#2c2825] text-white'
                            : 'bg-white border-neutral-200 text-neutral-600 hover:border-neutral-400'
                        }`}
                      >
                        ≤ {preset}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-[11px] text-neutral-500">
                  Cualquier producto físico con stock igual o menor a{' '}
                  <strong className="font-mono-num text-[#1c1917]">{parsedAlertThreshold}</strong>{' '}
                  unidades será marcado como stock bajo (no aplica a servicios técnicos).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-neutral-100">
                <button
                  type="submit"
                  disabled={savingAlerts}
                  className="h-10 px-5 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {savingAlerts ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>Guardar Alertas</span>
                </button>
                {alertsDirty && (
                  <button
                    type="button"
                    onClick={() => {
                      setAlertThresholdDraft(String(alertSettings.lowStockThreshold));
                      setAlertEnabledDraft(alertSettings.lowStockNotificationsEnabled);
                    }}
                    className="h-10 px-4 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Descartar
                  </button>
                )}
              </div>
            </form>
          </section>

          {/* Right: Live Preview of Affected Products */}
          <section className="lg:col-span-5 bg-white rounded-[26px] p-6 border border-neutral-200/80 shadow-2xs space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-neutral-100">
              <div>
                <h4 className="font-display text-sm font-bold text-[#1c1917]">
                  Productos en Alerta (≤ {parsedAlertThreshold} u.)
                </h4>
                <p className="text-xs text-neutral-500">
                  Vista previa en tiempo real según tu inventario actual
                </p>
              </div>
              <span className="font-mono-num text-lg font-extrabold text-[#1c1917]">
                {lowStockPreviewProducts.length}
              </span>
            </div>

            {lowStockPreviewProducts.length === 0 ? (
              <div className="py-10 text-center text-xs text-neutral-500 bg-[#faf9f7] rounded-2xl border border-dashed border-neutral-200">
                Ningún producto físico está por debajo de {parsedAlertThreshold} unidades.
              </div>
            ) : (
              <div className="divide-y divide-neutral-100">
                {lowStockPreviewProducts.slice(0, 6).map((p) => (
                  <div key={p.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#1c1917] truncate">{p.producto}</p>
                      <p className="font-mono-num text-[11px] text-neutral-400">{p.cod_prod}</p>
                    </div>
                    <span
                      className={`font-mono-num font-bold shrink-0 ${
                        Number(p.stock_actual) === 0 ? 'text-red-600' : 'text-amber-700'
                      }`}
                    >
                      {p.stock_actual} u.
                    </span>
                  </div>
                ))}
                {lowStockPreviewProducts.length > 6 && (
                  <p className="pt-2.5 text-[11px] text-neutral-500">
                    Y {lowStockPreviewProducts.length - 6} producto(s) más en Kardex.
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB: METAS DE VENTA MENSUALES */}
      {activeTab === 'metas' && (
        <form onSubmit={handleSaveSalesGoals} className="space-y-5">
          {/* Top Summary & Default Monthly Goal */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <section className="lg:col-span-7 bg-white rounded-[26px] p-6 border border-neutral-200/80 shadow-2xs space-y-4">
              <div className="flex items-center gap-2.5 pb-3 border-b border-neutral-100">
                <div className="w-9 h-9 rounded-xl bg-[#f7f6f4] border border-neutral-200/80 text-[#1c1917] flex items-center justify-center shrink-0">
                  <Target className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-[#1c1917]">
                    Meta de Ventas Mensual
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Define un objetivo general o personaliza la meta en soles (S/) para cada mes
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                    Meta mensual base (S/)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={defaultGoalDraft}
                    onChange={(e) => setDefaultGoalDraft(e.target.value)}
                    placeholder="Ej. 25000"
                    className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                  <p className="text-[11px] text-neutral-400 mt-1">
                    Se aplica a los meses sin meta específica.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                    Año calendario
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      value={goalYear}
                      onChange={(e) => setGoalYear(Number(e.target.value))}
                      className="flex-1 h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
                    >
                      {[currentYear - 1, currentYear, currentYear + 1].map((yr) => (
                        <option key={yr} value={yr}>
                          {yr}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!defaultGoalDraft || Number(defaultGoalDraft) <= 0}
                      onClick={() => {
                        const val = String(Math.max(0, Number(defaultGoalDraft) || 0));
                        setMonthlyGoalsDraft((prev) => {
                          const next = { ...prev };
                          for (let m = 1; m <= 12; m++) {
                            const key = `${goalYear}-${String(m).padStart(2, '0')}`;
                            next[key] = val;
                          }
                          return next;
                        });
                      }}
                      className="h-10 px-3 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-200 text-[11px] font-semibold text-[#1c1917] cursor-pointer disabled:opacity-45 whitespace-nowrap transition-colors"
                    >
                      Aplicar a {goalYear}
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Current Month Live Progress */}
            <section className="lg:col-span-5 bg-white rounded-[26px] p-6 border border-neutral-200/80 shadow-2xs flex flex-col justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-neutral-500">
                  Avance del Mes Actual ({MONTH_NAMES_ES[new Date().getMonth()]} {currentYear})
                </p>
                <p className="font-display text-2xl font-extrabold font-mono-num text-[#1c1917] mt-1.5">
                  {formatPEN(currentMonthSalesTotal)}
                </p>
                <p className="text-xs text-neutral-500 mt-1 font-mono-num">
                  {activeCurrentMonthGoal > 0
                    ? `Meta activa: ${formatPEN(activeCurrentMonthGoal)} (${currentMonthGoalPct}%)`
                    : 'Aún no hay meta definida para este mes'}
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="h-2 w-full rounded-full bg-neutral-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      currentMonthGoalPct >= 100 ? 'bg-emerald-600' : 'bg-[#2c2825]'
                    }`}
                    style={{ width: `${activeCurrentMonthGoal > 0 ? currentMonthGoalPct : 0}%` }}
                  />
                </div>
                <p className="text-[11px] text-neutral-400">
                  El progreso y la línea de referencia se muestran automáticamente en el Dashboard.
                </p>
              </div>
            </section>
          </div>

          {/* 12-Month Breakdown Grid */}
          <section className="bg-white rounded-[26px] p-6 border border-neutral-200/80 shadow-2xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-neutral-100">
              <div>
                <h4 className="font-display text-sm font-bold text-[#1c1917]">
                  Metas por Mes — {goalYear}
                </h4>
                <p className="text-xs text-neutral-500">
                  Ingresa un monto específico en S/ para cada mes o déjalo vacío para usar la meta mensual base
                </p>
              </div>
              <button
                type="submit"
                disabled={savingGoals}
                className="h-10 px-5 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {savingGoals ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>Guardar Metas</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {MONTH_NAMES_ES.map((monthName, idx) => {
                const key = `${goalYear}-${String(idx + 1).padStart(2, '0')}`;
                const isCurrent = key === currentMonthKey;
                const sold = salesTotalsByMonthKey[key] || 0;
                const val = monthlyGoalsDraft[key] ?? '';
                const effectiveGoal = Number(val) > 0 ? Number(val) : Number(defaultGoalDraft) || 0;
                const pct =
                  effectiveGoal > 0 ? Math.min(100, Math.round((sold / effectiveGoal) * 100)) : 0;

                return (
                  <div
                    key={key}
                    className={`rounded-2xl p-3.5 border space-y-2 ${
                      isCurrent
                        ? 'border-[#2c2825] bg-[#faf9f7]'
                        : 'border-neutral-200/90 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#1c1917]">
                        {monthName}
                      </span>
                      {isCurrent && (
                        <span className="text-[10px] font-semibold text-[#1c1917]">Actual</span>
                      )}
                    </div>

                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-mono-num font-semibold text-neutral-400">
                        S/
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="100"
                        value={val}
                        onChange={(e) =>
                          setMonthlyGoalsDraft((prev) => ({
                            ...prev,
                            [key]: e.target.value,
                          }))
                        }
                        placeholder={
                          Number(defaultGoalDraft) > 0 ? String(defaultGoalDraft) : '0.00'
                        }
                        className="w-full h-9 pl-8 pr-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-mono-num text-neutral-500">
                      <span>Vendido: {formatPEN(sold)}</span>
                      {effectiveGoal > 0 && (
                        <span
                          className={`font-bold ${
                            pct >= 100 ? 'text-emerald-700' : 'text-neutral-700'
                          }`}
                        >
                          {pct}%
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </form>
      )}

      {/* TAB 3: USUARIOS Y ACCESOS */}
      {activeTab === 'usuarios' && (
        <section className="bg-white rounded-[26px] p-6 border border-neutral-200/80 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-neutral-100">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#f7f6f4] border border-neutral-200/80 text-[#1c1917] flex items-center justify-center shrink-0">
                <Users className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-display text-sm font-bold text-[#1c1917]">
                  Cuentas de Acceso al Sistema ({usuarios.length})
                </h3>
                <p className="text-xs text-neutral-500">
                  Administra correos, roles, contraseñas y estado de cada usuario
                </p>
              </div>
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={openAddUserModal}
                className="h-10 px-4 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-xs"
              >
                <UserPlus className="w-4 h-4" />
                <span>Agregar Usuario</span>
              </button>
            )}
          </div>

          {lastCreatedUserConfirmation && (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex items-start justify-between gap-3 text-xs text-emerald-900">
              <div className="flex items-start gap-2.5 min-w-0">
                <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">{lastCreatedUserConfirmation}</p>
              </div>
              <button
                type="button"
                onClick={() => setLastCreatedUserConfirmation(null)}
                className="text-emerald-700 hover:text-emerald-950 cursor-pointer shrink-0"
                aria-label="Cerrar aviso"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="rounded-2xl bg-[#faf9f7] border border-neutral-200/80 px-4 py-3 flex items-start gap-2.5 text-xs text-neutral-600">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong className="text-[#1c1917]">Política de trazabilidad:</strong> Las cuentas de usuario nunca se eliminan físicamente para conservar la autoría histórica en la Bitácora de Eventos, Kardex y Ventas. Para revocar un acceso, usa <strong className="text-[#1c1917]">Suspender</strong> (cierra su sesión al instante y bloquea futuros ingresos).
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-100 text-[11px] font-semibold text-neutral-400">
                  <th className="pb-3 pr-3">Usuario / Correo</th>
                  <th className="pb-3 pr-3">Rol</th>
                  <th className="pb-3 pr-3">Estado</th>
                  <th className="pb-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {usuarios.map((u) => {
                  const isSelf = u.uid === currentUser.uid;
                  const canEdit = isAdmin || isSelf;
                  const isSuspended = u.activo === false;
                  return (
                    <tr
                      key={u.uid}
                      className={isSuspended ? 'bg-red-50/25 hover:bg-red-50/40' : 'hover:bg-[#faf9f7]'}
                    >
                      <td className="py-3.5 pr-3">
                        <p className={`font-bold ${isSuspended ? 'text-neutral-500 line-through' : 'text-[#1c1917]'}`}>
                          {u.nombre}{' '}
                          {isSelf && (
                            <span className="text-[10px] font-semibold text-[#1c1917] bg-[#f7f6f4] border border-neutral-200 px-2 py-0.5 rounded-full ml-1 no-underline inline-block">
                              Tú
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-neutral-500">{u.email}</p>
                        {isSuspended && (u.suspendido_por || u.motivo_suspension) && (
                          <p className="text-[10px] text-red-700 mt-0.5">
                            Suspendido{u.suspendido_por ? ` por ${u.suspendido_por}` : ''}
                            {u.motivo_suspension ? ` · ${u.motivo_suspension}` : ''}
                          </p>
                        )}
                      </td>

                      <td className="py-3.5 pr-3">
                        <select
                          value={u.rol}
                          disabled={!isAdmin || savingUserId === u.uid}
                          onChange={(e) => handleRoleChange(u, e.target.value as UserRole)}
                          className="h-9 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          <option value="admin">Administrador (admin)</option>
                          <option value="soporte">Soporte Técnico (soporte)</option>
                          <option value="vendedor">Vendedor (vendedor)</option>
                        </select>
                      </td>

                      <td className="py-3.5 pr-3">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={!isSuspended}
                            disabled={!isAdmin || savingUserId === u.uid || (isSelf && !isSuspended)}
                            onClick={() => handleToggleUserActive(u)}
                            className={`inline-flex items-center w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                              !isSuspended ? 'bg-emerald-600' : 'bg-red-300'
                            }`}
                            title={!isSuspended ? 'Cuenta activa (clic para suspender)' : 'Cuenta suspendida (clic para reactivar)'}
                          >
                            <span
                              className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                                !isSuspended ? 'translate-x-5' : 'translate-x-0'
                              }`}
                            />
                          </button>
                          <span
                            className={`text-[11px] font-semibold ${
                              !isSuspended ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {!isSuspended ? 'Activo' : 'Suspendido'}
                          </span>
                        </div>
                      </td>

                      <td className="py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canEdit && (
                            <button
                              type="button"
                              disabled={savingUserId === u.uid}
                              onClick={() => openEditUserModal(u)}
                              title="Modificar nombre, correo, rol o contraseña"
                              className="h-8 px-3 rounded-xl bg-[#f7f6f4] hover:bg-[#2c2825] text-[#1c1917] hover:text-white border border-neutral-300 hover:border-[#2c2825] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 transition-colors"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Modificar</span>
                            </button>
                          )}
                          {(isAdmin || isSelf) && (
                            <button
                              type="button"
                              disabled={savingUserId === u.uid}
                              onClick={() => handleSendResetEmail(u)}
                              title="Enviar enlace seguro por correo para restablecer la contraseña"
                              className="h-8 px-3 rounded-xl bg-white hover:bg-neutral-100 border border-neutral-200 text-neutral-700 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 transition-colors"
                            >
                              <Mail className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Recuperar clave</span>
                            </button>
                          )}
                          {isAdmin && !isSelf && (
                            !isSuspended ? (
                              <button
                                type="button"
                                disabled={savingUserId === u.uid}
                                onClick={() => openSuspendUserModal(u)}
                                title="Suspender cuenta y revocar acceso conservando su historial de auditoría"
                                className="h-8 px-3 rounded-xl bg-amber-50 hover:bg-amber-600 border border-amber-200 hover:border-amber-600 text-amber-800 hover:text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 transition-colors"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>Suspender</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={savingUserId === u.uid}
                                onClick={() => handleToggleUserActive(u)}
                                title="Reactivar esta cuenta para permitir nuevamente el acceso"
                                className="h-8 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-600 border border-emerald-200 hover:border-emerald-600 text-emerald-700 hover:text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 transition-colors"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Reactivar</span>
                              </button>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 4: RESPALDO Y MANTENIMIENTO (BALANCED 2-COL GRID, ADMIN ONLY) */}
      {activeTab === 'respaldo' && isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
          <section className="bg-white rounded-[26px] p-6 border border-neutral-200/80 shadow-2xs flex flex-col justify-between gap-5">
            <div className="space-y-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#f7f6f4] border border-neutral-200 text-[#1c1917] flex items-center justify-center shrink-0">
                  <Database className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-[#1c1917]">
                    Copia de Seguridad Completa (JSON)
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Exporta o restaura todos los datos del sistema en un único respaldo
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-xs">
                {[
                  { label: 'Productos', value: operationalCounts.productos },
                  { label: 'Ventas', value: operationalCounts.ventas },
                  { label: 'Ingresos', value: operationalCounts.compras },
                  { label: 'Adelantos', value: operationalCounts.adelantos },
                  { label: 'Cotizaciones', value: operationalCounts.cotizaciones },
                  { label: 'Garantías', value: operationalCounts.garantias },
                  { label: 'Bitácora', value: operationalCounts.bitacora_sistema },
                  { label: 'Usuarios', value: operationalCounts.usuarios },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-xl bg-[#f7f6f4] border border-neutral-200/70 px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <span className="text-neutral-500 truncate">{stat.label}</span>
                    <strong className="font-mono-num text-[#1c1917] tabular-nums">
                      {stat.value}
                    </strong>
                  </div>
                ))}
              </div>
              {lastBackupAt && (
                <p className="text-[11px] text-neutral-400">Último respaldo: {lastBackupAt}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-neutral-100">
              <input
                ref={backupFileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleSelectBackupFile}
                className="hidden"
              />
              <button
                type="button"
                disabled={exportingBackup || importingBackup}
                onClick={handleDownloadJsonBackup}
                className="flex-1 h-10 px-4 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-55 whitespace-nowrap"
              >
                {exportingBackup ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>{exportingBackup ? 'Exportando todo...' : 'Exportar Todo (JSON)'}</span>
              </button>
              <button
                type="button"
                disabled={exportingBackup || importingBackup}
                onClick={() => backupFileInputRef.current?.click()}
                className="flex-1 h-10 px-4 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-[#1c1917] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-55 whitespace-nowrap"
              >
                <Upload className="w-4 h-4 text-neutral-700" />
                <span>Importar JSON</span>
              </button>
            </div>
          </section>

          {onOpenSystemReset && (
            <section className="bg-white rounded-[26px] p-6 border border-red-200/80 shadow-2xs flex flex-col justify-between gap-5">
              <div className="space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                    <Trash2 className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-display text-sm font-bold text-[#1c1917]">
                      Mantenimiento y Limpieza Total
                    </h3>
                    <p className="text-xs text-neutral-500">
                      Limpia productos, ingresos, ventas, adelantos, cotizaciones, garantías y bitácora
                    </p>
                  </div>
                </div>
                <p className="text-xs text-neutral-600 leading-relaxed bg-[#faf9f7] border border-neutral-200/80 rounded-xl p-3.5">
                  Elimina todos los registros operativos de los módulos en Supabase PostgreSQL para dejar
                  el sistema completamente limpio desde cero, manteniendo protegidos tus usuarios
                  autorizados, datos de empresa y configuración de APIs. Exporta primero un respaldo
                  JSON si deseas conservar una copia.
                </p>
              </div>

              <div className="pt-3 border-t border-neutral-100">
                <button
                  type="button"
                  onClick={onOpenSystemReset}
                  className="w-full h-10 px-5 rounded-xl bg-red-50 hover:bg-red-600 border border-red-200 hover:border-red-600 text-red-700 hover:text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Limpiar Todos los Datos Operativos</span>
                </button>
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 5: APIS Y SUPABASE (BALANCED 2-COL GRID) */}
      {activeTab === 'apis' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {/* Tipo de Cambio y APIs */}
          <form
            onSubmit={handleSaveApiSettings}
            className="bg-white rounded-[26px] p-6 border border-neutral-200/80 shadow-2xs space-y-5"
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-neutral-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#f7f6f4] border border-neutral-200/80 text-[#1c1917] flex items-center justify-center shrink-0">
                  <Zap className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-[#1c1917]">
                    Tipo de Cambio SUNAT y DNI / RUC
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Configura tus tokens de API y guárdalos en Supabase para todo el ERP.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <span
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border ${
                    apiSettings.dniRucToken
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-neutral-50 text-neutral-500 border-neutral-200'
                  }`}
                >
                  DNI/RUC: {apiSettings.dniRucToken ? 'Configurada' : 'Pública'}
                </span>
                <span
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border ${
                    apiSettings.tcToken
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-neutral-50 text-neutral-500 border-neutral-200'
                  }`}
                >
                  TC: {apiSettings.tcToken ? 'Configurada' : 'SUNAT Oficial'}
                </span>
              </div>
            </div>

            <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200 p-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-bold text-[#1c1917]">
                  {apiDraft.autoFetchTc
                    ? 'Actualización Automática vía API SUNAT'
                    : 'Usar Tipo de Cambio Manual Fijo'}
                </p>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  {apiDraft.autoFetchTc
                    ? 'Consulta el tipo de cambio SUNAT real al iniciar y al refrescar.'
                    : 'Mantiene siempre el valor manual de respaldo en todo el ERP.'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={apiDraft.autoFetchTc}
                onClick={() => {
                  setApiSaveFeedback(null);
                  setApiDraft((prev) => ({ ...prev, autoFetchTc: !prev.autoFetchTc }));
                }}
                className={`w-12 h-7 rounded-full p-1 transition-colors cursor-pointer shrink-0 ${
                  apiDraft.autoFetchTc ? 'bg-[#2c2825]' : 'bg-neutral-300'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                    apiDraft.autoFetchTc ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1.5">
                Tipo de Cambio Manual de Respaldo (S/ por 1 USD)
              </label>
              <input
                type="number"
                step="0.001"
                min="0.1"
                value={apiDraft.manualTc}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  setApiSaveFeedback(null);
                  setApiDraft((prev) => ({
                    ...prev,
                    manualTc: Number.isFinite(v) && v > 0 ? v : 3.75,
                  }));
                }}
                className="w-full h-10 px-4 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-sm font-bold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
              />
            </div>

            {/* BLOQUE API TIPO DE CAMBIO */}
            <div className="space-y-2.5 pt-2 border-t border-neutral-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-neutral-700">
                  API Tipo de Cambio (Token)
                </label>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Proveedor API Tipo de Cambio"
                    value={apiDraft.tcProvider || 'auto'}
                    onChange={(e) => {
                      setApiSaveFeedback(null);
                      setApiDraft((prev) => ({
                        ...prev,
                        tcProvider: e.target.value as ApiProviderId,
                      }));
                    }}
                    className="h-7 px-2.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] text-[11px] font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  >
                    <option value="auto">Proveedor: Automático</option>
                    <option value="apisperu">APISPERU</option>
                    <option value="apiperu_dev">apiperu.dev</option>
                    <option value="apis_net_pe">apis.net.pe v2</option>
                    <option value="apidev_pe">apidev.pe</option>
                    <option value="decolecta">Decolecta</option>
                    <option value="json_pe">json.pe</option>
                    <option value="migo_pe">Migo.pe</option>
                  </select>
                  {apiDraft.tcToken && (
                    <button
                      type="button"
                      onClick={() => {
                        setApiSaveFeedback(null);
                        setApiDraft((prev) => ({ ...prev, tcToken: '' }));
                      }}
                      className="text-[11px] font-semibold text-neutral-400 hover:text-red-600 cursor-pointer"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
              </div>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type={showTcToken ? 'text' : 'password'}
                    data-case-mode="preserve"
                    autoComplete="off"
                    spellCheck={false}
                    value={apiDraft.tcToken}
                    onChange={(e) => {
                      setApiSaveFeedback(null);
                      setApiDraft((prev) => ({ ...prev, tcToken: e.target.value }));
                    }}
                    placeholder="Pega tu token API de Tipo de Cambio (o déjalo vacío para SUNAT Oficial)"
                    className="w-full h-10 pl-3.5 pr-10 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs focus:outline-none focus:border-[#2c2825]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowTcToken((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-[#1c1917] cursor-pointer"
                  >
                    {showTcToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={testingTc}
                  onClick={handleTestTcConnection}
                  className="h-10 px-4 rounded-xl bg-[#f7f6f4] hover:bg-[#2c2825] hover:text-white border border-neutral-300 hover:border-[#2c2825] text-[#1c1917] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60 whitespace-nowrap transition-colors"
                >
                  {testingTc && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Probar TC
                </button>
              </div>
              {tcTestResult && (
                <p
                  className={`text-[11px] font-medium ${
                    tcTestResult.startsWith('Error') ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {tcTestResult}
                </p>
              )}
            </div>

            {/* BLOQUE API CONSULTA DNI / RUC */}
            <div className="space-y-2.5 pt-2 border-t border-neutral-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-neutral-700">
                  API Consulta DNI / RUC (Token)
                </label>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Proveedor API Consulta DNI y RUC"
                    value={apiDraft.dniRucProvider || 'auto'}
                    onChange={(e) => {
                      setApiSaveFeedback(null);
                      setApiDraft((prev) => ({
                        ...prev,
                        dniRucProvider: e.target.value as ApiProviderId,
                      }));
                    }}
                    className="h-7 px-2.5 rounded-lg border border-neutral-200 bg-[#f7f6f4] text-[11px] font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  >
                    <option value="auto">Proveedor: Automático</option>
                    <option value="apisperu">APISPERU</option>
                    <option value="apiperu_dev">apiperu.dev</option>
                    <option value="apis_net_pe">apis.net.pe v2</option>
                    <option value="decolecta">Decolecta</option>
                  </select>
                  {apiDraft.dniRucToken && (
                    <button
                      type="button"
                      onClick={() => {
                        setApiSaveFeedback(null);
                        setApiDraft((prev) => ({ ...prev, dniRucToken: '' }));
                      }}
                      className="text-[11px] font-semibold text-neutral-400 hover:text-red-600 cursor-pointer"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
              </div>
              <div className="relative">
                <input
                  type={showDniToken ? 'text' : 'password'}
                  data-case-mode="preserve"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiDraft.dniRucToken}
                  onChange={(e) => {
                    setApiSaveFeedback(null);
                    setApiDraft((prev) => ({ ...prev, dniRucToken: e.target.value }));
                  }}
                  placeholder="Pega tu token API de Consulta DNI / RUC (ej. JWT de APISPERU)"
                  className="w-full h-10 pl-3.5 pr-10 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs focus:outline-none focus:border-[#2c2825]"
                />
                <button
                  type="button"
                  onClick={() => setShowDniToken((s) => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-[#1c1917] cursor-pointer"
                >
                  {showDniToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={testDocInput}
                  onChange={(e) => setTestDocInput(e.target.value.replace(/\D/g, '').slice(0, 11))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleTestDniConnection();
                    }
                  }}
                  placeholder="DNI (8) o RUC (11) de prueba"
                  className="flex-1 min-w-0 h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white font-mono-num text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                />
                <button
                  type="button"
                  disabled={testingDni}
                  onClick={handleTestDniConnection}
                  className="h-10 px-4 rounded-xl bg-[#f7f6f4] hover:bg-[#2c2825] hover:text-white border border-neutral-300 hover:border-[#2c2825] text-[#1c1917] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60 whitespace-nowrap transition-colors"
                >
                  {testingDni && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Probar
                </button>
              </div>
              {dniTestResult && (
                <p
                  className={`text-[11px] font-medium ${
                    dniTestResult.startsWith('Error') ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {dniTestResult}
                </p>
              )}
            </div>

            {/* BARRA DE GUARDADO EN SUPABASE */}
            <div className="pt-3 border-t border-neutral-100 space-y-2.5">
              {apiSaveFeedback && (
                <div
                  className={`rounded-xl px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 border ${
                    apiSaveFeedback.type === 'success'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-red-50 text-red-700 border-red-200'
                  }`}
                >
                  {apiSaveFeedback.type === 'success' ? (
                    <Check className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{apiSaveFeedback.message}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-neutral-500">
                  {hasUnsavedApiChanges
                    ? 'Tienes cambios pendientes por guardar en Supabase.'
                    : 'Sincronizado con la tabla configuracion en Supabase.'}
                </span>
                <div className="flex items-center gap-2">
                  {hasUnsavedApiChanges && (
                    <button
                      type="button"
                      disabled={savingApis}
                      onClick={() => {
                        setApiSaveFeedback(null);
                        setApiDraft({
                          ...apiSettings,
                          tcProvider: apiSettings.tcProvider || 'auto',
                          dniRucProvider: apiSettings.dniRucProvider || 'auto',
                        });
                      }}
                      className="h-10 px-3.5 rounded-xl border border-neutral-200 bg-white hover:bg-neutral-50 text-neutral-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Descartar
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={savingApis}
                    className="h-10 px-5 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
                  >
                    {savingApis ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    Guardar APIs
                  </button>
                </div>
              </div>
            </div>
          </form>

          {/* Conexión Supabase PostgreSQL & Realtime */}
          <section className="bg-white rounded-[26px] p-6 border border-neutral-200/80 shadow-2xs space-y-4">
            <div className="flex items-center justify-between gap-2.5 pb-3 border-b border-neutral-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#f7f6f4] border border-neutral-200/80 text-[#1c1917] flex items-center justify-center shrink-0">
                  <Database className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-[#1c1917]">
                    Supabase PostgreSQL & Realtime
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Persistencia relacional y sincronización automática por WebSockets
                  </p>
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                  realtimeConnected
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                {realtimeConnected ? (
                  <Wifi className="w-3.5 h-3.5" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5" />
                )}
                {realtimeConnected ? 'Realtime Activo' : 'Reconectando'}
              </span>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="rounded-xl bg-[#f7f6f4] border border-neutral-200/80 px-3.5 py-2.5">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                  Endpoint del Proyecto
                </span>
                <span className="font-mono-num text-[11px] font-bold text-[#1c1917] break-all">
                  {SUPABASE_URL}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-[#f7f6f4] border border-neutral-200/80 px-3.5 py-2.5">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                    Esquema SQL
                  </span>
                  <span
                    className={`font-bold text-xs ${
                      schemaReady ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {schemaReady ? 'Tablas operativas listas' : 'Pendiente ejecutar SQL'}
                  </span>
                </div>
                <div className="rounded-xl bg-[#f7f6f4] border border-neutral-200/80 px-3.5 py-2.5">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                    Movimientos Kardex
                  </span>
                  <span className="font-mono-num tabular-nums font-bold text-xs text-[#1c1917]">
                    {operationalCounts.movimientos_kardex ?? 0} registros
                  </span>
                </div>
              </div>

              <div className="rounded-xl bg-[#faf9f7] border border-neutral-200/80 p-3.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#1c1917]">
                  <Terminal className="w-3.5 h-3.5 text-neutral-600" />
                  <span>Verificación en Consola</span>
                </div>
                <p className="text-[11px] text-neutral-600 leading-relaxed">
                  Puedes validar el flujo completo (inserción en <code className="font-mono-num">movimientos_kardex</code>, captura Realtime, render en vivo y eliminación con recálculo) ejecutando{' '}
                  <code className="font-mono-num font-bold text-[#1c1917]">window.testSupabaseRealtime()</code>{' '}
                  en la consola o con el botón inferior.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2">
              <button
                type="button"
                onClick={handleCopySupabaseSql}
                className="h-10 px-4 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-[#1c1917] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar schema.sql</span>
              </button>
              {onRetrySupabaseSync && (
                <button
                  type="button"
                  disabled={retryingSupabase}
                  onClick={handleVerifySupabaseSync}
                  className="h-10 px-4 rounded-xl bg-[#f7f6f4] hover:bg-neutral-200/80 border border-neutral-300 text-[#1c1917] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${retryingSupabase ? 'animate-spin' : ''}`} />
                  <span>Verificar Conexión</span>
                </button>
              )}
              <button
                type="button"
                disabled={runningRealtimeTest}
                onClick={handleRunRealtimeDiagnostic}
                className="h-10 px-4 rounded-xl bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {runningRealtimeTest ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Terminal className="w-3.5 h-3.5" />
                )}
                <span>Probar Realtime</span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Modal: Agregar Nuevo Usuario (Correo + Contraseña + Rol) */}
      {addUserModalOpen &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget && !creatingUser) closeAddUserModal();
            }}
            className="fixed inset-0 z-[105] flex items-center justify-center p-4 sm:p-6 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-lg mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-200 bg-[#faf9f7] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-white border border-neutral-200 text-[#1c1917] flex items-center justify-center shrink-0">
                    <UserPlus className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-bold text-[#1c1917] truncate">
                      Agregar Usuario al Sistema
                    </h3>
                    <p className="text-xs text-neutral-500">
                      Crea un correo y contraseña para ingresar sin cerrar tu sesión actual
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={creatingUser}
                  onClick={closeAddUserModal}
                  className="w-8 h-8 rounded-full hover:bg-neutral-200/70 text-neutral-500 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleCreateUser} className="p-6 space-y-4">
                {createUserError && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2.5"
                  >
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <p className="font-bold">Error al crear o validar usuario en base de datos</p>
                      <p className="mt-0.5 text-red-700 leading-snug">{createUserError}</p>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 mb-1">
                      Nombre del Usuario *
                    </label>
                    <input
                      type="text"
                      required
                      value={newUserNombre}
                      onChange={(e) => {
                        setNewUserNombre(e.target.value);
                        if (createUserError) setCreateUserError(null);
                      }}
                      placeholder="Ej. Carlos Ventas"
                      autoFocus
                      className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 mb-1">
                      Rol de Acceso *
                    </label>
                    <select
                      value={newUserRol}
                      onChange={(e) => setNewUserRol(e.target.value as UserRole)}
                      className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer"
                    >
                      <option value="vendedor">Vendedor (vendedor)</option>
                      <option value="soporte">Soporte Técnico (soporte)</option>
                      <option value="admin">Administrador (admin)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-600 mb-1">
                    Correo Electrónico de Ingreso *
                  </label>
                  <input
                    type="email"
                    data-case-mode="lowercase"
                    required
                    autoComplete="off"
                    value={newUserEmail}
                    onChange={(e) => {
                      setNewUserEmail(normalizeAuthEmail(e.target.value));
                      if (createUserError) setCreateUserError(null);
                    }}
                    placeholder="vendedor@tuempresa.com"
                    className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 mb-1">
                      Contraseña (mín. 6 caracteres) *
                    </label>
                    <div className="relative">
                      <input
                        type={showNewUserPass ? 'text' : 'password'}
                        data-case-mode="preserve"
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={newUserPassword}
                        onChange={(e) => {
                          setNewUserPassword(e.target.value);
                          if (createUserError) setCreateUserError(null);
                        }}
                        placeholder="Mínimo 6 caracteres"
                        className="w-full h-10 pl-3.5 pr-10 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewUserPass((s) => !s)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                      >
                        {showNewUserPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 mb-1">
                      Confirmar Contraseña *
                    </label>
                    <input
                      type={showNewUserPass ? 'text' : 'password'}
                      data-case-mode="preserve"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={newUserConfirmPassword}
                      onChange={(e) => {
                        setNewUserConfirmPassword(e.target.value);
                        if (createUserError) setCreateUserError(null);
                      }}
                      placeholder="Repite la contraseña"
                      className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    />
                  </div>
                </div>

                <p className="text-[11px] text-neutral-500 bg-[#f7f6f4] border border-neutral-200/80 rounded-xl px-3.5 py-2.5">
                  La contraseña se cifra antes de guardarse, nunca se almacena en texto plano y se valida directamente en la base de datos antes de confirmar el alta.
                </p>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100">
                  <button
                    type="button"
                    disabled={creatingUser}
                    onClick={closeAddUserModal}
                    className="h-10 px-4 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={creatingUser}
                    className="h-10 px-5 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    {creatingUser ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <UserPlus className="w-4 h-4" />
                    )}
                    <span>{createUserError ? 'Reintentar Creación' : 'Crear Cuenta'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Modal: Modificar Usuario, Correo y Contraseña */}
      {editingUser &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget && !savingEditUser) closeEditUserModal();
            }}
            className="fixed inset-0 z-[105] flex items-center justify-center p-4 sm:p-6 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-lg mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-200 bg-[#faf9f7] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-white border border-neutral-200 text-[#1c1917] flex items-center justify-center shrink-0">
                    <Edit3 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-bold text-[#1c1917] truncate">
                      Modificar Usuario y Credenciales
                    </h3>
                    <p className="text-xs text-neutral-500 truncate">
                      {editingUser.email}
                      {editingUser.uid === currentUser.uid ? ' · Tu cuenta actual' : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={savingEditUser}
                  onClick={closeEditUserModal}
                  className="w-8 h-8 rounded-full hover:bg-neutral-200/70 text-neutral-500 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveUserChanges} className="p-6 space-y-4">
                {/* Perfil y Rol */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 mb-1">
                      Nombre del Usuario *
                    </label>
                    <input
                      type="text"
                      required
                      value={editNombre}
                      onChange={(e) => setEditNombre(e.target.value)}
                      className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 mb-1">
                      Rol de Acceso
                    </label>
                    <select
                      value={editRol}
                      disabled={!isAdmin}
                      onChange={(e) => setEditRol(e.target.value as UserRole)}
                      className="w-full h-10 px-3 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      <option value="vendedor">Vendedor (vendedor)</option>
                      <option value="soporte">Soporte Técnico (soporte)</option>
                      <option value="admin">Administrador (admin)</option>
                    </select>
                  </div>
                </div>

                {/* Credenciales de Acceso */}
                <div className="pt-3 border-t border-neutral-100 space-y-3">
                  <div className="flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-neutral-600" />
                    <p className="text-xs font-bold text-[#1c1917]">
                      Correo y Contraseña de Ingreso
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 mb-1">
                      Correo Electrónico *
                    </label>
                    <input
                      type="email"
                      data-case-mode="lowercase"
                      required
                      autoComplete="off"
                      value={editEmail}
                      onChange={(e) => setEditEmail(normalizeAuthEmail(e.target.value))}
                      className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs font-semibold text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-neutral-600 mb-1">
                        Nueva Contraseña (opcional)
                      </label>
                      <div className="relative">
                        <input
                          type={showEditNewPass ? 'text' : 'password'}
                          data-case-mode="preserve"
                          autoComplete="new-password"
                          value={editNewPassword}
                          onChange={(e) => setEditNewPassword(e.target.value)}
                          placeholder="Dejar vacío para mantener"
                          className="w-full h-10 pl-3.5 pr-10 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowEditNewPass((s) => !s)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                        >
                          {showEditNewPass ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-neutral-600 mb-1">
                        Confirmar Nueva Contraseña
                      </label>
                      <input
                        type={showEditNewPass ? 'text' : 'password'}
                        data-case-mode="preserve"
                        autoComplete="new-password"
                        disabled={!editNewPassword}
                        value={editConfirmPassword}
                        onChange={(e) => setEditConfirmPassword(e.target.value)}
                        placeholder="Repite la nueva clave"
                        className="w-full h-10 px-3.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825] disabled:opacity-50"
                      />
                    </div>
                  </div>

                  {editUserError && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium"
                    >
                      {editUserError}
                    </div>
                  )}

                  {(editEmail.trim().toLowerCase() !==
                    (editingUser.email || '').trim().toLowerCase() ||
                    editNewPassword.length > 0) && (
                    <div className="p-3.5 rounded-2xl bg-[#f7f6f4] border border-neutral-200 space-y-2">
                      <label className="block text-xs font-bold text-[#1c1917]">
                        Contraseña Actual de esta cuenta {isAdmin ? '(opcional para Admin)' : '*'}
                      </label>
                      <div className="relative">
                        <input
                          type={showEditCurrentPass ? 'text' : 'password'}
                          data-case-mode="preserve"
                          autoComplete="current-password"
                          required={!isAdmin}
                          value={editCurrentPassword}
                          onChange={(e) => setEditCurrentPassword(e.target.value)}
                          placeholder="Ingresa la contraseña actual de la cuenta"
                          className="w-full h-10 pl-3.5 pr-10 rounded-xl border border-neutral-300 bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowEditCurrentPass((s) => !s)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                        >
                          {showEditCurrentPass ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <p className="text-[11px] text-neutral-500">
                          ¿No recuerdas la contraseña actual?
                        </p>
                        <button
                          type="button"
                          disabled={savingUserId === editingUser.uid}
                          onClick={() => handleSendResetEmail(editingUser)}
                          className="text-[11px] font-bold text-emerald-700 hover:text-emerald-800 underline cursor-pointer"
                        >
                          Enviar enlace de recuperación por correo
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100">
                  <button
                    type="button"
                    disabled={savingEditUser}
                    onClick={closeEditUserModal}
                    className="h-10 px-4 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingEditUser}
                    className="h-10 px-5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    {savingEditUser ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                    <span>Guardar Cambios</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Modal: Suspender Cuenta de Usuario (sin eliminación física) */}
      {suspendingUser &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget && !suspendingInProgress) closeSuspendUserModal();
            }}
            className="fixed inset-0 z-[105] flex items-center justify-center p-4 sm:p-6 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-md mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-200 bg-[#faf9f7] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                    <Ban className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-bold text-[#1c1917] truncate">
                      Suspender Cuenta de Usuario
                    </h3>
                    <p className="text-xs text-neutral-500 truncate">
                      Revoca acceso y conserva la trazabilidad histórica
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={suspendingInProgress}
                  onClick={closeSuspendUserModal}
                  className="h-8 px-3 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cerrar</span>
                </button>
              </div>

              <form onSubmit={handleSuspendUser} className="p-6 space-y-4">
                <div className="p-4 rounded-2xl bg-amber-50/75 border border-amber-200/80 flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-950 space-y-1">
                    <p className="font-bold">
                      ¿Suspender la cuenta de {suspendingUser.nombre}?
                    </p>
                    <p className="font-mono-num text-[11px] text-amber-900">
                      {suspendingUser.email} · Rol: {suspendingUser.rol}
                    </p>
                    <p className="text-amber-900/90 leading-relaxed pt-0.5">
                      Su sesión activa se cerrará de inmediato y no podrá volver a ingresar. Su registro permanecerá en la base de datos para identificar quién creó, editó o anuló cada operación.
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-neutral-700">
                    Motivo de suspensión
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      'Fin de vínculo laboral',
                      'Cambio de puesto',
                      'Suspensión temporal',
                      'Acceso revocado',
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setSuspendReason(preset)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                          suspendReason === preset
                            ? 'bg-[#1c1917] text-white border-[#1c1917]'
                            : 'bg-[#f7f6f4] text-neutral-700 border-neutral-200 hover:bg-neutral-200/70'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={2}
                    value={suspendReason}
                    onChange={(e) => setSuspendReason(e.target.value)}
                    placeholder="Indica el motivo (ej. Fin de contrato, permiso temporal...)"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 bg-[#f7f6f4] focus:bg-white text-xs text-[#1c1917] focus:outline-none focus:border-[#2c2825] resize-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100">
                  <button
                    type="button"
                    disabled={suspendingInProgress}
                    onClick={closeSuspendUserModal}
                    className="h-10 px-4 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold cursor-pointer transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={suspendingInProgress}
                    className="h-10 px-5 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                  >
                    {suspendingInProgress ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Ban className="w-4 h-4" />
                    )}
                    <span>Confirmar Suspensión</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Modal: Confirmar Importación de Copia de Seguridad JSON */}
      {pendingBackupImport &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget && !importingBackup) setPendingBackupImport(null);
            }}
            className="fixed inset-0 z-[105] flex items-center justify-center p-4 sm:p-6 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-lg mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-200 bg-[#faf9f7] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-white border border-neutral-200 text-emerald-700 flex items-center justify-center shrink-0">
                    <Upload className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-bold text-[#1c1917] truncate">
                      Importar Copia de Seguridad JSON
                    </h3>
                    <p className="text-xs text-neutral-500 truncate">
                      {pendingBackupImport.fileName}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={importingBackup}
                  onClick={() => setPendingBackupImport(null)}
                  className="w-8 h-8 rounded-full hover:bg-neutral-200/70 text-neutral-500 flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-40"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-4">
                {/* Resumen del archivo */}
                <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#1c1917]">Contenido detectado en el respaldo</span>
                    {pendingBackupImport.generadoEn && (
                      <span className="text-[11px] text-neutral-500 font-mono-num">
                        Fecha: {pendingBackupImport.generadoEn}
                      </span>
                    )}
                  </div>
                  {(pendingBackupImport.empresaNombre || pendingBackupImport.generadoPor) && (
                    <p className="text-[11px] text-neutral-600">
                      {pendingBackupImport.empresaNombre && (
                        <span>
                          Empresa: <strong className="text-[#1c1917]">{pendingBackupImport.empresaNombre}</strong>
                        </span>
                      )}
                      {pendingBackupImport.empresaNombre && pendingBackupImport.generadoPor && ' · '}
                      {pendingBackupImport.generadoPor && (
                        <span>Exportado por: {pendingBackupImport.generadoPor}</span>
                      )}
                    </p>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                    {[
                      { label: 'Productos', count: pendingBackupImport.productos.length },
                      { label: 'Ventas', count: pendingBackupImport.ventas.length },
                      { label: 'Ingresos', count: pendingBackupImport.compras.length },
                      { label: 'Adelantos', count: pendingBackupImport.adelantos.length },
                      { label: 'Cotizaciones', count: pendingBackupImport.cotizaciones.length },
                      { label: 'Garantías', count: pendingBackupImport.garantias.length },
                      { label: 'Bitácora', count: pendingBackupImport.bitacora_sistema.length },
                      { label: 'Usuarios (ref)', count: pendingBackupImport.usuarios.length },
                    ].map((item) => (
                      <div
                        key={item.label}
                        className="rounded-xl bg-white border border-neutral-200 px-3 py-2 text-center"
                      >
                        <p className="text-[10px] font-semibold text-neutral-500 truncate">
                          {item.label}
                        </p>
                        <p className="font-mono-num text-base font-extrabold text-[#1c1917] tabular-nums">
                          {item.count}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Modo de importación */}
                <div className="space-y-2">
                  <p className="text-xs font-bold text-[#1c1917]">Modo de restauración</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={importingBackup}
                      onClick={() => setImportBackupMode('merge')}
                      className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                        importBackupMode === 'merge'
                          ? 'bg-emerald-50/70 border-emerald-500 ring-1 ring-emerald-500/30'
                          : 'bg-[#f7f6f4] border-neutral-200 hover:border-neutral-300'
                      }`}
                    >
                      <p className="text-xs font-bold text-[#1c1917]">
                        Combinar y actualizar
                      </p>
                      <p className="text-[11px] text-neutral-600 mt-0.5 leading-snug">
                        Agrega los registros faltantes y actualiza coincidencias sin borrar tus otros datos actuales.
                      </p>
                    </button>

                    <button
                      type="button"
                      disabled={importingBackup}
                      onClick={() => setImportBackupMode('replace')}
                      className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                        importBackupMode === 'replace'
                          ? 'bg-red-50/70 border-red-400 ring-1 ring-red-400/30'
                          : 'bg-[#f7f6f4] border-neutral-200 hover:border-neutral-300'
                      }`}
                    >
                      <p className="text-xs font-bold text-[#1c1917]">
                        Reemplazar base operativa
                      </p>
                      <p className="text-[11px] text-neutral-600 mt-0.5 leading-snug">
                        Borra todos los datos operativos actuales y deja exactamente los del respaldo.
                      </p>
                    </button>
                  </div>
                </div>

                {importBackupMode === 'replace' && (
                  <div className="p-3.5 rounded-2xl bg-red-50/70 border border-red-200 flex items-start gap-2.5 text-xs text-red-900">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      El modo <strong>Reemplazar</strong> eliminará los registros operativos actuales antes de cargar el respaldo. Tus usuarios y credenciales de acceso no se verán afectados.
                    </p>
                  </div>
                )}

                {pendingBackupImport.empresaData?.nombre && (
                  <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-[#faf9f7] border border-neutral-200 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={importingBackup}
                      checked={restoreCompanyFromBackup}
                      onChange={(e) => setRestoreCompanyFromBackup(e.target.checked)}
                      className="mt-0.5 rounded border-neutral-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                    />
                    <span className="text-xs text-neutral-700 leading-snug">
                      Restaurar también los datos de empresa del respaldo (
                      <strong className="text-[#1c1917]">
                        {pendingBackupImport.empresaData.nombre}
                      </strong>
                      )
                    </span>
                  </label>
                )}

                {importingBackup && importProgressText && (
                  <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>{importProgressText}</span>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100">
                  <button
                    type="button"
                    disabled={importingBackup}
                    onClick={() => setPendingBackupImport(null)}
                    className="h-10 px-4 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-semibold cursor-pointer transition-colors disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={importingBackup}
                    onClick={handleConfirmImportBackup}
                    className={`h-10 px-5 rounded-full text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 transition-colors ${
                      importBackupMode === 'replace'
                        ? 'bg-red-600 hover:bg-red-700'
                        : 'bg-[#2c2825] hover:bg-[#1c1917]'
                    }`}
                  >
                    {importingBackup ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Upload className="w-4 h-4" />
                    )}
                    <span>
                      {importingBackup
                        ? 'Importando...'
                        : importBackupMode === 'replace'
                        ? 'Reemplazar y Restaurar'
                        : 'Confirmar Importación'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
