'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SearchableSelect } from '@/components/ui/combobox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { getErrorMessage, toShiftOptions } from '@/components/shared/shift-roster/utils';
import { usePermissionStore } from '@/hooks/use-permission-store';
import {
  applyScheduleTypes,
  bulkAssignScheduleTypes,
  clearScheduleTypeOverride,
  deleteScheduleHistory,
  getScheduleTypePreview,
  overrideScheduleType,
  type ScheduleType,
  type ScheduleTypeRow,
  type UpcomingScheduleChange,
} from '@/services/roster-setup';
import { getWorkingSchedule } from '@/services/settings';

const PAGE_SIZE = 50;
const BRANCH_DEFAULT_VALUE = '__branch_default__';

type FilterState = {
  search: string;
  action: string;
  branch: string;
  position: string;
  level: string;
  scheduleType: string;
};

type FilterKey = keyof FilterState;

type AssignDialogState =
  | { mode: 'single'; row: ScheduleTypeRow }
  | { mode: 'bulk'; rows: ScheduleTypeRow[] }
  | null;

function todayYmd(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function optionsFrom(
  rows: ScheduleTypeRow[],
  idKey: 'branch_id' | 'job_position_id' | 'job_level_id',
  nameKey: 'branch_name' | 'job_position_name' | 'job_level_name',
) {
  const map = new Map<string, string>();
  for (const row of rows) {
    const id = row[idKey];
    if (id != null) map.set(String(id), row[nameKey] ?? String(id));
  }
  return Array.from(map, ([value, label]) => ({ value, label })).sort((a, b) =>
    a.label.localeCompare(b.label),
  );
}

function rowMatches(row: ScheduleTypeRow, filters: FilterState, omit?: FilterKey) {
  const term = filters.search.trim().toLowerCase();
  if (omit !== 'action' && filters.action && row.action !== filters.action) return false;
  if (omit !== 'branch' && filters.branch && String(row.branch_id ?? '') !== filters.branch) return false;
  if (omit !== 'position' && filters.position && String(row.job_position_id ?? '') !== filters.position) {
    return false;
  }
  if (omit !== 'level' && filters.level && String(row.job_level_id ?? '') !== filters.level) return false;
  if (omit !== 'scheduleType' && filters.scheduleType && row.current !== filters.scheduleType) return false;
  if (omit !== 'search' && term) {
    const haystack = [
      row.name,
      row.code,
      row.branch_name,
      row.job_position_name,
      row.job_level_name,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(term)) return false;
  }
  return true;
}

function defaultShiftLabel(
  row: ScheduleTypeRow,
  formatBranchDefault: (name: string) => string,
): string {
  if (row.default_shift_id != null) {
    return row.default_shift_name ?? `#${row.default_shift_id}`;
  }
  return formatBranchDefault(row.branch_default_shift_name ?? '—');
}

async function loadBranchShiftOptions(branchIds: number[]): Promise<Array<{ id: number; name: string }>> {
  const unique = Array.from(new Set(branchIds.filter((id) => id > 0)));
  if (!unique.length) return [];

  const maps = await Promise.all(
    unique.map(async (branchId) => {
      const res = await getWorkingSchedule(String(branchId));
      const map = new Map<number, string>();
      for (const day of res.data?.schedules ?? []) {
        for (const schedule of day.schedules ?? []) {
          if (schedule.shift_id) {
            map.set(schedule.shift_id, schedule.shift_name || String(schedule.shift_id));
          }
        }
      }
      return map;
    }),
  );

  let intersection: Map<number, string> | null = null;
  for (const map of maps) {
    if (!intersection) {
      intersection = new Map(map);
      continue;
    }
    for (const id of Array.from(intersection.keys())) {
      if (!map.has(id)) intersection.delete(id);
    }
  }

  return Array.from(intersection ?? [], ([id, name]) => ({ id, name })).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

export function ScheduleTypesTab({ enabled }: { enabled: boolean }) {
  const t = useTranslations('settings.rosterSetup');
  const canEdit = usePermissionStore((s) => s.can('time_attendance.attendance_configuration.edit'));
  const qc = useQueryClient();
  const [search, setSearch] = React.useState('');
  const [action, setAction] = React.useState('');
  const [branch, setBranch] = React.useState('');
  const [position, setPosition] = React.useState('');
  const [level, setLevel] = React.useState('');
  const [scheduleType, setScheduleType] = React.useState('');
  const [limit, setLimit] = React.useState(PAGE_SIZE);
  const [confirmApply, setConfirmApply] = React.useState(false);
  const [pendingDeleteUpcoming, setPendingDeleteUpcoming] =
    React.useState<UpcomingScheduleChange | null>(null);
  const [selectedIds, setSelectedIds] = React.useState<number[]>([]);
  const [assignDialog, setAssignDialog] = React.useState<AssignDialogState>(null);
  const [upcomingRow, setUpcomingRow] = React.useState<ScheduleTypeRow | null>(null);
  const [assignScheduleType, setAssignScheduleType] = React.useState<ScheduleType>('fixed');
  const [assignShiftValue, setAssignShiftValue] = React.useState(BRANCH_DEFAULT_VALUE);
  const [assignEffectiveFrom, setAssignEffectiveFrom] = React.useState(todayYmd());

  const query = useQuery({
    queryKey: ['schedule-type-preview'],
    queryFn: async () => (await getScheduleTypePreview()).data,
    enabled,
  });

  const assignBranchIds = React.useMemo(() => {
    if (!assignDialog) return [] as number[];
    const rows = assignDialog.mode === 'single' ? [assignDialog.row] : assignDialog.rows;
    return rows.map((row) => row.branch_id).filter((id): id is number => id != null);
  }, [assignDialog]);

  const branchShiftsQuery = useQuery({
    queryKey: ['schedule-type-branch-shifts', assignBranchIds.slice().sort((a, b) => a - b).join(',')],
    queryFn: () => loadBranchShiftOptions(assignBranchIds),
    enabled: Boolean(assignDialog) && assignBranchIds.length > 0,
  });

  const onError = async (e: unknown) => toast.error(await getErrorMessage(e, t('saveFailed')));
  const refresh = () => qc.invalidateQueries({ queryKey: ['schedule-type-preview'] });

  const applyMutation = useMutation({
    mutationFn: applyScheduleTypes,
    onSuccess: () => {
      toast.success(t('applied'));
      setConfirmApply(false);
      refresh();
    },
    onError,
  });

  const rowMutation = useMutation({
    mutationFn: async ({ row, type }: { row: ScheduleTypeRow; type: ScheduleType | null }) =>
      type ? overrideScheduleType(row.employee_id, type) : clearScheduleTypeOverride(row.employee_id),
    onSuccess: () => {
      toast.success(t('scheduleTypeSaved'));
      refresh();
    },
    onError,
  });

  const assignMutation = useMutation({
    mutationFn: async () => {
      if (!assignDialog) return;
      const defaultShiftId = assignShiftValue === BRANCH_DEFAULT_VALUE ? null : Number(assignShiftValue);
      if (assignDialog.mode === 'single') {
        return overrideScheduleType(assignDialog.row.employee_id, {
          schedule_type: assignScheduleType,
          default_shift_id: defaultShiftId,
          effective_from: assignEffectiveFrom,
        });
      }
      return bulkAssignScheduleTypes({
        employee_ids: assignDialog.rows.map((row) => row.employee_id),
        schedule_type: assignScheduleType,
        default_shift_id: defaultShiftId,
        effective_from: assignEffectiveFrom,
      });
    },
    onSuccess: () => {
      toast.success(t('defaultShiftSaved'));
      setAssignDialog(null);
      setSelectedIds([]);
      refresh();
    },
    onError,
  });

  const deleteUpcomingMutation = useMutation({
    mutationFn: async (item: UpcomingScheduleChange) => {
      if (!upcomingRow) return;
      return deleteScheduleHistory(upcomingRow.employee_id, item.id);
    },
    onSuccess: (_data, item) => {
      toast.success(t('upcomingDeleted'));
      setUpcomingRow((row) =>
        row
          ? { ...row, upcoming: row.upcoming.filter((u) => u.id !== item.id) }
          : null,
      );
      refresh();
    },
    onError,
  });

  const openAssignDialog = (state: Exclude<AssignDialogState, null>) => {
    const rows = state.mode === 'single' ? [state.row] : state.rows;
    const first = rows[0];
    setAssignScheduleType((first?.current as ScheduleType) || 'fixed');
    setAssignShiftValue(
      first?.default_shift_id != null ? String(first.default_shift_id) : BRANCH_DEFAULT_VALUE,
    );
    setAssignEffectiveFrom(todayYmd());
    setAssignDialog(state);
  };

  const typeLabel = (type: ScheduleType | null) =>
    type === 'roster' ? t('typeRoster') : type === 'fixed' ? t('typeFixed') : '—';

  const allRows = query.data?.rows ?? [];
  const filters = React.useMemo<FilterState>(
    () => ({ search, action, branch, position, level, scheduleType }),
    [search, action, branch, position, level, scheduleType],
  );

  const branchOptions = React.useMemo(
    () =>
      optionsFrom(
        allRows.filter((row) => rowMatches(row, filters, 'branch')),
        'branch_id',
        'branch_name',
      ),
    [allRows, filters],
  );
  const positionOptions = React.useMemo(
    () =>
      optionsFrom(
        allRows.filter((row) => rowMatches(row, filters, 'position')),
        'job_position_id',
        'job_position_name',
      ),
    [allRows, filters],
  );
  const levelOptions = React.useMemo(
    () =>
      optionsFrom(
        allRows.filter((row) => rowMatches(row, filters, 'level')),
        'job_level_id',
        'job_level_name',
      ),
    [allRows, filters],
  );

  React.useEffect(() => {
    if (branch && !branchOptions.some((o) => o.value === branch)) setBranch('');
  }, [branch, branchOptions]);
  React.useEffect(() => {
    if (position && !positionOptions.some((o) => o.value === position)) setPosition('');
  }, [position, positionOptions]);
  React.useEffect(() => {
    if (level && !levelOptions.some((o) => o.value === level)) setLevel('');
  }, [level, levelOptions]);

  const rows = React.useMemo(
    () => allRows.filter((row) => rowMatches(row, filters)),
    [allRows, filters],
  );

  const visibleRows = rows.slice(0, limit);
  const visibleIds = visibleRows.map((row) => row.employee_id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
  // Bulk actions only include employees that match the current filters.
  const selectedRows = rows.filter((row) => selectedIds.includes(row.employee_id));

  React.useEffect(() => {
    const valid = new Set(allRows.map((row) => row.employee_id));
    setSelectedIds((ids) => ids.filter((id) => valid.has(id)));
  }, [allRows]);

  const summary = query.data?.summary;
  const filtersActive = Boolean(
    search.trim() || action || branch || position || level || scheduleType,
  );
  const visibleChanges = rows.filter((row) => row.action === 'change').length;
  const colSpan = canEdit ? 9 : 7;

  const resetLimit = () => setLimit(PAGE_SIZE);

  const shiftSelectOptions = [
    { value: BRANCH_DEFAULT_VALUE, label: t('useBranchDefault') },
    ...toShiftOptions(branchShiftsQuery.data),
  ];
  const assignShiftIsValid =
    assignShiftValue === BRANCH_DEFAULT_VALUE ||
    shiftSelectOptions.some((option) => option.value === assignShiftValue);

  React.useEffect(() => {
    if (!assignDialog || branchShiftsQuery.isLoading || branchShiftsQuery.isError) return;
    if (assignShiftValue === BRANCH_DEFAULT_VALUE) return;
    const allowed = new Set(toShiftOptions(branchShiftsQuery.data).map((s) => s.value));
    if (!allowed.has(assignShiftValue)) {
      setAssignShiftValue(BRANCH_DEFAULT_VALUE);
    }
  }, [
    assignDialog,
    assignShiftValue,
    branchShiftsQuery.data,
    branchShiftsQuery.isError,
    branchShiftsQuery.isLoading,
  ]);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-secondary">{t('scheduleTypesHint')}</p>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-3">
          <Input
            className="w-64"
            placeholder={t('searchEmployee')}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              resetLimit();
            }}
          />
          <div className="w-56">
            <SearchableSelect
              options={branchOptions}
              value={branch}
              placeholder={t('allBranches')}
              onValueChange={(v) => {
                setBranch(String(v ?? ''));
                resetLimit();
              }}
            />
          </div>
          <div className="w-56">
            <SearchableSelect
              options={positionOptions}
              value={position}
              placeholder={t('allJobPositions')}
              onValueChange={(v) => {
                setPosition(String(v ?? ''));
                resetLimit();
              }}
            />
          </div>
          <div className="w-56">
            <SearchableSelect
              options={levelOptions}
              value={level}
              placeholder={t('allJobLevels')}
              onValueChange={(v) => {
                setLevel(String(v ?? ''));
                resetLimit();
              }}
            />
          </div>
          <div className="w-44">
            <SearchableSelect
              options={[
                { value: 'fixed', label: t('typeFixed') },
                { value: 'roster', label: t('typeRoster') },
              ]}
              value={scheduleType}
              placeholder={t('allScheduleTypes')}
              onValueChange={(v) => {
                setScheduleType(String(v ?? ''));
                resetLimit();
              }}
            />
          </div>
          <div className="w-56">
            <SearchableSelect
              options={[
                { value: 'change', label: t('actionChange') },
                { value: 'overridden', label: t('actionOverridden') },
                { value: 'keep', label: t('actionKeep') },
              ]}
              value={action}
              placeholder={t('allEmployees')}
              onValueChange={(v) => {
                setAction(String(v ?? ''));
                resetLimit();
              }}
            />
          </div>
        </div>
        {canEdit ? (
          <div className="flex flex-col items-end gap-1">
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                disabled={!selectedRows.length || assignMutation.isPending}
                onClick={() => openAssignDialog({ mode: 'bulk', rows: selectedRows })}
              >
                {t('assignShiftBulk', { count: selectedRows.length })}
              </Button>
              <Button
                disabled={!summary?.changes || applyMutation.isPending || filtersActive}
                onClick={() => setConfirmApply(true)}
              >
                {t('applyDefaults', { count: summary?.changes ?? 0 })}
              </Button>
            </div>
            {filtersActive ? (
              <p className="text-xs text-text-secondary">{t('clearFiltersToApply')}</p>
            ) : null}
          </div>
        ) : null}
      </div>

      {summary ? (
        <p className="text-sm text-text-secondary">
          {filtersActive
            ? t('scheduleTypesFilteredSummary', {
                employees: summary.employees,
                visible: rows.length,
                visibleChanges,
                changes: summary.changes,
                overridden: summary.overridden,
              })
            : t('scheduleTypesSummary', {
                employees: summary.employees,
                changes: summary.changes,
                overridden: summary.overridden,
              })}
        </p>
      ) : null}

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              {canEdit ? (
                <TableHead className="w-10">
                  <Checkbox
                    checked={allVisibleSelected}
                    aria-label={t('selectAll')}
                    onCheckedChange={(v) => {
                      setSelectedIds((ids) =>
                        v === true
                          ? Array.from(new Set([...ids, ...visibleIds]))
                          : ids.filter((id) => !visibleIds.includes(id)),
                      );
                    }}
                  />
                </TableHead>
              ) : null}
              <TableHead>{t('employee')}</TableHead>
              <TableHead>{t('branch')}</TableHead>
              <TableHead>{t('positionLevel')}</TableHead>
              <TableHead>{t('currentType')}</TableHead>
              <TableHead>{t('defaultType')}</TableHead>
              <TableHead>{t('employeeDefaultShift')}</TableHead>
              <TableHead>{t('upcomingChanges')}</TableHead>
              {canEdit ? <TableHead className="text-right">{t('actions')}</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.isLoading ? (
              <TableRow>
                <TableCell colSpan={colSpan} className="text-center text-text-secondary">
                  {t('loading')}
                </TableCell>
              </TableRow>
            ) : null}
            {query.isError ? (
              <TableRow>
                <TableCell colSpan={colSpan} className="text-center text-destructive">
                  {t('loadFailed')}
                </TableCell>
              </TableRow>
            ) : null}
            {query.isSuccess && !rows.length ? (
              <TableRow>
                <TableCell colSpan={colSpan} className="text-center text-text-secondary">
                  {t('noEmployees')}
                </TableCell>
              </TableRow>
            ) : null}
            {visibleRows.map((row) => (
              <TableRow key={row.employee_id}>
                {canEdit ? (
                  <TableCell>
                    <Checkbox
                      checked={selectedIds.includes(row.employee_id)}
                      aria-label={row.name ?? String(row.employee_id)}
                      onCheckedChange={(v) => {
                        setSelectedIds((ids) =>
                          v === true
                            ? Array.from(new Set([...ids, row.employee_id]))
                            : ids.filter((id) => id !== row.employee_id),
                        );
                      }}
                    />
                  </TableCell>
                ) : null}
                <TableCell>
                  <div className="font-medium">{row.name ?? '—'}</div>
                  <div className="text-xs text-text-secondary">{row.code}</div>
                </TableCell>
                <TableCell>{row.branch_name ?? '—'}</TableCell>
                <TableCell>
                  <div>{row.job_position_name ?? '—'}</div>
                  <div className="text-xs text-text-secondary">{row.job_level_name ?? '—'}</div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    {typeLabel(row.current)}
                    {row.overridden ? (
                      <Badge variant="outline" className="text-[10px]">
                        {t('setByHr')}
                      </Badge>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    {typeLabel(row.proposed)}
                    {row.action === 'change' ? (
                      <Badge variant="secondary" className="text-[10px]">
                        {t('willChange')}
                      </Badge>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>
                  {defaultShiftLabel(row, (name) => t('branchDefaultShift', { name }))}
                </TableCell>
                <TableCell>
                  {(row.upcoming?.length ?? 0) > 0 ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setUpcomingRow(row)}
                    >
                      <Badge variant="secondary">{row.upcoming.length}</Badge>
                      <span className="ml-2">{t('viewUpcoming')}</span>
                    </Button>
                  ) : (
                    <span className="text-text-secondary">—</span>
                  )}
                </TableCell>
                {canEdit ? (
                  <TableCell className="text-right">
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={assignMutation.isPending}
                        onClick={() => openAssignDialog({ mode: 'single', row })}
                      >
                        {t('changeShift')}
                      </Button>
                      {row.current !== 'roster' || !row.overridden ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={rowMutation.isPending}
                          onClick={() => rowMutation.mutate({ row, type: 'roster' })}
                        >
                          {t('setRoster')}
                        </Button>
                      ) : null}
                      {row.current !== 'fixed' || !row.overridden ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={rowMutation.isPending}
                          onClick={() => rowMutation.mutate({ row, type: 'fixed' })}
                        >
                          {t('setFixed')}
                        </Button>
                      ) : null}
                      {row.overridden ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={rowMutation.isPending}
                          onClick={() => rowMutation.mutate({ row, type: null })}
                        >
                          {t('useDefault')}
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {rows.length > limit ? (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
            {t('showMore', { shown: limit, total: rows.length })}
          </Button>
        </div>
      ) : null}

      <Dialog open={confirmApply} onOpenChange={setConfirmApply}>
        <DialogContent className="max-w-md bg-white">
          <DialogHeader>
            <DialogTitle>{t('applyTitle')}</DialogTitle>
            <DialogDescription>{t('applyConfirm', { count: summary?.changes ?? 0 })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmApply(false)}>
              {t('cancel')}
            </Button>
            <Button disabled={applyMutation.isPending} onClick={() => applyMutation.mutate()}>
              {t('apply')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(assignDialog)}
        onOpenChange={(open) => {
          if (!open) setAssignDialog(null);
        }}
      >
        <DialogContent className="max-w-md bg-white">
          <DialogHeader>
            <DialogTitle>
              {assignDialog?.mode === 'bulk'
                ? t('assignShiftTitle', { count: assignDialog.rows.length })
                : t('changeShiftTitle')}
            </DialogTitle>
            <DialogDescription>
              {assignDialog?.mode === 'bulk'
                ? t('assignShiftHint')
                : t('changeShiftHint', { name: assignDialog?.row.name ?? '—' })}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4 py-2">
            <div className="space-y-2">
              <Label>{t('scheduleTypeField')}</Label>
              <SearchableSelect
                options={[
                  { value: 'fixed', label: t('typeFixed') },
                  { value: 'roster', label: t('typeRoster') },
                ]}
                value={assignScheduleType}
                onValueChange={(v) => setAssignScheduleType((String(v ?? 'fixed') as ScheduleType) || 'fixed')}
              />
            </div>
            <div className="space-y-2">
              <Label>{t('employeeDefaultShift')}</Label>
              <SearchableSelect
                options={shiftSelectOptions}
                value={assignShiftValue}
                placeholder={t('selectShift')}
                disabled={branchShiftsQuery.isLoading}
                onValueChange={(v) => setAssignShiftValue(String(v ?? BRANCH_DEFAULT_VALUE))}
              />
              {branchShiftsQuery.isError ? (
                <p className="text-xs text-destructive">{t('shiftOptionsFailed')}</p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="effective-from">{t('effectiveFrom')}</Label>
              <Input
                id="effective-from"
                type="date"
                min="2000-01-01"
                value={assignEffectiveFrom}
                onChange={(e) => setAssignEffectiveFrom(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignDialog(null)}>
              {t('cancel')}
            </Button>
            <Button
              disabled={
                assignMutation.isPending ||
                !assignEffectiveFrom ||
                !assignShiftIsValid ||
                branchShiftsQuery.isLoading ||
                (assignBranchIds.length > 0 && branchShiftsQuery.isError)
              }
              onClick={() => assignMutation.mutate()}
            >
              {t('save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(upcomingRow)}
        onOpenChange={(open) => {
          if (!open) setUpcomingRow(null);
        }}
      >
        <DialogContent className="max-w-lg bg-white">
          <DialogHeader>
            <DialogTitle>{t('upcomingTitle')}</DialogTitle>
            <DialogDescription>
              {t('upcomingHint', { name: upcomingRow?.name ?? '—' })}
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('effectiveFrom')}</TableHead>
                  <TableHead>{t('scheduleTypeField')}</TableHead>
                  <TableHead>{t('employeeDefaultShift')}</TableHead>
                  {canEdit ? <TableHead className="text-right">{t('actions')}</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {(upcomingRow?.upcoming ?? []).map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>{item.effective_from}</TableCell>
                    <TableCell>{typeLabel(item.schedule_type)}</TableCell>
                    <TableCell>
                      {item.default_shift_id != null
                        ? (item.default_shift_name ?? `#${item.default_shift_id}`)
                        : t('branchDefaultShift', {
                            name: upcomingRow?.branch_default_shift_name ?? '—',
                          })}
                    </TableCell>
                    {canEdit ? (
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={deleteUpcomingMutation.isPending}
                          onClick={() => setPendingDeleteUpcoming(item)}
                        >
                          {t('deleteUpcoming')}
                        </Button>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
                {upcomingRow && !upcomingRow.upcoming.length ? (
                  <TableRow>
                    <TableCell colSpan={canEdit ? 4 : 3} className="text-center text-text-secondary">
                      {t('noUpcoming')}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUpcomingRow(null)}>
              {t('cancel')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(pendingDeleteUpcoming)}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteUpcoming(null);
        }}
      >
        <DialogContent className="max-w-md bg-white">
          <DialogHeader>
            <DialogTitle>{t('deleteUpcomingTitle')}</DialogTitle>
            <DialogDescription>
              {t('deleteUpcomingConfirm', {
                date: pendingDeleteUpcoming?.effective_from ?? '—',
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingDeleteUpcoming(null)}>
              {t('cancel')}
            </Button>
            <Button
              disabled={deleteUpcomingMutation.isPending || !pendingDeleteUpcoming}
              onClick={() => {
                if (!pendingDeleteUpcoming) return;
                deleteUpcomingMutation.mutate(pendingDeleteUpcoming, {
                  onSettled: () => setPendingDeleteUpcoming(null),
                });
              }}
            >
              {t('deleteUpcoming')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
