import { formatInternalNumber, takeInternalNumber } from './internalNumbering.js';

export const formatEmployeeId = value => formatInternalNumber('EMP', 5, value);

export const nextEmployeeId = (tx, companyId) => takeInternalNumber(tx, companyId, 'employees');
