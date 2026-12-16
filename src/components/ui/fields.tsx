'use client';

import { Check, ChevronDown, Minus, Search, X } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  Button,
  Checkbox as AriaCheckbox,
  FieldError,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  SearchField as AriaSearchField,
  Select as AriaSelect,
  SelectValue,
  Switch as AriaSwitch,
  Text,
  TextField as AriaTextField,
  type CheckboxProps as AriaCheckboxProps,
  type SearchFieldProps as AriaSearchFieldProps,
  type SelectProps as AriaSelectProps,
  type SwitchProps as AriaSwitchProps,
  type TextFieldProps as AriaTextFieldProps,
} from 'react-aria-components';
import styles from './fields.module.css';
import popup from './overlays.module.css';

type FieldProps<T> = Omit<T, 'className' | 'children'> & {
  className?: string;
  label: string;
  hideLabel?: boolean;
  placeholder?: string;
};

export interface TextFieldProps extends FieldProps<AriaTextFieldProps> {
  description?: string;
  errorMessage?: string;
}

/** Use visible labels for settings. Attach guidance and validation to the input. */
export function TextField({
  label,
  hideLabel = false,
  placeholder,
  description,
  errorMessage,
  className = '',
  ...props
}: TextFieldProps) {
  return (
    <AriaTextField
      aria-label={hideLabel ? label : undefined}
      isInvalid={errorMessage ? true : undefined}
      {...props}
      className={`${styles.field} ${className}`}
    >
      {!hideLabel && <Label>{label}</Label>}
      <Input className={styles.control} placeholder={placeholder} />
      {description && (
        <Text slot="description" className={styles.help}>
          {description}
        </Text>
      )}
      <FieldError className={styles.error}>
        {errorMessage ? <span role="alert">{errorMessage}</span> : undefined}
      </FieldError>
    </AriaTextField>
  );
}

export type SearchFieldProps = FieldProps<AriaSearchFieldProps>;

/** Search within the current view. Escape clears a populated input. */
export function SearchField({
  label,
  hideLabel = true,
  placeholder,
  className = '',
  ...props
}: SearchFieldProps) {
  return (
    <AriaSearchField
      aria-label={hideLabel ? label : undefined}
      {...props}
      className={`${styles.field} ${className}`}
    >
      {!hideLabel && <Label>{label}</Label>}
      <div className={`${styles.control} ${styles.search}`}>
        <Search aria-hidden size={15} />
        <Input placeholder={placeholder ?? label} />
        <Button className={styles.clear} aria-label="Clear search">
          <X size={14} />
        </Button>
      </div>
    </AriaSearchField>
  );
}

export interface SelectOption {
  id: string;
  label: string;
  isDisabled?: boolean;
}

export interface SelectProps extends FieldProps<
  Omit<AriaSelectProps<SelectOption>, 'value' | 'defaultValue' | 'onChange' | 'selectionMode'>
> {
  options: readonly SelectOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
}

/** Choose one option. Supply stable IDs and unique, descriptive labels. */
export function Select({
  label,
  hideLabel = true,
  options,
  onChange,
  className = '',
  ...props
}: SelectProps) {
  return (
    <AriaSelect
      aria-label={hideLabel ? label : undefined}
      {...props}
      onChange={(key) => onChange?.(String(key))}
      className={`${styles.field} ${className}`}
    >
      {!hideLabel && <Label>{label}</Label>}
      <Button className={`${styles.control} ${styles.select}`}>
        <SelectValue className={styles.selected} />
        <ChevronDown size={14} aria-hidden />
      </Button>
      <Popover className={popup.surface} offset={5}>
        <ListBox className={popup.list} items={options}>
          {(option) => (
            <ListBoxItem
              className={popup.item}
              id={option.id}
              isDisabled={option.isDisabled}
              textValue={option.label}
            >
              {({ isSelected }) => (
                <>
                  {option.label}
                  {isSelected && <Check size={14} aria-hidden />}
                </>
              )}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </AriaSelect>
  );
}

type ToggleProps<T> = Omit<T, 'children' | 'className'> & {
  children: ReactNode;
  className?: string;
};

export type CheckboxProps = ToggleProps<AriaCheckboxProps>;

/** Choose independent options. Use the mixed state for a partially checked group. */
export function Checkbox({ children, className = '', ...props }: CheckboxProps) {
  return (
    <AriaCheckbox {...props} className={`${styles.toggle} ${className}`}>
      {({ isSelected, isIndeterminate }) => (
        <>
          <span className={styles.box} aria-hidden>
            {isIndeterminate ? <Minus size={13} /> : isSelected && <Check size={13} />}
          </span>
          {children}
        </>
      )}
    </AriaCheckbox>
  );
}

export type SwitchProps = ToggleProps<AriaSwitchProps>;

/** Toggle an immediate setting. Keep the label constant across states. */
export function Switch({ children, className = '', ...props }: SwitchProps) {
  return (
    <AriaSwitch {...props} className={`${styles.toggle} ${className}`}>
      <span className={styles.track} aria-hidden />
      {children}
    </AriaSwitch>
  );
}
