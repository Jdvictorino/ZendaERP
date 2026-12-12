import React, { useId, useState } from 'react';
import Button from '../ui/Button.jsx';
import Modal from '../ui/Modal.jsx';
import { customColorsFrom, customPaletteContrastIssue, SURFACE_ROLES } from '../../utils/palettes.js';

function ColorField({ label, value, onChange }) {
  const labelId = useId();
  return (
    <label className="flex items-center justify-between gap-3 rounded-lg border border-line p-2.5">
      <span id={labelId} className="text-sm font-medium text-ink">{label}</span>
      <span className="flex shrink-0 items-center gap-2">
        <span aria-hidden="true" className="font-mono text-xs text-ink-muted">{value}</span>
        <input
          type="color"
          aria-labelledby={labelId}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="h-10 w-10 cursor-pointer rounded border border-line bg-surface p-1 focus-visible:ring-2 focus-visible:ring-brand-500"
        />
      </span>
    </label>
  );
}

export default function CustomThemeModal({ palette, isNew, onClose, onSave }) {
  const [colors, setColors] = useState(() => customColorsFrom(palette));
  const [saveError, setSaveError] = useState('');
  const contrastIssue = customPaletteContrastIssue(colors);

  function changeColor(role, value, index) {
    setColors((current) => ({
      ...current,
      [role]: index === undefined ? value : current[role].map((color, i) => i === index ? value : color),
    }));
    setSaveError('');
  }

  function submit(event) {
    event.preventDefault();
    if (contrastIssue) return;
    try {
      onSave(colors);
    } catch {
      setSaveError('No se pudo guardar el tema en este navegador.');
    }
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={isNew ? 'Agregar tema personalizado' : 'Editar tema personalizado'}
      size="lg"
    >
      <form onSubmit={submit} className="space-y-5">
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-ink">Colores de marca</legend>
          <div className="grid gap-2 md:grid-cols-2">
            <ColorField label="Color principal" value={colors.primary} onChange={(value) => changeColor('primary', value)} />
            <ColorField label="Color de acento" value={colors.accent} onChange={(value) => changeColor('accent', value)} />
            <ColorField label="Color del logotipo" value={colors.mark} onChange={(value) => changeColor('mark', value)} />
            <ColorField label="Fondo de marca" value={colors.night[0]} onChange={(value) => changeColor('night', value, 0)} />
            <ColorField label="Fondo de marca profundo" value={colors.night[1]} onChange={(value) => changeColor('night', value, 1)} />
          </div>
        </fieldset>

        <div className="grid gap-5 md:grid-cols-2">
          {['light', 'dark'].map((mode) => {
            const [surface, background, line, , ink] = colors[mode];
            return (
              <fieldset key={mode} className="min-w-0">
                <legend className="mb-2 text-sm font-semibold text-ink">{mode === 'light' ? 'Modo claro' : 'Modo oscuro'}</legend>
                <div aria-hidden="true" className="mb-2 rounded-lg p-2" style={{ background }}>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2" style={{ background: surface, borderColor: line, color: ink }}>
                    <span className="flex items-center gap-2 text-sm font-medium">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: colors.accent }} />
                      Vista previa
                    </span>
                    <span className="rounded px-2 py-1 text-xs font-semibold text-white" style={{ backgroundColor: colors.primary }}>Guardar</span>
                  </div>
                </div>
                <div className="grid gap-2">
                  {SURFACE_ROLES.map(([token, label], index) => (
                    <ColorField key={token} label={label} value={colors[mode][index]} onChange={(value) => changeColor(mode, value, index)} />
                  ))}
                </div>
              </fieldset>
            );
          })}
        </div>

        {(contrastIssue || saveError) && <p role="alert" className="text-sm text-ink">{saveError || contrastIssue}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button type="submit" disabled={Boolean(contrastIssue)}>Guardar y aplicar</Button>
        </div>
      </form>
    </Modal>
  );
}
