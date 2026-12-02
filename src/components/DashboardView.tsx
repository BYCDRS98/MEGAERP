import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import {
  ArrowRight,
  AlertTriangle,
  BarChart3,
  FileText,
  Package,
  ShoppingCart,
  Target,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  ActiveView,
  AlertSettings,
  CompraDoc,
  CotizacionDoc,
  ProductoDoc,
  SalesGoalSettings,
  VentaDoc,
} from '../types';
import {
  formatDateTime,
  formatPEN,
  formatUSD,
  getGoalForMonth,
  getMonthKey,
  isServiceProduct,
  toDateObj,
} from '../lib/utils';

interface DashboardViewProps {
  ventas: VentaDoc[];
  compras: CompraDoc[];
  productos: ProductoDoc[];
  cotizaciones: CotizacionDoc[];
  tipoCambio: number;
  alertSettings: AlertSettings;
  salesGoals: SalesGoalSettings;
  onNavigate: (view: ActiveView) => void;
  onOpenHistory?: (module: 'pos' | 'kardex' | 'cotizaciones') => void;
}

interface SalesChartPoint {
  key: string;
  label: string;
  fullLabel: string;
  total: number;
  count: number;
  goal?: number;
}

const SHORT_MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const formatCompactPEN = (value: number): string => {
  if (value >= 1000000) return `S/ ${(value / 1000000).toFixed(1)}M`;
  if (value >= 1000) return `S/ ${(value / 1000).toFixed(1)}k`;
  return `S/ ${Math.round(value)}`;
};

interface CustomChartTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: SalesChartPoint }>;
  tipoCambio: number;
}

const SalesTooltip: React.FC<CustomChartTooltipProps> = ({ active, payload, tipoCambio }) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;
  const goalPct =
    point.goal && point.goal > 0 ? Math.round((point.total / point.goal) * 100) : null;
  return (
    <div className="bg-white border border-neutral-200 rounded-xl px-3.5 py-2.5 shadow-lg text-xs">
      <p className="font-bold text-[#1c1917] capitalize">{point.fullLabel}</p>
      <p className="font-mono-num text-sm font-extrabold text-[#1c1917] mt-1">
        {formatPEN(point.total)}
      </p>
      <p className="font-mono-num text-[11px] text-neutral-500 mt-0.5">
        ≈ {formatUSD(point.total, tipoCambio)} USD · {point.count}{' '}
        {point.count === 1 ? 'venta' : 'ventas'}
      </p>
      {point.goal && point.goal > 0 && (
        <p className="font-mono-num text-[11px] text-neutral-600 mt-1 pt-1 border-t border-neutral-100">
          Meta: <strong className="text-[#1c1917]">{formatPEN(point.goal)}</strong> ({goalPct}%)
        </p>
      )}
    </div>
  );
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  ventas,
  compras,
  productos,
  cotizaciones,
  tipoCambio,
  alertSettings,
  salesGoals,
  onNavigate,
  onOpenHistory,
}) => {
  const lowStockThreshold = Math.max(0, Number(alertSettings?.lowStockThreshold ?? 5));
  const alertsEnabled = alertSettings?.lowStockNotificationsEnabled !== false;
  const currentMonthKey = getMonthKey(new Date());
  const currentMonthGoal = getGoalForMonth(salesGoals, currentMonthKey);
  const [chartMode, setChartMode] = useState<'daily' | 'monthly'>('daily');
  const [movementFilter, setMovementFilter] = useState<'all' | 'venta' | 'compra'>('all');
  const [profitReportOpen, setProfitReportOpen] = useState(false);

  const activeVentas = useMemo(
    () => ventas.filter((v) => v.estado !== 'anulada'),
    [ventas]
  );

  const activeCompras = useMemo(
    () => compras.filter((c) => c.estado !== 'anulada'),
    [compras]
  );

  const activeProducts = useMemo(
    () => productos.filter((p) => p.estado !== 'anulado'),
    [productos]
  );

  const physicalProducts = useMemo(
    () => activeProducts.filter((p) => !isServiceProduct(p)),
    [activeProducts]
  );

  const productCostLookup = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of productos) {
      map.set(p.cod_prod, Number(p.costo_compra) || 0);
    }
    return map;
  }, [productos]);

  // Core Executive KPIs
  const metrics = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    let totalVendido = 0;
    let ventasHoy = 0;
    let ventasMes = 0;
    let totalCostoMercaderia = 0;

    for (const v of activeVentas) {
      const amount = Number(v.total) || 0;
      const ms = toDateObj(v.fecha).getTime();
      totalVendido += amount;
      if (ms >= todayStart) ventasHoy += amount;
      if (ms >= monthStart) ventasMes += amount;

      for (const item of v.items || []) {
        const unitCost =
          item.costo_unitario !== undefined
            ? Number(item.costo_unitario) || 0
            : productCostLookup.get(item.cod_prod) || 0;
        totalCostoMercaderia += unitCost * (Number(item.cantidad) || 0);
      }
    }

    const utilidadBruta = Math.max(0, totalVendido - totalCostoMercaderia);
    const margenPorcentaje = totalVendido > 0 ? (utilidadBruta / totalVendido) * 100 : 0;
    const ticketPromedio = activeVentas.length > 0 ? totalVendido / activeVentas.length : 0;

    const valorizadoStock = physicalProducts.reduce(
      (acc, p) => acc + (Number(p.stock_actual) || 0) * (Number(p.costo_compra) || 0),
      0
    );
    const unidadesTotales = physicalProducts.reduce(
      (acc, p) => acc + (Number(p.stock_actual) || 0),
      0
    );
    const stockCritico = physicalProducts.filter(
      (p) => Number(p.stock_actual) <= lowStockThreshold
    ).length;

    const pendingQuotes = cotizaciones.filter((c) => c.estado === 'pendiente');
    const pendingQuotesTotal = pendingQuotes.reduce((acc, c) => acc + (Number(c.total) || 0), 0);

    return {
      totalVendido,
      ventasHoy,
      ventasMes,
      totalCostoMercaderia,
      utilidadBruta,
      margenPorcentaje,
      ticketPromedio,
      valorizadoStock,
      unidadesTotales,
      stockCritico,
      pendingQuotesCount: pendingQuotes.length,
      pendingQuotesTotal,
    };
  }, [activeVentas, physicalProducts, cotizaciones, productCostLookup, lowStockThreshold]);

  // Daily Sales Evolution (Last 14 Days) for Recharts
  const dailySeries = useMemo<SalesChartPoint[]>(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const points: SalesChartPoint[] = [];
    const indexByKey = new Map<string, number>();

    for (let i = 13; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      indexByKey.set(key, points.length);
      points.push({
        key,
        label: `${String(d.getDate()).padStart(2, '0')} ${SHORT_MONTHS[d.getMonth()]}`,
        fullLabel: d.toLocaleDateString('es-PE', {
          weekday: 'short',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        }),
        total: 0,
        count: 0,
      });
    }

    for (const v of activeVentas) {
      const d = toDateObj(v.fecha);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      const idx = indexByKey.get(key);
      if (idx !== undefined) {
        points[idx].total = Math.round((points[idx].total + (Number(v.total) || 0)) * 100) / 100;
        points[idx].count += 1;
      }
    }

    return points;
  }, [activeVentas]);

  // Monthly Sales Evolution (Last 12 Months) for Recharts
  const monthlySeries = useMemo<SalesChartPoint[]>(() => {
    const now = new Date();
    const points: SalesChartPoint[] = [];
    const indexByKey = new Map<string, number>();

    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      indexByKey.set(key, points.length);
      points.push({
        key,
        label: `${SHORT_MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(-2)}`,
        fullLabel: d.toLocaleDateString('es-PE', { month: 'long', year: 'numeric' }),
        total: 0,
        count: 0,
        goal: getGoalForMonth(salesGoals, key),
      });
    }

    for (const v of activeVentas) {
      const d = toDateObj(v.fecha);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const idx = indexByKey.get(key);
      if (idx !== undefined) {
        points[idx].total = Math.round((points[idx].total + (Number(v.total) || 0)) * 100) / 100;
        points[idx].count += 1;
      }
    }

    return points;
  }, [activeVentas, salesGoals]);

  const activeSeries = chartMode === 'daily' ? dailySeries : monthlySeries;
  const chartPeriodSummary = useMemo(() => {
    const total = activeSeries.reduce((acc, p) => acc + p.total, 0);
    const count = activeSeries.reduce((acc, p) => acc + p.count, 0);
    return { total, count };
  }, [activeSeries]);

  // Compact Recent Movements (Last 6)
  const recentMovements = useMemo(() => {
    const list: Array<{
      id: string;
      type: 'venta' | 'compra';
      title: string;
      subtitle: string;
      amount: number;
      date: VentaDoc['fecha'];
      ms: number;
    }> = [];

    for (const v of activeVentas) {
      const d = toDateObj(v.fecha);
      const docTag = v.numero_comprobante || v.metodo_pago || 'Venta';
      list.push({
        id: `v-${v.id}`,
        type: 'venta',
        title: v.cliente_nombre || 'Cliente Varios',
        subtitle: `${docTag} · ${(v.items || []).length} ítem(s)`,
        amount: Number(v.total) || 0,
        date: v.fecha,
        ms: d.getTime(),
      });
    }

    for (const c of activeCompras) {
      const d = toDateObj(c.fecha);
      list.push({
        id: `c-${c.id}`,
        type: 'compra',
        title: c.proveedor || 'Proveedor',
        subtitle: `${c.serie_comprobante || c.tipo_comprobante || 'Ingreso'} · ${(c.items || []).length} ítem(s)`,
        amount: Number(c.total) || 0,
        date: c.fecha,
        ms: d.getTime(),
      });
    }

    return list
      .filter((m) => (movementFilter === 'all' ? true : m.type === movementFilter))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 6);
  }, [activeVentas, activeCompras, movementFilter]);

  // Low-Stock Products (Top 5 most urgent)
  const criticalProducts = useMemo(
    () =>
      physicalProducts
        .filter((p) => Number(p.stock_actual) <= lowStockThreshold)
        .sort((a, b) => Number(a.stock_actual) - Number(b.stock_actual))
        .slice(0, 5),
    [physicalProducts, lowStockThreshold]
  );

  const monthGoalProgress =
    currentMonthGoal > 0 ? Math.min(100, Math.round((metrics.ventasMes / currentMonthGoal) * 100)) : 0;

  // Profitability breakdown for detail modal
  const topProducts = useMemo(() => {
    const map = new Map<
      string,
      { cod_prod: string; nombre: string; qty: number; revenue: number; cost: number; profit: number }
    >();
    for (const v of activeVentas) {
      for (const it of v.items || []) {
        const qty = Number(it.cantidad) || 0;
        const rev = qty * (Number(it.precio_unitario) || 0);
        const unitCost =
          it.costo_unitario !== undefined
            ? Number(it.costo_unitario) || 0
            : productCostLookup.get(it.cod_prod) || 0;
        const cost = unitCost * qty;
        const current = map.get(it.cod_prod);
        if (current) {
          current.qty += qty;
          current.revenue += rev;
          current.cost += cost;
          current.profit += rev - cost;
        } else {
          map.set(it.cod_prod, {
            cod_prod: it.cod_prod,
            nombre: it.producto,
            qty,
            revenue: rev,
            cost,
            profit: rev - cost,
          });
        }
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.profit - a.profit)
      .slice(0, 8);
  }, [activeVentas, productCostLookup]);

  return (
    <div className="view-enter space-y-5">
      {/* ROW 1: 3 CLEAN EXECUTIVE KPI CARDS (SINGLE-LEVEL DEPTH, PURE LIGHT SURFACES) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* KPI 1: Ventas Totales */}
        <section className="bg-white rounded-[24px] p-5 border border-neutral-200/80 shadow-2xs flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-neutral-500">Ventas Totales</p>
              <p className="font-display text-2xl sm:text-[28px] font-extrabold font-mono-num tracking-tight text-[#1c1917] mt-1.5 leading-none">
                {formatPEN(metrics.totalVendido)}
              </p>
              <p className="text-xs font-mono-num text-neutral-500 mt-1.5">
                ≈ {formatUSD(metrics.totalVendido, tipoCambio)} USD · Hoy:{' '}
                <strong className="text-[#1c1917]">{formatPEN(metrics.ventasHoy)}</strong>
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#f7f6f4] border border-neutral-200/80 text-[#1c1917] flex items-center justify-center shrink-0">
              <ShoppingCart className="w-4 h-4" />
            </div>
          </div>

          {currentMonthGoal > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-neutral-500 inline-flex items-center gap-1 font-medium">
                  <Target className="w-3 h-3 text-neutral-500" />
                  Meta del mes ({formatPEN(currentMonthGoal)})
                </span>
                <span
                  className={`font-mono-num font-bold ${
                    monthGoalProgress >= 100 ? 'text-emerald-700' : 'text-[#1c1917]'
                  }`}
                >
                  {monthGoalProgress}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-neutral-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    monthGoalProgress >= 100 ? 'bg-emerald-600' : 'bg-[#2c2825]'
                  }`}
                  style={{ width: `${monthGoalProgress}%` }}
                />
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-neutral-100 flex items-center justify-between gap-2 text-xs">
            <span className="text-neutral-500 font-mono-num">
              {activeVentas.length} {activeVentas.length === 1 ? 'venta' : 'ventas'} · Mes:{' '}
              <strong className="text-[#1c1917]">{formatPEN(metrics.ventasMes)}</strong>
            </span>
            <button
              type="button"
              onClick={() => onNavigate('pos')}
              className="font-bold text-[#1c1917] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>Nueva Venta</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>

        {/* KPI 2: Utilidad Bruta */}
        <section className="bg-white rounded-[24px] p-5 border border-neutral-200/80 shadow-2xs flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-neutral-500">Utilidad Bruta</p>
              <p className="font-display text-2xl sm:text-[28px] font-extrabold font-mono-num tracking-tight text-[#1c1917] mt-1.5 leading-none">
                {formatPEN(metrics.utilidadBruta)}
              </p>
              <p className="text-xs font-mono-num text-neutral-500 mt-1.5">
                Margen:{' '}
                <strong className="text-emerald-700">{metrics.margenPorcentaje.toFixed(1)}%</strong> ·
                Ticket: <strong className="text-[#1c1917]">{formatPEN(metrics.ticketPromedio)}</strong>
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#f7f6f4] border border-neutral-200/80 text-[#1c1917] flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>

          <div className="pt-3 border-t border-neutral-100 flex items-center justify-between gap-2 text-xs">
            <span className="text-neutral-500 font-mono-num">
              Costo vendido: {formatPEN(metrics.totalCostoMercaderia)}
            </span>
            <button
              type="button"
              onClick={() => setProfitReportOpen(true)}
              className="font-bold text-[#1c1917] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>Ver Detalle</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>

        {/* KPI 3: Stock Valorizado */}
        <section className="bg-white rounded-[24px] p-5 border border-neutral-200/80 shadow-2xs flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-neutral-500">Stock Valorizado</p>
              <p className="font-display text-2xl sm:text-[28px] font-extrabold font-mono-num tracking-tight text-[#1c1917] mt-1.5 leading-none">
                {formatPEN(metrics.valorizadoStock)}
              </p>
              <p className="text-xs font-mono-num text-neutral-500 mt-1.5">
                {physicalProducts.length} SKUs · {metrics.unidadesTotales.toLocaleString('es-PE')}{' '}
                unidades
              </p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-[#f7f6f4] border border-neutral-200/80 text-[#1c1917] flex items-center justify-center shrink-0">
              <Package className="w-4 h-4" />
            </div>
          </div>

          <div className="pt-3 border-t border-neutral-100 flex items-center justify-between gap-2 text-xs">
            <span
              className={`font-semibold inline-flex items-center gap-1 ${
                !alertsEnabled
                  ? 'text-neutral-500'
                  : metrics.stockCritico > 0
                  ? 'text-amber-700'
                  : 'text-emerald-700'
              }`}
            >
              {alertsEnabled && metrics.stockCritico > 0 && (
                <AlertTriangle className="w-3.5 h-3.5" />
              )}
              {!alertsEnabled
                ? `Alertas desactivadas (umbral ≤ ${lowStockThreshold})`
                : metrics.stockCritico > 0
                ? `${metrics.stockCritico} con stock bajo (≤ ${lowStockThreshold})`
                : 'Stock saludable'}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('kardex')}
              className="font-bold text-[#1c1917] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>Kardex</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      </div>

      {/* ROW 2: FEATURED RECHARTS SALES EVOLUTION (DAILY & MONTHLY) */}
      <section className="bg-white rounded-[26px] p-5 md:p-6 border border-neutral-200/80 shadow-2xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#2c2825]" />
              <h2 className="font-display text-base font-bold text-[#1c1917]">
                Evolución de Ventas
              </h2>
            </div>
            <p className="text-xs text-neutral-500 mt-0.5">
              {chartMode === 'daily' ? 'Últimos 14 días' : 'Últimos 12 meses'} · Total del período:{' '}
              <strong className="font-mono-num text-[#1c1917]">
                {formatPEN(chartPeriodSummary.total)}
              </strong>{' '}
              ({chartPeriodSummary.count} {chartPeriodSummary.count === 1 ? 'venta' : 'ventas'})
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-[#f7f6f4] border border-neutral-200/80 rounded-xl self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setChartMode('daily')}
              className={`h-8 px-3.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                chartMode === 'daily'
                  ? 'bg-[#2c2825] text-white shadow-2xs'
                  : 'text-neutral-600 hover:text-[#1c1917]'
              }`}
            >
              Ventas Diarias
            </button>
            <button
              type="button"
              onClick={() => setChartMode('monthly')}
              className={`h-8 px-3.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                chartMode === 'monthly'
                  ? 'bg-[#2c2825] text-white shadow-2xs'
                  : 'text-neutral-600 hover:text-[#1c1917]'
              }`}
            >
              Ventas Mensuales
            </button>
          </div>
        </div>

        <div className="h-[270px] w-full">
          {chartPeriodSummary.count === 0 ? (
            <div className="h-full rounded-2xl bg-[#faf9f7] border border-dashed border-neutral-200 flex flex-col items-center justify-center text-center px-4">
              <BarChart3 className="w-7 h-7 text-neutral-300 mb-2" />
              <p className="text-xs font-semibold text-neutral-600">
                Aún no hay ventas registradas en este período
              </p>
              <p className="text-[11px] text-neutral-400 mt-0.5">
                Cuando emitas ventas en el POS, verás aquí la evolución{' '}
                {chartMode === 'daily' ? 'diaria' : 'mensual'}.
              </p>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              {chartMode === 'daily' ? (
                <AreaChart data={dailySeries} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="salesDailyFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2c2825" stopOpacity={0.18} />
                      <stop offset="95%" stopColor="#2c2825" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eceae6" />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#78716c', fontSize: 11 }}
                    dy={6}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#78716c', fontSize: 11 }}
                    tickFormatter={(v) => formatCompactPEN(Number(v) || 0)}
                    width={64}
                  />
                  <Tooltip content={<SalesTooltip tipoCambio={tipoCambio} />} />
                  <Area
                    type="monotone"
                    dataKey="total"
                    stroke="#2c2825"
                    strokeWidth={2.5}
                    fill="url(#salesDailyFill)"
                    activeDot={{ r: 5, fill: '#2c2825', stroke: '#ffffff', strokeWidth: 2 }}
                  />
                </AreaChart>
              ) : (
                <BarChart data={monthlySeries} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eceae6" />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#78716c', fontSize: 11 }}
                    dy={6}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#78716c', fontSize: 11 }}
                    tickFormatter={(v) => formatCompactPEN(Number(v) || 0)}
                    width={64}
                  />
                  <Tooltip
                    cursor={{ fill: '#f7f6f4' }}
                    content={<SalesTooltip tipoCambio={tipoCambio} />}
                  />
                  {currentMonthGoal > 0 && (
                    <ReferenceLine
                      y={currentMonthGoal}
                      stroke="#16a34a"
                      strokeDasharray="4 4"
                      strokeWidth={1.5}
                      label={{
                        value: `Meta ${formatCompactPEN(currentMonthGoal)}`,
                        position: 'insideTopRight',
                        fill: '#15803d',
                        fontSize: 11,
                        fontWeight: 700,
                      }}
                    />
                  )}
                  <Bar dataKey="total" fill="#2c2825" radius={[8, 8, 0, 0]} maxBarSize={42} />
                </BarChart>
              )}
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* ROW 3: FOCUSED 2-COLUMN OPERATIONAL SUMMARY */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT (7 cols): Movimientos Recientes */}
        <section className="xl:col-span-7 bg-white rounded-[26px] p-5 border border-neutral-200/80 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-[#1c1917]">
                Movimientos Recientes
              </h3>
              <p className="text-xs text-neutral-500">Últimas ventas e ingresos registrados</p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#f7f6f4] border border-neutral-200/80 rounded-xl text-[11px]">
              {(
                [
                  { id: 'all', label: 'Todos' },
                  { id: 'venta', label: 'Ventas' },
                  { id: 'compra', label: 'Ingresos' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMovementFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-colors cursor-pointer ${
                    movementFilter === tab.id
                      ? 'bg-white text-[#1c1917] shadow-2xs'
                      : 'text-neutral-500 hover:text-[#1c1917]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {recentMovements.length === 0 ? (
            <div className="py-10 text-center text-xs text-neutral-500 bg-[#faf9f7] rounded-2xl border border-dashed border-neutral-200">
              No hay movimientos recientes registrados.
            </div>
          ) : (
            <div className="divide-y divide-neutral-100">
              {recentMovements.map((m) => (
                <div
                  key={m.id}
                  onClick={() => {
                    if (onOpenHistory) onOpenHistory(m.type === 'venta' ? 'pos' : 'kardex');
                    else onNavigate(m.type === 'venta' ? 'pos' : 'kardex');
                  }}
                  className="py-3 flex items-center justify-between gap-3 hover:bg-[#faf9f7] -mx-2 px-2 rounded-xl transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                          m.type === 'venta'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-neutral-100 text-neutral-700'
                        }`}
                      >
                        {m.type === 'venta' ? 'Venta' : 'Ingreso'}
                      </span>
                      <p className="text-xs font-bold text-[#1c1917] truncate">{m.title}</p>
                    </div>
                    <p className="text-[11px] text-neutral-500 mt-0.5 truncate">
                      {m.subtitle} · {formatDateTime(m.date)}
                    </p>
                  </div>
                  <p className="font-mono-num text-xs font-extrabold text-[#1c1917] shrink-0">
                    {formatPEN(m.amount)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* RIGHT (5 cols): Reposición Prioritaria + Cotizaciones Pendientes */}
        <div className="xl:col-span-5 space-y-4">
          <section className="bg-white rounded-[26px] p-5 border border-neutral-200/80 shadow-2xs space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-[#1c1917]">
                  Reposición Prioritaria
                </h3>
                <p className="text-xs text-neutral-500">
                  Productos con {lowStockThreshold} o menos unidades
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('kardex')}
                className="text-xs font-semibold text-neutral-600 hover:text-[#1c1917] cursor-pointer"
              >
                Ver todo
              </button>
            </div>

            {criticalProducts.length === 0 ? (
              <div className="py-8 text-center text-xs text-neutral-500 bg-[#faf9f7] rounded-2xl border border-dashed border-neutral-200">
                Sin productos en nivel crítico de stock.
              </div>
            ) : (
              <div className="divide-y divide-neutral-100">
                {criticalProducts.map((p) => (
                  <div key={p.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#1c1917] truncate">{p.producto}</p>
                      <p className="text-[11px] font-mono-num text-neutral-500">
                        {p.cod_prod} ·{' '}
                        <span
                          className={`font-bold ${
                            Number(p.stock_actual) === 0 ? 'text-red-600' : 'text-amber-700'
                          }`}
                        >
                          Stock: {p.stock_actual}
                        </span>
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Compact Pending Quotations Bar */}
          <section className="bg-white rounded-[22px] p-4 border border-neutral-200/80 shadow-2xs flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#f7f6f4] border border-neutral-200/80 text-[#1c1917] flex items-center justify-center shrink-0">
                <FileText className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#1c1917] truncate">
                  Cotizaciones Pendientes ({metrics.pendingQuotesCount})
                </p>
                <p className="text-[11px] font-mono-num text-neutral-500 truncate">
                  En seguimiento: {formatPEN(metrics.pendingQuotesTotal)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (onOpenHistory) onOpenHistory('cotizaciones');
                else onNavigate('cotizaciones');
              }}
              className="h-8 px-3.5 rounded-lg bg-[#f7f6f4] hover:bg-[#2c2825] text-[#1c1917] hover:text-white border border-neutral-200 hover:border-[#2c2825] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0 whitespace-nowrap"
            >
              <span>Revisar</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </section>
        </div>
      </div>

      {/* PROFIT DETAIL MODAL */}
      {profitReportOpen &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setProfitReportOpen(false);
            }}
            className="fixed inset-0 z-[105] flex items-center justify-center p-4 sm:p-6 bg-black/50 backdrop-blur-xs overflow-y-auto"
          >
            <div className="w-full max-w-3xl mx-auto my-auto bg-white rounded-3xl shadow-2xl border border-neutral-200 max-h-[calc(100dvh-3rem)] flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-200 bg-white flex items-center justify-between gap-3 shrink-0">
                <div>
                  <h3 className="font-display text-base font-bold text-[#1c1917]">
                    Reporte de Utilidad Bruta y Rentabilidad
                  </h3>
                  <p className="text-xs text-neutral-500">
                    Desglose basado en ventas activas y costo registrado por producto
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setProfitReportOpen(false)}
                  className="w-8 h-8 rounded-full hover:bg-neutral-100 text-neutral-500 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 p-3.5">
                    <p className="text-[11px] text-neutral-500">Ingresos</p>
                    <p className="font-mono-num text-sm font-extrabold text-[#1c1917] mt-1">
                      {formatPEN(metrics.totalVendido)}
                    </p>
                    <p className="font-mono-num text-[10px] text-neutral-500">
                      {formatUSD(metrics.totalVendido, tipoCambio)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 p-3.5">
                    <p className="text-[11px] text-neutral-500">Costo Vendido</p>
                    <p className="font-mono-num text-sm font-extrabold text-[#1c1917] mt-1">
                      {formatPEN(metrics.totalCostoMercaderia)}
                    </p>
                    <p className="font-mono-num text-[10px] text-neutral-500">
                      {formatUSD(metrics.totalCostoMercaderia, tipoCambio)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 p-3.5">
                    <p className="text-[11px] text-neutral-500">Utilidad Bruta</p>
                    <p className="font-mono-num text-sm font-extrabold text-emerald-700 mt-1">
                      {formatPEN(metrics.utilidadBruta)}
                    </p>
                    <p className="font-mono-num text-[10px] text-neutral-500">
                      {formatUSD(metrics.utilidadBruta, tipoCambio)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#f7f6f4] border border-neutral-200/80 p-3.5">
                    <p className="text-[11px] text-neutral-500">Margen Promedio</p>
                    <p className="font-mono-num text-sm font-extrabold text-[#1c1917] mt-1">
                      {metrics.margenPorcentaje.toFixed(1)}%
                    </p>
                    <p className="font-mono-num text-[10px] text-neutral-500">
                      Ticket: {formatPEN(metrics.ticketPromedio)}
                    </p>
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-bold text-[#1c1917] mb-2.5">
                    Productos Más Rentables
                  </h4>
                  {topProducts.length === 0 ? (
                    <p className="text-xs text-neutral-500 py-8 text-center bg-[#faf9f7] rounded-2xl">
                      Aún no hay ventas activas para calcular rentabilidad por producto.
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-2xl border border-neutral-200/80">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#faf9f7] border-b border-neutral-100 text-[11px] font-semibold text-neutral-500">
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

              <div className="px-6 py-3.5 border-t border-neutral-100 bg-[#faf9f7] flex items-center justify-between gap-2 shrink-0">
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
