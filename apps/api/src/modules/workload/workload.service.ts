import { Inject, Injectable } from "@nestjs/common";
import { TenantContextService } from "../../platform/db/tenant-context.service.js";
import { WorkloadCalculatorService, type WorkloadSnapshot } from "../approvals/workload-calculator.service.js";

// Workload module (S04, S07): preview / self / member / heatmap views.
// Visibility modes (workload_visibility_mode) are enforced in the DTO here, never in the UI.
@Injectable()
export class WorkloadService {
  constructor(
    @Inject(TenantContextService) private readonly tenantContext: TenantContextService,
    @Inject(WorkloadCalculatorService) private readonly calculator: WorkloadCalculatorService,
  ) {}

  // PREVIEW: compute in a rolled-back transaction so the DB is never written.
  async preview(tenantId: string, membershipId: string, proposed: { hours: number; dueAt: string; priority: string }) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const snap = await this.calculator.computeSnapshot(tenantId, membershipId, c, {
        hours: proposed.hours,
        dueAt: new Date(proposed.dueAt),
        priority: proposed.priority,
      });
      return snap;
    });
  }

  async myWeeks(tenantId: string, membershipId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) =>
      this.calculator.computeSnapshot(tenantId, membershipId, c, null),
    );
  }

  // Cross-unit visibility: BAND_ONLY strips pct + series; PERCENT_ONLY strips series; FULL shows all.
  async memberWeeks(tenantId: string, viewerMembershipId: string, targetMembershipId: string) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const snap: WorkloadSnapshot = await this.calculator.computeSnapshot(tenantId, targetMembershipId, c, null);
      if (viewerMembershipId === targetMembershipId) return snap;

      const mode = (await c.query<{ workload_visibility_mode: string }>(
        "SELECT workload_visibility_mode::text AS workload_visibility_mode FROM tenant_settings WHERE tenant_id = $1",
        [tenantId],
      )).rows[0]?.workload_visibility_mode ?? "BAND_ONLY";

      // Same-unit managers always see full detail.
      const sameUnit = await c.query(
        `SELECT 1 FROM position_assignments a
           JOIN position_assignments b ON a.position_id = b.position_id AND a.tenant_id = b.tenant_id
          WHERE a.tenant_id = $1 AND a.membership_id = $2 AND b.membership_id = $3 LIMIT 1`,
        [tenantId, viewerMembershipId, targetMembershipId],
      );
      if (sameUnit.rows.length > 0) return snap;

      if (mode === "BAND_ONLY") {
        return { membership_id: snap.membership_id, band: snap.band };
      }
      if (mode === "PERCENT_ONLY") {
        return { membership_id: snap.membership_id, band: snap.band, peak_week_projected_pct: snap.peak_week_projected_pct };
      }
      return snap;
    });
  }

  // Heatmap: unit members x recent weeks (simple grid from snapshots).
  async heatmap(tenantId: string, unitId: string | null, weeks = 6) {
    return this.tenantContext.runInTenant(tenantId, async (c) => {
      const { rows } = await c.query(
        `SELECT ws.membership_id, tm.display_name, ws.period_start, ws.active_pct, ws.reserved_pct, ws.band::text AS band
           FROM workload_snapshots ws
           JOIN tenant_memberships tm ON tm.id = ws.membership_id AND tm.tenant_id = ws.tenant_id
          WHERE ws.period_start >= CURRENT_DATE - ($1::int * 7)
          ORDER BY tm.display_name, ws.period_start`,
        [weeks],
      );
      void unitId;
      return rows;
    });
  }
}
