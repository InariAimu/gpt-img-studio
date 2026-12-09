import { tr } from './i18n';
import { useRef, useState, type Dispatch, type PointerEvent, type SetStateAction } from 'react';
import { X } from 'lucide-react';
import type { Asset } from './types';

type Props = {
  assets: Asset[];
  count: number;
  imageUrl: (asset: Asset, thumbnail: boolean) => string;
  onOpen: (id: string) => void;
  setReferenceIds: Dispatch<SetStateAction<string[]>>;
};

export default function ComposerReferences({ assets, count, imageUrl, onOpen, setReferenceIds }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ pointerId: number; x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<{ source: string; target?: string } | null>(null);

  function move(source: string, target: string) {
    setReferenceIds(ids => {
      const from = ids.indexOf(source), to = ids.indexOf(target);
      if (from < 0 || to < 0 || from === to) return ids;
      const next = [...ids];
      next.splice(from, 1);
      next.splice(to, 0, source);
      return next;
    });
  }

  function targetAt(event: PointerEvent<HTMLButtonElement>) {
    const chip = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-reference-id]');
    if (chip && list.current?.contains(chip)) return chip.dataset.referenceId;
  }

  function cancel() {
    gesture.current = null;
    setDrag(null);
  }

  return <div className="dock-references" ref={list}>
    {assets.map((asset, index) => {
      const { id, title } = asset;
      const dropEdge = drag?.target === id && drag.source !== id
        ? (assets.findIndex(a => a.id === drag.source) < index ? 'after' : 'before') : undefined;
      return <div key={id} className="dock-reference" data-reference-id={id} data-drop-edge={dropEdge} data-dragging={drag?.source === id || undefined}>
        <button type="button" className="dock-reference-preview" aria-label={tr("查看参考图 {0}，第 {1} 张", title, index + 1)}
          title={assets.length > 1 ? tr("点击预览，拖动调整顺序（Alt + ← / →）") : tr("点击预览")}
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return;
            suppressClick.current = false;
            if (assets.length < 2) return;
            gesture.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            const start = gesture.current;
            if (!start || start.pointerId !== event.pointerId) return;
            if (!start.moved && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 6) return;
            start.moved = true;
            suppressClick.current = true;
            setDrag({ source: id, target: targetAt(event) });
          }}
          onPointerUp={event => {
            const start = gesture.current;
            if (start?.pointerId !== event.pointerId) return;
            const target = start.moved && targetAt(event);
            if (target && target !== id) move(id, target);
            cancel();
          }}
          onLostPointerCapture={cancel} onPointerCancel={cancel}
          onClick={event => { if (!event.detail || !suppressClick.current) onOpen(id); }}
          onKeyDown={event => {
            if (event.key === 'Escape' && gesture.current) { suppressClick.current = true; cancel(); }
            if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
            event.preventDefault();
            const neighbor = assets[index + (event.key === 'ArrowLeft' ? -1 : 1)];
            if (neighbor) move(id, neighbor.id);
          }}>
          <img data-image-id={asset.id} src={imageUrl(asset, true)} alt="" draggable={false}/><span>{title}</span>
        </button>
        <button type="button" className="icon-button" aria-label={tr("移除参考图 {0}", title)} onClick={() => setReferenceIds(ids => ids.filter(item => item !== id))}><X/></button>
      </div>;
    })}
    <span className="reference-count">{count} / 8</span>
  </div>;
}
