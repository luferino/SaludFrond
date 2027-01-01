import { defineAction } from 'astro:actions';
import { z } from 'astro/zod';
import { ApiError, apiFetchBinary } from '../../shared/apiClient';
import { getSession } from '../../shared/session';
import { listTeacherPatients } from '../teacher-clinical/api';
import { listTeacherContexts, listTeacherStudents } from './api';

const uuid = z.string().uuid().transform(value => value.toLowerCase());
const id = z.string().refine(value => /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n);
const limit = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(100));
const offset = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(10000));
const selection = z.strictObject({
 id, patient_id: uuid, subject_id: uuid, academic_group_id: uuid, student_id: uuid, student_habilitation_id: uuid,
 destination: uuid, target_habilitation: uuid, target_student: uuid, confirm: z.literal('reassign'),
 groups_offset: offset, targets_offset: offset, q: z.string().trim().max(100),
 limit, offset, student_limit: limit, student_offset: offset,
 patient_limit: limit, patient_offset: offset, active_limit: limit, active_offset: offset,
});
const replacement = z.strictObject({
 id, patient_id: uuid, subject_id: uuid, academic_group_id: uuid, student_habilitation_id: uuid,
 assigned_by: uuid, assigned_at: z.iso.datetime({ offset: true }),
 ended_at: z.null(), ended_by: z.null(), end_reason: z.null(),
});

type Outcome = 'reassigned' | 'invalid' | 'denied' | 'expired' | 'conflict' | 'unavailable' | 'uncertain';

export const reassignTeacherAssignment = defineAction({
 accept: 'form',
 async handler(form, { cookies }) {
  if (!getSession(cookies)) return { outcome: 'expired' };
  if (!(form instanceof FormData) || [...form.keys()].some(key => form.getAll(key).length !== 1)) return { outcome: 'invalid' };
  const parsed = selection.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { outcome: 'invalid' };
  const input = parsed.data;
  const { subject_id, academic_group_id, patient_id, destination, limit, offset, q } = input;
  const result = (outcome: Outcome) => ({ outcome, context: `${subject_id}:${academic_group_id}`, limit, offset, q,
   student_limit: input.student_limit, student_offset: input.student_offset,
   patient_limit: input.patient_limit, patient_offset: input.patient_offset,
   active_limit: input.active_limit, active_offset: input.active_offset,
  });
  if (input.student_id === input.target_student || input.student_habilitation_id === input.target_habilitation) return result('invalid');

  let attempted = false;
  try {
   const hasContext = async (group: string, page: {limit:number; offset:number}) => {
    const { items } = await listTeacherContexts(page, cookies);
    return items.filter(row => row.subject_id === subject_id && row.academic_group_id === group).length === 1;
   };
   if (!await hasContext(academic_group_id, { limit, offset }) ||
       !await hasContext(destination, { limit: 50, offset: input.groups_offset })) return result('denied');

   const matchesStudent = async (group: string, student: string, habilitation: string, page: {limit:number; offset:number; q?:string}) => {
    const { items } = await listTeacherStudents({ subject_id, academic_group_id: group, ...page }, cookies);
    const matches = items.filter(row => row.student_habilitation_id === habilitation);
    return matches.length === 1 && matches[0].student_id === student;
   };
   if (!await matchesStudent(academic_group_id, input.student_id, input.student_habilitation_id,
    { limit: input.student_limit, offset: input.student_offset, q })) return result('conflict');
   if (!await matchesStudent(destination, input.target_student, input.target_habilitation,
    { limit: 50, offset: input.targets_offset })) return result('conflict');

   const { items } = await listTeacherPatients({ limit: 2, offset: 0 }, cookies, { subject_id, academic_group_id, patient_id });
   const keys = ['id','patient_id','subject_id','academic_group_id','student_habilitation_id'] as const;
   if (items.length !== 1 || keys.some(key => items[0][key] !== input[key])) return result('conflict');

   // Only SaludBack can check availability and replace the active assignment atomically.
   const body = { subject_id, academic_group_id: destination, student_habilitation_id: input.target_habilitation };
   attempted = true;
   const response = await apiFetchBinary(`/patient-assignments/${input.id}/reassign`, {
    cookies, method: 'POST', contentType: 'application/json', body: new TextEncoder().encode(JSON.stringify(body)),
   });
   if (response.status !== 200) return result('uncertain');
   const row = replacement.parse(await response.json());
   if (row.id === input.id || row.patient_id !== patient_id || row.subject_id !== subject_id ||
       row.academic_group_id !== destination || row.student_habilitation_id !== input.target_habilitation) return result('uncertain');
   return result('reassigned');
  } catch (error) {
   if (error instanceof ApiError) {
    if (error.status === 401) return result('expired');
    if (error.status === 403) return result('denied');
    if ([404,409].includes(error.status)) return result('conflict');
    if (error.status === 400) return result('invalid');
   }
   return result(attempted ? 'uncertain' : 'unavailable');
  }
 },
});
