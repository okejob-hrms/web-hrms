'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import dayjs from 'dayjs';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { CircleHelp } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SearchableSelect } from '@/components/ui/combobox';
import { BasicDatePicker } from '@/components/ui/date-picker';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { Can } from '@/components/auth/can';
import { todayInIndonesiaTimezone } from '@/lib/indonesia-timezone';
import {
  dateToStr,
  getErrorMessage,
  strToDate,
  toShiftOptions,
} from '@/components/shared/shift-roster/utils';
import { getBranchesAll, getShift } from '@/services/settings';
import {
  assignUnresolvedPunch,
  discardUnresolvedPunch,
  getUnresolvedPunches,
  type UnresolvedPunch,
} from '@/services/shift-roster';

/** Punch time in WIB. A zoned instant is converted; a wall-clock string is shown as sent. */
function companyPunch(value: string): { date: string; dateTime: string } {
  const trimmed = value.trim();
  const naive = trimmed.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  const hasZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(trimmed);
  if (naive && !hasZone) {
    return { date: naive[1], dateTime: `${naive[1]} ${naive[2]}` };
  }
  const instant = new Date(trimmed);
  if (Number.isNaN(instant.getTime())) {
    return { date: trimmed.slice(0, 10), dateTime: trimmed };
  }
  const local = new Date(instant.getTime() + 7 * 3_600_000);
  const y = local.getUTCFullYear();
  const m = String(local.getUTCMonth() + 1).padStart(2, '0');
  const d = String(local.getUTCDate()).padStart(2, '0');
  const hh = String(local.getUTCHours()).padStart(2, '0');
  const mm = String(local.getUTCMinutes()).padStart(2, '0');
  return { date: `${y}-${m}-${d}`, dateTime: `${y}-${m}-${d} ${hh}:${mm}` };
}

function urlDate(value: string | null): string {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayjs(value).isValid() ? value : '';
}

function reasonBadgeVariant(
  reason: string | null | undefined,
): 'default' | 'secondary' | 'outline' | 'destructive' {
  if (reason === 'no_roster') return 'destructive';
  if (reason === 'outside_window') return 'secondary';
  if (reason === 'ambiguous') return 'outline';
  return 'outline';
}

export default function SettingsUnresolvedPunches() {
  const t = useTranslations('settings.unresolvedPunches');
  const qc = useQueryClient();
  const searchParams = useSearchParams();
  const [branchId, setBranchId] = React.useState('');
  const [reason, setReason] = React.useState('');
  // Attendance Review deep-links here with ?from=&to= (YYYY-MM-DD).
  const fromFromUrl = searchParams.get('from');
  const toFromUrl = searchParams.get('to');
  const [from, setFrom] = React.useState(() => urlDate(fromFromUrl));
  const [to, setTo] = React.useState(() => urlDate(toFromUrl));
  const [page, setPage] = React.useState(1);

  React.useEffect(() => {
    setFrom(urlDate(fromFromUrl));
    setTo(urlDate(toFromUrl));
    setPage(1);
  }, [fromFromUrl, toFromUrl]);
  const [assignTarget, setAssignTarget] = React.useState<UnresolvedPunch | null>(null);
  const [countedDate, setCountedDate] = React.useState(() => todayInIndonesiaTimezone());
  const [shiftId, setShiftId] = React.useState('');
  const [discardTarget, setDiscardTarget] = React.useState<UnresolvedPunch | null>(null);
  const [discardReason, setDiscardReason] = React.useState('');

  const branchesQuery = useQuery({
    queryKey: ['branches', 'unresolved'],
    queryFn: async () => (await getBranchesAll()).data ?? [],
  });

  const shiftsQuery = useQuery({
    queryKey: ['shifts'],
    queryFn: async () => (await getShift()).data ?? [],
  });

  const listQuery = useQuery({
    queryKey: ['unresolved-punches', branchId, reason, from, to, page],
    queryFn: async () =>
      getUnresolvedPunches({
        branch_id: branchId ? Number(branchId) : undefined,
        reason: reason || undefined,
        from: from || undefined,
        to: to || undefined,
        page,
      }),
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['unresolved-punches'] });

  const assignMutation = useMutation({
    mutationFn: () =>
      assignUnresolvedPunch(assignTarget!.id, {
        counted_date: countedDate,
        shift_id: Number(shiftId),
      }),
    onSuccess: () => {
      toast.success(t('assigned'));
      setAssignTarget(null);
      invalidate();
    },
    onError: async (e) => toast.error(await getErrorMessage(e, t('actionFailed'))),
  });

  const discardMutation = useMutation({
    mutationFn: () => discardUnresolvedPunch(discardTarget!.id, discardReason.trim() || undefined),
    onSuccess: () => {
      toast.success(t('discarded'));
      setDiscardTarget(null);
      invalidate();
    },
    onError: async (e) => toast.error(await getErrorMessage(e, t('actionFailed'))),
  });

  const rows = listQuery.data?.data ?? [];
  const pagination = listQuery.data?.pagination;

  React.useEffect(() => {
    if (pagination && pagination.last_page >= 1 && pagination.current_page > pagination.last_page) {
      setPage(pagination.last_page);
    }
  }, [pagination]);

  const reasonLabel = (value: string | null | undefined) => {
    if (!value) return '—';
    switch (value) {
      case 'no_roster':
        return t('reasonNoRoster');
      case 'outside_window':
        return t('reasonOutsideWindow');
      case 'ambiguous':
        return t('reasonAmbiguous');
      case 'unpaired':
        return t('reasonUnpaired');
      case 'off_pattern':
        return t('reasonOffPattern');
      case 'missing_out':
        return t('reasonMissingOut');
      case 'too_many_shifts':
        return t('reasonTooManyShifts');
      case 'excluded_branch':
        return t('reasonExcludedBranch');
      default:
        return value;
    }
  };

  return (
    <div className="rounded-md bg-white border shadow-sm border-gray-200 flex flex-col gap-4 p-6">
      <div>
        <h2 className="font-semibold text-xl">{t('title')}</h2>
        <p className="text-sm text-text-secondary">{t('subtitle')}</p>
      </div>

      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-2">
          <Label>{t('branch')}</Label>
          <SearchableSelect
            options={[
              { value: '', label: t('allBranches') },
              ...(branchesQuery.data?.map((b) => ({
                value: String(b.id),
                label: b.name,
              })) ?? []),
            ]}
            value={branchId}
            placeholder={t('allBranches')}
            onValueChange={(v) => {
              setBranchId(String(v ?? ''));
              setPage(1);
            }}
          />
        </div>
        <div className="space-y-2">
          <Label>{t('reason')}</Label>
          <SearchableSelect
            options={[
              { value: '', label: t('allReasons') },
              { value: 'no_roster', label: t('reasonNoRoster') },
              { value: 'outside_window', label: t('reasonOutsideWindow') },
              { value: 'ambiguous', label: t('reasonAmbiguous') },
            ]}
            value={reason}
            placeholder={t('allReasons')}
            onValueChange={(v) => {
              setReason(String(v ?? ''));
              setPage(1);
            }}
          />
        </div>
        <BasicDatePicker
          label={t('from')}
          value={strToDate(from)}
          disabled={to ? { after: strToDate(to)! } : undefined}
          onSelect={(d) => {
            setFrom(dateToStr(d));
            setPage(1);
          }}
        />
        <BasicDatePicker
          label={t('to')}
          value={strToDate(to)}
          disabled={from ? { before: strToDate(from)! } : undefined}
          onSelect={(d) => {
            setTo(dateToStr(d));
            setPage(1);
          }}
        />
      </div>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('employee')}</TableHead>
              <TableHead>{t('branch')}</TableHead>
              <TableHead>{t('punchedAt')}</TableHead>
              <TableHead>
                <span className="inline-flex items-center gap-1.5">
                  {t('reason')}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className="inline-flex shrink-0 rounded-full text-text-secondary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        aria-label={t('reasonHelpLabel')}
                      >
                        <CircleHelp className="size-3.5" aria-hidden />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent
                      side="top"
                      className="max-w-sm whitespace-pre-line text-left leading-relaxed"
                    >
                      {t('reasonHelp')}
                    </TooltipContent>
                  </Tooltip>
                </span>
              </TableHead>
              <TableHead>{t('daysPending')}</TableHead>
              <TableHead className="text-right">{t('actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {listQuery.isLoading && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-text-secondary">
                  {t('loading')}
                </TableCell>
              </TableRow>
            )}
            {listQuery.isError && (
              <TableRow>
                <TableCell colSpan={6} className="bg-destructive/5 text-center text-destructive">
                  {t('loadFailed')}
                </TableCell>
              </TableRow>
            )}
            {listQuery.isSuccess && !rows.length && (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-text-secondary">
                  {t('empty')}
                </TableCell>
              </TableRow>
            )}
            {rows.map((row) => {
              const punch = companyPunch(row.punched_at);
              const daysPending = dayjs(todayInIndonesiaTimezone()).diff(dayjs(punch.date), 'day');
              return (
                <TableRow key={row.id}>
                  <TableCell>
                    <div className="font-medium">{row.employee?.user?.name ?? '—'}</div>
                    {row.employee?.code ? (
                      <div className="text-xs text-text-secondary">{row.employee.code}</div>
                    ) : null}
                  </TableCell>
                  <TableCell>{row.employee?.branch?.name ?? '—'}</TableCell>
                  <TableCell>{punch.dateTime}</TableCell>
                  <TableCell>
                    <Badge variant={reasonBadgeVariant(row.unresolved_reason)}>
                      {reasonLabel(row.unresolved_reason)}
                    </Badge>
                  </TableCell>
                  <TableCell>{Math.max(0, daysPending)}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex flex-wrap justify-end gap-2">
                      <Can permission="time_attendance.attendance_records.approval">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setAssignTarget(row);
                            setCountedDate(punch.date);
                            setShiftId('');
                          }}
                        >
                          {t('assign')}
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => {
                            setDiscardTarget(row);
                            setDiscardReason('');
                          }}
                        >
                          {t('discard')}
                        </Button>
                      </Can>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {pagination ? (
        <div className="flex items-center justify-between text-sm text-text-secondary">
          <span>
            {t('pageOf', {
              page: pagination.current_page,
              last: pagination.last_page,
              total: pagination.total,
            })}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={pagination.current_page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              {t('previous')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={pagination.current_page >= pagination.last_page}
              onClick={() => setPage((p) => p + 1)}
            >
              {t('next')}
            </Button>
          </div>
        </div>
      ) : null}

      <Dialog open={Boolean(assignTarget)} onOpenChange={(open) => !open && setAssignTarget(null)}>
        <DialogContent className="max-w-md bg-white">
          <DialogHeader>
            <DialogTitle>{t('assign')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-text-secondary">
              {assignTarget?.employee?.user?.name} ·{' '}
              {assignTarget ? companyPunch(assignTarget.punched_at).dateTime : ''}
            </p>
            <BasicDatePicker
              label={t('countedDate')}
              value={strToDate(countedDate)}
              onSelect={(d) => setCountedDate(dateToStr(d) || countedDate)}
            />
            <div className="space-y-2">
              <Label>{t('shift')}</Label>
              <SearchableSelect
                options={toShiftOptions(shiftsQuery.data)}
                value={shiftId}
                onValueChange={(v) => setShiftId(String(v ?? ''))}
                placeholder={t('selectShift')}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignTarget(null)}>
              {t('cancel')}
            </Button>
            <Button
              disabled={!shiftId || assignMutation.isPending}
              onClick={() => assignMutation.mutate()}
            >
              {t('save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(discardTarget)} onOpenChange={(open) => !open && setDiscardTarget(null)}>
        <DialogContent className="max-w-md bg-white">
          <DialogHeader>
            <DialogTitle>{t('discardTitle')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-text-secondary">
              {discardTarget?.employee?.user?.name} ·{' '}
              {discardTarget ? companyPunch(discardTarget.punched_at).dateTime : ''}
            </p>
            <p className="text-sm">{t('discardConfirm')}</p>
            <div className="space-y-2">
              <Label>{t('discardReason')}</Label>
              <Textarea
                value={discardReason}
                maxLength={255}
                onChange={(e) => setDiscardReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDiscardTarget(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={discardMutation.isPending}
              onClick={() => discardMutation.mutate()}
            >
              {t('discard')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
