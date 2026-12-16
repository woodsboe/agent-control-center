'use client';

import type { ReactNode } from 'react';
import {
  Table as AriaTable,
  Tab,
  TabList,
  TabPanel,
  Tabs as AriaTabs,
  type TableProps as AriaTableProps,
} from 'react-aria-components';
import styles from './data.module.css';

export { Cell, Column, Row, TableBody, TableHeader } from 'react-aria-components';

export interface TableProps extends Omit<AriaTableProps, 'className'> {
  className?: string;
}

/** Supply an accessible name and mark the identifying column with isRowHeader. */
export function Table({ className = '', ...props }: TableProps) {
  return (
    <div className={styles.viewport}>
      <AriaTable {...props} className={`${styles.table} ${className}`} />
    </div>
  );
}

export interface TabsProps {
  label: string;
  items: readonly { id: string; label: ReactNode; content?: ReactNode; isDisabled?: boolean }[];
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  className?: string;
}

/** Switch between related views. Keep each panel's content in its item to preserve accessible relationships. */
export function Tabs({ label, items, value, defaultValue, onChange, className }: TabsProps) {
  return (
    <AriaTabs
      className={className}
      selectedKey={value}
      defaultSelectedKey={defaultValue}
      onSelectionChange={(key) => onChange?.(String(key))}
    >
      <TabList aria-label={label} className={styles.tabs}>
        {items.map((item) => (
          <Tab key={item.id} id={item.id} isDisabled={item.isDisabled} className={styles.tab}>
            {item.label}
          </Tab>
        ))}
      </TabList>
      {items.map((item) =>
        item.content === undefined ? null : (
          <TabPanel key={item.id} id={item.id} className={styles.panel}>
            {item.content}
          </TabPanel>
        ),
      )}
    </AriaTabs>
  );
}
