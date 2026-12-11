import React, { useState } from 'react';
import Card, { CardBody } from '../ui/Card.jsx';
import { getPalette, setPalette } from '../../utils/theme.js';
import { PALETTES } from '../../utils/palettes.js';

export default function ThemesTab() {
  const [selected, setSelected] = useState(getPalette);

  return (
    <Card>
      <CardBody>
        <fieldset>
          <legend className="text-lg font-semibold text-ink">Temas del sistema</legend>
          <p className="mt-1 text-sm text-ink-muted">
            La paleta se aplica al instante y se guarda en este navegador.
          </p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {PALETTES.map(({ id, name, swatches }) => (
              <label
                key={id}
                className={`flex cursor-pointer flex-col gap-3 rounded-xl border p-4 transition-colors hover:bg-surface-muted ${selected === id ? 'border-brand-600 bg-surface-muted dark:border-brand-300' : 'border-line'}`}
              >
                <span className="flex items-center gap-2.5 text-sm font-semibold text-ink">
                  <input
                    type="radio"
                    name="system-palette"
                    value={id}
                    checked={selected === id}
                    onChange={() => setSelected(setPalette(id))}
                    className="h-4 w-4 shrink-0"
                  />
                  {name}
                </span>
                <span aria-hidden="true" className="flex h-8 overflow-hidden rounded-md border border-line">
                  {swatches.map((color) => (
                    <span key={color} className="flex-1" style={{ backgroundColor: color }} />
                  ))}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </CardBody>
    </Card>
  );
}
