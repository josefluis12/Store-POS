import { useId, useMemo, useState } from 'react';

export type SearchableOption = {
  value: string;
  label: string;
  detail?: string;
  searchText?: string;
};

type Props = {
  value: string;
  options: SearchableOption[];
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  emptyMessage?: string;
  disabled?: boolean;
  onCreateOption?: (query: string) => void;
  createOptionLabel?: (query: string) => string;
};

export default function SearchableSelect({
  value,
  options,
  onChange,
  placeholder,
  ariaLabel,
  emptyMessage = 'No matching options',
  disabled = false,
  onCreateOption,
  createOptionLabel,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlighted, setHighlighted] = useState(0);
  const listboxId = useId();
  const selected = options.find((option) => option.value === value);
  const trimmedQuery = query.trim();
  const canCreate = Boolean(onCreateOption && trimmedQuery && !options.some((option) => option.label.trim().toLocaleLowerCase() === trimmedQuery.toLocaleLowerCase()));
  const matches = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    if (!normalized) return options;
    return options.filter((option) => `${option.label} ${option.detail ?? ''} ${option.searchText ?? ''}`.toLocaleLowerCase().includes(normalized));
  }, [options, query]);

  const choose = (option: SearchableOption) => {
    onChange(option.value);
    setQuery('');
    setOpen(false);
  };

  return (
    <div className="search-select">
      <input
        className="search-select-input"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[highlighted] ? `${listboxId}-option-${highlighted}` : undefined}
        autoComplete="off"
        disabled={disabled}
        value={open ? query : selected?.label ?? ''}
        placeholder={open && selected ? selected.label : placeholder}
        onFocus={() => {
          setQuery('');
          setHighlighted(0);
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          setQuery('');
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setHighlighted(0);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setOpen(true);
            setHighlighted((current) => Math.min(current + 1, Math.max(0, matches.length - 1)));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setHighlighted((current) => Math.max(0, current - 1));
          } else if (event.key === 'Enter' && open && matches.length) {
            event.preventDefault();
            choose(matches[highlighted] ?? matches[0]);
          } else if (event.key === 'Enter' && open && canCreate) {
            event.preventDefault();
            onCreateOption?.(trimmedQuery);
          } else if (event.key === 'Escape' && open) {
            event.preventDefault();
            setOpen(false);
            setQuery('');
          }
        }}
      />
      {open && (
        <div className="search-select-options">
          <div id={listboxId} role="listbox" aria-label={ariaLabel}>
            {matches.length ? matches.map((option, index) => (
              <button
                type="button"
                role="option"
                aria-selected={option.value === value}
                id={`${listboxId}-option-${index}`}
                className={`search-select-option ${index === highlighted ? 'active' : ''}`}
                key={option.value}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlighted(index)}
                onClick={() => choose(option)}
              >
                <span><strong>{option.label}</strong>{option.detail && <span className="muted"> · {option.detail}</span>}</span>
              </button>
            )) : <div className="search-select-empty">{emptyMessage}</div>}
          </div>
          {canCreate && <button type="button" className="search-select-option" onMouseDown={(event) => event.preventDefault()} onClick={() => onCreateOption?.(trimmedQuery)}>
            <strong>{createOptionLabel?.(trimmedQuery) || `Add “${trimmedQuery}”`}</strong>
          </button>}
        </div>
      )}
    </div>
  );
}
