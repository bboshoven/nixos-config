import { Select } from '@kobalte/core/select';
import { createSignal } from 'solid-js';

export type SelectOption = { value: string; label: string };

export default function SelectField(props: {
  name: string;
  label: string;
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  compact?: boolean;
}) {
  const [value, setValue] = createSignal(
    () => props.defaultValue ?? props.options[0]?.value ?? '',
  );
  return (
    <Select<SelectOption>
      class={props.compact ? 'max-w-[65%]' : 'field'}
      name={props.name}
      options={props.options}
      optionValue="value"
      optionTextValue="label"
      value={
        props.options.find(
          (option) => option.value === (props.value ?? value()),
        ) ?? null
      }
      onChange={(option) => {
        if (!option) return;
        setValue(option.value);
        props.onChange?.(option.value);
      }}
      disabled={props.disabled ?? false}
      required={props.required ?? false}
      disallowEmptySelection
      itemComponent={(itemProps) => (
        <Select.Item item={itemProps.item} class="select-item">
          <Select.ItemLabel>{itemProps.item.rawValue.label}</Select.ItemLabel>
          <Select.ItemIndicator aria-hidden="true">✓</Select.ItemIndicator>
        </Select.Item>
      )}
    >
      <Select.Label class={props.compact ? 'sr-only' : 'field-label'}>
        {props.label}
      </Select.Label>
      <Select.HiddenSelect />
      <Select.Trigger
        class={
          props.compact
            ? 'select-trigger rounded-md bg-wash px-3 py-2 text-sm text-muted'
            : 'select-trigger field-input'
        }
      >
        <Select.Value<SelectOption>>
          {(state) => state.selectedOption()?.label}
        </Select.Value>
        <Select.Icon aria-hidden="true">▾</Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content class="select-content">
          <Select.Listbox class="max-h-60 overflow-auto p-1" />
        </Select.Content>
      </Select.Portal>
    </Select>
  );
}
