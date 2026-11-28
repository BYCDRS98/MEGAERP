import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpRight,
  ArrowDownLeft,
  ArrowRight,
  Search,
  ShoppingCart,
  FileText,
  TrendingUp,
  AlertTriangle,
  ArrowLeftRight,
  Package,
  PackagePlus,
  Wallet,
  Award,
  Layers,
  Clock,
  X,
} from 'lucide-react';
import type {
  ActiveView,
  CompraDoc,
  CotizacionDoc,
  ProductoDoc,
  VentaDoc,
} from '../types';
import { formatDateTime, formatPEN, formatUSD, toDateObj } from '../lib/utils';

interface DashboardViewProps {
  ventas: VentaDoc[];
  compras: CompraDoc[];
  productos: ProductoDoc[];
  cotizaciones: CotizacionDoc[];
  tipoCambio: number;
  onNavigate: (view: ActiveView) => void;
  onRestockProduct?: (prod: ProductoDoc) => void;
  onOpenHistory?: (target: 'pos' | 'kardex') => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  ventas,
  compras,
  productos,
  cotizaciones,
  tipoCambio,
  onNavigate,
  onRestockProduct,
  onOpenHistory,
}) => {
  const [txSearch, setTxSearch] = useState('');
  const [txFilter, setTxFilter] = useState<'all' | 'venta' | 'compra'>('all');
  const [profitReportOpen, setProfitReportOpen] = useState(false);
  const [calcSoles, setCalcSoles] = useState('1000');
  const [calcUsd, setCalcUsd] = useState(() =>
    tipoCambio > 0 ? (1000 / tipoCambio).toFixed(2) : '0.00'
  );
  const [calcActiveField, setCalcActiveField] = useState<'PEN' | 'USD'>('PEN');

  // Executive financial metrics (strictly excluding voided documents)
  const metrics = useMemo(() => {
    const activeVentas = ventas.filter((v) => v.estado !== 'anulada');
    const activeCompras = compras.filter((c) => c.estado !== 'anulada');
    const activeProductos = productos.filter((p) => p.estado !== 'anulado');
    const pendingQuotes = cotizaciones.filter((q) => q.estado === 'pendiente');

    const now = new Date();
    const todayKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;

    let totalVendido = 0;
    let ventasHoy = 0;
    let ventasHoyCount = 0;
    let totalCostoMercaderia = 0;
    let utilidadBruta = 0;

    for (const v of activeVentas) {
      const amt = Number(v.total) || 0;
      totalVendido += amt;
      const d = toDateObj(v.fecha);
      if (`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` === todayKey) {
        ventasHoy += amt;
        ventasHoyCount += 1;
      }
      for (const item of v.items || []) {
        const qty = Number(item.cantidad) || 0;
        const pu = Number(item.precio_unitario) || 0;
        const cu = Number(item.costo_unitario) || 0;
        totalCostoMercaderia += cu * qty;
        utilidadBruta += (pu - cu) * qty;
      }
    }

    const totalComprado = activeCompras.reduce((acc, c) => acc + (Number(c.total) || 0), 0);
    const valorInventario = activeProductos.reduce(
      (acc, p) => acc + (Number(p.stock_actual) || 0) * (Number(p.costo_compra) || 0),
      0
    );
    const totalUnidades = activeProductos.reduce((acc, p) => acc + (Number(p.stock_actual) || 0), 0);
    const stockCritico = activeProductos.filter((p) => Number(p.stock_actual) <= 5).length;
    const cotPendientesMonto = pendingQuotes.reduce((acc, q) => acc + (Number(q.total) || 0), 0);
    const margenPorcentaje = totalVendido > 0 ? (utilidadBruta / totalVendido) * 100 : 0;
    const ticketPromedio = activeVentas.length > 0 ? totalVendido / activeVentas.length : 0;

    return {
      totalVendido,
      ventasHoy,
      ventasHoyCount,
      ticketPromedio,
      totalCostoMercaderia,
      utilidadBruta,
      totalComprado,
      valorInventario,
      totalUnidades,
      activeProductosCount: activeProductos.length,
      stockCritico,
      cotPendientes: pendingQuotes.length,
      cotPendientesMonto,
      margenPorcentaje,
      ventasCount: activeVentas.length,
      comprasCount: activeCompras.length,
    };
  }, [ventas, compras, productos, cotizaciones]);

  // Unified recent transactions ledger (Sales + Supplier Stock Entries)
  const unifiedLedger = useMemo(() => {
    const vRows = ventas.map((v) => ({
      id: v.id,
      type: 'venta' as const,
      title: v.cliente_nombre || 'Cliente Varios',
      subtitle: v.cliente_dni
        ? `${v.metodo_pago || 'Efectivo'} · ${v.cliente_dni}`
        : `${v.metodo_pago || 'Efectivo'} · ${v.items?.length || 0} ítems`,
      fecha: v.fecha,
      dateMs: toDateObj(v.fecha).getTime(),
      estado: v.estado,
      total: Number(v.total) || 0,
    }));

    const cRows = compras.map((c) => ({
      id: c.id,
      type: 'compra' as const,
      title: c.proveedor || 'Proveedor',
      subtitle: `${c.tipo_comprobante || 'Ingreso'} ${c.serie_comprobante || ''} · ${c.items?.length || 0} prod.`.trim(),
      fecha: c.fecha,
      dateMs: toDateObj(c.fecha).getTime(),
      estado: c.estado,
      total: Number(c.total) || 0,
    }));

    return [...vRows, ...cRows]
      .filter((row) => (txFilter === 'all' ? true : row.type === txFilter))
      .filter((row) => {
        if (!txSearch.trim()) return true;
        const q = txSearch.toLowerCase();
        return (
          row.title.toLowerCase().includes(q) ||
          row.subtitle.toLowerCase().includes(q) ||
          row.estado.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.dateMs - a.dateMs)
      .slice(0, 8);
  }, [ventas, compras, txFilter, txSearch]);

  // Last 6 months bar chart series
  const monthlySeries = useMemo(() => {
    const now = new Date();
    const months: Array<{ key: string; label: string; income: number; expense: number }> = [];
    const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      months.push({ key, label: monthNames[d.getMonth()], income: 0, expense: 0 });
    }

    const map = new Map(months.map((m) => [m.key, m]));
    for (const v of ventas) {
      if (v.estado === 'anulada') continue;
      const d = toDateObj(v.fecha);
      const bucket = map.get(`${d.getFullYear()}-${d.getMonth()}`);
      if (bucket) bucket.income += Number(v.total) || 0;
    }
    for (const c of compras) {
      if (c.estado === 'anulada') continue;
      const d = toDateObj(c.fecha);
      const bucket = map.get(`${d.getFullYear()}-${d.getMonth()}`);
      if (bucket) bucket.expense += Number(c.total) || 0;
    }

    const maxIncome = Math.max(...months.map((m) => m.income), 1);
    const maxExpense = Math.max(...months.map((m) => m.expense), 1);
    return { months, maxIncome, maxExpense };
  }, [ventas, compras]);

  // Low-stock critical products (sorted ascending by stock)
  const lowStockProducts = useMemo(
    () =>
      productos
        .filter((p) => p.estado !== 'anulado' && Number(p.stock_actual) <= 5)
        .sort((a, b) => Number(a.stock_actual) - Number(b.stock_actual))
        .slice(0, 5),
    [productos]
  );

  // Payment method distribution across active sales
  const paymentBreakdown = useMemo(() => {
    const totals = new Map<string, { method: string; amount: number; count: number }>();
    let grandTotal = 0;
    for (const v of ventas) {
      if (v.estado === 'anulada') continue;
      const method = v.metodo_pago || 'Efectivo';
      const amt = Number(v.total) || 0;
      grandTotal += amt;
      const cur = totals.get(method) || { method, amount: 0, count: 0 };
      cur.amount += amt;
      cur.count += 1;
      totals.set(method, cur);
    }
    return {
      grandTotal,
      rows: Array.from(totals.values()).sort((a, b) => b.amount - a.amount),
    };
  }, [ventas]);

  // Top selling products joined with live Kardex stock and profitability
  const topProducts = useMemo(() => {
    const prodByCode = new Map(productos.map((p) => [p.cod_prod, p]));
    const agg = new Map<
      string,
      {
        cod_prod: string;
        nombre: string;
        qty: number;
        revenue: number;
        cost: number;
        profit: number;
        liveProd?: ProductoDoc;
      }
    >();
    for (const v of ventas) {
      if (v.estado === 'anulada') continue;
      for (const it of v.items || []) {
        const qty = Number(it.cantidad) || 0;
        const rev = qty * (Number(it.precio_unitario) || 0);
        const cst = qty * (Number(it.costo_unitario) || 0);
        const cur = agg.get(it.cod_prod) || {
          cod_prod: it.cod_prod,
          nombre: it.producto,
          qty: 0,
          revenue: 0,
          cost: 0,
          profit: 0,
          liveProd: prodByCode.get(it.cod_prod),
        };
        cur.qty += qty;
        cur.revenue += rev;
        cur.cost += cst;
        cur.profit += rev - cst;
        agg.set(it.cod_prod, cur);
      }
    }
    return Array.from(agg.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);
  }, [ventas, productos]);

  const displayedSoles =
    calcActiveField === 'PEN'
      ? calcSoles
      : ((parseFloat(calcUsd) || 0) * tipoCambio).toFixed(2);
  const displayedUsd =
    calcActiveField === 'USD'
      ? calcUsd
      : tipoCambio > 0
      ? ((parseFloat(calcSoles) || 0) / tipoCambio).toFixed(2)
      : '0.00';

  return (
    <div className="view-enter space-y-5">
      {/* ROW 1: 3 CLEAR, DISTINCT EXECUTIVE METRIC CARDS */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
        {/* CARD 1: VENTAS TOTALES (S/ & USD) — CLEAN LIGHT CARD */}
        <div className="bg-white rounded-[28px] p-5 border border-neutral-200/80 shadow-xs flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-[#1c1917]">Ventas Totales</p>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Hoy:{' '}
                  <strong className="font-mono-num text-emerald-700">
                    {formatPEN(metrics.ventasHoy)}
                  </strong>{' '}
                  ({metrics.ventasHoyCount})
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-[#f7f6f4] text-[11px] font-mono-num font-bold text-[#1c1917] border border-neutral-200/80 shrink-0">
                {metrics.ventasCount} ventas
              </span>
            </div>

            <div className="bg-[#faf9f7] text-[#1c1917] rounded-[20px] p-4 border border-neutral-200/70 space-y-3">
              <div>
                <p className="font-display font-extrabold text-2xl sm:text-3xl tracking-tight text-[#1c1917] font-mono-num leading-tight">
                  {formatPEN(metrics.totalVendido)}
                </p>
                <p className="text-xs font-mono-num font-bold text-emerald-700 mt-1">
                  ≈ {formatUSD(metrics.totalVendido, tipoCambio)} USD{' '}
                  <span className="text-neutral-400 font-normal">
                    (TC {tipoCambio.toFixed(3)})
                  </span>
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-neutral-200/70">
                <button
                  type="button"
                  onClick={() => onNavigate('pos')}
                  className="h-8 rounded-full bg-white hover:bg-[#2c2825] text-[#1c1917] hover:text-white border border-neutral-300 hover:border-[#2c2825] text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <ShoppingCart className="w-3.5 h-3.5" />
                  Nueva Venta
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('cotizaciones')}
                  className="h-8 rounded-full bg-white hover:bg-neutral-100 border border-neutral-200 text-[#1c1917] text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Cotizar
                </button>
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-neutral-100 flex items-center justify-between gap-2">
            <span className="text-[11px] text-neutral-500 font-mono-num">
              Ticket prom. {formatPEN(metrics.ticketPromedio)}
            </span>
            <button
              type="button"
              onClick={() => (onOpenHistory ? onOpenHistory('pos') : onNavigate('pos'))}
              className="h-7 px-3 rounded-full bg-[#f7f6f4] hover:bg-[#2c2825] text-[#1c1917] hover:text-white border border-neutral-200 hover:border-[#2c2825] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
            >
              <span>Ver Reporte Detallado</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* CARD 2: UTILIDAD BRUTA */}
        <div className="bg-white rounded-[28px] p-5 border border-neutral-200/80 shadow-xs flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-[#1c1917]">Utilidad Bruta</p>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Margen neto sobre ventas activas
                </p>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2.5 py-1 rounded-full font-mono-num shrink-0">
                <TrendingUp className="w-3.5 h-3.5" />
                {metrics.margenPorcentaje.toFixed(1)}%
              </span>
            </div>

            <div>
              <p className="font-display text-3xl font-extrabold text-[#1c1917] font-mono-num leading-tight">
                {formatPEN(metrics.utilidadBruta)}
              </p>
              <p className="text-xs font-mono-num text-emerald-700 font-semibold mt-1">
                ≈ {formatUSD(metrics.utilidadBruta, tipoCambio)} USD
              </p>
            </div>

            <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/70 p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-neutral-500">Costo mercadería (COGS)</span>
                <span className="font-mono-num font-bold text-[#1c1917]">
                  {formatPEN(metrics.totalCostoMercaderia)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-neutral-500">Compras a proveedores</span>
                <span className="font-mono-num font-semibold text-neutral-700">
                  {formatPEN(metrics.totalComprado)}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-neutral-100 flex items-center justify-between">
            <span className="text-[11px] text-neutral-400">
              {metrics.comprasCount} ingresos reg.
            </span>
            <button
              type="button"
              onClick={() => setProfitReportOpen(true)}
              className="h-7 px-3 rounded-full bg-[#f7f6f4] hover:bg-[#2c2825] text-[#1c1917] hover:text-white border border-neutral-200 hover:border-[#2c2825] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <span>Ver Reporte Detallado</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* CARD 3: STOCK VALORIZADO */}
        <div className="bg-white rounded-[28px] p-5 border border-neutral-200/80 shadow-xs flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-[#1c1917]">Stock Valorizado</p>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Capital actual en inventario físico
                </p>
              </div>
              <span className="w-9 h-9 rounded-2xl bg-[#f7f6f4] border border-neutral-200 flex items-center justify-center text-[#1c1917] shrink-0">
                <Layers className="w-4 h-4" />
              </span>
            </div>

            <div>
              <p className="font-display text-3xl font-extrabold text-[#1c1917] font-mono-num leading-tight">
                {formatPEN(metrics.valorInventario)}
              </p>
              <p className="text-xs font-mono-num text-neutral-500 font-semibold mt-1">
                ≈ {formatUSD(metrics.valorInventario, tipoCambio)} USD
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/70 px-3 py-2">
                <span className="block text-[10px] text-neutral-500">Catálogo Activo</span>
                <span className="font-mono-num font-bold text-[#1c1917]">
                  {metrics.activeProductosCount} SKUs · {metrics.totalUnidades} u.
                </span>
              </div>
              <div
                className={`rounded-2xl px-3 py-2 border ${
                  metrics.stockCritico > 0
                    ? 'bg-red-50/80 border-red-200 text-red-800'
                    : 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                }`}
              >
                <span className="block text-[10px] opacity-80">Stock Crítico ≤ 5</span>
                <span className="font-mono-num font-bold">
                  {metrics.stockCritico} {metrics.stockCritico === 1 ? 'prod.' : 'prods.'}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-neutral-100 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onNavigate('cotizaciones')}
              className="inline-flex items-center gap-1 text-[11px] text-neutral-500 hover:text-[#1c1917] cursor-pointer truncate"
            >
              <Clock className="w-3 h-3 text-amber-600 shrink-0" />
              <span className="truncate">
                {metrics.cotPendientes} cotiz. ({formatPEN(metrics.cotPendientesMonto)})
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('kardex')}
              className="h-7 px-3 rounded-full bg-[#f7f6f4] hover:bg-[#2c2825] text-[#1c1917] hover:text-white border border-neutral-200 hover:border-[#2c2825] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
            >
              <span>Ver Reporte Detallado</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* ROW 2: OPERATIONAL LEDGER & CHARTS (LEFT 7 COLS) + CRITICAL ALERTS, TOP HARDWARE & CONVERTER (RIGHT 5 COLS) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT 7 COLUMNS: Recent Movements + Monthly Financial Charts */}
        <div className="xl:col-span-7 space-y-5">
          {/* Unified Recent Movements Card */}
          <div className="bg-white rounded-[28px] p-5 md:p-6 border border-neutral-200/75 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="font-display text-base font-bold text-[#1c1917]">
                  Movimientos Recientes
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Ventas emitidas e ingresos de proveedores registrados en Kardex
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-full self-start">
                {(['all', 'venta', 'compra'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setTxFilter(tab)}
                    className={`px-3 py-1 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                      txFilter === tab
                        ? 'bg-white text-[#1c1917] shadow-xs'
                        : 'text-neutral-500 hover:text-[#1c1917]'
                    }`}
                  >
                    {tab === 'all' ? 'Todos' : tab === 'venta' ? 'Ventas' : 'Ingresos'}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative mb-4">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={txSearch}
                onChange={(e) => setTxSearch(e.target.value)}
                placeholder="Buscar por cliente, proveedor, método o estado..."
                className="w-full h-10 pl-10 pr-4 rounded-full bg-[#f7f6f4] border border-neutral-200 text-xs text-[#1c1917] placeholder:text-neutral-400 focus:outline-none focus:border-[#2c2825]"
              />
            </div>

            {unifiedLedger.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-sm font-semibold text-neutral-700">
                  Aún no hay movimientos registrados
                </p>
                <p className="text-xs text-neutral-500 mt-1 mb-4">
                  Registra tu primera venta en Nueva Venta o ingresa mercadería en Kardex & Stock.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('pos')}
                  className="px-4 py-2 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold cursor-pointer"
                >
                  Ir a Nueva Venta
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-100 text-[11px] font-semibold text-neutral-400">
                      <th className="pb-2.5">Entidad</th>
                      <th className="pb-2.5 hidden sm:table-cell">Fecha</th>
                      <th className="pb-2.5">Estado</th>
                      <th className="pb-2.5 text-right">Monto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 text-xs">
                    {unifiedLedger.map((tx) => {
                      const isVoid = tx.estado === 'anulada';
                      return (
                        <tr
                          key={`${tx.type}-${tx.id}`}
                          onClick={() =>
                            onOpenHistory
                              ? onOpenHistory(tx.type === 'venta' ? 'pos' : 'kardex')
                              : onNavigate(tx.type === 'venta' ? 'pos' : 'kardex')
                          }
                          title={
                            tx.type === 'venta'
                              ? 'Abrir historial de ventas'
                              : 'Abrir ingresos de proveedores en Kardex'
                          }
                          className="hover:bg-neutral-50 transition-colors cursor-pointer"
                        >
                          <td className="py-3 pr-2">
                            <div className="flex items-center gap-2.5">
                              <span
                                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                                  tx.type === 'venta'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-amber-50 text-amber-700'
                                }`}
                              >
                                {tx.type === 'venta' ? (
                                  <ArrowDownLeft className="w-4 h-4" />
                                ) : (
                                  <ArrowUpRight className="w-4 h-4" />
                                )}
                              </span>
                              <div className="min-w-0">
                                <p className="font-semibold text-[#1c1917] truncate max-w-[200px]">
                                  {tx.title}
                                </p>
                                <p className="text-[11px] text-neutral-400 truncate max-w-[200px]">
                                  {tx.subtitle}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 pr-2 text-neutral-500 whitespace-nowrap hidden sm:table-cell font-mono-num text-[11px]">
                            {formatDateTime(tx.fecha)}
                          </td>
                          <td className="py-3 pr-2">
                            <span
                              className={`text-[11px] font-semibold ${
                                isVoid
                                  ? 'text-red-600'
                                  : tx.type === 'venta'
                                  ? 'text-emerald-700'
                                  : 'text-neutral-700'
                              }`}
                            >
                              {isVoid
                                ? 'Anulada'
                                : tx.type === 'venta'
                                ? 'Completada'
                                : 'Ingresado'}
                            </span>
                          </td>
                          <td
                            className={`py-3 text-right font-mono-num font-semibold whitespace-nowrap ${
                              isVoid
                                ? 'line-through text-neutral-400'
                                : tx.type === 'venta'
                                ? 'text-emerald-700'
                                : 'text-[#1c1917]'
                            }`}
                          >
                            {tx.type === 'venta' ? '+' : '-'} {formatPEN(tx.total)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 6-Month Charts Side-by-Side (Ingresos vs Ingresos de Stock/Compras) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Ingresos Mensuales */}
            <div className="bg-white rounded-[26px] p-5 border border-neutral-200/75 shadow-xs">
              <div className="flex items-center justify-between mb-1">
                <p className="text-xs font-semibold text-neutral-500">Ventas Mensuales (6m)</p>
                <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full font-mono-num">
                  {formatUSD(metrics.totalVendido, tipoCambio)}
                </span>
              </div>
              <p className="font-display text-xl font-extrabold text-[#1c1917] font-mono-num">
                {formatPEN(metrics.totalVendido)}
              </p>
              <div className="mt-4 h-24 flex items-end justify-between gap-2">
                {monthlySeries.months.map((m, idx) => {
                  const pct = Math.max(16, Math.round((m.income / monthlySeries.maxIncome) * 100));
                  const isPeak =
                    (m.income > 0 && m.income === monthlySeries.maxIncome) ||
                    idx === monthlySeries.months.length - 1;
                  return (
                    <div key={m.key} className="flex-1 flex flex-col items-center gap-1.5 group">
                      <div className="w-full h-16 flex items-end justify-center">
                        <div
                          title={`${m.label}: ${formatPEN(m.income)}`}
                          style={{ height: `${pct}%` }}
                          className={`w-full max-w-[24px] rounded-t-lg rounded-b-sm transition-all ${
                            isPeak
                              ? 'bg-gradient-to-t from-[#24211e] via-[#6b655e] to-[#dfdcd6]'
                              : 'bg-gradient-to-t from-[#c9c5be] via-[#dfdcd6] to-[#f4f3f0] group-hover:from-[#9c968e]'
                          }`}
                        />
                      </div>
                      <span className="text-[10px] font-medium text-neutral-400">{m.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Compras / Ingresos a Proveedores */}
            <div className="bg-white rounded-[26px] p-5 border border-neutral-200/75 shadow-xs">
              <div className="flex items-center justify-between mb-1">
                <p className="text-xs font-semibold text-neutral-500">Compras Proveedores (6m)</p>
                <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full font-mono-num">
                  {metrics.comprasCount} ingr.
                </span>
              </div>
              <p className="font-display text-xl font-extrabold text-[#1c1917] font-mono-num">
                {formatPEN(metrics.totalComprado)}
              </p>
              <div className="mt-4 h-24 flex items-end justify-between gap-2">
                {monthlySeries.months.map((m, idx) => {
                  const pct = Math.max(16, Math.round((m.expense / monthlySeries.maxExpense) * 100));
                  const isPeak = m.expense > 0 && m.expense === monthlySeries.maxExpense;
                  return (
                    <div key={m.key} className="flex-1 flex flex-col items-center gap-1.5 group">
                      <div className="w-full h-16 flex items-end justify-center">
                        <div
                          title={`${m.label}: ${formatPEN(m.expense)}`}
                          style={{ height: `${pct}%` }}
                          className={`w-full max-w-[24px] rounded-t-lg rounded-b-sm transition-all ${
                            isPeak || idx === monthlySeries.months.length - 1
                              ? 'bg-gradient-to-t from-[#e8bc46] via-[#f4d77e] to-[#fcf4d9]'
                              : 'bg-gradient-to-t from-[#f2d478] via-[#f8e7af] to-[#fdfaf0] group-hover:from-[#e6b93c]'
                          }`}
                        />
                      </div>
                      <span className="text-[10px] font-medium text-neutral-400">{m.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT 5 COLUMNS: Stock Alerts + Top Hardware + Payment Breakdown + Converter */}
        <div className="xl:col-span-5 space-y-5">
          {/* Low Stock Action Card (1-click restock into Kardex modal) */}
          <div className="bg-white rounded-[26px] p-5 border border-neutral-200/75 shadow-xs space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                    metrics.stockCritico > 0
                      ? 'bg-red-50 text-red-600'
                      : 'bg-emerald-50 text-emerald-700'
                  }`}
                >
                  {metrics.stockCritico > 0 ? (
                    <AlertTriangle className="w-5 h-5" />
                  ) : (
                    <Package className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <p className="text-sm font-bold text-[#1c1917]">
                    {metrics.stockCritico > 0
                      ? `Reposición Prioritaria (${metrics.stockCritico})`
                      : 'Inventario Saludable'}
                  </p>
                  <p className="text-xs text-neutral-500">
                    {metrics.stockCritico > 0
                      ? 'Productos con existencias ≤ 5 unidades'
                      : 'Todos los artículos superan el mínimo'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('kardex')}
                className="px-3 py-1.5 rounded-full bg-neutral-100 hover:bg-[#2c2825] hover:text-white text-[11px] font-semibold text-[#1c1917] transition-colors shrink-0 cursor-pointer"
              >
                Kardex
              </button>
            </div>

            {lowStockProducts.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-neutral-100">
                {lowStockProducts.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#f7f6f4] text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#1c1917] truncate">{p.producto}</p>
                      <p className="text-[10px] font-mono-num text-red-600 font-bold">
                        {p.cod_prod} · Quedan {p.stock_actual} u.
                      </p>
                    </div>
                    {onRestockProduct && (
                      <button
                        type="button"
                        onClick={() => onRestockProduct(p)}
                        className="px-2.5 py-1 rounded-full bg-amber-500 hover:bg-amber-400 text-[#1c1917] text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <PackagePlus className="w-3 h-3" />
                        Ingresar
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Payment Methods + Top Hardware Stacked/Side-by-Side */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white rounded-[26px] p-4 border border-neutral-200/75 shadow-xs space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-[#1c1917] flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-emerald-700" />
                  Cobros por Método
                </p>
                <span className="text-[10px] font-mono-num text-neutral-400">
                  {metrics.ventasCount} vtas.
                </span>
              </div>
              {paymentBreakdown.rows.length === 0 ? (
                <p className="text-[11px] text-neutral-400">Sin ventas activas registradas.</p>
              ) : (
                <div className="space-y-2">
                  {paymentBreakdown.rows.map((r) => {
                    const share =
                      paymentBreakdown.grandTotal > 0
                        ? Math.round((r.amount / paymentBreakdown.grandTotal) * 100)
                        : 0;
                    return (
                      <div key={r.method} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-neutral-700">
                            {r.method} ({r.count})
                          </span>
                          <span className="font-mono-num font-bold text-[#1c1917]">
                            {formatPEN(r.amount)}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-neutral-200 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#2c2825]"
                            style={{ width: `${Math.max(6, share)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white rounded-[26px] p-4 border border-neutral-200/75 shadow-xs space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-[#1c1917] flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5 text-amber-600" />
                  Top Hardware
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('kardex')}
                  className="text-[10px] font-semibold text-neutral-500 hover:text-[#1c1917] cursor-pointer"
                >
                  Stock →
                </button>
              </div>
              {topProducts.length === 0 ? (
                <p className="text-[11px] text-neutral-400">Aún no hay productos vendidos.</p>
              ) : (
                <div className="space-y-2">
                  {topProducts.map((tp) => {
                    const stock = tp.liveProd ? Number(tp.liveProd.stock_actual) : null;
                    return (
                      <div
                        key={tp.cod_prod}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-[#1c1917] truncate">{tp.nombre}</p>
                          <p className="text-[10px] font-mono-num text-neutral-500">
                            {tp.qty} u.
                            {stock !== null ? ` · Stock: ${stock}` : ''}
                          </p>
                        </div>
                        <span className="font-mono-num font-bold text-emerald-700 shrink-0">
                          {formatPEN(tp.revenue)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Exchange Quick Converter */}
          <div className="bg-white rounded-[26px] p-5 border border-neutral-200/75 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="font-display text-sm font-bold text-[#1c1917]">
                  Conversor Rápido PEN ↔ USD
                </h4>
                <p className="text-[11px] text-neutral-400 font-mono-num">
                  TC SUNAT: 1.00 USD = S/ {tipoCambio.toFixed(3)}
                </p>
              </div>
              <ArrowLeftRight className="w-4 h-4 text-neutral-400" />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex items-center justify-between bg-[#f7f6f4] border border-neutral-200 rounded-2xl px-3 py-2 focus-within:border-[#2c2825]">
                <span className="text-[11px] font-bold text-neutral-600">S/</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={displayedSoles}
                  onChange={(e) => {
                    setCalcActiveField('PEN');
                    setCalcSoles(e.target.value);
                  }}
                  className="w-full text-right font-mono-num text-sm font-bold text-[#1c1917] bg-transparent focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between bg-[#f7f6f4] border border-neutral-200 rounded-2xl px-3 py-2 focus-within:border-[#2c2825]">
                <span className="text-[11px] font-bold text-neutral-600">$</span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={displayedUsd}
                  onChange={(e) => {
                    setCalcActiveField('USD');
                    setCalcUsd(e.target.value);
                  }}
                  className="w-full text-right font-mono-num text-sm font-bold text-emerald-700 bg-transparent focus:outline-none"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Modal: Reporte Detallado de Utilidad Bruta */}
      {profitReportOpen &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setProfitReportOpen(false);
            }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 bg-black/55 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-3xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[calc(100dvh-3rem)] flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-100 flex items-center justify-between gap-3 shrink-0">
                <div>
                  <h3 className="font-display text-base font-bold text-[#1c1917]">
                    Reporte Detallado de Utilidad Bruta
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Desglose de rentabilidad sobre {metrics.ventasCount} ventas activas · TC S/{' '}
                    {tipoCambio.toFixed(3)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setProfitReportOpen(false)}
                  className="w-8 h-8 rounded-full hover:bg-neutral-100 text-neutral-500 flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/70 p-3.5">
                    <p className="text-[10px] text-neutral-500">Ventas Totales</p>
                    <p className="font-mono-num text-sm font-extrabold text-[#1c1917] mt-1">
                      {formatPEN(metrics.totalVendido)}
                    </p>
                    <p className="font-mono-num text-[10px] text-neutral-500">
                      {formatUSD(metrics.totalVendido, tipoCambio)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/70 p-3.5">
                    <p className="text-[10px] text-neutral-500">Costo Vendido (COGS)</p>
                    <p className="font-mono-num text-sm font-extrabold text-[#1c1917] mt-1">
                      {formatPEN(metrics.totalCostoMercaderia)}
                    </p>
                    <p className="font-mono-num text-[10px] text-neutral-500">
                      {formatUSD(metrics.totalCostoMercaderia, tipoCambio)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200/80 p-3.5">
                    <p className="text-[10px] text-emerald-800 font-semibold">Utilidad Bruta</p>
                    <p className="font-mono-num text-sm font-extrabold text-emerald-900 mt-1">
                      {formatPEN(metrics.utilidadBruta)}
                    </p>
                    <p className="font-mono-num text-[10px] text-emerald-700 font-semibold">
                      {formatUSD(metrics.utilidadBruta, tipoCambio)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/70 p-3.5">
                    <p className="text-[10px] text-neutral-500">Margen Promedio</p>
                    <p className="font-mono-num text-sm font-extrabold text-emerald-700 mt-1">
                      {metrics.margenPorcentaje.toFixed(1)}%
                    </p>
                    <p className="font-mono-num text-[10px] text-neutral-500">
                      Ticket: {formatPEN(metrics.ticketPromedio)}
                    </p>
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-bold text-[#1c1917] mb-2.5">
                    Rentabilidad por Producto Más Vendido
                  </h4>
                  {topProducts.length === 0 ? (
                    <p className="text-xs text-neutral-500 py-8 text-center bg-[#f7f6f4] rounded-2xl">
                      Aún no hay ventas activas para calcular rentabilidad por producto.
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-2xl border border-neutral-200/80">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#f9f8f6] border-b border-neutral-100 text-[11px] font-semibold text-neutral-500">
                            <th className="py-2.5 px-4">Producto</th>
                            <th className="py-2.5 px-3 text-center">Unid.</th>
                            <th className="py-2.5 px-3 text-right">Ingresos</th>
                            <th className="py-2.5 px-3 text-right">Costo</th>
                            <th className="py-2.5 px-4 text-right">Utilidad</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100">
                          {topProducts.map((tp) => {
                            const margin = tp.revenue > 0 ? (tp.profit / tp.revenue) * 100 : 0;
                            return (
                              <tr key={tp.cod_prod} className="hover:bg-[#faf9f7]">
                                <td className="py-2.5 px-4">
                                  <p className="font-semibold text-[#1c1917] truncate max-w-[240px]">
                                    {tp.nombre}
                                  </p>
                                  <p className="font-mono-num text-[10px] text-neutral-400">
                                    {tp.cod_prod}
                                  </p>
                                </td>
                                <td className="py-2.5 px-3 text-center font-mono-num font-bold text-[#1c1917]">
                                  {tp.qty}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono-num text-[#1c1917]">
                                  {formatPEN(tp.revenue)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono-num text-neutral-500">
                                  {formatPEN(tp.cost)}
                                </td>
                                <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                  <p className="font-mono-num font-bold text-emerald-700">
                                    {formatPEN(tp.profit)}
                                  </p>
                                  <p className="font-mono-num text-[10px] text-neutral-400">
                                    {margin.toFixed(1)}%
                                  </p>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              <div className="px-6 py-3.5 border-t border-neutral-100 bg-[#faf9f7] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setProfitReportOpen(false);
                      if (onOpenHistory) onOpenHistory('pos');
                      else onNavigate('pos');
                    }}
                    className="h-9 px-4 rounded-full bg-[#2c2825] hover:bg-[#1c1917] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Ir al Historial de Ventas</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfitReportOpen(false);
                      if (onOpenHistory) onOpenHistory('kardex');
                      else onNavigate('kardex');
                    }}
                    className="h-9 px-4 rounded-full bg-white hover:bg-neutral-100 border border-neutral-200 text-[#1c1917] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Ver Ingresos de Proveedores</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setProfitReportOpen(false)}
                  className="h-9 px-4 rounded-full bg-neutral-200 hover:bg-neutral-300 text-xs font-semibold text-[#1c1917] cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
