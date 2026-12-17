'use client';

import { X } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import {
  Dialog as AriaDialog,
  DialogTrigger,
  Heading,
  Menu as AriaMenu,
  MenuItem,
  MenuTrigger,
  Modal,
  ModalOverlay,
  type ModalOverlayProps,
  Popover as AriaPopover,
} from 'react-aria-components';
import { IconButton } from './actions';
import styles from './overlays.module.css';

export interface DialogProps {
  title: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  restoreFocus?: ModalOverlayProps['restoreFocus'];
  size?: 'sm' | 'md' | 'lg' | 'drawer';
  className?: string;
  children: ReactNode;
}

/** Modal content with a visible title and close button. The drawer keeps the dashboard in view. */
export function Dialog({
  title,
  size = 'md',
  isOpen,
  onOpenChange,
  restoreFocus,
  children,
  className = '',
}: DialogProps) {
  return (
    <ModalOverlay
      className={styles.overlay}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      restoreFocus={restoreFocus}
      isDismissable
    >
      <Modal data-size={size} className={styles.modal}>
        <AriaDialog className={`${styles.dialog} ${className}`}>
          <div className={styles.title}>
            <Heading slot="title">{title}</Heading>
            <IconButton aria-label="Close dialog" slot="close" size="sm">
              <X size={16} />
            </IconButton>
          </div>
          {children}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}

export interface PopoverProps {
  label: string;
  trigger: ReactElement;
  children: ReactNode;
  className?: string;
}

/** Attach brief contextual content to a button. Escape dismisses the popover. */
export function Popover({ label, trigger, children, className = '' }: PopoverProps) {
  return (
    <DialogTrigger>
      {trigger}
      <AriaPopover className={styles.surface} offset={6}>
        <AriaDialog aria-label={label} className={`${styles.popover} ${className}`}>
          {children}
        </AriaDialog>
      </AriaPopover>
    </DialogTrigger>
  );
}

export interface MenuProps {
  label: string;
  trigger: ReactElement;
  items: readonly {
    id: string;
    label: string;
    href?: string;
    icon?: ReactNode;
    isDisabled?: boolean;
  }[];
  onAction: (id: string) => void;
  className?: string;
}

/** Group related actions. Use a Select when users are choosing a persistent value. */
export function Menu({ label, trigger, items, onAction, className = '' }: MenuProps) {
  return (
    <MenuTrigger>
      {trigger}
      <AriaPopover className={styles.surface} placement="bottom end" offset={5}>
        <AriaMenu
          aria-label={label}
          className={`${styles.list} ${className}`}
          items={items}
          onAction={(id) => onAction(String(id))}
        >
          {(item) => (
            <MenuItem
              className={styles.item}
              id={item.id}
              href={item.href}
              textValue={item.label}
              isDisabled={item.isDisabled}
            >
              {item.icon}
              {item.label}
            </MenuItem>
          )}
        </AriaMenu>
      </AriaPopover>
    </MenuTrigger>
  );
}
