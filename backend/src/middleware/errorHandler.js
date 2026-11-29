// Manejo de errores global (express): traduce errores de Zod, JWT y Prisma a respuestas en español.

// Bloqueo cruzado o conflicto de escritura: Prisma lo da como P2034; desde una consulta SQL directa llega el 40P01 de Postgres
const isConflict = (err) => err.code === 'P2034' || err.meta?.code === '40P01' || /\b40P01\b|deadlock detected/i.test(err.message || '');

export function errorHandler(err, req, res, next) {
  console.error('Error:', err);

  if (err.name === 'ZodError') {
    return res.status(400).json({
      error: 'Datos inválidos',
      details: err.errors
    });
  }

  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({ error: 'Token inválido' });
  }

  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({ error: 'Token expirado' });
  }

  if (err.code === 'P2002') {
    return res.status(409).json({ error: 'El registro ya existe' });
  }

  if (err.code === 'P2003') {
    return res.status(409).json({ error: 'No se puede eliminar: está en uso en otros registros (por ejemplo, órdenes de compra).' });
  }

  if (err.code === 'P2025') {
    return res.status(404).json({ error: 'Registro no encontrado' });
  }

  if (isConflict(err)) {
    return res.status(409).json({ error: 'Hubo un cruce con otra operación; intenta de nuevo.' });
  }

  res.status(err.status || 500).json({
    error: err.message || 'Error interno del servidor'
  });
}
