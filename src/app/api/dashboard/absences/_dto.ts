import { loadAppointmentLookup, mapCoreAppointment } from "@/lib/dashboard-view";
import { staffLabel } from "@/lib/staff/roster";
import type { AbsenceWithAffected } from "@/lib/booking/absences";
import type { StaffAbsenceView } from "@/lib/types";

export async function toAbsenceViews(
  clinicId: string,
  items: AbsenceWithAffected[],
): Promise<StaffAbsenceView[]> {
  const lookup = await loadAppointmentLookup(clinicId);
  const now = Date.now();
  return items.map(({ absence, affected }) => {
    const staff = lookup.staff.find((item) => item.id === absence.staffId);
    return {
      id: absence.id,
      staffId: absence.staffId,
      staffName: staff ? staffLabel(staff) : "Врач удалён",
      startDate: absence.startDate,
      endDate: absence.endDate,
      reason: absence.reason,
      affected: affected.map((item) => mapCoreAppointment(item, lookup, now)),
    };
  });
}
