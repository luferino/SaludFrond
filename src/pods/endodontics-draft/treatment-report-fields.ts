export type TreatmentReportField = Readonly<{
 path: string;
 label: string;
 kind: 'text' | 'integer' | 'enum' | 'checkboxes' | 'repeatable-text' | 'table';
 nullable?: boolean;
 min?: number;
 max?: number;
 options?: readonly string[];
 choices?: readonly Readonly<{ value: string; label: string }>[];
 rows?: readonly Readonly<{ value: string; label: string }>[];
 columns?: readonly Readonly<{ path: string; label: string; kind?: 'text' | 'enum'; options?: readonly string[] }>[];
 group?: string;
}>;

const instrumentation = ['manual', 'rotary', 'oscillatory', 'hybrid', 'ultrasonic', 'laser'];
const rotarySystem = ['Free Tip', 'Protaper', 'K3', 'RACE', 'Endo IZE', 'Injecta'];
const modality = ['traditional', 'crown_down', 'step_back', 'stepped', 'double_stepped', 'goerig_et_al'];
const obturation = ['lateral_condensation', 'vertical_condensation', 'thermomechanical', 'single_cone', 'injectable', 'cement_only'];
const irrigants = ['sodium_hypochlorite', 'detergent', 'edta', 'hydrogen_peroxide', 'chlorhexidine', 'lime_water'];
const medications = ['calcium_hydroxide', 'pmcc', 'antibiotic', 'formocresol', 'corticosteroids', 'iodoform'];
const sealers = ['oze', 'calcium_hydroxide', 'glass_ionomer', 'resins', 'silicone', 'mta'];
const optionLabels: Record<string, string> = {
 manual: 'Manual', rotary: 'Rotatoria', oscillatory: 'Oscilatoria', hybrid: 'Híbrida', ultrasonic: 'Ultrasónica', laser: 'Láser',
 'Free Tip': 'Free Tip', Protaper: 'Protaper', K3: 'K3', RACE: 'RACE', 'Endo IZE': 'Endo IZE', Injecta: 'Injecta',
 traditional: 'Tradicional', crown_down: 'Crown-down', step_back: 'Step-back', stepped: 'Stepped', double_stepped: 'Double-stepped', goerig_et_al: 'Goerig et al.',
 lateral_condensation: 'Condensación lateral', vertical_condensation: 'Condensación vertical', thermomechanical: 'Termomecánica', single_cone: 'Cono único', injectable: 'Inyectable', cement_only: 'Solo cemento',
 sodium_hypochlorite: 'Hipoclorito de sodio', detergent: 'Detergente', edta: 'EDTA', hydrogen_peroxide: 'Peróxido de hidrógeno', chlorhexidine: 'Clorhexidina', lime_water: 'Agua de cal',
 calcium_hydroxide: 'Hidróxido de calcio', pmcc: 'PMCC', antibiotic: 'Antibiótico', formocresol: 'Formocresol', corticosteroids: 'Corticoesteroides', iodoform: 'Yodoformo',
 oze: 'Óxido de zinc y eugenol', glass_ionomer: 'Ionómero de vidrio', resins: 'Resinas', silicone: 'Silicona', mta: 'MTA', canal_entry: 'Entrada del conducto', apex_mm: 'Milímetros desde el ápice',
};
const choices = (options: readonly string[]) => Object.freeze(options.map((value) => Object.freeze({ value, label: optionLabels[value] ?? value })));
const textColumns = (items: readonly (readonly [string, string])[]) => Object.freeze(items.map(([path, label]) => Object.freeze({ path, label })));
const accessRows = [
 ['access_cavity_preparation', 'Preparación de la cavidad de acceso'],
 ['canal_entry_preparation', 'Preparación de la entrada al conducto'],
 ['anticurvature_wear', 'Desgaste anticurvatura'], ['other', 'Otro'],
] as const;
const accessColumns = [
 ['high_speed_bur', 'Fresa de alta velocidad'], ['low_speed_bur', 'Fresa de baja velocidad'],
 ['rotary_file', 'Lima rotatoria'], ['manual_file', 'Lima manual'], ['other', 'Otro'],
] as const;
const canalColumns = Object.freeze([...textColumns([
 ['tooth', 'Diente'], ['canal', 'Conducto'], ['reference_point', 'Punto de referencia'],
 ['real_tooth_length', 'Longitud real del diente'], ['real_working_length', 'Longitud real de trabajo'],
 ['apical_patency_instrument', 'Instrumento de permeabilidad apical'], ['initial_instrument', 'Instrumento inicial'],
 ['memory_instrument', 'Instrumento memoria'], ['final_instrument', 'Instrumento final'],
 ['main_gutta_percha', 'Cono principal de gutapercha'], ['accessory_gutta_percha', 'Cono accesorio de gutapercha'],
]), Object.freeze({ path: 'obturation_cut.option', label: 'Corte de obturación', kind: 'enum' as const, options: Object.freeze(['canal_entry', 'apex_mm']), choices: choices(['canal_entry', 'apex_mm']) }), Object.freeze({ path: 'obturation_cut.apex_mm', label: 'Distancia al ápice (mm)' })]);
const checklist = (group: string, label: string, options: readonly string[]) => [
 Object.freeze({ path: `technique_checklists.${group}.selected`, label, kind: 'checkboxes' as const, options: Object.freeze([...options]), choices: choices(options), group }),
 Object.freeze({ path: `technique_checklists.${group}.other_text`, label: `Otro: ${label.toLocaleLowerCase('es')}`, kind: 'text' as const, nullable: true, group }),
];
const groups = [
 ['instrumentation_technique', 'Técnica de instrumentación', instrumentation],
 ['rotary_system', 'Sistema rotatorio', rotarySystem], ['modality', 'Modalidad', modality],
 ['obturation_technique', 'Técnica de obturación', obturation], ['irrigants', 'Irrigantes', irrigants],
 ['intracanal_medication', 'Medicación intraconducto', medications], ['sealer', 'Sellador', sealers],
] as const;
const fields: readonly TreatmentReportField[] = Object.freeze([
 Object.freeze({ path: 'treated_teeth', label: 'Dientes tratados', kind: 'repeatable-text', max: 8 }),
 ...[
  ['diagnosis', 'Diagnóstico'], ['treatment_plan', 'Plan de tratamiento'], ['accidents', 'Accidentes'], ['observations', 'Observaciones'],
 ].map(([path, label]) => Object.freeze({ path, label, kind: 'text' as const, nullable: true })),
 Object.freeze({ path: 'session_count', label: 'Número de sesiones', kind: 'integer', nullable: true, min: 0, max: Number.MAX_SAFE_INTEGER, group: 'general' }),
 Object.freeze({ path: 'access_procedures', label: 'Procedimientos de acceso', kind: 'table', rows: Object.freeze(accessRows.map(([value, label]) => Object.freeze({ value, label }))), columns: textColumns(accessColumns) }),
 ...groups.flatMap(([group, label, options]) => checklist(group, label, options)),
 ...['sodium_hypochlorite', 'edta', 'chlorhexidine'].map((name) => Object.freeze({ path: `technique_checklists.irrigants.percentages.${name}`, label: `Porcentaje de ${optionLabels[name]}`, kind: 'text' as const, nullable: true, group: 'irrigants' })),
 Object.freeze({ path: 'canal_measurements', label: 'Mediciones de conductos', kind: 'table', max: 64, columns: canalColumns }),
]);

/** Immutable declarative clinical field metadata shared by the student and readonly teacher views. */
export function createEndodonticsTreatmentReportFieldDescriptors(): readonly TreatmentReportField[] { return fields; }
