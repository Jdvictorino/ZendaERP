/**
 * ShiftsView - Versión migrada a PostgreSQL API
 */

import React, { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Trash2, Loader2, AlertTriangle, Clock } from 'lucide-react';
import Card, { CardBody } from '../components/ui/Card.jsx';
import { badgeClass } from '../components/ui/Badge.jsx';
import Button from '../components/ui/Button.jsx';
import { formatCurrency } from '../utils/formatCurrency.js';

// API PostgreSQL
import { useApiCrud } from '../hooks/useApi.js';
import { confirmDialog } from '../utils/confirmDialog.jsx';
import PageSkeleton from '../components/ui/Skeleton.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import BranchFilter, { useBranchFilter } from '../components/ui/BranchFilter.jsx';
import FilterBar, { DateRangeField, FilterField, SearchField } from '../components/ui/FilterBar.jsx';
import CloseShiftModal from '../components/modals/CloseShiftModal.jsx';
import { invoices as invoicesApi } from '../api/client.js';

const isBarberShift = (s) => !!s?.registerId?.startsWith('barber:');
// "Barbero <nombre>" en lugar del barber:<uuid> crudo
const registerLabel = (s) => (isBarberShift(s) ? `Barbero ${s.user?.firstName || ''} ${s.user?.lastName || ''}`.trim() : s?.registerId || '');

export default function ShiftsViewSQL({ companyProfile, currentUserProfile }) {
  const currency = companyProfile?.currency || 'USD';
  const [branchId, setBranchId] = useBranchFilter('shifts');
  // includeBarbers: sin él el servidor oculta los turnos de barbero (así el POS no los toma por la caja)
  const { data: cashShifts, loading, error, remove, refetch } = useApiCrud('/shifts', { params: { includeBarbers: 1, ...(branchId ? { branchId } : {}) } });
  const [closing, setClosing] = useState(null);
  const [closingInvoices, setClosingInvoices] = useState([]);
  // El cuadre del barbero necesita los cobros hechos en su turno
  const startClosing = async (s) => {
    try { setClosingInvoices((await invoicesApi.list({ paymentShiftId: s.id })).data || []); setClosing(s); }
    catch (e) { toast.error(e?.message || 'No se pudieron cargar los cobros del turno.'); }
  };
  
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [registerId, setRegisterId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const role = (currentUserProfile?.role || '').toLowerCase();
  const isAdminUser = role === 'admin';
  const canCloseBarber = isAdminUser || role === 'manager'; // el servidor deja cerrar el turno de un barbero a admin y gerente
  const hasActions = isAdminUser || canCloseBarber;

  const parseDate = (value) => {
    if (!value) return null;
    if (value instanceof Date) return value;
    if (value?.seconds) return new Date(value.seconds * 1000);
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  };

  const filtered = useMemo(() => {
    let rows = [...(cashShifts || [])];
    if (status) rows = rows.filter(s => (s.status || '').toLowerCase() === status.toLowerCase());
    if (registerId) rows = rows.filter(s => (s.registerId || '') === registerId);
    if (q.trim()) rows = rows.filter(s => (s.openedBy || '').includes(q) || (s.closedBy || '').includes(q));
    if (fromDate) {
      const ts = new Date(fromDate).getTime();
      rows = rows.filter(s => {
        const openedAt = parseDate(s.openedAt);
        return openedAt ? openedAt.getTime() >= ts : true;
      });
    }
    if (toDate) {
      const ts = new Date(toDate).getTime() + 86400000 - 1;
      rows = rows.filter(s => {
        const openedAt = parseDate(s.openedAt);
        return openedAt ? openedAt.getTime() <= ts : true;
      });
    }
    return rows.sort((a, b) => {
      const dateA = parseDate(a.openedAt);
      const dateB = parseDate(b.openedAt);
      return (dateB?.getTime() || 0) - (dateA?.getTime() || 0);
    });
  }, [cashShifts, status, registerId, q, fromDate, toDate]);

  const exportCSV = () => {
    const headers = ['Estado','Apertura','Cierre','Caja','Abierto Por','Cerrado Por','Fondo','Esperado','Contado','Dif','Ventas Efectivo','Tarjeta','Transfer/Cheque','Crédito'];
    const lines = [headers.join(',')];
    filtered.forEach(s => {
      const p = s.paymentsTotals || {}; 
      const fmt = (v) => String(v ?? '').replace(/[,\n]/g, '');
      const openedAt = parseDate(s.openedAt);
      const closedAt = parseDate(s.closedAt);
      lines.push([
        s.status,
        openedAt ? openedAt.toLocaleString() : '',
        closedAt ? closedAt.toLocaleString() : '',
        registerLabel(s),
        s.openedBy || '',
        s.closedBy || '',
        s.openingAmount || 0,
        s.efectivoEsperado || 0,
        s.closingAmount || 0,
        s.diferencia || 0,
        p.efectivo || 0,
        p.tarjeta || 0,
        p.chequeTransferencia || 0,
        p.credito || 0,
      ].map(fmt).join(','));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `turnos_${Date.now()}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const registers = companyProfile?.cash?.registers || [];
  const barberRegisters = [...new Map((cashShifts || []).filter(isBarberShift).map(s => [s.registerId, registerLabel(s)])).entries()];

  const handleDeleteShift = async (shift) => {
    if (!isAdminUser) return;
    if (!shift?.id) return;
    const confirmed = await confirmDialog('Esta acción no se puede deshacer.', { title: '¿Eliminar este turno de caja?', confirmText: 'Eliminar' });
    if (!confirmed) return;
    try {
      await remove(shift.id);
      toast.success('Turno eliminado.');
    } catch (err) {
      console.error('Error deleting shift:', err);
      toast.error('No se pudo eliminar el turno.');
    }
  };

  // Estados de carga y error
  if (loading) {
    return (
      <PageSkeleton kpis={0} label="Cargando turnos..." />
    );
  }

  if (error) {
    return (
      <div className="flex justify-center items-center h-64">
        <AlertTriangle className="text-red-500" size={48} />
        <p className="ml-4 text-red-500">Error: {error}</p>
        <Button variant="primary" onClick={refetch} className="ml-4">Reintentar</Button>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:justify-between items-start sm:items-center mb-6 gap-2">
        <h2 className="page-title">
          Turnos de Caja
        </h2>
        <div className="flex items-center gap-2">
          <BranchFilter value={branchId} onChange={setBranchId} />
          <Button variant="secondary" onClick={exportCSV}>Exportar CSV</Button>
        </div>
      </div>
      <FilterBar
        className="mb-4"
        count={filtered.length}
        total={(cashShifts || []).length}
        noun="turnos"
        active={!!(q || status || registerId || fromDate || toDate)}
        onClear={() => { setQ(''); setStatus(''); setRegisterId(''); setFromDate(''); setToDate(''); }}
      >
        <SearchField value={q} onChange={setQ} placeholder="Nombre del usuario" />
        <FilterField label="Estado" className="w-full sm:w-40">
          <select className="input-base" value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">Todos</option>
            <option value="open">Abiertos</option>
            <option value="closed">Cerrados</option>
          </select>
        </FilterField>
        <FilterField label="Caja" className="w-full sm:w-44">
          <select className="input-base" value={registerId} onChange={e => setRegisterId(e.target.value)}>
            <option value="">Todas las cajas</option>
            {registers.map(r => <option key={r.id} value={r.id}>{r.name || r.id}</option>)}
            {barberRegisters.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </FilterField>
        <DateRangeField from={fromDate} to={toDate} onFromChange={setFromDate} onToChange={setToDate} />
      </FilterBar>
      <Card>
        <CardBody className="overflow-x-auto">
          <table className="w-full text-left min-w-[1000px]">
            <thead>
              <tr className="border-b bg-gray-50/60">
                <th className="p-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Estado</th>
                <th className="p-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Apertura</th>
                <th className="p-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Cierre</th>
                <th className="p-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Caja</th>
                <th className="p-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Fondo</th>
                <th className="p-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Esperado</th>
                <th className="p-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Contado</th>
                <th className="p-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Diferencia</th>
                <th className="p-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">Ventas (Efe/Tar/Trf/Cr)</th>
                {hasActions && (
                  <th className="p-3 text-xs font-semibold uppercase tracking-wide text-ink-muted text-right">Acciones</th>
                )}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={hasActions ? 10 : 9} className="p-0"><EmptyState icon={Clock} title="No hay turnos registrados" description="Los turnos aparecen aquí cuando un cajero abre la caja." /></td>
                </tr>
              ) : (
                filtered.map(s => {
                  const openedAt = parseDate(s.openedAt);
                  const closedAt = parseDate(s.closedAt);
                  return (
                    <tr key={s.id} className="border-b hover:bg-surface-muted">
                      <td className="p-3"><span className={badgeClass(s.status === 'open' ? 'warning' : 'success')}>{s.status === 'open' ? 'Abierto' : s.status === 'closed' ? 'Cerrado' : s.status}</span></td>
                      <td className="p-3">{openedAt ? openedAt.toLocaleString() : ''}</td>
                      <td className="p-3">{closedAt ? closedAt.toLocaleString() : ''}</td>
                      <td className="p-3 font-mono text-sm">{registerLabel(s) || '-'}</td>
                      <td className="p-3">{formatCurrency(s.openingAmount || 0, currency)}</td>
                      <td className="p-3">{formatCurrency(s.efectivoEsperado || 0, currency)}</td>
                      <td className="p-3">{formatCurrency(s.closingAmount || 0, currency)}</td>
                      <td className={`p-3 ${s.diferencia ? 'font-bold' : ''}`}>{formatCurrency(s.diferencia || 0, currency)}</td>
                      <td className="p-3 text-sm">
                        {formatCurrency(s?.paymentsTotals?.efectivo || 0, currency)} /
                        {formatCurrency(s?.paymentsTotals?.tarjeta || 0, currency)} /
                        {formatCurrency(s?.paymentsTotals?.chequeTransferencia || 0, currency)} /
                        {formatCurrency(s?.paymentsTotals?.credito || 0, currency)}
                      </td>
                      {hasActions && (
                        <td className="p-3 text-right">
                          {canCloseBarber && s.status === 'open' && isBarberShift(s) && (
                            <Button variant="secondary" size="sm" className="mr-2" onClick={() => startClosing(s)}>Cerrar turno</Button>
                          )}
                          {isAdminUser && <Button
                            variant="danger"
                            size="sm"
                            onClick={() => handleDeleteShift(s)}
                            title="Eliminar turno"
                          >
                            <Trash2 size={16} className="mr-2" />
                            Eliminar
                          </Button>}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </CardBody>
      </Card>
      {closing && (
        <CloseShiftModal openShift={closing} registerId={registerLabel(closing)} movements={closing.movements || []} invoices={closingInvoices}
          companyProfile={companyProfile} currentUserProfile={currentUserProfile}
          onClose={(done) => { setClosing(null); if (done) refetch(); }} />
      )}
    </div>
  );
}
