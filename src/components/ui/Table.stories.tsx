import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect } from 'storybook/test';
import { TableHeader, TableBody, Column, Row, Cell } from './data';
import { Badge } from './feedback';
import { figmaDesign } from '@/design/figma';
import { Table } from './data';

const meta = {
  title: 'Components/Table',
  component: Table,
  parameters: { design: figmaDesign('Table') },
  args: {
    'aria-label': 'Agents',
    children: (
      <>
        <TableHeader>
          <Column isRowHeader>Agent</Column>
          <Column>Stage</Column>
          <Column>Status</Column>
        </TableHeader>
        <TableBody>
          <Row id="a">
            <Cell>Codex Desktop</Cell>
            <Cell>Testing</Cell>
            <Cell>
              <Badge tone="success" dot>
                Running
              </Badge>
            </Cell>
          </Row>
          <Row id="b">
            <Cell>Codex CLI</Cell>
            <Cell>Planning</Cell>
            <Cell>
              <Badge tone="warning" dot>
                Waiting
              </Badge>
            </Cell>
          </Row>
        </TableBody>
      </>
    ),
  },
} satisfies Meta<typeof Table>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('grid', { name: 'Agents' })).toBeVisible();
    await expect(canvas.getAllByRole('row')).toHaveLength(3);
  },
};
export const SingleSelection: Story = {
  args: { selectionMode: 'single', defaultSelectedKeys: ['b'] },
};
