import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

interface RectSnap {
  left: number;
  top: number;
  centerX: number;
  centerY: number;
}

interface ActiveDragState {
  id: string;
  startClientX: number;
  startClientY: number;
  lastClientX: number;
  lastClientY: number;
  originOffsetX: number;
  originOffsetY: number;
  started: boolean;
  lastSwapAt: number;
  initialOrder: string[];
  currentOrder: string[];
}

const DRAG_THRESHOLD_PX = 6;
const SWAP_COOLDOWN_MS = 120;
const FLIP_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const FLIP_DURATION_MS = 260;
const SETTLE_DURATION_MS = 220;

function sameOrder(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Pointer-driven FLIP drag-to-reorder hook that lifts and drags the actual card DOM element
 * itself (no HTML5 browser ghost), animates neighboring cards smoothly across 2D grids or 1D lists,
 * and magnetically settles the card into its final slot on release.
 */
export function useSortableDrag(
  externalIds: string[],
  enabled: boolean,
  onCommitOrder: (nextIds: string[]) => void,
) {
  const [localOrder, setLocalOrder] = useState<string[]>(externalIds);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [settlingId, setSettlingId] = useState<string | null>(null);

  const itemElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const prevRectsRef = useRef<Map<string, RectSnap> | null>(null);
  const dragRef = useRef<ActiveDragState | null>(null);
  const suppressClickRef = useRef(false);
  const settleTimerRef = useRef<number | null>(null);
  const onCommitRef = useRef(onCommitOrder);
  onCommitRef.current = onCommitOrder;

  const externalKey = externalIds.join('\u0000');

  useEffect(() => {
    // Keep external snapshot order in sync when not actively dragging.
    if (!dragRef.current?.started) {
      setLocalOrder(externalIds);
    }
  }, [externalKey]);

  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, []);

  const registerItem = useCallback((id: string) => {
    return (el: HTMLElement | null) => {
      if (el) {
        itemElsRef.current.set(id, el);
      } else {
        itemElsRef.current.delete(id);
      }
    };
  }, []);

  // FLIP animation + dragged-card slot compensation synchronously before paint.
  useLayoutEffect(() => {
    const prevRects = prevRectsRef.current;
    if (!prevRects) return;
    prevRectsRef.current = null;

    const drag = dragRef.current;
    for (const [id, el] of itemElsRef.current.entries()) {
      const oldRect = prevRects.get(id);
      if (!oldRect) continue;

      if (drag && drag.started && id === drag.id) {
        // Compute current translation already applied to the dragged element.
        const tx = drag.lastClientX - drag.startClientX + drag.originOffsetX;
        const ty = drag.lastClientY - drag.startClientY + drag.originOffsetY;
        const visRect = el.getBoundingClientRect();
        const newSlotCenterX = visRect.left + visRect.width / 2 - tx;
        const newSlotCenterY = visRect.top + visRect.height / 2 - ty;
        const slotDeltaX = newSlotCenterX - oldRect.centerX;
        const slotDeltaY = newSlotCenterY - oldRect.centerY;

        if (Math.abs(slotDeltaX) > 0.5 || Math.abs(slotDeltaY) > 0.5) {
          drag.originOffsetX -= slotDeltaX;
          drag.originOffsetY -= slotDeltaY;
          const nextTx = drag.lastClientX - drag.startClientX + drag.originOffsetX;
          const nextTy = drag.lastClientY - drag.startClientY + drag.originOffsetY;
          el.style.transform = `translate3d(${nextTx}px, ${nextTy}px, 0) scale(1.028)`;
        }
        continue;
      }

      const newRect = el.getBoundingClientRect();
      const dx = oldRect.left - newRect.left;
      const dy = oldRect.top - newRect.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.getAnimations().forEach((anim) => anim.cancel());
        el.animate(
          [
            { transform: `translate3d(${dx}px, ${dy}px, 0)` },
            { transform: 'translate3d(0px, 0px, 0)' },
          ],
          {
            duration: FLIP_DURATION_MS,
            easing: FLIP_EASING,
          },
        );
      }
    }
  }, [localOrder]);

  const handlePointerDown = useCallback(
    (id: string, e: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, select, textarea, [data-no-drag="true"]')) {
        return;
      }

      const startOrder = localOrder.slice();
      dragRef.current = {
        id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        originOffsetX: 0,
        originOffsetY: 0,
        started: false,
        lastSwapAt: 0,
        initialOrder: startOrder,
        currentOrder: startOrder,
      };

      const onMove = (ev: PointerEvent) => {
        const ds = dragRef.current;
        if (!ds) return;
        ds.lastClientX = ev.clientX;
        ds.lastClientY = ev.clientY;

        if (!ds.started) {
          const dist = Math.hypot(
            ev.clientX - ds.startClientX,
            ev.clientY - ds.startClientY,
          );
          if (dist < DRAG_THRESHOLD_PX) return;
          ds.started = true;
          suppressClickRef.current = true;
          setActiveId(ds.id);
          document.body.style.userSelect = 'none';
          document.body.style.cursor = 'grabbing';
        }

        const dragEl = itemElsRef.current.get(ds.id);
        if (!dragEl) return;

        const tx = ev.clientX - ds.startClientX + ds.originOffsetX;
        const ty = ev.clientY - ds.startClientY + ds.originOffsetY;
        dragEl.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(1.028)`;

        const now = performance.now();
        if (now - ds.lastSwapAt < SWAP_COOLDOWN_MS) return;

        // Hit-test cursor against sibling card boxes.
        let hitId: string | null = null;
        for (const otherId of ds.currentOrder) {
          if (otherId === ds.id) continue;
          const otherEl = itemElsRef.current.get(otherId);
          if (!otherEl) continue;
          const rect = otherEl.getBoundingClientRect();
          if (
            ev.clientX >= rect.left &&
            ev.clientX <= rect.right &&
            ev.clientY >= rect.top &&
            ev.clientY <= rect.bottom
          ) {
            hitId = otherId;
            break;
          }
        }

        if (!hitId) return;
        const fromIdx = ds.currentOrder.indexOf(ds.id);
        const toIdx = ds.currentOrder.indexOf(hitId);
        if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;

        // Snapshot FIRST positions before mutating order.
        const snaps = new Map<string, RectSnap>();
        for (const [itemId, el] of itemElsRef.current.entries()) {
          const r = el.getBoundingClientRect();
          if (itemId === ds.id) {
            snaps.set(itemId, {
              left: r.left - tx,
              top: r.top - ty,
              centerX: r.left + r.width / 2 - tx,
              centerY: r.top + r.height / 2 - ty,
            });
          } else {
            snaps.set(itemId, {
              left: r.left,
              top: r.top,
              centerX: r.left + r.width / 2,
              centerY: r.top + r.height / 2,
            });
          }
        }
        prevRectsRef.current = snaps;

        const nextOrder = ds.currentOrder.slice();
        const [moved] = nextOrder.splice(fromIdx, 1);
        nextOrder.splice(toIdx, 0, moved);
        ds.currentOrder = nextOrder;
        ds.lastSwapAt = now;
        setLocalOrder(nextOrder);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);

        const ds = dragRef.current;
        dragRef.current = null;
        document.body.style.userSelect = '';
        document.body.style.cursor = '';

        if (!ds || !ds.started) return;

        const dragEl = itemElsRef.current.get(ds.id);
        const finalTx = ds.lastClientX - ds.startClientX + ds.originOffsetX;
        const finalTy = ds.lastClientY - ds.startClientY + ds.originOffsetY;

        setActiveId(null);
        setSettlingId(ds.id);
        if (settleTimerRef.current !== null) {
          window.clearTimeout(settleTimerRef.current);
        }
        settleTimerRef.current = window.setTimeout(() => {
          setSettlingId(null);
          settleTimerRef.current = null;
        }, SETTLE_DURATION_MS + 20);

        if (dragEl) {
          dragEl.style.transform = '';
          dragEl.animate(
            [
              { transform: `translate3d(${finalTx}px, ${finalTy}px, 0) scale(1.028)` },
              { transform: 'translate3d(0px, 0px, 0) scale(1)' },
            ],
            {
              duration: SETTLE_DURATION_MS,
              easing: FLIP_EASING,
            },
          );
        }

        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 80);

        if (!sameOrder(ds.initialOrder, ds.currentOrder)) {
          onCommitRef.current(ds.currentOrder);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [enabled, localOrder],
  );

  const shouldSuppressClick = useCallback(() => suppressClickRef.current, []);

  return {
    orderedIds: localOrder,
    activeId,
    settlingId,
    isDragging: activeId !== null,
    registerItem,
    handlePointerDown,
    shouldSuppressClick,
  };
}
