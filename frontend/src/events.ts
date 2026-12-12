export function changedValue(event: unknown): boolean {
  const value = event as { detail?: { value?: boolean }; target?: { checked?: boolean } }
  return value.detail?.value ?? value.target?.checked ?? false
}
export function inputValue(event: unknown): string {
  const value = event as { detail?: { value?: string }; target?: { value?: string } }
  return value.detail?.value ?? value.target?.value ?? ''
}
