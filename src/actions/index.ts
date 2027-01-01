import { defineAction } from 'astro:actions';
import { z } from 'astro/zod';
import {
	handleLogin,
	handleLogout,
	handleRegister,
	handleForgotPassword,
	handleResetPassword,
} from '../pods/auth/actions';
import { handleCreateSubject } from '../pods/subject/actions/subjects';
import { handleCreateGroup } from '../pods/group/actions/groups';
import { handleCreateSubjectGroup } from '../pods/subject-group/actions/subject-groups';
import { handleCreateStudent } from '../pods/student/actions/students';
import { handleCreateTeacher } from '../pods/teacher/actions/teachers';
import { handleCreatePatient } from '../pods/paciente/actions/patients';
import { activateTeacherHabilitation, revokeTeacherHabilitation } from '../pods/teacher-habilitation/actions';
import { activateStudentHabilitation, revokeStudentHabilitation } from '../pods/student-habilitation/actions';
import { handleCreateKinesiologyAmendment, handleCreateKinesiologyEvaluation, handleSubmitKinesiologyEvaluation, handleUpdateKinesiologyEvaluation } from '../pods/kinesiology-evaluation/actions/evaluations';

import { searchAvailablePatient, enablePatientAvailability, withdrawPatientAvailability } from '../pods/patient-availability/actions';
import { createReceptionAccount, grantReceptionCareer, grantReceptionRole, revokeReceptionCareerGrant, revokeReceptionRole } from '../pods/reception-account/actions';
import { switchActiveRole } from '../pods/active-role/actions';
import { searchReceptionAvailabilityPatient, enableReceptionAvailability, withdrawReceptionAvailability } from '../pods/reception-availability/actions';
import { matchReceptionPatient, reuseReceptionPatient, registerReceptionPatient, updateReceptionPatientContact } from '../pods/reception-patient/actions';
import { reassignTeacherAssignment } from '../pods/teacher-assignment/reassign';
import { endTeacherAssignment } from '../pods/teacher-assignment/end';
import { createTeacherAssignment } from '../pods/teacher-assignment/actions';
import { handleRecordTeacherConsent } from '../pods/teacher-clinical/actions/consent';
import { handleRequestTeacherCorrection, handleValidateTeacherSubmission } from '../pods/teacher-clinical/actions/reviews';
import { ORAL_SURGERY_FORM_FIELDS, handleCreateOralSurgeryDraft, handleDeclareOralSurgeryConsent, handleUpdateOralSurgeryDraft } from '../pods/oral-surgery-draft/actions/drafts';
import { handleAuthorizeOralSurgeryDraft } from '../pods/oral-surgery-draft/actions/authorizations';
import { OPERATIVE_REPORT_FORM_FIELDS, handleCloseOperativeReport, handleSaveOperativeReport } from '../pods/oral-surgery-draft/actions/operative-report';
import { PRACTICAL_EVALUATION_FORM_FIELDS, handleCorrectPracticalEvaluation, handleGradePracticalEvaluation } from '../pods/oral-surgery-draft/actions/practical-evaluation';
import { handleEnableHygieneSubject } from '../pods/hygiene-preventive-draft/actions/subjects';
import { HYGIENE_FORM_FIELDS, HYGIENE_MARK_FIELDS, handleCreateHygieneDraft, handleUpdateHygieneDraft } from '../pods/hygiene-preventive-draft/actions/drafts';
import { handleDeclareHygieneConsent } from '../pods/hygiene-preventive-draft/actions/consent';
import { handleCreateHygieneProcedure, handleDeleteHygieneProcedure, handleUpdateHygieneProcedure } from '../pods/hygiene-preventive-draft/actions/procedures';
import { handleApproveHygieneProcedure } from '../pods/hygiene-preventive-draft/actions/approval';
import { handleCreateEndodonticsDraft } from '../pods/endodontics-draft/actions/create';
import { handleSaveEndodonticsNativeForm } from '../pods/endodontics-draft/actions/save';
import { handleSaveEndodonticsTreatmentReport } from '../pods/endodontics-draft/actions/save-treatment-report';
import { handleCloseEndodonticsTreatmentReport } from '../pods/endodontics-draft/actions/close-treatment-report';
import { handleCreateEndodonticsAttendance } from '../pods/endodontics-draft/actions/create-attendance';
import { handleApproveEndodonticsAttendance } from '../pods/endodontics-draft/actions/approve-attendance';
import { handleCreateEndodonticsDischarge } from '../pods/endodontics-draft/actions/create-discharge';

const UUID_INPUT = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const ID_INPUT = z.string().regex(/^[1-9]\d{0,18}$/);
const LIST_COORDINATE_INPUTS = {
 list_limit: z.string().regex(/^\d+$/).optional(), list_offset: z.string().regex(/^\d+$/).optional(),
 list_patient_id: UUID_INPUT.optional(), list_student_id: UUID_INPUT.optional(),
 list_subject_id: UUID_INPUT.optional(), list_academic_group_id: UUID_INPUT.optional(),
};

// Raw form entries as an exact-key record for handlers that reject unknown keys. A repeated or non-text entry yields an empty
// record, which such handlers reject. Null prototype keeps a crafted `__proto__` entry as a real key, never as a prototype change.
function strictFormRecord(form: FormData): Record<string, unknown> {
	const record: Record<string, unknown> = Object.create(null);
	for (const [name, value] of form.entries()) {
		if (typeof value !== 'string' || Object.hasOwn(record, name)) return {};
		record[name] = value;
	}
	return record;
}

export const server = {
	recordTeacherConsent: defineAction({
		accept: 'form',
		input: z.object({
			id: z.string(), patient_id: z.string(), subject_id: z.string(), academic_group_id: z.string(),
			paper_signature_date: z.string(), ...LIST_COORDINATE_INPUTS,
		}).strict(),
		handler: handleRecordTeacherConsent,
	}),
	validateTeacherSubmission: defineAction({
		accept: 'form',
		input: z.object({
			id: z.string(), patient_id: z.string(), subject_id: z.string(), academic_group_id: z.string(), submission_id: z.string(), ...LIST_COORDINATE_INPUTS,
		}).strict(),
		handler: handleValidateTeacherSubmission,
	}),
	requestTeacherCorrection: defineAction({
		accept: 'form',
		input: z.object({
			id: z.string(), patient_id: z.string(), subject_id: z.string(), academic_group_id: z.string(), submission_id: z.string(), reason: z.string(), ...LIST_COORDINATE_INPUTS,
		}).strict(),
		handler: handleRequestTeacherCorrection,
	}),
	searchAvailablePatient,
	enablePatientAvailability,
	withdrawPatientAvailability,
	matchReceptionPatient,
	reuseReceptionPatient,
	registerReceptionPatient,
	updateReceptionPatientContact,
	searchReceptionAvailabilityPatient,
	enableReceptionAvailability,
	withdrawReceptionAvailability,
	createTeacherAssignment,
	endTeacherAssignment,
	reassignTeacherAssignment,
	activateTeacherHabilitation,
	revokeTeacherHabilitation,
	activateStudentHabilitation,
	revokeStudentHabilitation,
	createReceptionAccount,
	grantReceptionCareer,
	revokeReceptionCareerGrant,
	grantReceptionRole,
	revokeReceptionRole,
	switchActiveRole,
	login: defineAction({
		accept: 'form',
		input: z.object({
			username: z.string().min(1),
			password: z.string().min(1),
			returnTo: z.string().optional(),
		}),
		handler: handleLogin,
	}),
	logout: defineAction({
		accept: 'form',
		handler: handleLogout,
	}),
	register: defineAction({
		accept: 'form',
		input: z.object({
			username: z.string().min(1),
			email: z.string().min(1),
			password: z.string().min(1),
		}),
		handler: handleRegister,
	}),
	forgotPassword: defineAction({
		accept: 'form',
		input: z.object({
			username: z.string().min(1),
		}),
		handler: handleForgotPassword,
	}),
	resetPassword: defineAction({
		accept: 'form',
		input: z.object({
			token: z.string().min(1),
			newPassword: z.string().min(10),
		}),
		handler: handleResetPassword,
	}),
	createSubject: defineAction({
		accept: 'form',
		input: z.object({ name: z.string().trim().min(1), career_id: UUID_INPUT }),
		handler: handleCreateSubject,
	}),
	createGroup: defineAction({
		accept: 'form',
		input: z.object({
			career_id: UUID_INPUT,
			academic_year: z.preprocess(
				(value) => typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : value,
				z.number().int().min(1).max(2_147_483_647),
			),
			curriculum_semester: z.preprocess(
				(value) => typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : value,
				z.number().int().min(1).max(2_147_483_647),
			),
			name: z.string().trim().min(1),
		}),
		handler: handleCreateGroup,
	}),
	createSubjectGroup: defineAction({
		accept: 'form',
		input: z.object({
			subject_id: z.string().trim().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
			academic_group_id: z.string().trim().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
		}),
		handler: handleCreateSubjectGroup,
	}),
	createStudent: defineAction({
		accept: 'form',
		input: z.object({
			username: z.string().min(1),
			password: z.string().min(10),
			nombres: z.string().min(1),
			apellidos: z.string().min(1),
			codalumno: z.string().min(1),
			email: z.string().optional(),
			celular: z.string().optional(),
		}),
		handler: handleCreateStudent,
	}),
	createTeacher: defineAction({
		accept: 'form',
		input: z.object({
			username: z.string().min(1),
			password: z.string().min(10),
			nombres: z.string().min(1),
			apellidos: z.string().min(1),
			email: z.string().optional(),
			celular: z.string().optional(),
		}),
		handler: handleCreateTeacher,
	}),
	createKinesiologyEvaluation: defineAction({
		accept: 'form',
		input: z.object({
			patient_id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
			subject_id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
			academic_group_id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
			assignment_id: z.string(), limit: z.string(), offset: z.string(), content: z.any(), ...LIST_COORDINATE_INPUTS,
		}).strict(),
		handler: handleCreateKinesiologyEvaluation,
	}),
	updateKinesiologyEvaluation: defineAction({
		accept: 'form',
		input: z.object({
			id: z.string().regex(/^[1-9]\d{0,18}$/), assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
			admission_date: z.string().optional(), admission_status: z.string().optional(), occupation: z.string().optional(),
			referring_physician: z.string().optional(), 'antecedent-hta': z.string().optional(),
			'antecedent-dbt': z.string().optional(), 'antecedent-diu': z.string().optional(),
			'antecedent-sedentary_lifestyle': z.string().optional(), 'antecedent-pacemaker': z.string().optional(),
			'antecedent-other': z.string().optional(), antecedents_keys: z.string().optional(), illness_history: z.string().optional(),
			medical_diagnosis: z.string().optional(), kinesiology_diagnosis: z.string().optional(),
			objectives: z.string().optional(), proposed_treatment: z.string().optional(),
		}).catchall(z.string()).refine((input) => Object.keys(input).every((key) => Object.hasOwn(LIST_COORDINATE_INPUTS, key)
			|| ['id', 'assignment_id', 'limit', 'offset', 'admission_date', 'admission_status', 'occupation', 'referring_physician', 'antecedent-hta', 'antecedent-dbt', 'antecedent-diu', 'antecedent-sedentary_lifestyle', 'antecedent-pacemaker', 'antecedent-other', 'antecedents_keys', 'illness_history', 'medical_diagnosis', 'kinesiology_diagnosis', 'objectives', 'proposed_treatment'].includes(key)
			|| /^study-(?:type|description|date)-\d+$/.test(key)), 'El formulario contiene campos no permitidos.'),

		handler: handleUpdateKinesiologyEvaluation,
	}),
	submitKinesiologyEvaluation: defineAction({
		accept: 'form',
		input: z.object({
			id: z.string().regex(/^[1-9]\d{0,18}$/), assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
		}).strict(),
		handler: handleSubmitKinesiologyEvaluation,
	}),
	createKinesiologyAmendment: defineAction({
		accept: 'form',
		input: z.object({
			id: z.string().regex(/^[1-9]\d{0,18}$/), assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
			confirm: z.literal('on'),
		}).strict(),
		handler: handleCreateKinesiologyAmendment,
	}),
	createOralSurgeryDraft: defineAction({
		accept: 'form',
		input: z.object({
			patient_id: UUID_INPUT, subject_id: UUID_INPUT, academic_group_id: UUID_INPUT,
			assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
		}).strict(),
		handler: handleCreateOralSurgeryDraft,
	}),
	updateOralSurgeryDraft: defineAction({
		accept: 'form',
		input: z.object({
			id: z.string(), expected_version: z.string(), assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
			...Object.fromEntries(ORAL_SURGERY_FORM_FIELDS.map((name) => [name, z.string().optional()])),
		}).strict(),
		handler: handleUpdateOralSurgeryDraft,
	}),
	declareOralSurgeryConsent: defineAction({
		accept: 'form',
		input: z.object({
			id: z.string(), expected_version: z.string(), assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
			paper_signed: z.literal('on'),
		}).strict(),
		handler: handleDeclareOralSurgeryConsent,
	}),
	authorizeOralSurgeryDraft: defineAction({
		accept: 'form',
		input: z.object({
			id: ID_INPUT, patient_id: UUID_INPUT, subject_id: UUID_INPUT, academic_group_id: UUID_INPUT,
			expected_version: ID_INPUT, consent_declaration_id: ID_INPUT,
			paper_consent_verified: z.literal('on'),
		}).strict(),
		handler: handleAuthorizeOralSurgeryDraft,
	}),
	saveOralSurgeryOperativeReport: defineAction({
		accept: 'form',
		input: z.object({
			id: z.string(), expected_draft_version: z.string(), expected_version: z.string().optional(),
			assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
			...Object.fromEntries(OPERATIVE_REPORT_FORM_FIELDS.map((name) => [name, z.string().optional()])),
		}).strict(),
		handler: handleSaveOperativeReport,
	}),
	closeOralSurgeryOperativeReport: defineAction({
		accept: 'form',
		input: z.object({
			id: ID_INPUT, patient_id: UUID_INPUT, subject_id: UUID_INPUT, academic_group_id: UUID_INPUT,
			expected_version: ID_INPUT, expected_draft_version: ID_INPUT,
			ready_confirmed: z.literal('on'),
		}).strict(),
		handler: handleCloseOperativeReport,
	}),
	gradeOralSurgeryPracticalEvaluation: defineAction({
		accept: 'form',
		input: z.object({
			id: ID_INPUT, patient_id: UUID_INPUT, subject_id: UUID_INPUT, academic_group_id: UUID_INPUT,
			...Object.fromEntries(PRACTICAL_EVALUATION_FORM_FIELDS.map((name) => [name, z.string().optional()])),
		}).strict(),
		handler: handleGradePracticalEvaluation,
	}),
	correctOralSurgeryPracticalEvaluation: defineAction({
		accept: 'form',
		input: z.object({
			id: ID_INPUT, patient_id: UUID_INPUT, subject_id: UUID_INPUT, academic_group_id: UUID_INPUT,
			expected_revision: ID_INPUT, reason: z.string().optional(),
			...Object.fromEntries(PRACTICAL_EVALUATION_FORM_FIELDS.map((name) => [name, z.string().optional()])),
		}).strict(),
		handler: handleCorrectPracticalEvaluation,
	}),
	createEndodonticsDraft: defineAction({
		accept: 'form',
		handler: (form: FormData, context) => handleCreateEndodonticsDraft(strictFormRecord(form), context),
	}),
	saveEndodonticsDraft: defineAction({
		accept: 'form',
		handler: handleSaveEndodonticsNativeForm,
	}),
	saveEndodonticsTreatmentReport: defineAction({
		accept: 'form',
		handler: handleSaveEndodonticsTreatmentReport,
	}),
	closeEndodonticsTreatmentReport: defineAction({
		accept: 'form',
		input: z.object({
			id: ID_INPUT, expected_version: ID_INPUT, expected_draft_version: ID_INPUT,
			irreversible_confirmed: z.literal('on'),
		}).strict(),
		handler: handleCloseEndodonticsTreatmentReport,
	}),
	createEndodonticsAttendance: defineAction({
		accept: 'form',
		handler: handleCreateEndodonticsAttendance,
	}),
	approveEndodonticsAttendance: defineAction({
		accept: 'form',
		input: z.object({
			id: z.string(),
			attendance_id: z.string(),
		}).strict(),
		handler: handleApproveEndodonticsAttendance,
	}),
	createEndodonticsDischarge: defineAction({
		accept: 'form',
		input: z.object({
			id: z.string(),
			discharge_date: z.string(),
			return_date: z.string().optional(),
		}).strict(),
		handler: handleCreateEndodonticsDischarge,
	}),
	enableHygieneSubject: defineAction({
		accept: 'form',
		input: z.object({ subject_id: UUID_INPUT, irreversible_confirmed: z.literal('on') }).strict(),
		handler: handleEnableHygieneSubject,
	}),
	createHygieneDraft: defineAction({
		accept: 'form',
		input: z.object({
			patient_id: UUID_INPUT, subject_id: UUID_INPUT, academic_group_id: UUID_INPUT,
			assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
		}).strict(),
		handler: handleCreateHygieneDraft,
	}),
	updateHygieneDraft: defineAction({
		accept: 'form',
		input: z.object({
			id: z.string(), expected_version: z.string(), assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
			// Checkbox face fields post one value per checked mark, so they are arrays; every other control is a single string.
			...Object.fromEntries(HYGIENE_FORM_FIELDS.map((name) => [name, HYGIENE_MARK_FIELDS.includes(name) ? z.array(z.enum(['caries', 'filled'])).optional() : z.string().optional()])),
		}).strict(),
		handler: handleUpdateHygieneDraft,
	}),
	declareHygieneConsent: defineAction({
		accept: 'form',
		input: z.object({
			id: ID_INPUT, assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
			paper_signed: z.literal('on'),
			signer: z.enum(['patient', 'parent']),
			signer_name: z.string().optional(),
			signer_document: z.string().optional(),
		}).strict(),
		handler: handleDeclareHygieneConsent,
	}),
	createHygieneProcedure: defineAction({
		accept: 'form',
		input: z.object({
			id: ID_INPUT, assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
			procedure_date: z.string().optional(),
			description: z.string().optional(),
		}).strict(),
		handler: handleCreateHygieneProcedure,
	}),
	updateHygieneProcedure: defineAction({
		accept: 'form',
		input: z.object({
			id: ID_INPUT, procedure_id: ID_INPUT, expected_version: ID_INPUT, assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
			procedure_date: z.string().optional(),
			description: z.string().optional(),
		}).strict(),
		handler: handleUpdateHygieneProcedure,
	}),
	deleteHygieneProcedure: defineAction({
		accept: 'form',
		input: z.object({
			id: ID_INPUT, procedure_id: ID_INPUT, expected_version: ID_INPUT, assignment_id: z.string(), limit: z.string(), offset: z.string(), ...LIST_COORDINATE_INPUTS,
		}).strict(),
		handler: handleDeleteHygieneProcedure,
	}),
	approveHygieneProcedure: defineAction({
		accept: 'form',
		input: z.object({
			id: ID_INPUT, procedure_id: ID_INPUT, expected_version: ID_INPUT,
			patient_id: UUID_INPUT, subject_id: UUID_INPUT, academic_group_id: UUID_INPUT,
			approval_confirmed: z.literal('on'),
			// The list and assignment choice of the teacher page, carried so the redirect keeps them.
			assignment_id: z.string().optional(), ...LIST_COORDINATE_INPUTS,
		}).strict(),
		handler: handleApproveHygieneProcedure,
	}),
	createPatient: defineAction({
		accept: 'form',
		input: z.object({
			documento: z.string().min(1),
			nombres: z.string().min(1),
			apellidos: z.string().min(1),
			fecha_nacimiento: z.string().min(1),
			email: z.string().min(1),
			celular: z.string().min(1),
			sexo: z.string().min(1),
			direccion: z.string().min(1),
		}),
		handler: handleCreatePatient,
	}),
};
