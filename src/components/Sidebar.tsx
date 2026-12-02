import React from 'react';
import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  FileText,
  Settings,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
} from 'lucide-react';
import type { ActiveView, CompanyInfo, CorporateLogos, UsuarioDoc } from '../types';
import { getBrandDisplayName, getBrandMonogram } from '../lib/utils';

interface SidebarProps {
  activeView: ActiveView;
  onSelectView: (view: ActiveView) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  user: UsuarioDoc;
  onLogout: () => void;
  logos: CorporateLogos;
  company: CompanyInfo;
  lowStockCount: number;
  pendingQuotesCount: number;
  activeWarrantiesCount?: number;
  urgentWarrantiesCount?: number;
  allowedViews?: ActiveView[];
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

// Strict daily operational order requested
const NAV_ITEMS: Array<{
  id: ActiveView;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'pos', label: 'Nueva Venta', icon: ShoppingCart },
  { id: 'cotizaciones', label: 'Cotizaciones', icon: FileText },
  { id: 'kardex', label: 'Kardex & Stock', icon: Package },
  { id: 'garantias', label: 'Garantías', icon: ShieldCheck },
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'configuracion', label: 'Configuración', icon: Settings },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onSelectView,
  collapsed,
  onToggleCollapse,
  user,
  onLogout,
  logos,
  company,
  lowStockCount,
  pendingQuotesCount,
  activeWarrantiesCount = 0,
  urgentWarrantiesCount = 0,
  allowedViews,
  mobileOpen,
  onCloseMobile,
}) => {
  const initials = (user.nombre || user.email || 'US').slice(0, 2).toUpperCase();
  const visibleNavItems = allowedViews && allowedViews.length > 0
    ? NAV_ITEMS.filter((item) => allowedViews.includes(item.id))
    : user.rol === 'admin'
    ? NAV_ITEMS
    : NAV_ITEMS.filter((item) => item.id !== 'configuracion');

  const menuBrandName = getBrandDisplayName(company);
  const menuBrandMonogram = getBrandMonogram(menuBrandName);

  const renderSidebarInner = (isCollapsed: boolean) => (
    <div className="flex flex-col h-full justify-between py-3 px-2.5 select-none">
      {/* Top Warm Espresso-Taupe Ambient Card (Signature Payflow Sidebar Look) */}
      <div className="payflow-sidebar-panel rounded-[26px] p-3 border border-white/[0.06] shadow-inner">
        <div
          className={`flex items-center mb-6 px-1.5 min-h-[42px] transition-all duration-300 ${
            isCollapsed ? 'justify-center' : 'justify-start gap-3'
          }`}
        >
          {isCollapsed ? (
            logos.isotipo ? (
              <img
                src={logos.isotipo}
                alt={menuBrandName}
                className="w-10 h-10 rounded-full object-contain bg-white/10 p-1"
              />
            ) : (
              <div
                title={menuBrandName}
                className="w-10 h-10 rounded-full bg-white text-[#1c1917] flex items-center justify-center font-display font-extrabold text-sm tracking-tight shadow-sm shrink-0"
              >
                {menuBrandMonogram}
              </div>
            )
          ) : logos.horizontalDark ? (
            <img
              src={logos.horizontalDark}
              alt={menuBrandName}
              className="h-9 max-w-[180px] object-contain"
            />
          ) : (
            <div className="flex items-center gap-3 overflow-hidden">
              <div className="w-9 h-9 rounded-full bg-white text-[#1c1917] flex items-center justify-center font-display font-extrabold text-sm tracking-tight shadow-sm shrink-0">
                {menuBrandMonogram}
              </div>
              <div className="min-w-0">
                <p
                  title={menuBrandName}
                  className="font-display font-bold text-[17px] text-white tracking-tight truncate leading-none"
                >
                  {menuBrandName}
                </p>
                <p className="text-[11px] text-[#b4aaa0] truncate mt-1 font-medium">
                  Hardware & Soporte
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Navigation Capsules in exact operational hierarchy */}
        <nav className="space-y-1.5" aria-label="Menú principal">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            const badgeCount =
              item.id === 'kardex'
                ? lowStockCount
                : item.id === 'cotizaciones'
                ? pendingQuotesCount
                : item.id === 'garantias'
                ? activeWarrantiesCount
                : 0;

            return (
              <button
                key={item.id}
                type="button"
                title={isCollapsed ? item.label : undefined}
                onClick={() => {
                  onSelectView(item.id);
                  onCloseMobile();
                }}
                className={`group relative w-full flex items-center rounded-full transition-all duration-200 cursor-pointer ${
                  isCollapsed
                    ? 'justify-center h-11 px-0'
                    : 'justify-between h-11 px-2 pr-3'
                } ${
                  isActive
                    ? 'bg-gradient-to-r from-white/[0.19] via-white/[0.11] to-white/[0.03] text-white shadow-inner font-semibold'
                    : 'text-[#a89f97] hover:text-white hover:bg-white/[0.06] font-medium'
                }`}
              >
                <span className={`flex items-center min-w-0 ${isCollapsed ? '' : 'gap-2.5'}`}>
                  <span
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                      isActive
                        ? 'bg-white text-[#1c1917] shadow-xs'
                        : 'bg-white/[0.08] text-[#b8b0a7] group-hover:bg-white/[0.14] group-hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </span>
                  {!isCollapsed && (
                    <span className="text-[13px] whitespace-nowrap truncate">
                      {item.label}
                    </span>
                  )}
                </span>

                {!isCollapsed && badgeCount > 0 && (
                  <span
                    className={`text-[11px] font-mono-num px-2 py-0.5 rounded-full shrink-0 ${
                      item.id === 'garantias' && urgentWarrantiesCount > 0
                        ? 'bg-red-500/25 text-red-200'
                        : item.id === 'kardex'
                        ? 'bg-amber-400/20 text-amber-200'
                        : 'bg-white/15 text-[#f3f2ef]'
                    }`}
                  >
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom: User Profile + Collapse Button strictly below profile */}
      <div className="pt-3 space-y-2">
        <div
          className={`rounded-[22px] bg-[#221f1c] border border-white/[0.06] p-2.5 flex items-center transition-all ${
            isCollapsed ? 'justify-center' : 'justify-between gap-2.5'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#4d443c] to-[#2e2925] text-[#f5f4f2] border border-white/10 flex items-center justify-center font-display font-bold text-xs shrink-0">
              {initials}
            </div>
            {!isCollapsed && (
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#f5f4f2] truncate leading-tight">
                  {user.nombre}
                </p>
                <p className="text-[11px] text-[#9e958d] truncate mt-0.5">
                  {user.rol === 'admin'
                    ? 'Administrador'
                    : user.rol === 'soporte'
                    ? 'Soporte Técnico'
                    : 'Vendedor'}
                </p>
              </div>
            )}
          </div>
          {!isCollapsed && (
            <button
              type="button"
              onClick={onLogout}
              title="Cerrar sesión"
              className="p-2 rounded-full text-[#9e958d] hover:text-red-300 hover:bg-red-500/15 transition-colors shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>

        {isCollapsed && (
          <button
            type="button"
            onClick={onLogout}
            title="Cerrar sesión"
            className="w-full h-10 rounded-full bg-[#221f1c] hover:bg-red-500/20 text-[#9e958d] hover:text-red-300 flex items-center justify-center transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        )}

        {/* Collapse Menu Button strictly at internal bottom below user profile */}
        <button
          type="button"
          onClick={onToggleCollapse}
          title={isCollapsed ? 'Expandir menú' : 'Contraer menú'}
          className={`hidden lg:flex w-full h-10 rounded-full bg-[#221f1c] hover:bg-[#2d2925] border border-white/[0.06] text-[#c7c0b8] hover:text-white items-center transition-all duration-200 cursor-pointer ${
            isCollapsed ? 'justify-center px-0' : 'justify-center gap-2 px-3.5 text-xs font-medium'
          }`}
        >
          {isCollapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <>
              <PanelLeftClose className="w-4 h-4" />
              <span className="whitespace-nowrap">Contraer menú</span>
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside
        className={`hidden lg:block shrink-0 h-full bg-[#151412] transition-all duration-300 ease-in-out ${
          collapsed ? 'w-[86px]' : 'w-[258px]'
        }`}
      >
        {renderSidebarInner(collapsed)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 w-[264px] max-w-[85vw] bg-[#151412] h-full rounded-tr-[2rem] rounded-br-[2rem] shadow-2xl">
            {renderSidebarInner(false)}
          </aside>
        </div>
      )}
    </>
  );
};
