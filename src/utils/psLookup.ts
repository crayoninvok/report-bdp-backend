export interface PsHistoryItem {
  unitCode: string;
  date: string; // YYYY-MM-DD
  serviceType: string;
  status: string;
  currentHm?: number | null;
  currentKm?: number | null;
}

export interface LastPsInfo {
  date: string;
  serviceType: string;
  status: string;
  hm: number | null;
  km: number | null;
  daysSincePs: number;
  isRedoPs: boolean;
}

const MS_PER_DAY = 86_400_000;

function parseYmdUtcMs(ymd: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd.trim());
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/**
 * Groups PS items by uppercase unitCode, sorted descending by date
 * (preferring Completed entries when multiple items share the same date).
 */
export function buildPsHistoryMap(items: PsHistoryItem[]): Map<string, PsHistoryItem[]> {
  const map = new Map<string, PsHistoryItem[]>();
  for (const item of items) {
    if (!item.unitCode || !item.date) continue;
    // Skip Pending entries that were never started/completed
    if (item.status === "Pending") continue;
    const key = item.unitCode.trim().toUpperCase();
    const arr = map.get(key);
    if (arr) {
      arr.push(item);
    } else {
      map.set(key, [item]);
    }
  }

  for (const arr of map.values()) {
    arr.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      const aDone = a.status === "Completed" ? 1 : 0;
      const bDone = b.status === "Completed" ? 1 : 0;
      return bDone - aDone;
    });
  }

  return map;
}

/**
 * Finds the most recent PS entry on or before breakdownDate for a given unitCode,
 * and flags Redo PS when breakdown category is USM within < 3 days of that PS.
 */
export function resolveLastPsForBreakdown(
  psMap: Map<string, PsHistoryItem[]>,
  unitCode: string,
  breakdownDate: string,
  category?: string | null
): LastPsInfo | null {
  const key = unitCode.trim().toUpperCase();
  const history = psMap.get(key);
  if (!history || history.length === 0) return null;

  // history is sorted descending by date
  const match = history.find((ps) => ps.date <= breakdownDate);
  if (!match) return null;

  const bdMs = parseYmdUtcMs(breakdownDate);
  const psMs = parseYmdUtcMs(match.date);
  if (bdMs === null || psMs === null) return null;

  const daysSincePs = Math.round((bdMs - psMs) / MS_PER_DAY);
  const isUsm = (category || "").trim().toUpperCase() === "USM";
  const isRedoPs = isUsm && daysSincePs >= 0 && daysSincePs < 3;

  return {
    date: match.date,
    serviceType: match.serviceType,
    status: match.status,
    hm: match.currentHm ?? null,
    km: match.currentKm ?? null,
    daysSincePs,
    isRedoPs,
  };
}
