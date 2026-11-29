// Línea de sucursal de los documentos impresos: "Sucursal: <nombre> — <dirección> — <teléfono>".
// Solo sale cuando la empresa tiene más de una sucursal activa; las partes vacías se omiten.
export const branchLine = (branch, activeBranchCount) => {
  if (!branch?.name || !(activeBranchCount > 1)) return null;
  const a = branch.address;
  const address = a && typeof a === 'object' ? Object.values(a).filter(Boolean).join(', ') : a;
  return ['Sucursal: ' + branch.name, address, branch.phone].filter(Boolean).join(' — ');
};

// Las sucursales activas las fija la app al cargar (App.jsx), así cada impresión no necesita recibirlas.
let known = { branches: [], count: 0 };
// count: sucursales activas de la empresa (un usuario de sucursal solo recibe la suya, por eso viene aparte)
export const setPrintBranches = (activeBranches, count) => {
  known = { branches: activeBranches || [], count: count ?? (activeBranches || []).length };
};

// docData es una factura o un envío: trae `branch` o al menos `branchId` (la factura recién creada)
export const printBranchLine = (docData) =>
  branchLine(docData?.branch || known.branches.find((b) => b.id === docData?.branchId), known.count);
