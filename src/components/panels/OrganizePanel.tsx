// See every page as a thumbnail; drag to reorder, rotate or delete.
import { useEffect, useState } from "react";
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { RotateCcw, RotateCw, Trash2, GripVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { PanelProps } from "./types";

type Item = { id: string; page: number; rotate: number };

function Thumb({ item, index, src, onRotate, onDelete }: { item: Item; index: number; src: string; onRotate: (d: number) => void; onDelete: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`group relative rounded-xl border bg-card p-2 shadow-xs transition-shadow hover:shadow-md ${isDragging ? "z-10 opacity-60 shadow-lg" : ""}`}>
      <div {...attributes} {...listeners} aria-label={`Page ${item.page + 1}, position ${index + 1}. Drag to move.`}
        className="flex h-40 cursor-grab touch-none items-center justify-center overflow-hidden rounded-lg bg-muted/50 active:cursor-grabbing">
        <img src={src} alt="" draggable={false} style={{ transform: `rotate(${item.rotate}deg)` }}
          className="max-h-36 max-w-[7.5rem] shadow-sm ring-1 ring-black/5 transition-transform duration-200" />
      </div>
      <div className="mt-2 flex items-center justify-between">
        <span className="flex items-center gap-1 text-xs text-muted-foreground"><GripVertical className="size-3" />{index + 1}</span>
        <div className="flex gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
          <Button size="icon-xs" variant="ghost" aria-label={`Rotate page ${index + 1} left`} onClick={() => onRotate(270)}><RotateCcw /></Button>
          <Button size="icon-xs" variant="ghost" aria-label={`Rotate page ${index + 1} right`} onClick={() => onRotate(90)}><RotateCw /></Button>
          <Button size="icon-xs" variant="ghost" aria-label={`Delete page ${index + 1}`} onClick={onDelete}><Trash2 /></Button>
        </div>
      </div>
    </div>
  );
}

export function OrganizePanel({ files: [f], onReady }: PanelProps) {
  const [thumbs, setThumbs] = useState<string[] | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  useEffect(() => {
    let alive = true;
    (async () => {
      const { openPdf, renderPage } = await import("@/engine/pdfview.js");
      const doc = await openPdf(await f.arrayBuffer());
      const out: string[] = [];
      for (let i = 0; i < doc.numPages; i++) out[i] = (await renderPage(doc, i + 1, { width: 140 })).toDataURL("image/jpeg", 0.75);
      await doc.close();
      if (!alive) return;
      setThumbs(out);
      setItems(out.map((_, i) => ({ id: `p${i}`, page: i, rotate: 0 })));
    })().catch(e => onReady(null, e));
    return () => { alive = false; };
  }, [f]);

  useEffect(() => {
    if (!thumbs) return;
    onReady({
      order: () => items.map(it => ({ page: it.page, rotate: it.rotate })),
      test: { set items(v: { page: number; rotate: number }[]) { setItems(v.map((x, i) => ({ id: `t${i}-${x.page}`, ...x }))); } },
    });
  }, [items, thumbs]);

  if (!thumbs) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Rendering pages…</p>;
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) setItems(xs => arrayMove(xs, xs.findIndex(x => x.id === active.id), xs.findIndex(x => x.id === over.id)));
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Drag pages to reorder. {items.length} of {thumbs.length} pages kept.</p>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={items.map(i => i.id)} strategy={rectSortingStrategy}>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
            {items.map((it, idx) => (
              <Thumb key={it.id} item={it} index={idx} src={thumbs[it.page]}
                onRotate={d => setItems(xs => xs.map(x => x.id === it.id ? { ...x, rotate: (x.rotate + d) % 360 } : x))}
                onDelete={() => setItems(xs => xs.filter(x => x.id !== it.id))} />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </div>
  );
}
