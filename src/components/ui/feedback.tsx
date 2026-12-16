'use client';

import type { CSSProperties, ReactNode } from 'react';
import { ProgressBar as AriaProgressBar } from 'react-aria-components';
import styles from './feedback.module.css';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent';

export interface BadgeProps {
  children: ReactNode;
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
}

/** Pair a color cue with a short, explicit text label. */
export function Badge({ children, tone = 'neutral', dot, className = '' }: BadgeProps) {
  return (
    <span className={`${styles.badge} ${className}`} data-tone={tone}>
      {dot && <span aria-hidden className={styles.dot} />}
      {children}
    </span>
  );
}

export interface ProgressBarProps {
  label: string;
  value?: number;
  maxValue?: number;
  showValue?: boolean;
  className?: string;
}

/** Pass actual counts for measurable work. Omit value for an operation with unknown progress. */
export function ProgressBar({
  label,
  value,
  maxValue = 100,
  showValue = false,
  className = '',
}: ProgressBarProps) {
  return (
    <AriaProgressBar
      aria-label={label}
      className={`${styles.progress} ${className}`}
      isIndeterminate={value === undefined || maxValue <= 0}
      value={value}
      maxValue={maxValue > 0 ? maxValue : 100}
    >
      {({ percentage, valueText, isIndeterminate }) => (
        <>
          <span className={styles.track}>
            <span
              className={styles.fill}
              style={{ width: isIndeterminate ? '40%' : `${percentage}%` }}
            />
          </span>
          {showValue && !isIndeterminate && <span>{valueText}</span>}
        </>
      )}
    </AriaProgressBar>
  );
}

export interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  icon?: ReactNode;
  children?: ReactNode;
  className?: string;
}

/** Explain what would normally appear here and provide a next action when useful. */
export function EmptyState({
  title,
  description,
  icon,
  children,
  className = '',
}: EmptyStateProps) {
  return (
    <div className={`${styles.empty} ${className}`}>
      {icon && <span aria-hidden>{icon}</span>}
      <strong>{title}</strong>
      {description && <div>{description}</div>}
      {children}
    </div>
  );
}

export interface SkeletonProps {
  width?: CSSProperties['width'];
  height?: CSSProperties['height'];
  className?: string;
}

/** Decorative placeholder. Mark the containing region aria-busy while loading. */
export function Skeleton({ width = '100%', height = 14, className = '' }: SkeletonProps) {
  return (
    <span aria-hidden className={`${styles.skeleton} ${className}`} style={{ width, height }} />
  );
}
