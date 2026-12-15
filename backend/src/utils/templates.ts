// Replace {placeholders} in a message template. Unknown placeholders are left
// untouched so we never silently send an empty message.
export function renderTemplate(template: string, vars: Record<string, string | undefined | null>): string {
  if (!template) return '';
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    const value = vars[key];
    return value === undefined || value === null ? match : String(value);
  });
}

export default renderTemplate;
