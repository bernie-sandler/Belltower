// The bar at the bottom of the board while cards are selected: Move to…, Assign, Priority, Labels,
// Archive (when every selected card is in Done) and Delete…, each one change for all of them
// (POST /api/cards/bulk, all or nothing, one undo). On a phone the actions fold into one menu.
// The selection's right-click menu reaches the same actions through the handle.

import { PRIORITIES, PRIORITY_LABELS, type BoardResponse, type BulkCardsBody, type Priority } from '@tt/shared';
import { Archive, ArrowRightLeft, Check, ChevronDown, Flag, Tag, Trash2, UserRound, X } from 'lucide-react';
import { useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { useTeams } from '../../api/config';
import { useBulkCards } from '../../api/cards';
import { canSeeTags, useMe, useUsers } from '../../api/me';
import { toast } from '../../lib/toast';
import { useIsMobile } from '../../lib/useMediaQuery';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { Menu, type MenuEntry } from '../common/Menu';

type Picker = 'assign' | 'priority' | 'labels' | 'actions';

export interface SelectionBarHandle {
  open: (picker: Exclude<Picker, 'actions'>) => void;
  archive: () => void;
  askDelete: () => void;
}

interface Props {
  /** The selected cards, in board order. */
  cardIds: number[];
  board: BoardResponse;
  onMove: () => void;
  onClear: () => void;
  ref?: Ref<SelectionBarHandle>;
}

const cardsText = (n: number) => (n === 1 ? '1 card' : `${n} cards`);

/** Whether every one of the cards carries the label (Labels shows ✓, and a click takes it off). */
export function allHaveLabel(cards: { labelIds: number[] }[], labelId: number): boolean {
  return cards.length > 0 && cards.every((c) => c.labelIds.includes(labelId));
}

export function SelectionBar({ cardIds, board, onMove, onClear, ref }: Props) {
  const isMobile = useIsMobile();
  const teams = useTeams();
  const me = useMe().data;
  const users = useUsers().data ?? [];
  const bulk = useBulkCards();
  const [picker, setPicker] = useState<{ kind: Picker; anchor: HTMLElement } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const buttons = useRef(new Map<Picker, HTMLButtonElement | null>());

  const cards = cardIds.flatMap((id) => {
    const c = board.cards.find((t) => t.id === id);
    return c ? [c] : [];
  });
  const n = cards.length;
  const doneIds = new Set(board.columns.filter((c) => c.role === 'done').map((c) => c.id));
  const allDone = n > 0 && cards.every((c) => doneIds.has(c.columnId));
  // Someone can only be given every card if they may see each one's tags.
  const assignable = users.filter((u) => !u.disabled && cards.every((c) => canSeeTags(u, c.labelIds)));

  const run = (body: BulkCardsBody, done: string, undo?: BulkCardsBody) =>
    bulk.mutate(body, {
      onSuccess: () =>
        toast(done, { kind: 'success', action: undo ? { label: 'Undo', onClick: () => bulk.mutate(undo) } : undefined }),
    });
  const ids = () => cards.map((c) => c.id);
  const archive = () => run({ op: 'archive', cardIds: ids() }, `${cardsText(n)} archived`, { op: 'restore', cardIds: ids() });
  const remove = () => run({ op: 'delete', cardIds: ids() }, `${cardsText(n)} moved to Trash`, { op: 'undelete', cardIds: ids() });
  const assign = (assigneeId: number | null) => {
    const who = assigneeId === null ? null : users.find((u) => u.id === assigneeId)?.displayName;
    run({ op: 'update', updates: ids().map((id) => ({ id, assigneeId })) }, who ? `Assigned ${cardsText(n)} to ${who}` : `Unassigned ${cardsText(n)}`);
  };
  const setPriority = (priority: Priority | null) =>
    run(
      { op: 'update', updates: ids().map((id) => ({ id, priority })) },
      priority ? `Set ${cardsText(n)} to ${PRIORITY_LABELS[priority]}` : `Cleared the priority of ${cardsText(n)}`,
    );
  const toggleLabel = (labelId: number) => {
    const name = board.labels.find((l) => l.id === labelId)?.name ?? 'the label';
    const add = !allHaveLabel(cards, labelId);
    run({ op: 'label', cardIds: ids(), labelId, add }, add ? `Added “${name}” to ${cardsText(n)}` : `Removed “${name}” from ${cardsText(n)}`);
  };

  // On a phone every picker opens from the one Actions button.
  const open = (kind: Exclude<Picker, 'actions'>) => {
    const anchor = buttons.current.get(isMobile ? 'actions' : kind);
    if (anchor) setPicker({ kind, anchor });
  };
  useImperativeHandle(ref, () => ({ open, archive, askDelete: () => setConfirmDelete(true) }));

  const check = (on: boolean) => (on ? <Check size={16} /> : <span />);
  const pickerItems = (kind: Picker): MenuEntry[] => {
    switch (kind) {
      case 'assign':
        return [
          { key: 'none', label: 'Unassigned', icon: check(cards.every((c) => c.assigneeId === null)), onSelect: () => assign(null) },
          ...assignable.map((u) => ({
            key: String(u.id),
            label: u.id === me?.id ? `${u.displayName} (me)` : u.displayName,
            icon: check(cards.every((c) => c.assigneeId === u.id)),
            onSelect: () => assign(u.id),
          })),
        ];
      case 'priority':
        return [
          ...PRIORITIES.map((p) => ({
            key: p,
            label: PRIORITY_LABELS[p],
            icon: check(cards.every((c) => c.priority === p)),
            onSelect: () => setPriority(p),
          })),
          'separator' as const,
          { key: 'none', label: 'No priority', icon: check(cards.every((c) => c.priority === null)), onSelect: () => setPriority(null) },
        ];
      case 'labels':
        return board.labels.map((l) => ({
          key: String(l.id),
          label: l.name,
          icon: check(allHaveLabel(cards, l.id)),
          onSelect: () => toggleLabel(l.id),
        }));
      case 'actions':
        return [
          ...(teams ? [{ key: 'assign', label: 'Assign…', icon: <UserRound size={16} />, onSelect: () => open('assign') }] : []),
          { key: 'priority', label: 'Priority…', icon: <Flag size={16} />, onSelect: () => open('priority') },
          { key: 'labels', label: 'Labels…', icon: <Tag size={16} />, onSelect: () => open('labels') },
          ...(allDone ? [{ key: 'archive', label: 'Archive', icon: <Archive size={16} />, onSelect: archive }] : []),
          'separator' as const,
          { key: 'delete', label: 'Delete…', icon: <Trash2 size={16} />, danger: true, onSelect: () => setConfirmDelete(true) },
        ];
    }
  };
  const pickerLabel: Record<Picker, string> = {
    assign: `Assign ${cardsText(n)}`,
    priority: `Priority of ${cardsText(n)}`,
    labels: `Labels of ${cardsText(n)}`,
    actions: `Actions for ${cardsText(n)}`,
  };

  const pickerButton = (kind: Picker, label: string, icon: ReactNode) => (
    <button
      type="button"
      className="btn btn-sm"
      aria-haspopup="menu"
      aria-expanded={picker?.kind === kind}
      ref={(el) => {
        buttons.current.set(kind, el);
      }}
      onClick={(e) => setPicker({ kind, anchor: e.currentTarget })}
    >
      {icon} {label} <ChevronDown size={12} aria-hidden />
    </button>
  );

  return (
    <>
      <div className="selection-bar" role="region" aria-label="Selected cards">
        <span className="selection-bar-count" aria-live="polite">
          {n} selected
        </span>
        <button type="button" className="btn btn-sm" onClick={onMove}>
          <ArrowRightLeft size={14} aria-hidden /> Move to…
        </button>
        {isMobile ? (
          pickerButton('actions', 'Actions', null)
        ) : (
          <>
            {teams && pickerButton('assign', 'Assign', <UserRound size={14} aria-hidden />)}
            {pickerButton('priority', 'Priority', <Flag size={14} aria-hidden />)}
            {pickerButton('labels', 'Labels', <Tag size={14} aria-hidden />)}
            {allDone && (
              <button type="button" className="btn btn-sm" onClick={archive}>
                <Archive size={14} aria-hidden /> Archive
              </button>
            )}
            <button type="button" className="btn btn-sm btn-subtle selection-bar-delete" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={14} aria-hidden /> Delete…
            </button>
          </>
        )}
        {/* Icon only on a phone, so the bar fits one row at 375 px. */}
        <button type="button" className="btn btn-sm btn-subtle" aria-label={isMobile ? 'Clear' : undefined} onClick={onClear}>
          <X size={14} aria-hidden />
          {!isMobile && ' Clear'}
        </button>
        <span className="selection-bar-hint muted small">Drag a selected card to move them all · Esc clears</span>
      </div>

      {picker && (
        <Menu
          anchor={picker.anchor}
          onClose={() => setPicker(null)}
          label={pickerLabel[picker.kind]}
          placement="bottom-start"
          items={pickerItems(picker.kind)}
        />
      )}

      {confirmDelete && (
        <ConfirmDialog
          title={`Delete ${cardsText(n)}?`}
          message={`${n === 1 ? 'It moves' : 'They move'} to Trash. Their history is kept and they can be restored from Trash, or with Undo.`}
          danger
          confirmLabel="Delete"
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            remove();
          }}
        />
      )}
    </>
  );
}
