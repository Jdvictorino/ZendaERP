import React from 'react';
import { render } from '@testing-library/react';
import { vi } from 'vitest';

const update = vi.fn(async (body) => body);
vi.mock('../src/api/client.js', () => ({ settings: { update: (...a) => update(...a) } }));

let save;
vi.mock('../src/components/modals/ProfileModal.jsx', () => ({ default: ({ onSave }) => { save = onSave; return null; } }));

const { default: CompanyProfileViewSQL } = await import('../src/views/CompanyProfileViewSQL.jsx');

it('guardar el perfil manda solo los datos de la empresa, no copias de otros ajustes', async () => {
  render(<CompanyProfileViewSQL companyProfile={{}} setView={() => {}} />);
  await save({
    name: 'Colmado', rnc: '101', phone: '809', email: 'a@b.do', address: { city: 'SD' }, logo: 'x', bankDetails: { bank: 'BHD' },
    currency: 'USD', notifications: { sound: {} }, pricing: { maxDiscountPercent: 9 }, allowCustomization: false,
    customerCategories: ['General'], ncf: { B01: 1 }, orderMode: 'distributor',
  });
  expect(Object.keys(update.mock.calls[0][0]).sort()).toEqual(['address', 'bankDetails', 'email', 'logo', 'name', 'phone', 'rnc']);
});
