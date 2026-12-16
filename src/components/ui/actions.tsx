'use client';

import type { ReactElement, ReactNode, Ref } from 'react';
import {
  Button as AriaButton,
  Link as AriaLink,
  Tooltip as AriaTooltip,
  TooltipTrigger,
  type ButtonProps as AriaButtonProps,
  type LinkProps as AriaLinkProps,
} from 'react-aria-components';
import styles from './actions.module.css';

export interface ButtonProps extends Omit<AriaButtonProps, 'className'> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'plain';
  size?: 'sm' | 'md';
  className?: string;
  ref?: Ref<HTMLButtonElement>;
}

/** Use one primary action per region. Choose ghost for low-emphasis actions in a toolbar. */
export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  ...props
}: ButtonProps) {
  return (
    <AriaButton
      {...props}
      data-variant={variant}
      data-size={size}
      className={[variant === 'plain' ? styles.plain : styles.button, className].join(' ')}
    />
  );
}

export interface LinkButtonProps extends Omit<AriaLinkProps, 'className'> {
  href: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: ButtonProps['size'];
}

/** Use for a prominent destination, including links that open another app. */
export function LinkButton({ variant = 'primary', size = 'md', ...props }: LinkButtonProps) {
  return <AriaLink {...props} className={styles.button} data-variant={variant} data-size={size} />;
}

export interface TooltipProps {
  content: string;
  children: ReactElement;
}

/** Additional context for a focusable control. Keep essential information visible. */
export function Tooltip({ content, children }: TooltipProps) {
  return (
    <TooltipTrigger delay={450} closeDelay={100}>
      {children}
      <AriaTooltip className={styles.tooltip} offset={6}>
        {content}
      </AriaTooltip>
    </TooltipTrigger>
  );
}

export interface IconButtonProps extends ButtonProps {
  'aria-label': string;
  children: ReactNode;
  tooltip?: string;
}

/** Name the action using aria-label even when a tooltip is present. */
export function IconButton({
  tooltip,
  variant = 'ghost',
  className = '',
  ...props
}: IconButtonProps) {
  const button = <Button {...props} variant={variant} className={`${styles.icon} ${className}`} />;
  return tooltip ? <Tooltip content={tooltip}>{button}</Tooltip> : button;
}
