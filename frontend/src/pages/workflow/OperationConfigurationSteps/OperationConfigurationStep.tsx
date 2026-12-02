import type { ReactNode } from 'react';
import { Button } from '../../../lib/components/Button/Button';

export type OperationStep = 'app' | 'integration' | 'method' | 'configuration';

export function getOperationStep(step: OperationStep, hasApp: boolean, connected: boolean, viewOnly: boolean): OperationStep {
  if (!hasApp) return 'app';
  if (step === 'integration' && connected) return 'method';
  if (!viewOnly && !connected && (step === 'method' || step === 'configuration')) return 'integration';
  return step;
}

export type Navigation = {
  onBack?: () => void;
  onCancel: () => void;
};

type StepProps = Navigation & {
  title?: string;
  children: ReactNode;
  next?: { enabled: boolean; onClick: () => void };
  save?: { enabled: boolean; pending: boolean };
  error?: string;
};

export const configurationFormId = 'operation-configuration';

export function OperationConfigurationStep({ title, children, onBack, onCancel, next, save, error }: StepProps) {
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6">
        {title && <h4 className="mb-4 text-sm font-semibold">{title}</h4>}
        {children}
      </div>
      <footer className="shrink-0 border-t border-white/15 px-6 py-4">
        {error && <p role="alert" className="mb-3 text-sm text-red-400">{error}</p>}
        <div className="flex flex-wrap justify-end gap-3">
          {onBack && <Button type="button" variant="neutral" className="mr-auto" disabled={save?.pending} onClick={onBack}>Back</Button>}
          <Button type="button" variant="neutral" disabled={save?.pending} onClick={onCancel}>Cancel</Button>
          {next && <Button type="button" onClick={next.onClick} disabled={!next.enabled}>Next</Button>}
          {save && <Button type="submit" form={configurationFormId} disabled={!save.enabled || save.pending}>
            {save.pending ? 'Saving...' : 'Save'}
          </Button>}
        </div>
      </footer>
    </>
  );
}
