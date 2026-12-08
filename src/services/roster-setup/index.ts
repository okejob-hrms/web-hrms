import { api } from '@/lib/api';
import type { ApiResponse } from '@/lib/types';

export type ScheduleType = 'roster' | 'fixed';

export type UpcomingScheduleChange = {
  id: number;
  schedule_type: ScheduleType;
  default_shift_id: number | null;
  default_shift_name: string | null;
  effective_from: string;
};

export type ScheduleTypeRow = {
  employee_id: number;
  code: string | null;
  name: string | null;
  branch_id: number | null;
  branch_name: string | null;
  job_position_id: number | null;
  job_position_name: string | null;
  job_level_id: number | null;
  job_level_name: string | null;
  current: ScheduleType | null;
  proposed: ScheduleType;
  overridden: boolean;
  team_lead_id: number | null;
  action: 'keep' | 'change' | 'overridden';
  default_shift_id: number | null;
  default_shift_name: string | null;
  branch_default_shift_name: string | null;
  upcoming: UpcomingScheduleChange[];
};

export type ScheduleTypePreview = {
  summary: { employees: number; changes: number; overridden: number };
  rows: ScheduleTypeRow[];
};

export type OverrideScheduleTypePayload = {
  schedule_type: ScheduleType;
  default_shift_id?: number | null;
  effective_from?: string;
};

export type BulkAssignScheduleTypePayload = {
  employee_ids: number[];
  schedule_type?: ScheduleType;
  default_shift_id?: number | null;
  effective_from: string;
};

export type RosterTeamRow = {
  lead: { id: number; name: string | null; branch_id: number | null; branch_name: string | null };
  member_count: number;
  member_ids: number[];
  owner_status: string;
  owner: { id: number; name: string | null } | null;
  supervisor: { id: number; name: string | null; job_level_id: number | null } | null;
};

export type RosterSettings = {
  team_lead_job_level_ids: number[];
  owner_job_level_ids: number[];
  job_levels: Array<{ id: number; name: string }>;
  shifts: Array<{ id: number; name: string }>;
  branches: Array<{ id: number; name: string; uses_shift_roster: boolean; default_shift_id: number | null }>;
};

export type RosterSettingsPayload = {
  team_lead_job_level_ids?: number[];
  owner_job_level_ids?: number[];
  branches?: Array<{ id: number; uses_shift_roster: boolean; default_shift_id: number | null }>;
};

const base = 'setting/attendance';

/** Full-tenant preview can exceed the default 10s ky timeout (esp. over a DB tunnel). */
const PREVIEW_TIMEOUT_MS = 60_000;

export const getScheduleTypePreview = async () =>
  api
    .get(`${base}/schedule-types/preview`, { timeout: PREVIEW_TIMEOUT_MS })
    .json<ApiResponse<ScheduleTypePreview>>();

export const applyScheduleTypes = async () =>
  api
    .post(`${base}/schedule-types/apply`, { timeout: PREVIEW_TIMEOUT_MS })
    .json<ApiResponse<Record<string, number>>>();

export const overrideScheduleType = async (
  employeeId: number,
  payload: ScheduleType | OverrideScheduleTypePayload,
) => {
  const json: OverrideScheduleTypePayload =
    typeof payload === 'string' ? { schedule_type: payload } : payload;

  return api
    .put(`${base}/schedule-types/${employeeId}`, { json })
    .json<
      ApiResponse<{
        id: number;
        schedule_type: ScheduleType;
        schedule_type_overridden: boolean;
        default_shift_id: number | null;
      }>
    >();
};

export const bulkAssignScheduleTypes = async (payload: BulkAssignScheduleTypePayload) =>
  api
    .put(`${base}/schedule-types`, { json: payload })
    .json<ApiResponse<{ updated: number }>>();

export const clearScheduleTypeOverride = async (employeeId: number) =>
  api
    .delete(`${base}/schedule-types/${employeeId}/override`)
    .json<ApiResponse<{ id: number; schedule_type: ScheduleType; schedule_type_overridden: boolean }>>();

export const deleteScheduleHistory = async (employeeId: number, historyId: number) =>
  api
    .delete(`${base}/schedule-types/${employeeId}/history/${historyId}`)
    .json<ApiResponse<{ employee_id: number; deleted_id: number }>>();

export const getRosterTeams = async (withoutOwner = false) =>
  api
    .get(`${base}/roster-teams`, { searchParams: withoutOwner ? { without_owner: '1' } : {} })
    .json<ApiResponse<RosterTeamRow[]>>();

export const getRosterSettings = async () =>
  api.get(`${base}/roster-settings`).json<ApiResponse<RosterSettings>>();

export const updateRosterSettings = async (payload: RosterSettingsPayload) =>
  api.put(`${base}/roster-settings`, { json: payload }).json<ApiResponse<RosterSettings>>();
