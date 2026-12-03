// The assignee picker shared by a card's details and the new-ticket form: active people,
// "Unassigned", and an "Assign to me" shortcut.

import { UserRound } from 'lucide-react';
import { goneSuffix, usePerson } from '../../api/assignees';
import { canSeeTags, useMe, useUsers } from '../../api/me';

interface Props {
  id: string;
  value: number | null;
  /** The card's labels: a tag-restricted member is only offered cards carrying one of their tags. */
  labelIds: number[];
  disabled?: boolean;
  onChange: (assigneeId: number | null) => void;
}

/**
 * Someone who was deactivated (or deleted) while assigned still shows (they can be replaced or
 * removed, not picked again). The current assignee always shows, even if the labels no longer suit them.
 */
export function AssigneeSelect({ id, value, labelIds, disabled, onChange }: Props) {
  const me = useMe().data;
  const users = useUsers();
  const active = (users.data ?? []).filter((u) => !u.disabled && (u.id === value || canSeeTags(u, labelIds)));
  const current = usePerson(value);
  return (
    <div className="field-inline assignee-field">
      <label className="field-inline-label" htmlFor={id}>
        <UserRound size={14} aria-hidden /> Assignee
      </label>
      <select
        id={id}
        className="input"
        value={value ?? ''}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
      >
        <option value="">Unassigned</option>
        {active.map((u) => (
          <option key={u.id} value={u.id}>
            {u.id === me?.id ? `${u.displayName} (me)` : u.displayName}
          </option>
        ))}
        {current?.disabled && (
          <option value={current.id} disabled>
            {`${current.displayName}${goneSuffix(current)}`}
          </option>
        )}
        {value !== null && !current && (
          <option value={value} disabled>
            {users.isPending ? 'Loading…' : 'Someone no longer listed'}
          </option>
        )}
      </select>
      {!disabled && me && !me.disabled && value !== me.id && canSeeTags(me, labelIds) && (
        <button type="button" className="btn btn-sm" onClick={() => onChange(me.id)}>
          Assign to me
        </button>
      )}
    </div>
  );
}
