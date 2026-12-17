import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui';
import s from './remote.module.css';

export function GitDisclosure({
  label,
  expanded,
  toggle,
}: {
  label: string;
  expanded: boolean;
  toggle: () => void;
}) {
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <Button variant="plain" className={s.disclosure} aria-expanded={expanded} onPress={toggle}>
      <Chevron size={16} aria-hidden />
      {label}
    </Button>
  );
}
