let messages: { text: string; title: string }[] = [];
const listeners = new Set<() => void>();

export function showUiError(text: string, title = 'Unable to complete request') {
  if (messages.some((message) => message.text === text && message.title === title)) return;
  messages = [...messages, { text, title }];
  listeners.forEach((listener) => listener());
}

export function dismissUiError() {
  messages = messages.slice(1);
  listeners.forEach((listener) => listener());
}

export function getUiError() {
  return messages[0];
}

export function subscribeToUiErrors(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
