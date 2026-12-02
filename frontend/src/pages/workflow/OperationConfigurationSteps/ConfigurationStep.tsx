import type { App } from '../AppsList';
import { useAppMethods, useAppMethodInputSchema, type AppMethodType } from '../operations';
import { SchemaForm } from '../SchemaForm';
import { configurationFormId, OperationConfigurationStep, type Navigation } from './OperationConfigurationStep';

export function ConfigurationStep({ app, type, method, workflowId, sourceId, configuration, onChange, onSave,
  viewOnly, saving, error, ...navigation }: Navigation & {
  app: App;
  type: AppMethodType;
  method: string;
  workflowId: string;
  sourceId?: string;
  configuration?: Record<string, unknown>;
  onChange: (configuration: Record<string, unknown>) => void;
  onSave: (configuration: Record<string, unknown>) => void;
  viewOnly: boolean;
  saving: boolean;
  error: string;
}) {
  const methods = useAppMethods(app.id, type);
  const schema = useAppMethodInputSchema(app.id, method);
  const title = methods.data?.methods.find((item) => item.method === method)?.ui_name ?? method;

  return (
    <OperationConfigurationStep {...navigation} title={`${app.ui_name} · ${title}`} error={error}
      save={{ enabled: !viewOnly && schema.isSuccess, pending: saving }}>
      {schema.isPending ? <p className="text-sm text-secondary">Loading configuration...</p> :
        schema.isError ? (
          <p role="alert" className="text-sm text-red-400">Unable to load configuration.
            <button type="button" className="ml-2 underline" onClick={() => void schema.refetch()}>Retry</button>
          </p>
        ) : (
          <SchemaForm key={`${app.id}-${method}`} id={configurationFormId} schema={schema.data.schema}
            workflowId={workflowId} sourceId={sourceId} initialValue={configuration}
            disabled={viewOnly || saving} onChange={onChange} onSubmit={onSave} />
        )}
    </OperationConfigurationStep>
  );
}
