import { useEffect, useId, useState } from 'react';
import { TYPOGRAPHY } from '../typography';

export function parseDishBacklogCapDraft(draft) {
  if (typeof draft !== 'string' || !/^\d+$/.test(draft)) return null;
  const value = Number(draft);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export default function DishBacklogCapInput({
  name, cap, outstanding = 0, reached = false, disabled = false, onApply, onClear,
}) {
  const inputId = useId();
  const errorId = useId();
  const savedDraft = cap == null ? '' : String(cap);
  const [draft, setDraft] = useState(savedDraft);
  const [edited, setEdited] = useState(false);
  const parsedDraft = parseDishBacklogCapDraft(draft);
  const invalid = edited && parsedDraft === null;

  useEffect(() => {
    setDraft(savedDraft);
    setEdited(false);
  }, [savedDraft]);

  const apply = () => {
    if (disabled || parsedDraft === null) return;
    onApply?.(parsedDraft);
    setDraft(String(parsedDraft));
    setEdited(false);
  };

  const clear = () => {
    if (disabled) return;
    onClear?.();
    setDraft('');
    setEdited(false);
  };

  return (
    <div role="group" aria-label={`${name} backlog cap controls`} style={{ marginTop: 8 }}>
      <label htmlFor={inputId} style={{ ...TYPOGRAPHY.secondary, display: 'block', marginBottom: 4 }}>
        Walk-in backlog cap
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <input
          id={inputId}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={draft}
          aria-label={`Walk-in backlog cap for ${name}`}
          aria-invalid={invalid}
          {...(invalid ? { 'aria-describedby': errorId } : {})}
          disabled={disabled}
          onChange={event => {
            setDraft(event.target.value);
            setEdited(true);
          }}
          style={{ ...TYPOGRAPHY.secondary, background: '#111', color: '#ccc', border: '1px solid #333', padding: '4px 8px', borderRadius: 4, width: 100 }}
        />
        <button
          type="button"
          aria-label={`Apply ${name} backlog cap`}
          disabled={disabled || parsedDraft === null}
          onClick={apply}
          style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc', border: '1px solid #555', padding: '4px 10px', borderRadius: 4, cursor: 'pointer' }}
        >
          Apply cap
        </button>
        <button
          type="button"
          aria-label={`Clear ${name} backlog cap`}
          disabled={disabled}
          onClick={clear}
          style={{ ...TYPOGRAPHY.control, background: '#333', color: '#ccc', border: '1px solid #555', padding: '4px 10px', borderRadius: 4, cursor: 'pointer' }}
        >
          Clear cap
        </button>
      </div>
      <div style={{ ...TYPOGRAPHY.secondary, marginTop: 4 }}>
        Backlog cap: {cap == null ? 'Off' : `${cap} outstanding portion${cap === 1 ? '' : 's'}`}
      </div>
      {invalid && (
        <div id={errorId} role="alert" style={{ ...TYPOGRAPHY.secondary, color: '#f0a500', marginTop: 4 }}>
          Enter a positive whole number of portions.
        </div>
      )}
      {reached && (
        <div role="status" style={{ ...TYPOGRAPHY.secondary, color: '#f0a500', marginTop: 4 }}>
          Walk-in backlog cap reached: {outstanding}/{cap} outstanding portions
        </div>
      )}
    </div>
  );
}
