import { currentLocalDateKey } from "./digest.js";

export type ReminderPeriod = "morning" | "afternoon" | "evening";

export interface ParsedReminderTime {
  dateKey: string | null;
  time: string | null;
  period: ReminderPeriod | null;
  rangeStart: string | null;
  rangeEnd: string | null;
  consumed: string[];
}

const ZH_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function parseZhNumber(raw: string): number | null {
  if (/^\d{1,2}$/.test(raw)) return Number(raw);
  if (raw === "十") return 10;
  if (raw.startsWith("十") && raw.length === 2) {
    const ones = ZH_DIGITS[raw[1]!];
    return ones == null ? null : 10 + ones;
  }
  if (raw.endsWith("十") && raw.length === 2) {
    const tens = ZH_DIGITS[raw[0]!];
    return tens == null ? null : tens * 10;
  }
  if (raw.length === 3 && raw[1] === "十") {
    const tens = ZH_DIGITS[raw[0]!];
    const ones = ZH_DIGITS[raw[2]!];
    if (tens == null || ones == null) return null;
    return tens * 10 + ones;
  }
  return ZH_DIGITS[raw] ?? null;
}

function zoneParts(
  ms: number,
  timeZone: string,
): { dateKey: string; hour: number; minute: number; weekday: number } {
  const dateKey = currentLocalDateKey(ms, timeZone);
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(new Date(ms)).map((part) => [part.type, part.value]),
  );
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    dateKey,
    hour: Number(parts.hour ?? "0"),
    minute: Number(parts.minute ?? "0"),
    weekday: weekdayMap[parts.weekday ?? "Sun"] ?? 0,
  };
}

export function formatLocalDateTime(iso: string, timeZone: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const parts = zoneParts(ms, timeZone);
  return `${parts.dateKey} ${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

export function localDateKeyFromIso(iso: string, timeZone: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(iso.trim());
    return match?.[1] ?? null;
  }
  return currentLocalDateKey(ms, timeZone);
}

export function wallTimeToIso(
  dateKey: string,
  time: string,
  timeZone: string,
): string | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!dateMatch || !timeMatch) return null;
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const desired = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = desired;
  for (let i = 0; i < 4; i += 1) {
    const parts = zoneParts(guess, timeZone);
    const [gy, gm, gd] = parts.dateKey.split("-").map(Number);
    const asIfUtc = Date.UTC(gy ?? 1970, (gm ?? 1) - 1, gd ?? 1, parts.hour, parts.minute, 0);
    guess += desired - asIfUtc;
  }
  return new Date(guess).toISOString();
}

export function addLocalDays(
  dateKey: string,
  days: number,
  timeZone: string,
): string {
  const noon = wallTimeToIso(dateKey, "12:00", timeZone);
  const ms = (noon ? Date.parse(noon) : Date.parse(`${dateKey}T12:00:00.000Z`)) +
    days * 86_400_000;
  return currentLocalDateKey(ms, timeZone);
}

function nextWeekday(
  todayKey: string,
  weekday: number,
  timeZone: string,
  nowMs: number,
): string {
  const todayWeekday = zoneParts(nowMs, timeZone).weekday;
  let delta = (weekday - todayWeekday + 7) % 7;
  if (delta === 0) delta = 7;
  return addLocalDays(todayKey, delta, timeZone);
}

function applyPeriod(hour: number, period: ReminderPeriod | null): number {
  if (period === "afternoon" || period === "evening") {
    if (hour < 12) return hour + 12;
  }
  if (period === "morning" && hour === 12) return 0;
  return hour;
}

function normalizeClock(hour: number, minute: number): string | null {
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `${pad2(hour)}:${pad2(minute)}`;
}

function periodFromToken(token: string): ReminderPeriod | null {
  if (/上午|早上|早晨|morning/i.test(token)) return "morning";
  if (/下午|afternoon/i.test(token)) return "afternoon";
  if (/晚上|今晚|傍晚|evening|tonight/i.test(token)) return "evening";
  if (/中午|noon/i.test(token)) return "afternoon";
  return null;
}

export function parseReminderTime(
  prompt: string,
  args: { nowIso: string; timeZone: string; fallbackDate: string },
): ParsedReminderTime {
  const nowMs = Date.parse(args.nowIso);
  const todayKey = Number.isFinite(nowMs)
    ? currentLocalDateKey(nowMs, args.timeZone)
    : args.fallbackDate;
  const consumed: string[] = [];
  let dateKey: string | null = null;
  let time: string | null = null;
  let period: ReminderPeriod | null = null;
  let rangeStart: string | null = null;
  let rangeEnd: string | null = null;

  const take = (match: RegExpExecArray | null) => {
    if (!match) return false;
    consumed.push(match[0]);
    return true;
  };

  const isoDate = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(prompt);
  if (take(isoDate)) dateKey = isoDate![1]!;

  if (!dateKey) {
    const zhDate = /(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(prompt);
    if (take(zhDate)) {
      dateKey = `${zhDate![1]}-${pad2(Number(zhDate![2]))}-${pad2(Number(zhDate![3]))}`;
    }
  }

  if (!dateKey) {
    if (take(/大后天/.exec(prompt))) dateKey = addLocalDays(todayKey, 3, args.timeZone);
    else if (take(/后天/.exec(prompt))) dateKey = addLocalDays(todayKey, 2, args.timeZone);
    else if (take(/明天|tomorrow/i.exec(prompt))) dateKey = addLocalDays(todayKey, 1, args.timeZone);
    else if (take(/今天|今日|today/i.exec(prompt))) dateKey = todayKey;
  }

  if (!dateKey) {
    const zhWeek =
      /(?:下)?(?:周|星期|礼拜)([一二三四五六日天])/.exec(prompt);
    if (take(zhWeek)) {
      const map: Record<string, number> = {
        日: 0,
        天: 0,
        一: 1,
        二: 2,
        三: 3,
        四: 4,
        五: 5,
        六: 6,
      };
      dateKey = nextWeekday(todayKey, map[zhWeek![1]!] ?? 0, args.timeZone, nowMs);
    }
  }

  if (!dateKey) {
    const enWeek =
      /\b(?:next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.exec(
        prompt,
      );
    if (take(enWeek)) {
      const map: Record<string, number> = {
        sunday: 0,
        monday: 1,
        tuesday: 2,
        wednesday: 3,
        thursday: 4,
        friday: 5,
        saturday: 6,
      };
      dateKey = nextWeekday(
        todayKey,
        map[enWeek![1]!.toLowerCase()] ?? 0,
        args.timeZone,
        nowMs,
      );
    }
  }

  const range =
    /\b([01]?\d|2[0-3])(?::([0-5]\d))?\s*(?:[-–—~]|to|到)\s*([01]?\d|2[0-3])(?::([0-5]\d))?\b/.exec(
      prompt,
    ) ??
    /\b(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\s*(?:[-–—~]|to)\s*(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\b/i.exec(
      prompt,
    );
  if (range) {
    consumed.push(range[0]);
    if (range[3] && /am|pm/i.test(range[3]) && range[6]) {
      let startH = Number(range[1]);
      let endH = Number(range[4]);
      if (/pm/i.test(range[3]) && startH < 12) startH += 12;
      if (/am/i.test(range[3]) && startH === 12) startH = 0;
      if (/pm/i.test(range[6]) && endH < 12) endH += 12;
      if (/am/i.test(range[6]) && endH === 12) endH = 0;
      rangeStart = normalizeClock(startH, Number(range[2] ?? "0"));
      rangeEnd = normalizeClock(endH, Number(range[5] ?? "0"));
    } else {
      rangeStart = normalizeClock(Number(range[1]), Number(range[2] ?? "0"));
      rangeEnd = normalizeClock(Number(range[3]), Number(range[4] ?? "0"));
    }
  }

  const periodMatch =
    /(上午|早上|早晨|中午|下午|晚上|今晚|傍晚|morning|afternoon|evening|tonight|noon)/i.exec(
      prompt,
    );
  if (periodMatch) {
    period = periodFromToken(periodMatch[1]!);
    consumed.push(periodMatch[0]);
  }

  const clock24 = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(prompt);
  if (!rangeStart && take(clock24)) {
    time = normalizeClock(Number(clock24![1]), Number(clock24![2]));
  }

  if (!time && !rangeStart) {
    const zhClock =
      /([零〇一二两三四五六七八九十\d]{1,3})\s*点\s*(?:([零〇一二两三四五六七八九十\d]{1,3})\s*分?)?/.exec(
        prompt,
      );
    if (take(zhClock)) {
      const hourRaw = parseZhNumber(zhClock![1]!);
      const minuteRaw = zhClock![2] ? parseZhNumber(zhClock![2]) : 0;
      if (hourRaw != null && minuteRaw != null) {
        time = normalizeClock(applyPeriod(hourRaw, period), minuteRaw);
      }
    }
  }

  if (!time && !rangeStart) {
    const enClock = /\b(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\b/i.exec(prompt);
    if (take(enClock)) {
      let hour = Number(enClock![1]);
      const minute = Number(enClock![2] ?? "0");
      if (/pm/i.test(enClock![3]!) && hour < 12) hour += 12;
      if (/am/i.test(enClock![3]!) && hour === 12) hour = 0;
      time = normalizeClock(hour, minute);
    }
  }

  if (!time && period === "afternoon" && /中午|noon/i.test(prompt)) {
    time = "12:00";
  }

  return {
    dateKey,
    time,
    period,
    rangeStart,
    rangeEnd,
    consumed,
  };
}

export function defaultSessionWindow(period: ReminderPeriod | null): {
  startTime: string;
  endTime: string;
  title: string;
} {
  if (period === "morning") {
    return { startTime: "09:00", endTime: "12:00", title: "上午" };
  }
  if (period === "evening") {
    return { startTime: "19:00", endTime: "21:00", title: "晚上" };
  }
  return { startTime: "14:00", endTime: "18:00", title: "下午" };
}

export function sessionMatchesPeriod(
  startTime: string,
  endTime: string,
  title: string | undefined,
  period: ReminderPeriod,
): boolean {
  const hay = `${title ?? ""} ${startTime} ${endTime}`;
  if (period === "morning") {
    return /上午|早上|morning/i.test(hay) || startTime < "12:00";
  }
  if (period === "evening") {
    return /晚上|evening/i.test(hay) || startTime >= "18:00";
  }
  return /下午|afternoon/i.test(hay) || (startTime >= "12:00" && startTime < "18:00");
}
