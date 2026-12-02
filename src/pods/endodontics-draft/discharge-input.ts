import { isCalendarDate } from './attendance-input';

/** Discharge date is a real calendar date; a return date, when present, is a real date on or after the discharge date. */
export function validDischargeDates(dischargeDate: unknown, returnDate: string | null): dischargeDate is string {
 if (!isCalendarDate(dischargeDate)) return false;
 if (returnDate === null) return true;
 return isCalendarDate(returnDate) && returnDate >= dischargeDate;
}
