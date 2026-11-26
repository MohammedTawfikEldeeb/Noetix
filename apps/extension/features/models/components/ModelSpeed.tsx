import { Brain, Zap } from 'lucide-react';

const SPEEDS = {
  fast: { label: 'Fast', hint: 'Starts answering right away', Icon: Zap },
  thinking: { label: 'Thinking', hint: 'Thinks before answering, so the first words take longer', Icon: Brain },
} as const;

/** Whether a model answers right away or thinks first. */
export function ModelSpeed({ speed }: { speed: keyof typeof SPEEDS }) {
  const { label, hint, Icon } = SPEEDS[speed];
  return (
    <span className={`model-speed is-${speed}`} title={hint}>
      <Icon size={9} aria-hidden="true" />{label}
    </span>
  );
}
