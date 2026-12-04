import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const update = vi.fn();
vi.mock('../src/api/client.js', () => ({
  settings: { update: (...a) => update(...a) },
  categoryPrices: { summary: vi.fn(async () => ({})), importWholesale: vi.fn() },
}));
vi.mock('../src/utils/confirmDialog.jsx', () => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn(), promise: (p) => p } }));
vi.mock('../src/utils/soundPlayer.js', () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn() }));

import toast from 'react-hot-toast';
import CustomerPricingTab from '../src/components/settings/CustomerPricingTab.jsx';

const profile = { customerCategories: ['General', 'VIP'], pricing: { categoryDiscounts: { VIP: 10 }, maxDiscountPercent: 5 } };
beforeEach(() => { update.mockReset(); toast.error.mockClear(); });

describe('CustomerPricingTab', () => {
  it('renombrar conserva el descuento aunque el nombre pase por vacío', () => {
    render(<CustomerPricingTab profile={profile} canEdit onSaved={() => {}} setDirty={() => {}} />);
    fireEvent.change(screen.getByLabelText('Categoría VIP'), { target: { value: '' } });
    fireEvent.change(screen.getAllByLabelText(/^Categoría/)[1], { target: { value: 'Gold' } });
    expect(screen.getByLabelText('Descuento de Gold').value).toBe('10');
  });

  it('un nombre repetido da error y no guarda', () => {
    render(<CustomerPricingTab profile={profile} canEdit onSaved={() => {}} setDirty={() => {}} />);
    fireEvent.change(screen.getByLabelText('Categoría VIP'), { target: { value: 'general' } });
    fireEvent.click(screen.getByText('Guardar categorías y precios'));
    expect(toast.error).toHaveBeenCalledWith('Hay dos categorías con el mismo nombre');
    expect(update).not.toHaveBeenCalled();
  });
});
