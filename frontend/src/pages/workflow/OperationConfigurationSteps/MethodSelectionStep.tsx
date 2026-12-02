import { List, ListItem } from '../../../lib/components/List/List';
import type { App } from '../AppsList';
import { useAppMethods, type AppMethodType } from '../operations';
import { OperationConfigurationStep, type Navigation } from './OperationConfigurationStep';

export function MethodSelectionStep({ app, type, method, onSelect, onNext, ...navigation }: Navigation & {
  app: App;
  type: AppMethodType;
  method: string | null;
  onSelect: (method: string) => void;
  onNext: () => void;
}) {
  const methods = useAppMethods(app.id, type);

  return (
    <OperationConfigurationStep {...navigation} title={`Choose a method for ${app.ui_name}`}
      next={{ enabled: !!methods.data?.methods.some((item) => item.method === method) && !methods.isError, onClick: onNext }}>
      {methods.isPending ? <p className="text-sm text-secondary">Loading methods...</p> :
        methods.isError ? <p role="alert" className="text-sm text-red-400">Unable to load methods for this app.</p> :
          !methods.data.methods.length ? <p className="text-sm text-secondary">No methods available for this operation type.</p> : (
            <List id="app-methods">
              {methods.data.methods.map((item) => (
                <ListItem key={item.method} className={item.method === method ? '!border-primary !bg-primary/20 !p-0' : '!p-0'}>
                  <button type="button" aria-pressed={item.method === method} className="w-full p-3 text-left"
                    onClick={() => onSelect(item.method)}>
                    <span className="block text-sm font-semibold">{item.ui_name}</span>
                    <span className="mt-1 block text-xs text-secondary">{item.description}</span>
                  </button>
                </ListItem>
              ))}
            </List>
          )}
    </OperationConfigurationStep>
  );
}
