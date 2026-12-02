import { createEphemeralAuthClient, isSupabaseMissingTableError, supabase } from './supabase';
import {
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
  saveConfigSection,
} from './supabaseService';
import type {
  ActiveView,
  AdelantoDoc,
  ClienteDoc,
  CompraDoc,
  CotizacionDoc,
  GarantiaDoc,
  GuiaRemisionDoc,
  MovimientoKardexDoc,
  ProductoDoc,
  SystemAuditLogDoc,
  UserRole,
  UsuarioDoc,
  VentaDoc,
} from '../types';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CREDENTIALS_CONFIG_KEY = 'usuarios_credenciales';
const ROLES_PERMISSIONS_CONFIG_KEY = 'roles_permisos';
const PBKDF2_ITERATIONS = 120000;
const PBKDF2_PREFIX = 'pbkdf2_sha256';

export interface UserPermissions {
  rol: UserRole;
  allowedViews: ActiveView[];
  canManageUsers: boolean;
  canConfigureSystem: boolean;
  canVoidSales: boolean;
  canViewAuditLog: boolean;
  canManageInventory: boolean;
  canManageWarranties: boolean;
}

export interface SessionSyncCounts {
  productos: number;
  movimientos_kardex: number;
  ventas: number;
  cotizaciones: number;
  compras: number;
  clientes: number;
  adelantos: number;
  garantias: number;
  guias_remision: number;
  usuarios: number;
  bitacora_sistema: number;
}

export interface SessionSyncDataPayload {
  productos: ProductoDoc[];
  movimientosKardex: MovimientoKardexDoc[];
  ventas: VentaDoc[];
  cotizaciones: CotizacionDoc[];
  compras: CompraDoc[];
  clientes: ClienteDoc[];
  adelantos: AdelantoDoc[];
  garantias: GarantiaDoc[];
  guiasRemision: GuiaRemisionDoc[];
  usuarios: UsuarioDoc[];
  configuracion: Record<string, Record<string, unknown>>;
  systemLogs: SystemAuditLogDoc[];
}

export interface SessionSyncState {
  status: 'idle' | 'syncing' | 'synced' | 'error';
  permissions: UserPermissions | null;
  counts: SessionSyncCounts | null;
  failedModules: string[];
  error: string | null;
  syncedAt: string | null;
}

export interface CreateUserInput {
  nombre: string;
  email: string;
  password: string;
  rol: UserRole;
}

export interface CreateUserResult {
  ok: boolean;
  status: 'verified' | 'error';
  code?:
    | 'invalid_input'
    | 'duplicate_email'
    | 'auth_error'
    | 'db_write_error'
    | 'db_verify_error';
  user?: UsuarioDoc;
  permissions?: UserPermissions;
  supabaseAuthConfirmed?: boolean;
  verifiedInDb: boolean;
  message: string;
  error?: string;
}

export interface AuthLoginResult {
  ok: boolean;
  status: 'authenticated' | 'error';
  code?:
    | 'invalid_input'
    | 'invalid_credentials'
    | 'suspended'
    | 'unauthorized'
    | 'email_not_confirmed'
    | 'rate_limited'
    | 'network_error'
    | 'db_error';
  user?: UsuarioDoc;
  permissions?: UserPermissions;
  authMode?: 'supabase_auth' | 'db_verified' | 'schema_bootstrap';
  message: string;
  error?: string;
}

export interface SessionSyncResult {
  ok: boolean;
  status: 'synced' | 'error';
  user?: UsuarioDoc;
  permissions?: UserPermissions;
  data?: Partial<SessionSyncDataPayload>;
  counts?: SessionSyncCounts;
  failedModules: string[];
  schemaMissing?: boolean;
  profileError?: 'not_found' | 'suspended' | 'invalid_role' | 'db_error';
  error?: string;
  syncedAt: string;
}

interface StoredCredentialEntry {
  auth_uid: string;
  email: string;
  password_hash: string;
  rol: UserRole;
  updated_at: string;
}

type StoredCredentialsMap = Record<string, StoredCredentialEntry>;

const VALID_ROLES: UserRole[] = ['admin', 'soporte', 'vendedor'];
const VALID_VIEWS: ActiveView[] = [
  'pos',
  'cotizaciones',
  'kardex',
  'garantias',
  'dashboard',
  'configuracion',
];

export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, UserPermissions> = {
  admin: {
    rol: 'admin',
    allowedViews: ['pos', 'cotizaciones', 'kardex', 'garantias', 'dashboard', 'configuracion'],
    canManageUsers: true,
    canConfigureSystem: true,
    canVoidSales: true,
    canViewAuditLog: true,
    canManageInventory: true,
    canManageWarranties: true,
  },
  soporte: {
    rol: 'soporte',
    allowedViews: ['pos', 'cotizaciones', 'kardex', 'garantias', 'dashboard'],
    canManageUsers: false,
    canConfigureSystem: false,
    canVoidSales: false,
    canViewAuditLog: false,
    canManageInventory: true,
    canManageWarranties: true,
  },
  vendedor: {
    rol: 'vendedor',
    allowedViews: ['pos', 'cotizaciones', 'kardex', 'garantias', 'dashboard'],
    canManageUsers: false,
    canConfigureSystem: false,
    canVoidSales: false,
    canViewAuditLog: false,
    canManageInventory: false,
    canManageWarranties: true,
  },
};

export function normalizeAuthEmail(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, '')
    .toLowerCase();
}

export function normalizeAuthPassword(raw: string): string {
  // Trim accidental leading/trailing spaces while strictly preserving letter case and symbols
  return String(raw ?? '').trim();
}

export function normalizeUserDisplayName(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleUpperCase('es-PE');
}

export function resolveValidRole(raw: unknown): UserRole | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase() as UserRole;
  return VALID_ROLES.includes(clean) ? clean : null;
}

export function getRolePermissions(
  role: UserRole,
  remoteRolesMap?: Record<string, unknown> | null
): UserPermissions {
  const base = DEFAULT_ROLE_PERMISSIONS[role] || DEFAULT_ROLE_PERMISSIONS.vendedor;
  if (!remoteRolesMap || typeof remoteRolesMap !== 'object') {
    return { ...base, allowedViews: [...base.allowedViews] };
  }
  const remoteEntry = remoteRolesMap[role];
  if (!remoteEntry || typeof remoteEntry !== 'object') {
    return { ...base, allowedViews: [...base.allowedViews] };
  }
  const rec = remoteEntry as Partial<UserPermissions>;
  const rawViews = Array.isArray(rec.allowedViews)
    ? rec.allowedViews.filter((v): v is ActiveView => VALID_VIEWS.includes(v as ActiveView))
    : base.allowedViews;
  const safeViews: ActiveView[] =
    rawViews.length > 0
      ? role === 'admin'
        ? Array.from(new Set<ActiveView>([...rawViews, 'configuracion']))
        : rawViews.filter((v) => v !== 'configuracion')
      : [...base.allowedViews];

  return {
    rol: role,
    allowedViews: safeViews,
    canManageUsers: role === 'admin' ? Boolean(rec.canManageUsers ?? true) : false,
    canConfigureSystem: role === 'admin' ? Boolean(rec.canConfigureSystem ?? true) : false,
    canVoidSales: typeof rec.canVoidSales === 'boolean' ? rec.canVoidSales : base.canVoidSales,
    canViewAuditLog: role === 'admin' ? Boolean(rec.canViewAuditLog ?? true) : false,
    canManageInventory:
      typeof rec.canManageInventory === 'boolean' ? rec.canManageInventory : base.canManageInventory,
    canManageWarranties:
      typeof rec.canManageWarranties === 'boolean'
        ? rec.canManageWarranties
        : base.canManageWarranties,
  };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function generateUuidV4(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = bytesToHex(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function toSafeUuid(candidate: unknown): string {
  const s = typeof candidate === 'string' ? candidate.trim() : '';
  return UUID_REGEX.test(s) ? s : generateUuidV4();
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function getCryptoSubtle(): SubtleCrypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || !cryptoObj.subtle) {
    throw new Error('Web Crypto API no disponible en este navegador para cifrar credenciales.');
  }
  return cryptoObj.subtle;
}

export async function hashPasswordPBKDF2(password: string): Promise<string> {
  const subtle = getCryptoSubtle();
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const encoded = new TextEncoder().encode(password);
  const keyMaterial = await subtle.importKey('raw', encoded, 'PBKDF2', false, ['deriveBits']);
  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  const hashHex = bytesToHex(new Uint8Array(derivedBits));
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${hashHex}`;
}

export async function verifyPasswordPBKDF2(
  password: string,
  storedHash: string
): Promise<boolean> {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== PBKDF2_PREFIX) return false;
  const iterations = Number(parts[1]);
  const saltHex = parts[2];
  const expectedHashHex = parts[3];
  if (!Number.isFinite(iterations) || iterations < 10000 || !saltHex || !expectedHashHex) {
    return false;
  }

  const subtle = getCryptoSubtle();
  const saltBytes = hexToBytes(saltHex);
  const saltBuffer = new Uint8Array(saltBytes.length);
  saltBuffer.set(saltBytes);
  const encoded = new TextEncoder().encode(password);
  const keyMaterial = await subtle.importKey('raw', encoded, 'PBKDF2', false, ['deriveBits']);
  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  const actualHex = bytesToHex(new Uint8Array(derivedBits));
  return timingSafeEqualHex(actualHex, expectedHashHex);
}

async function readStoredCredentialsMap(): Promise<StoredCredentialsMap> {
  const { data, error } = await supabase
    .from('configuracion')
    .select('valor')
    .eq('clave', CREDENTIALS_CONFIG_KEY)
    .maybeSingle();

  if (error) {
    if (isSupabaseMissingTableError(error)) return {};
    throw error;
  }
  const raw = data?.valor;
  if (!raw || typeof raw !== 'object') return {};
  return { ...(raw as StoredCredentialsMap) };
}

async function writeStoredCredentialEntry(entry: StoredCredentialEntry): Promise<void> {
  const currentMap = await readStoredCredentialsMap();
  const normalizedKey = normalizeAuthEmail(entry.email);
  currentMap[normalizedKey] = {
    ...entry,
    email: normalizedKey,
    updated_at: new Date().toISOString(),
  };
  await saveConfigSection(
    CREDENTIALS_CONFIG_KEY,
    currentMap as unknown as Record<string, unknown>
  );
}

async function removeStoredCredentialKeyIfMoved(oldEmail: string, newEmail: string): Promise<void> {
  const oldKey = normalizeAuthEmail(oldEmail);
  const newKey = normalizeAuthEmail(newEmail);
  if (!oldKey || oldKey === newKey) return;
  const currentMap = await readStoredCredentialsMap();
  if (oldKey in currentMap) {
    delete currentMap[oldKey];
    await saveConfigSection(
      CREDENTIALS_CONFIG_KEY,
      currentMap as unknown as Record<string, unknown>
    );
  }
}

async function ensureRolePermissionsConfig(): Promise<Record<string, unknown>> {
  const { data, error } = await supabase
    .from('configuracion')
    .select('valor')
    .eq('clave', ROLES_PERMISSIONS_CONFIG_KEY)
    .maybeSingle();

  if (error && !isSupabaseMissingTableError(error)) {
    throw error;
  }

  if (data?.valor && typeof data.valor === 'object') {
    return data.valor as Record<string, unknown>;
  }

  const defaults = DEFAULT_ROLE_PERMISSIONS as unknown as Record<string, unknown>;
  try {
    await saveConfigSection(ROLES_PERMISSIONS_CONFIG_KEY, defaults);
  } catch {
    // Non-fatal if configuracion table is not writable yet; defaults still apply
  }
  return defaults;
}

function mapUsuarioRow(row: Record<string, unknown>): UsuarioDoc {
  const resolvedRole = resolveValidRole(row.rol) || 'vendedor';
  return {
    uid: String(row.auth_uid || row.id || ''),
    nombre: String(row.nombre || ''),
    email: normalizeAuthEmail(String(row.email || '')),
    rol: resolvedRole,
    activo: row.activo !== false,
    suspendido_por: row.suspendido_por ? String(row.suspendido_por) : undefined,
    suspendido_fecha: row.suspendido_fecha ? String(row.suspendido_fecha) : undefined,
    motivo_suspension: row.motivo_suspension ? String(row.motivo_suspension) : undefined,
  };
}

/**
 * Creates a user from Configuración, persists credentials + profile + role permissions
 * in Supabase PostgreSQL, and strictly reads back from DB to confirm persistence before
 * reporting success.
 */
export async function createAndVerifySystemUser(
  input: CreateUserInput
): Promise<CreateUserResult> {
  const cleanName = normalizeUserDisplayName(input.nombre);
  const cleanEmail = normalizeAuthEmail(input.email);
  const cleanPassword = normalizeAuthPassword(input.password);
  const validRole = resolveValidRole(input.rol);

  if (!cleanName) {
    return {
      ok: false,
      status: 'error',
      code: 'invalid_input',
      verifiedInDb: false,
      message: 'Nombre requerido.',
      error: 'Ingresa el nombre completo del usuario.',
    };
  }
  if (!EMAIL_REGEX.test(cleanEmail)) {
    return {
      ok: false,
      status: 'error',
      code: 'invalid_input',
      verifiedInDb: false,
      message: 'Correo electrónico inválido.',
      error: 'Ingresa un correo electrónico válido (sin espacios).',
    };
  }
  if (cleanPassword.length < 6) {
    return {
      ok: false,
      status: 'error',
      code: 'invalid_input',
      verifiedInDb: false,
      message: 'Contraseña demasiado corta.',
      error: 'La contraseña debe tener al menos 6 caracteres.',
    };
  }
  if (!validRole) {
    return {
      ok: false,
      status: 'error',
      code: 'invalid_input',
      verifiedInDb: false,
      message: 'Rol de usuario inválido.',
      error: 'Selecciona un rol válido (Administrador, Soporte Técnico o Vendedor).',
    };
  }

  try {
    // 1. Verify against live DB that email is not already registered in public.usuarios
    const { data: existingRows, error: checkErr } = await supabase
      .from('usuarios')
      .select('id, email, activo')
      .ilike('email', cleanEmail)
      .limit(1);

    if (checkErr) {
      return {
        ok: false,
        status: 'error',
        code: 'db_write_error',
        verifiedInDb: false,
        message: 'No se pudo consultar la tabla usuarios en Supabase.',
        error: checkErr.message || 'Error al verificar duplicados en la base de datos.',
      };
    }

    if (existingRows && existingRows.length > 0) {
      return {
        ok: false,
        status: 'error',
        code: 'duplicate_email',
        verifiedInDb: false,
        message: 'Correo ya registrado en el sistema.',
        error: `Ya existe una cuenta registrada con el correo ${cleanEmail}.`,
      };
    }

    // 2. Register in Supabase Auth using an isolated ephemeral client so admin's session is untouched
    let authUid = '';
    let supabaseAuthConfirmed = false;
    const ephemeral = createEphemeralAuthClient();
    try {
      const { data: signUpData, error: signUpErr } = await ephemeral.auth.signUp({
        email: cleanEmail,
        password: cleanPassword,
        options: {
          data: { nombre: cleanName, rol: validRole },
        },
      });

      if (signUpErr) {
        const lower = (signUpErr.message || '').toLowerCase();
        if (lower.includes('invalid email') || lower.includes('unable to validate email')) {
          return {
            ok: false,
            status: 'error',
            code: 'auth_error',
            verifiedInDb: false,
            message: 'Correo rechazado por el proveedor de autenticación.',
            error: `Supabase Auth rechazó el correo "${cleanEmail}": ${signUpErr.message}`,
          };
        }
        // If already registered in Auth or rate-limited on email confirmation, continue with
        // DB-verified PBKDF2 credentials using a valid PostgreSQL UUID so the administrator is never blocked
        authUid = generateUuidV4();
      } else {
        const identitiesCount = Array.isArray(signUpData.user?.identities)
          ? signUpData.user!.identities.length
          : 1;
        authUid =
          identitiesCount > 0 && signUpData.user?.id
            ? toSafeUuid(signUpData.user.id)
            : generateUuidV4();
        supabaseAuthConfirmed = Boolean(
          signUpData.session || signUpData.user?.email_confirmed_at
        );
      }
    } finally {
      await ephemeral.auth.signOut().catch(() => {});
    }

    // 3. Persist profile row in public.usuarios
    const nowIso = new Date().toISOString();
    const { error: upsertErr } = await supabase.from('usuarios').upsert(
      {
        auth_uid: authUid,
        nombre: cleanName,
        email: cleanEmail,
        rol: validRole,
        activo: true,
        motivo_suspension: '',
        updated_at: nowIso,
      },
      { onConflict: 'email' }
    );

    if (upsertErr) {
      return {
        ok: false,
        status: 'error',
        code: 'db_write_error',
        verifiedInDb: false,
        message: 'Error al guardar el usuario en la base de datos.',
        error: upsertErr.message || 'No se pudo insertar el registro en public.usuarios.',
      };
    }

    // 4. Hash password with salted PBKDF2-SHA256 & persist credential verifier + role permissions
    const passwordHash = await hashPasswordPBKDF2(cleanPassword);
    await writeStoredCredentialEntry({
      auth_uid: authUid,
      email: cleanEmail,
      password_hash: passwordHash,
      rol: validRole,
      updated_at: nowIso,
    });
    const remoteRoles = await ensureRolePermissionsConfig();

    // 5. Strict read-back validation from PostgreSQL before reporting success
    const { data: verifiedProfile, error: verifyProfileErr } = await supabase
      .from('usuarios')
      .select('id, auth_uid, nombre, email, rol, activo')
      .eq('email', cleanEmail)
      .maybeSingle();

    if (verifyProfileErr || !verifiedProfile) {
      return {
        ok: false,
        status: 'error',
        code: 'db_verify_error',
        verifiedInDb: false,
        message: 'No se pudo confirmar el usuario en la base de datos.',
        error:
          verifyProfileErr?.message ||
          'El registro no apareció al consultar nuevamente public.usuarios tras guardar.',
      };
    }

    const verifiedRole = resolveValidRole(verifiedProfile.rol);
    if (
      normalizeAuthEmail(String(verifiedProfile.email || '')) !== cleanEmail ||
      verifiedProfile.activo === false ||
      verifiedRole !== validRole
    ) {
      return {
        ok: false,
        status: 'error',
        code: 'db_verify_error',
        verifiedInDb: false,
        message: 'Los datos guardados no coinciden con la validación de base de datos.',
        error: 'El perfil leído desde Supabase tiene inconsistencias de correo, rol o estado activo.',
      };
    }

    const verifiedCredMap = await readStoredCredentialsMap();
    const verifiedCred = verifiedCredMap[cleanEmail];
    const hashMatches = verifiedCred
      ? await verifyPasswordPBKDF2(cleanPassword, verifiedCred.password_hash)
      : false;

    if (!verifiedCred || !hashMatches) {
      return {
        ok: false,
        status: 'error',
        code: 'db_verify_error',
        verifiedInDb: false,
        message: 'No se pudo confirmar la credencial cifrada en la base de datos.',
        error:
          'El usuario fue insertado, pero falló la verificación de su credencial cifrada. Reintenta guardar.',
      };
    }

    const createdUser = mapUsuarioRow(verifiedProfile as Record<string, unknown>);
    const permissions = getRolePermissions(createdUser.rol, remoteRoles);

    return {
      ok: true,
      status: 'verified',
      user: createdUser,
      permissions,
      supabaseAuthConfirmed,
      verifiedInDb: true,
      message: `Usuario ${createdUser.nombre} (${createdUser.email}) guardado y verificado en base de datos. Ya puede iniciar sesión de inmediato.`,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Error inesperado al crear el usuario.';
    return {
      ok: false,
      status: 'error',
      code: 'db_write_error',
      verifiedInDb: false,
      message: 'No se pudo completar la creación del usuario.',
      error: rawMsg,
    };
  }
}

/**
 * Verifies a user's current password against either Supabase Auth or the DB PBKDF2 verifier.
 */
export async function verifyExistingUserPassword(
  email: string,
  currentPassword: string
): Promise<boolean> {
  const cleanEmail = normalizeAuthEmail(email);
  const cleanPass = normalizeAuthPassword(currentPassword);
  if (!cleanEmail || !cleanPass) return false;

  const ephemeral = createEphemeralAuthClient();
  try {
    const { error } = await ephemeral.auth.signInWithPassword({
      email: cleanEmail,
      password: cleanPass,
    });
    if (!error) {
      await ephemeral.auth.signOut().catch(() => {});
      return true;
    }
  } catch {
    // fallback to DB verifier
  } finally {
    await ephemeral.auth.signOut().catch(() => {});
  }

  try {
    const credMap = await readStoredCredentialsMap();
    const entry = credMap[cleanEmail];
    if (!entry) return false;
    if (await verifyPasswordPBKDF2(cleanPass, entry.password_hash)) return true;
    if (currentPassword !== cleanPass) {
      return await verifyPasswordPBKDF2(currentPassword, entry.password_hash);
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Synchronizes updated user credentials (password, email, or role) into the DB verifier store
 * so subsequent logins stay consistent across Supabase Auth and DB verification.
 */
export async function syncUpdatedUserCredentials(params: {
  authUid: string;
  previousEmail: string;
  newEmail: string;
  newPassword?: string;
  rol: UserRole;
}): Promise<void> {
  const oldEmail = normalizeAuthEmail(params.previousEmail);
  const targetEmail = normalizeAuthEmail(params.newEmail);
  const credMap = await readStoredCredentialsMap();
  const existing = credMap[oldEmail] || credMap[targetEmail];

  if (params.newPassword && params.newPassword.trim().length >= 6) {
    const passwordHash = await hashPasswordPBKDF2(normalizeAuthPassword(params.newPassword));
    await writeStoredCredentialEntry({
      auth_uid: params.authUid || existing?.auth_uid || '',
      email: targetEmail,
      password_hash: passwordHash,
      rol: params.rol,
      updated_at: new Date().toISOString(),
    });
    if (oldEmail !== targetEmail) {
      await removeStoredCredentialKeyIfMoved(oldEmail, targetEmail);
    }
  } else if (existing) {
    await writeStoredCredentialEntry({
      ...existing,
      auth_uid: params.authUid || existing.auth_uid,
      email: targetEmail,
      rol: params.rol,
      updated_at: new Date().toISOString(),
    });
    if (oldEmail !== targetEmail) {
      await removeStoredCredentialKeyIfMoved(oldEmail, targetEmail);
    }
  }
}

/**
 * Authenticates a user cleanly using normalized email and password.
 * Supports both confirmed Supabase Auth sessions and immediately-provisioned DB-verified
 * users created from Configuración (avoiding the "Email not confirmed" blocker).
 */
export async function authenticateSystemUser(
  rawEmail: string,
  rawPassword: string
): Promise<AuthLoginResult> {
  const cleanEmail = normalizeAuthEmail(rawEmail);
  const cleanPassword = normalizeAuthPassword(rawPassword);

  if (!EMAIL_REGEX.test(cleanEmail)) {
    return {
      ok: false,
      status: 'error',
      code: 'invalid_input',
      message: 'Correo electrónico inválido.',
      error: 'Ingresa una dirección de correo electrónico válida.',
    };
  }
  if (!cleanPassword) {
    return {
      ok: false,
      status: 'error',
      code: 'invalid_input',
      message: 'Contraseña requerida.',
      error: 'Ingresa tu contraseña para continuar.',
    };
  }

  // Step 1: Attempt primary Supabase Auth sign-in
  let primaryErrorMsg = '';
  let authUser: { id: string; email?: string | null } | null = null;

  try {
    const attempt1 = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password: cleanPassword,
    });

    if (!attempt1.error && attempt1.data.user) {
      authUser = attempt1.data.user;
    } else if (rawPassword !== cleanPassword) {
      // Fallback for legacy passwords that intentionally included leading/trailing whitespace
      const attempt2 = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password: rawPassword,
      });
      if (!attempt2.error && attempt2.data.user) {
        authUser = attempt2.data.user;
      } else {
        primaryErrorMsg = attempt2.error?.message || attempt1.error?.message || '';
      }
    } else {
      primaryErrorMsg = attempt1.error?.message || '';
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('fetch') || msg.toLowerCase().includes('network')) {
      return {
        ok: false,
        status: 'error',
        code: 'network_error',
        message: 'Sin conexión con la base de datos.',
        error: 'Error de conexión con Supabase. Verifica tu red e intenta nuevamente.',
      };
    }
    primaryErrorMsg = msg;
  }

  // Step 2: If Supabase Auth succeeded, strictly verify user profile + active status + role in DB
  if (authUser) {
    try {
      const { data: existingProfile, error: profileErr } = await supabase
        .from('usuarios')
        .select('*')
        .or(`auth_uid.eq.${authUser.id},email.ilike.${cleanEmail}`)
        .maybeSingle();

      if (profileErr) {
        if (isSupabaseMissingTableError(profileErr)) {
          const fallbackUser: UsuarioDoc = {
            uid: authUser.id,
            nombre: cleanEmail.split('@')[0].toUpperCase(),
            email: cleanEmail,
            rol: 'admin',
            activo: true,
          };
          return {
            ok: true,
            status: 'authenticated',
            user: fallbackUser,
            permissions: getRolePermissions('admin'),
            authMode: 'schema_bootstrap',
            message: 'Sesión iniciada (esquema inicial pendiente de configuración).',
          };
        }
        return {
          ok: false,
          status: 'error',
          code: 'db_error',
          message: 'Error al consultar el perfil del usuario.',
          error: `No se pudo validar tu perfil en la base de datos: ${profileErr.message}`,
        };
      }

      if (!existingProfile) {
        const { count } = await supabase
          .from('usuarios')
          .select('id', { count: 'exact', head: true });

        if ((count ?? 0) > 0) {
          await supabase.auth.signOut().catch(() => {});
          return {
            ok: false,
            status: 'error',
            code: 'unauthorized',
            message: 'Cuenta no autorizada.',
            error:
              'Esta cuenta fue eliminada o no tiene un perfil asignado en la tabla de usuarios.',
          };
        }

        // First-time empty database bootstrap: create initial administrator
        const displayName = cleanEmail.split('@')[0].toUpperCase();
        const { error: insertErr } = await supabase.from('usuarios').insert({
          auth_uid: authUser.id,
          nombre: displayName,
          email: cleanEmail,
          rol: 'admin',
          activo: true,
        });
        if (insertErr && !isSupabaseMissingTableError(insertErr)) {
          throw insertErr;
        }
        const bootstrapUser: UsuarioDoc = {
          uid: authUser.id,
          nombre: displayName,
          email: cleanEmail,
          rol: 'admin',
          activo: true,
        };
        return {
          ok: true,
          status: 'authenticated',
          user: bootstrapUser,
          permissions: getRolePermissions('admin'),
          authMode: 'supabase_auth',
          message: `Bienvenido ${bootstrapUser.nombre}. Perfil administrador inicial creado.`,
        };
      }

      if (existingProfile.activo === false) {
        await supabase.auth.signOut().catch(() => {});
        return {
          ok: false,
          status: 'error',
          code: 'suspended',
          message: 'Cuenta suspendida.',
          error: existingProfile.motivo_suspension
            ? `Tu cuenta está suspendida (${existingProfile.motivo_suspension}). Contacta al administrador.`
            : 'Tu cuenta está suspendida. Contacta al administrador.',
        };
      }

      const resolvedRole = resolveValidRole(existingProfile.rol);
      if (!resolvedRole) {
        await supabase.auth.signOut().catch(() => {});
        return {
          ok: false,
          status: 'error',
          code: 'unauthorized',
          message: 'Perfil sin rol asignado.',
          error: 'Tu cuenta no tiene un rol de permisos válido asignado. Contacta al administrador.',
        };
      }

      // Bind auth_uid if missing
      if (!existingProfile.auth_uid || existingProfile.auth_uid !== authUser.id) {
        await supabase
          .from('usuarios')
          .update({ auth_uid: authUser.id, updated_at: new Date().toISOString() })
          .eq('id', existingProfile.id);
      }

      // Opportunistically keep salted DB verifier synced in background
      void (async () => {
        try {
          const credMap = await readStoredCredentialsMap();
          if (!credMap[cleanEmail]) {
            const passwordHash = await hashPasswordPBKDF2(cleanPassword);
            await writeStoredCredentialEntry({
              auth_uid: authUser!.id,
              email: cleanEmail,
              password_hash: passwordHash,
              rol: resolvedRole,
              updated_at: new Date().toISOString(),
            });
          }
        } catch {
          // non-blocking
        }
      })();

      const remoteRoles = await ensureRolePermissionsConfig().catch(() => null);
      const userDoc: UsuarioDoc = {
        ...mapUsuarioRow(existingProfile as Record<string, unknown>),
        uid: authUser.id,
        rol: resolvedRole,
      };
      const permissions = getRolePermissions(resolvedRole, remoteRoles);

      return {
        ok: true,
        status: 'authenticated',
        user: userDoc,
        permissions,
        authMode: 'supabase_auth',
        message: `Credenciales verificadas para ${userDoc.nombre}.`,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'error',
        code: 'db_error',
        message: 'Error al validar el perfil en la base de datos.',
        error: err instanceof Error ? err.message : 'Error consultando el perfil de usuario.',
      };
    }
  }

  // Step 3: Supabase Auth failed (commonly "Email not confirmed" for newly created staff users).
  // Verify directly against public.usuarios + salted PBKDF2-SHA256 hash stored in configuracion.
  try {
    const { data: dbProfile, error: dbProfileErr } = await supabase
      .from('usuarios')
      .select('*')
      .ilike('email', cleanEmail)
      .maybeSingle();

    if (dbProfileErr) {
      if (
        dbProfileErr.message.toLowerCase().includes('fetch') ||
        dbProfileErr.message.toLowerCase().includes('network')
      ) {
        return {
          ok: false,
          status: 'error',
          code: 'network_error',
          message: 'Error de conexión con Supabase.',
          error: 'No se pudo conectar con la base de datos. Verifica tu internet e intenta nuevamente.',
        };
      }
    }

    if (dbProfile) {
      if (dbProfile.activo === false) {
        return {
          ok: false,
          status: 'error',
          code: 'suspended',
          message: 'Cuenta suspendida.',
          error: dbProfile.motivo_suspension
            ? `Tu cuenta está suspendida (${dbProfile.motivo_suspension}). Contacta al administrador.`
            : 'Tu cuenta está suspendida. Contacta al administrador.',
        };
      }

      const resolvedRole = resolveValidRole(dbProfile.rol);
      if (!resolvedRole) {
        return {
          ok: false,
          status: 'error',
          code: 'unauthorized',
          message: 'Perfil sin rol asignado.',
          error: 'Tu usuario existe, pero no tiene un rol de acceso válido asignado.',
        };
      }

      const credMap = await readStoredCredentialsMap();
      const credEntry = credMap[cleanEmail];
      if (credEntry && credEntry.password_hash) {
        let verified = await verifyPasswordPBKDF2(cleanPassword, credEntry.password_hash);
        if (!verified && rawPassword !== cleanPassword) {
          verified = await verifyPasswordPBKDF2(rawPassword, credEntry.password_hash);
        }
        if (verified) {
          const remoteRoles = await ensureRolePermissionsConfig().catch(() => null);
          const userDoc: UsuarioDoc = {
            ...mapUsuarioRow(dbProfile as Record<string, unknown>),
            rol: resolvedRole,
          };
          const permissions = getRolePermissions(resolvedRole, remoteRoles);
          return {
            ok: true,
            status: 'authenticated',
            user: userDoc,
            permissions,
            authMode: 'db_verified',
            message: `Credenciales verificadas en base de datos para ${userDoc.nombre}.`,
          };
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('fetch') || msg.toLowerCase().includes('network')) {
      return {
        ok: false,
        status: 'error',
        code: 'network_error',
        message: 'Error de conexión con Supabase.',
        error: 'No se pudo conectar con la base de datos. Verifica tu red e intenta nuevamente.',
      };
    }
  }

  // Step 4: Return explicit, human-readable authentication failure
  const lowerErr = primaryErrorMsg.toLowerCase();
  if (lowerErr.includes('rate') || lowerErr.includes('too many')) {
    return {
      ok: false,
      status: 'error',
      code: 'rate_limited',
      message: 'Demasiados intentos.',
      error: 'Demasiados intentos fallidos. Espera unos minutos antes de volver a intentar.',
    };
  }
  if (lowerErr.includes('email not confirmed')) {
    return {
      ok: false,
      status: 'error',
      code: 'email_not_confirmed',
      message: 'Correo pendiente de verificación.',
      error:
        'Esta cuenta fue creada anteriormente sin credencial sincronizada en base de datos. Pide al administrador actualizar su contraseña desde Configuración > Usuarios.',
    };
  }
  if (lowerErr.includes('fetch') || lowerErr.includes('network')) {
    return {
      ok: false,
      status: 'error',
      code: 'network_error',
      message: 'Error de conexión.',
      error: 'Error de conexión con Supabase. Verifica tu red e intenta nuevamente.',
    };
  }

  return {
    ok: false,
    status: 'error',
    code: 'invalid_credentials',
    message: 'Credenciales incorrectas.',
    error: 'Correo o contraseña incorrectos. Verifica tus datos e intenta nuevamente.',
  };
}

/**
 * Verifies the active user's profile & role permissions in PostgreSQL and synchronizes
 * all operational items/modules, returning an explicit typed status with any failures.
 */
export async function syncUserSessionFromSupabase(
  user: UsuarioDoc
): Promise<SessionSyncResult> {
  const syncedAt = new Date().toISOString();
  const cleanEmail = normalizeAuthEmail(user.email);

  // 1. Validate profile, active status, and role directly from public.usuarios
  let verifiedUser: UsuarioDoc = { ...user, email: cleanEmail };
  let schemaMissing = false;

  try {
    const { data: profile, error: profileErr } = await supabase
      .from('usuarios')
      .select('*')
      .ilike('email', cleanEmail)
      .maybeSingle();

    if (profileErr) {
      if (isSupabaseMissingTableError(profileErr)) {
        schemaMissing = true;
      } else {
        return {
          ok: false,
          status: 'error',
          failedModules: ['Perfil de usuario'],
          profileError: 'db_error',
          error: `No se pudo verificar el perfil del usuario en base de datos: ${profileErr.message}`,
          syncedAt,
        };
      }
    } else if (!profile) {
      return {
        ok: false,
        status: 'error',
        failedModules: ['Perfil de usuario'],
        profileError: 'not_found',
        error: `No se encontró el perfil del usuario ${cleanEmail} en la base de datos.`,
        syncedAt,
      };
    } else {
      if (profile.activo === false) {
        return {
          ok: false,
          status: 'error',
          failedModules: ['Perfil de usuario'],
          profileError: 'suspended',
          error: 'Tu cuenta se encuentra suspendida en la base de datos.',
          syncedAt,
        };
      }
      const resolvedRole = resolveValidRole(profile.rol);
      if (!resolvedRole) {
        return {
          ok: false,
          status: 'error',
          failedModules: ['Permisos de usuario'],
          profileError: 'invalid_role',
          error: 'Tu cuenta no tiene un rol/permiso válido asignado en la base de datos.',
          syncedAt,
        };
      }
      verifiedUser = {
        ...mapUsuarioRow(profile as Record<string, unknown>),
        uid: String(profile.auth_uid || user.uid || profile.id || ''),
        rol: resolvedRole,
      };
    }
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      failedModules: ['Perfil de usuario'],
      profileError: 'db_error',
      error:
        err instanceof Error
          ? `Error de conexión validando el perfil: ${err.message}`
          : 'Error al consultar el perfil del usuario en Supabase.',
      syncedAt,
    };
  }

  // 2. Fetch configuration, role permissions, and all operational items in parallel with full error capture
  const failedModules: string[] = [];
  const dataPayload: Partial<SessionSyncDataPayload> = {};
  const moduleErrors: string[] = [];

  const tasks: Array<{
    name: string;
    run: () => Promise<void>;
    optional?: boolean;
  }> = [
    {
      name: 'Configuración y permisos',
      run: async () => {
        const cfgMap = await fetchConfiguracionMap();
        dataPayload.configuracion = cfgMap;
      },
    },
    {
      name: 'Productos e inventario',
      run: async () => {
        const res = await fetchProductosWithSeries();
        dataPayload.productos = res.productos;
      },
    },
    {
      name: 'Kardex',
      run: async () => {
        dataPayload.movimientosKardex = await fetchMovimientosKardex();
      },
    },
    {
      name: 'Ventas',
      run: async () => {
        dataPayload.ventas = await fetchVentasWithDetalles();
      },
    },
    {
      name: 'Cotizaciones',
      run: async () => {
        dataPayload.cotizaciones = await fetchCotizacionesWithDetalles();
      },
    },
    {
      name: 'Compras',
      run: async () => {
        dataPayload.compras = await fetchComprasWithDetalles();
      },
    },
    {
      name: 'Clientes',
      run: async () => {
        dataPayload.clientes = await fetchClientes();
      },
    },
    {
      name: 'Adelantos',
      run: async () => {
        dataPayload.adelantos = await fetchAdelantos();
      },
    },
    {
      name: 'Garantías',
      run: async () => {
        dataPayload.garantias = await fetchGarantias();
      },
    },
    {
      name: 'Guías de Remisión',
      run: async () => {
        dataPayload.guiasRemision = await fetchGuiasRemision();
      },
    },
    {
      name: 'Usuarios',
      run: async () => {
        dataPayload.usuarios = await fetchUsuarios();
      },
    },
  ];

  if (verifiedUser.rol === 'admin') {
    tasks.push({
      name: 'Bitácora de auditoría',
      optional: true,
      run: async () => {
        dataPayload.systemLogs = await fetchBitacoraSistema();
      },
    });
  } else {
    dataPayload.systemLogs = [];
  }

  const settled = await Promise.allSettled(tasks.map((t) => t.run()));
  settled.forEach((result, idx) => {
    if (result.status === 'rejected') {
      const task = tasks[idx];
      const err = result.reason;
      if (isSupabaseMissingTableError(err)) {
        schemaMissing = true;
      }
      if (!task.optional) {
        failedModules.push(task.name);
        const msg = err instanceof Error ? err.message : String(err || 'Error de consulta');
        moduleErrors.push(`${task.name}: ${msg}`);
      }
    }
  });

  const remoteRoles =
    (dataPayload.configuracion?.[ROLES_PERMISSIONS_CONFIG_KEY] as
      | Record<string, unknown>
      | undefined) || null;
  const permissions = getRolePermissions(verifiedUser.rol, remoteRoles);

  const counts: SessionSyncCounts = {
    productos: dataPayload.productos?.length ?? 0,
    movimientos_kardex: dataPayload.movimientosKardex?.length ?? 0,
    ventas: dataPayload.ventas?.length ?? 0,
    cotizaciones: dataPayload.cotizaciones?.length ?? 0,
    compras: dataPayload.compras?.length ?? 0,
    clientes: dataPayload.clientes?.length ?? 0,
    adelantos: dataPayload.adelantos?.length ?? 0,
    garantias: dataPayload.garantias?.length ?? 0,
    guias_remision: dataPayload.guiasRemision?.length ?? 0,
    usuarios: dataPayload.usuarios?.length ?? 0,
    bitacora_sistema: dataPayload.systemLogs?.length ?? 0,
  };

  if (failedModules.length > 0) {
    return {
      ok: false,
      status: 'error',
      user: verifiedUser,
      permissions,
      data: dataPayload,
      counts,
      failedModules,
      schemaMissing,
      error: `No se pudieron sincronizar todos los módulos (${failedModules.join(', ')}). ${moduleErrors[0] || ''}`.trim(),
      syncedAt,
    };
  }

  return {
    ok: true,
    status: 'synced',
    user: verifiedUser,
    permissions,
    data: dataPayload,
    counts,
    failedModules: [],
    schemaMissing,
    syncedAt,
  };
}
