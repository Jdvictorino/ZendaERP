import React, { useState } from 'react';
import Button from '../ui/Button.jsx';
import Card, { CardBody } from '../ui/Card.jsx';
import CustomThemeModal from './CustomThemeModal.jsx';
import { getCustomPalette, getPalette, saveCustomPalette, setPalette } from '../../utils/theme.js';
import { PALETTES } from '../../utils/palettes.js';

export default function ThemesTab() {
  const [selected, setSelected] = useState(getPalette);
  const [custom, setCustom] = useState(getCustomPalette);
  const [isEditing, setIsEditing] = useState(false);
  const palettes = custom ? [...PALETTES, custom] : PALETTES;

  function handleSave(colors) {
    const palette = saveCustomPalette(colors);
    setCustom(palette);
    setSelected(palette.id);
    setIsEditing(false);
  }

  return (
    <Card>
      <CardBody>
        <fieldset>
          <legend className="text-lg font-semibold text-ink">Temas del sistema</legend>
          <p className="mt-1 text-sm text-ink-muted">
            La paleta se aplica al instante y se guarda en este navegador.
          </p>
          <Button type="button" variant="secondary" className="mt-4" onClick={() => setIsEditing(true)}>
            {custom ? 'Editar tema personalizado' : 'Agregar tema personalizado'}
          </Button>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {palettes.map(({ id, name, swatches }) => (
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
                  {swatches.map((color, index) => (
                    <span key={index} className="flex-1" style={{ backgroundColor: color }} />
                  ))}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {isEditing && (
          <CustomThemeModal
            palette={custom ?? PALETTES.find(({ id }) => id === selected) ?? PALETTES[0]}
            isNew={!custom}
            onClose={() => setIsEditing(false)}
            onSave={handleSave}
          />
        )}
      </CardBody>
    </Card>
  );
}
