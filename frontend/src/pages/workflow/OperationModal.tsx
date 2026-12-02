import { useEffect, useRef, useState } from 'react';
import { useApps, type App } from './AppsList';
import { useIntegrations } from '../dashboard/integrations';
import { useSaveOperation, type OperationPosition, type Operation } from './operations';
import { AppSelectionStep } from './OperationConfigurationSteps/AppSelectionStep';
import { ConfigurationStep } from './OperationConfigurationSteps/ConfigurationStep';
import { IntegrationConnectionStep } from './OperationConfigurationSteps/IntegrationConnectionStep';
import { MethodSelectionStep } from './OperationConfigurationSteps/MethodSelectionStep';
import { getOperationStep, OperationConfigurationStep, type OperationStep } from './OperationConfigurationSteps/OperationConfigurationStep';
import { HTTPError } from 'ky';

const operationTypes = [
  { type: 'trigger', label: 'App Event', description: 'Wait for something to happen inside an app', icon: 'M13 2 4 14h7l-1 8 10-12h-7l1-8Z' },
  { type: 'data_trans', label: 'Data Transformation', description: 'Take the previous result and edit it so that the output is different', icon: 'M4 7h16M4 17h16M8 4v6m8 4v6' },
  { type: 'ai_data_trans', label: 'AI', description: 'Define a prompt to take the previous result and let AI create the output', icon: 'm12 3 3 6 6 3-6 3-3 6-3-6-6-3 6-3 3-6Z' },
  { type: 'action_in_app', label: 'App Action', description: 'Take previous input data and perform an operation inside a connected app', icon: 'M4 4h16v16H4V4Zm4 8h8m-3-3 3 3-3 3' },
] as const;

type SelectableOperationType = typeof operationTypes[number]['type'];

export function OperationModal({ workflowId, position, operation, triggerOnly = false, viewOnly = false, onClose }: {
  workflowId: string; position?: OperationPosition; operation?: Operation; triggerOnly?: boolean; viewOnly?: boolean; onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selectedType, setSelectedType] = useState<SelectableOperationType | null>(operation
    ? operationTypes.find((item) => item.type === operation.type)?.type ?? null : triggerOnly ? 'trigger' : null);
  const selected = operationTypes.find((operation) => operation.type === selectedType);
  const [selectedAppId, setSelectedApp] = useState<string | null>(operation ? operation.appId : null);
  const [selectedMethod, setSelectedMethod] = useState<string | null>(operation ? operation.method : null);
  const [requestedStep, setStep] = useState<OperationStep>(operation?.appId && operation.method ? 'configuration' : 'app');
  const [configuration, setConfiguration] = useState(operation?.configuration as Record<string, unknown> | undefined);
  const appsQuery = useApps();
  const integrationsQuery = useIntegrations();
  const selectedApp = appsQuery.data?.apps.find((app) => app.id === selectedAppId);
  const [error, setError] = useState('');
  const appType = selectedType === 'trigger' || selectedType === 'action_in_app' ? selectedType : null;
  const integration = integrationsQuery.data?.integrations.find((item) => item.id === selectedApp?.integration_id);
  const connected = !!integration?.is_connected && !integration.needs_reauth && !integrationsQuery.isError;
  const step = getOperationStep(requestedStep, !!selectedApp, connected, viewOnly);
  const saveMutation = useSaveOperation(workflowId, operation?.id);
  const editingDisabled = viewOnly || saveMutation.isPending;
  const sourceId = operation ? operation.previous?.id : position?.sourceId;
  const close = () => { if (!saveMutation.isPending) onClose(); };
  const isTypeDisabled = (type: SelectableOperationType) => {
    if (editingDisabled) return true;
    if (triggerOnly) return type !== 'trigger';
    return type === 'trigger' && sourceId !== undefined;
  };

  const save = async (configuration: Record<string, unknown>) => {
    if (!selectedApp || !selectedMethod || !appType || !connected || editingDisabled) return;
    setError('');
    try {
      await saveMutation.mutateAsync({ appId: selectedApp.id, method: selectedMethod, type: appType, position, configuration });
      onClose();
    } catch (saveError) {
      const body = saveError instanceof HTTPError
        ? await saveError.response.json().catch(() => null) as { error?: string; issues?: { path: (string | number)[]; message: string }[] } | null : null;
      setError(body?.issues?.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join(' · ')
        || body?.error || 'Unable to save operation. Please try again.');
    }
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const goTo = (next: OperationStep) => {
    setStep(next);
    setError('');
  };

  const selectApp = (app: App) => {
    if (app.id === selectedAppId) return;
    setSelectedApp(app.id);
    setSelectedMethod(null);
    setConfiguration(undefined);
  };

  const renderStep = () => {
    if (!selected) {
      return <OperationConfigurationStep onCancel={close}>
        <p className="py-10 text-center text-secondary">Choose an operation type from the left-hand panel.</p>
      </OperationConfigurationStep>;
    }

    if (!appType) {
      return <OperationConfigurationStep onCancel={close}>
        <p className="text-sm text-secondary">Configuration for this operation type is coming soon.</p>
      </OperationConfigurationStep>;
    }

    if (viewOnly && (!selectedApp || !selectedMethod)) {
      return <OperationConfigurationStep onCancel={close}>
        <p className="text-sm text-secondary">{appsQuery.isPending ? 'Loading operation...' : 'The saved configuration is unavailable.'}</p>
      </OperationConfigurationStep>;
    }

    if (!selectedApp || step === 'app') {
      return <AppSelectionStep selectedApp={selectedApp} onSelect={selectApp} onNext={() => goTo('integration')} onCancel={close} />;
    }

    if (step === 'integration') {
      return <IntegrationConnectionStep key={selectedApp.integration_id} integration={integration}
        loading={integrationsQuery.isPending} failed={integrationsQuery.isError}
        retry={() => void integrationsQuery.refetch()} onBack={() => goTo('app')} onCancel={close} />;
    }

    if (step === 'method' || !selectedMethod) {
      return <MethodSelectionStep app={selectedApp} type={appType} method={selectedMethod}
        onBack={() => goTo('app')} onNext={() => goTo('configuration')} onCancel={close}
        onSelect={(method) => {
          if (method === selectedMethod) return;
          setSelectedMethod(method);
          setConfiguration(undefined);
        }} />;
    }
    
    return <ConfigurationStep app={selectedApp} type={appType} method={selectedMethod}
      workflowId={workflowId} sourceId={sourceId} configuration={configuration}
      onChange={setConfiguration} onSave={(value) => void save(value)}
      viewOnly={viewOnly} saving={saveMutation.isPending} error={error}
      onBack={viewOnly ? undefined : () => goTo('method')} onCancel={close} />;
  };

  return (
    <dialog ref={dialogRef} aria-labelledby="operation-modal-title" onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
      className="m-auto w-[calc(100%_-_2rem)] max-w-5xl overflow-hidden rounded-2xl border border-white/15 bg-background p-0 text-text shadow-panel backdrop:bg-black/60">
      <div className="flex h-[94dvh] flex-col overflow-hidden">
        <header className="flex shrink-0 items-center justify-between border-b border-white/15 px-6 py-4">
          <h2 id="operation-modal-title" className="text-lg font-semibold">{viewOnly ? 'View operation' : operation ? 'Edit operation' : 'Operation'}</h2>
          <button type="button" onClick={close} disabled={saveMutation.isPending} aria-label="Close" className="rounded-full px-2 py-1 text-secondary hover:bg-white/10 hover:text-text">✕</button>
        </header>
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside aria-label="Operation types" className="flex h-full min-h-0 w-2/5 shrink-0 flex-col gap-2 overflow-y-auto overscroll-contain border-r border-white/15 p-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:w-[300px]">
            {operationTypes.map((operation) => (
              <button key={operation.type} type="button" disabled={isTypeDisabled(operation.type)} aria-pressed={selectedType === operation.type}
                onClick={() => { 
                  setSelectedType(operation.type); 
                  setSelectedApp(null); 
                  setSelectedMethod(null); 
                  setConfiguration(undefined);
                  goTo('app');
                }}
                className={`flex w-full shrink-0 gap-3 rounded-xl border p-4 text-left transition disabled:cursor-default disabled:opacity-40 ${selectedType === operation.type ? 'border-primary bg-primary/20' : 'border-transparent enabled:hover:border-white/15 enabled:hover:bg-white/5'}`}>
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/5">
                  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d={operation.icon} /></svg>
                </span>
                <span><span className="block text-sm font-semibold">{operation.label}</span><span className="mt-1 block text-xs leading-relaxed text-secondary">{operation.description}</span></span>
              </button>
            ))}
          </aside>
          <section aria-live="polite" className="flex min-h-0 min-w-0 flex-1 flex-col">
            {selected && (
              <div className="shrink-0 px-6 pt-6 pb-4">
                <h3 className="mb-2 text-base font-semibold">{selected.label}</h3>
                <p className="text-sm text-secondary">{selected.description}</p>
              </div>
            )}
            {renderStep()}
          </section>
        </div>
      </div>
    </dialog>
  );
}
