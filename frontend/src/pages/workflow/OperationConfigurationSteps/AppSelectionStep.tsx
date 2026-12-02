import { AppsList, type App } from '../AppsList';
import { OperationConfigurationStep, type Navigation } from './OperationConfigurationStep';

export function AppSelectionStep({ selectedApp, onSelect, onNext, ...navigation }: Navigation & {
  selectedApp?: App;
  onSelect: (app: App) => void;
  onNext: () => void;
}) {
  return (
    <OperationConfigurationStep {...navigation} title="Choose an app" next={{ enabled: !!selectedApp, onClick: onNext }}>
      <AppsList selectedId={selectedApp?.id ?? null} onSelect={onSelect} />
    </OperationConfigurationStep>
  );
}
