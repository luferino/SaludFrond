type FieldControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

export function readTreatmentReportValue(value: unknown, path: string): unknown {
 return path.split('.').reduce<unknown>((parent, key) => {
  if (parent === null || typeof parent !== 'object' || !Object.hasOwn(parent, key)) return undefined;
  return (parent as Record<string, unknown>)[key];
 }, value);
}

export function canAppendTreatmentReportRow(originalLength: number, appendedRows: number, max: number): boolean {
 return originalLength + appendedRows < max;
}

const parseOriginal = (control: FieldControl): { state: string; value?: unknown } => {
 try { return JSON.parse(control.dataset.reportOriginal ?? '{"state":"missing"}'); }
 catch { return { state: 'missing' }; }
};
const checkedValues = (controls: FieldControl[]): string[] => controls.filter((control): control is HTMLInputElement => control instanceof HTMLInputElement && control.checked).map((control) => control.value);
const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);

/** Enhances only the parent-owned form; server decoding remains authoritative. */
export function initializeTreatmentReportForm(root: HTMLElement | null): void {
 if (!root || root.dataset.editable !== 'true' || root.dataset.formReady === 'true') return;
 const form = root.closest('form');
 if (!form) return;
 const submitButtons = [...form.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button[type="submit"], input[type="submit"]')];
 submitButtons.forEach((button) => { button.disabled = true; });
 let ready = false;
 const setReady = () => {
  ready = true;
  root.dataset.formReady = 'true';
  for (const editor of root.querySelectorAll<HTMLFieldSetElement>('[data-report-edit-controls]')) editor.disabled = false;
  submitButtons.forEach((button) => { button.disabled = button.dataset.reportKeepDisabled === 'true'; });
 };
 const controls = (): FieldControl[] => [...form.querySelectorAll<FieldControl>('[data-report-path]')];
 const initialValues = new WeakMap<FieldControl, string>();
 const rememberInitialValue = (control: FieldControl) => {
  if (!initialValues.has(control)) initialValues.set(control, control.value);
 };
 const pendingNull = new WeakMap<FieldControl, boolean>();
 const clearField = (path: string) => {
  const control = controls().find((item) => item.dataset.reportPath === path);
  if (control) {
   control.value = '';
   pendingNull.set(control, true);
  }
 };
 const bindClear = (button: HTMLButtonElement) => {
  if (button.dataset.clearBound === 'true') return;
  button.addEventListener('click', () => clearField(button.dataset.clearPath ?? ''));
  button.dataset.clearBound = 'true';
 };
 const updateRepeatable = (container: HTMLElement) => {
  const rows = [...container.querySelectorAll<HTMLElement>(':scope > [data-repeat-row]')].filter((row) => !row.hidden && row.dataset.removed !== 'true');
  const max = Number(container.dataset.max);
  const originalLength = Number(container.dataset.originalLength);
  const appendedCount = rows.filter((row) => row.dataset.newRow === 'true').length;
  const atLimit = !canAppendTreatmentReportRow(originalLength, appendedCount, max);
  const add = container.querySelector<HTMLButtonElement>('[data-add-row]');
  const notice = container.querySelector<HTMLElement>('[data-row-limit]');
  if (add) add.disabled = atLimit;
  if (notice) {
   notice.hidden = !atLimit;
   notice.textContent = atLimit && container.querySelector('[data-original-row][data-removed="true"]')
    ? 'Guardá la eliminación antes de agregar otro elemento.'
    : 'Se alcanzó el máximo permitido.';
  }
  let next = originalLength;
  rows.filter((row) => row.dataset.newRow === 'true').forEach((row) => {
   row.dataset.index = String(next);
   row.querySelectorAll<FieldControl>('[data-report-kind]').forEach((control, columnIndex) => {
    const part = control.dataset.pathPart ?? '';
    const path = container.dataset.repeatable === 'treated_teeth' ? `treated_teeth.${next}` : `canal_measurements.${next}.${part}`;
    const id = `endodontics-${path.replaceAll('.', '-')}`;
    control.name = path;
    control.id = id;
    control.dataset.reportPath = path;
    control.dataset.reportOriginal = '{"state":"missing"}';
    rememberInitialValue(control);
    const label = row.querySelectorAll('label')[columnIndex];
    if (label) { label.htmlFor = id; label.textContent = container.dataset.repeatable === 'treated_teeth' ? `Diente ${next + 1}` : label.textContent; }
   });
   row.querySelectorAll<HTMLButtonElement>('[data-clear-path]').forEach((button, index) => {
    const control = row.querySelectorAll<FieldControl>('[data-report-kind]')[index];
    if (control) button.dataset.clearPath = control.name;
    bindClear(button);
   });
   const heading = row.querySelector('h4');
   if (heading) heading.textContent = `Conducto ${next + 1}`;
   const label = row.querySelector('label');
   if (label && container.dataset.repeatable === 'treated_teeth') label.textContent = `Diente ${next + 1}`;
   next++;
  });
 };
 const repeaters = [...root.querySelectorAll<HTMLElement>('[data-repeatable]')];
 for (const container of repeaters) {
  const template = container.querySelector<HTMLTemplateElement>('template[data-row-template]');
  container.querySelector('[data-add-row]')?.addEventListener('click', () => {
   const rows = [...container.querySelectorAll<HTMLElement>(':scope > [data-repeat-row]')].filter((row) => !row.hidden && row.dataset.removed !== 'true');
   const originalLength = Number(container.dataset.originalLength);
   const appendedCount = rows.filter((row) => row.dataset.newRow === 'true').length;
   if (!canAppendTreatmentReportRow(originalLength, appendedCount, Number(container.dataset.max)) || !template) return;
   container.insertBefore(template.content.cloneNode(true), template);
   const row = container.querySelector<HTMLElement>(':scope > [data-repeat-row]:last-of-type');
   if (row) {
    if (container.dataset.repeatable === 'canal_measurements') {
     const source = container.querySelector('template')?.content.querySelectorAll<HTMLElement>('[data-report-kind]') ?? [];
     row.querySelectorAll<FieldControl>('[data-report-kind]').forEach((control, index) => control.dataset.pathPart = source[index]?.getAttribute('data-path-part') ?? '');
    }
    updateRepeatable(container);
   }
  });
  container.addEventListener('click', (event) => {
   const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-remove-row]');
   const row = button?.closest<HTMLElement>('[data-repeat-row]');
   if (!row) return;
   if (row.dataset.originalRow === 'true') {
    row.dataset.removed = 'true';
    row.hidden = true;
    row.querySelectorAll<FieldControl>('[data-report-path]').forEach((control) => { control.disabled = true; });
   } else row.remove();
   updateRepeatable(container);
  });
  updateRepeatable(container);
 }
 root.querySelectorAll<HTMLButtonElement>('[data-clear-path]').forEach(bindClear);
 controls().forEach(rememberInitialValue);

 const clearPendingValue = (event: Event) => {
  const control = event.target as FieldControl;
  if (control.dataset?.reportPath) pendingNull.delete(control);
 };
 form.addEventListener('input', clearPendingValue);
 form.addEventListener('change', clearPendingValue);
 form.addEventListener('submit', (event) => {
  if (!ready || root.dataset.submitting === 'true') { event.preventDefault(); return; }
 });
 form.addEventListener('formdata', (event) => {
  if (!ready) return;
  const data = (event as FormDataEvent).formData;
  const all = controls();
  const nativeValues = new Map<string, FormDataEntryValue[]>();
  for (const name of new Set(all.map((control) => control.name).filter(Boolean))) {
   nativeValues.set(name, data.getAll(name));
   data.delete(name);
  }
  const appendedRows = new Map<string, number>();
  const blankRows = new Set<string>();
  for (const container of repeaters) {
   let nextIndex = Number(container.dataset.originalLength);
   const kind = container.dataset.repeatable ?? '';
   container.querySelectorAll<HTMLElement>('[data-new-row]').forEach((row) => {
    const oldIndex = row.dataset.index;
    if (oldIndex === undefined) return;
    const rowControls = [...row.querySelectorAll<FieldControl>('[data-report-kind]')];
    const hasValue = rowControls.some((control) => control instanceof HTMLInputElement && control.type === 'checkbox'
     ? control.checked : control.value !== '');
    const key = `${kind}.${oldIndex}`;
    if (!hasValue) blankRows.add(key);
    else appendedRows.set(key, nextIndex++);
   });
   container.querySelectorAll<HTMLElement>('[data-original-row][data-removed="true"]').forEach((row) => {
    const index = row.dataset.index;
    if (index !== undefined) data.append(`__remove.${container.dataset.repeatable}.${index}`, '1');
   });
  }
  const grouped = new Map<string, FieldControl[]>();
  for (const control of all) {
   if (control.disabled || !control.name || !control.dataset.reportPath) continue;
   const group = grouped.get(control.dataset.reportPath) ?? [];
   group.push(control); grouped.set(control.dataset.reportPath, group);
  }
  const outputPath = (path: string): string | null => {
   const match = /^(treated_teeth|canal_measurements)\.(\d+)(?:\.|$)/.exec(path);
   if (!match) return path;
   const key = `${match[1]}.${match[2]}`;
   if (blankRows.has(key)) return null;
   const mapped = appendedRows.get(key);
   return mapped === undefined ? path : path.replace(`${match[1]}.${match[2]}`, `${match[1]}.${mapped}`);
  };
  const orderedGroups = [...grouped].map(([path, group]) => ({ path, output: outputPath(path), group }))
   .filter((entry): entry is { path: string; output: string; group: FieldControl[] } => entry.output !== null)
   .sort((left, right) => {
    const rowIndex = (path: string) => /^(?:treated_teeth|canal_measurements)\.(\d+)/.exec(path)?.[1];
    const a = rowIndex(left.output); const b = rowIndex(right.output);
    return a === undefined || b === undefined ? 0 : Number(a) - Number(b);
   });
  for (const { path, output, group } of orderedGroups) {
   const first = group[0];
   if (first.dataset.reportKind === 'checkboxes') {
    const original = parseOriginal(first);
    const previous = original.state === 'value' && Array.isArray(original.value) ? original.value : [];
    const current = checkedValues(group);
    if (same([...current].sort(), [...previous].sort())) continue;
    data.append(`__field.${output}`, 'set');
    current.forEach((value) => data.append(output, value));
    continue;
   }
   const original = parseOriginal(first);
   if (pendingNull.get(first)) {
    if (original.state !== 'null') data.append(`__field.${output}`, 'null');
    continue;
   }
   const current = nativeValues.get(path)?.[0];
   if (typeof current !== 'string') continue;
   const comparable = typeof HTMLTextAreaElement !== 'undefined' && first instanceof HTMLTextAreaElement
    ? current.replace(/\r\n?/g, '\n')
    : current;
   if (comparable === (initialValues.get(first) ?? '')) continue;
   const nullableEmpty = current === '' && (first.tagName === 'SELECT'
    || (first instanceof HTMLInputElement && first.type === 'number' && first.dataset.reportNullable === 'true'));
   if (nullableEmpty) {
    data.append(`__field.${output}`, 'null');
    continue;
   }
   data.append(`__field.${output}`, 'set'); data.append(output, current);
  }
 });
 setReady();
}
