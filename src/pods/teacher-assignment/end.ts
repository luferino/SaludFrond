import { defineAction } from 'astro:actions';
import { z } from 'astro/zod';
import { ApiError, apiFetchBinary } from '../../shared/apiClient';
import { getSession } from '../../shared/session';
import { listTeacherPatients } from '../teacher-clinical/api';
import { listTeacherContexts, listTeacherStudents } from './api';

const uuid = z.string().uuid();
const id = z.string().refine(value => /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n);
const limit = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(100));
const offset = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(10000));
const selection = z.strictObject({
 id, patient_id: uuid, student_habilitation_id: uuid, student_id: uuid,
 subject_id: uuid, academic_group_id: uuid, confirm: z.string().optional(),
 end_reason: z.string().trim().optional(), q: z.string().trim().max(100),
 limit, offset, student_limit: limit, student_offset: offset,
 active_limit: limit, active_offset: offset, patient_limit: limit, patient_offset: offset,
});
const timestamp = z.iso.datetime({ offset: true });
const ended = z.strictObject({
 id, patient_id: uuid, student_habilitation_id: uuid, subject_id: uuid, academic_group_id: uuid,
 assigned_at: timestamp, assigned_by: uuid, ended_at: timestamp, ended_by: uuid, end_reason: z.string(),
});

type Outcome = 'ended' | 'invalid' | 'conflict' | 'denied' | 'expired' | 'unavailable' | 'uncertain';

export const endTeacherAssignment = defineAction({
 accept: 'form',
 async handler(form, { cookies }) {
  if (!getSession(cookies)) return { outcome: 'expired' };
  // Native form coercion would silently choose one value for repeated fields.
  if (!(form instanceof FormData) || [...form.keys()].some(key => form.getAll(key).length !== 1)) {
   return { outcome: 'invalid' };
  }
  const parsed = selection.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { outcome: 'invalid' };
  const input = parsed.data;
  const { subject_id, academic_group_id, patient_id, end_reason, limit, offset } = input;
  const scope = { subject_id, academic_group_id };
  const context = `${subject_id}:${academic_group_id}`;
  const result = (outcome: Outcome) => ({ outcome, context, limit, offset,
   active_limit: input.active_limit, active_offset: input.active_offset,
   q: input.q, student_limit: input.student_limit, student_offset: input.student_offset,
   patient_limit: input.patient_limit, patient_offset: input.patient_offset,
  });
  if (input.confirm !== 'end' || !end_reason) return result('invalid');
  let attempted = false;
  try {
   const contexts = await listTeacherContexts({ limit, offset }, cookies);
   if (contexts.items.filter(row => row.subject_id === subject_id && row.academic_group_id === academic_group_id).length !== 1) return result('denied');
   const students = await listTeacherStudents({ ...scope, q: input.q, limit: input.student_limit, offset: input.student_offset }, cookies);
   const holders = students.items.filter(row => row.student_habilitation_id === input.student_habilitation_id);
   if (holders.length !== 1 || holders[0].student_id !== input.student_id) return result('conflict');
   const { items } = await listTeacherPatients({ limit: 2, offset: 0 }, cookies, { ...scope, patient_id });
   const source = items[0];
   const keys = ['id', 'patient_id', 'student_habilitation_id', 'subject_id', 'academic_group_id'] as const;
   if (items.length !== 1 || keys.some(key => source[key] !== input[key])) return result('conflict');

   // Require exactly 200 and reject redirects rather than replaying the POST.
   attempted = true;
   const response = await apiFetchBinary(`/patient-assignments/${input.id}/end`, {
    cookies, method: 'POST', contentType: 'application/json', body: new TextEncoder().encode(JSON.stringify({ end_reason })),
   });
   if (response.status !== 200) return result('uncertain');
   const row = ended.parse(await response.json());
   if (keys.some(key => row[key] !== source[key]) || row.end_reason !== end_reason
    || row.assigned_by !== source.assigned_by || Date.parse(row.assigned_at) !== Date.parse(source.assigned_at)
    || Date.parse(row.ended_at) < Date.parse(row.assigned_at)) return result('uncertain');
   return result('ended');
  } catch (error) {
   if (error instanceof ApiError) {
    if (error.status === 401) return result('expired');
    if (error.status === 403) return result('denied');
    if ([404, 409].includes(error.status)) return result('conflict');
    if (error.status === 400) return result('invalid');
   }
   return result(attempted ? 'uncertain' : 'unavailable');
  }
 },
});
