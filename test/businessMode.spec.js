import { expect, it } from 'vitest';
import { BUSINESS_TYPES } from '../src/components/registration/validation.js';

it('el registro solo ofrece rubros vigentes', () => {
  const types = BUSINESS_TYPES.flatMap(group => group.options.map(([value]) => value));
  expect(types).toContain('restaurante');
  expect(types).toContain('ferreteria');
  expect(types).not.toContain('salon');
  expect(types).not.toContain('barberia');
});
