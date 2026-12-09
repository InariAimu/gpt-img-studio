import { tr } from './i18n';
import { useState } from 'react';
import { Check, Pencil, Scan } from 'lucide-react';
import { extendedSizes, sizeCaption, standardSizes } from './imageOptions';

export default function ImageSizeMenu({ size, flexible, error, onChange, onClose }: {
  size: string; flexible: boolean; error: string | null; onChange: (size: string) => void; onClose: () => void;
}) {
  const presets = flexible ? [...standardSizes, ...extendedSizes] : standardSizes;
  const [editing, setEditing] = useState(false);
  const custom = flexible && (editing || !presets.some(option => option.value === size));
  const [width, height] = size.split('x');
  function select(value: string) {
    onChange(value);
    onClose();
  }
  return <>
    <div className="size-menu-modes">
      <button type="button" aria-pressed={size === 'auto' && !custom} onClick={() => select('auto')}><Scan/>{tr("自动尺寸")}</button>
      {flexible && <button type="button" aria-pressed={custom} onClick={() => { setEditing(true); if (size === 'auto') onChange('1024x1024'); }}><Pencil/>{tr("自定义尺寸")}</button>}
    </div>
    <div className="size-preset-grid">
      {presets.filter(option => option.value !== 'auto').map(option => {
        const [w, h] = option.value.split('x').map(Number);
        const selected = !custom && size === option.value;
        return <button key={option.value} type="button" className="size-preset" aria-pressed={selected} onClick={() => select(option.value)}>
          <span className="ratio-preview" aria-hidden="true"><i style={{ width: 34 * w / Math.max(w, h), height: 34 * h / Math.max(w, h) }}/></span>
          <strong>{tr(option.label)}</strong><small>{sizeCaption(option.value)}</small>
          {selected && <Check className="size-check" aria-hidden="true"/>}
        </button>;
      })}
    </div>
    {custom && <div className="custom-size-fields">
      <div className="form-columns custom-dimensions">
        <label className="field"><span className="field-label">{tr("宽度（px）")}</span><input aria-label={tr("图片宽度")} type="number" min={16} max={3840} step={16} value={width} onChange={e => onChange(`${e.target.value}x${height}`)}/></label>
        <label className="field"><span className="field-label">{tr("高度（px）")}</span><input aria-label={tr("图片高度")} type="number" min={16} max={3840} step={16} value={height || ''} onChange={e => onChange(`${width}x${e.target.value}`)}/></label>
      </div>
      {error ? <p className="option-error" role="alert">{tr(error)}</p> : <p className="option-help">{tr("宽高取 16 的倍数，最长边 3840 px，最大长宽比 3:1。")}</p>}
    </div>}
  </>;
}
