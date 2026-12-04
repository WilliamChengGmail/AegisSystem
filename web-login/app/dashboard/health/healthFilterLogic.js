/**
 * 健康數據篩選與三層匯總計算商務邏輯模組
 * 規格參照：docs/health_data_filtering_business_logic.md
 * 維護者 / 製作者: Office of William
 */

export const BATCH_FILTER_OPTIONS = {
  NONE: 'none',
  FIRST_TWO: 'first_two',
  LAST_TWO: 'last_two',
  HIGHEST_TWO_SYS: 'highest_two_sys',
  LOWEST_TWO_SYS: 'lowest_two_sys',
  ADMIN_UNDER_THREE: 'admin_under_three',
};

export const FILTER_MODE_LABELS = {
  none: '不篩選',
  first_two: '取前2筆',
  last_two: '取後2筆',
  highest_two_sys: '取高壓前2筆',
  lowest_two_sys: '取低壓前2筆',
  admin_under_three: '管理員稽核',
};

export const PERIOD_META = {
  morning: { key: 'morning', label: '早上', shortLabel: '早', icon: '☀️' },
  afternoon: { key: 'afternoon', label: '午間', shortLabel: '午', icon: '🌤️' },
  evening: { key: 'evening', label: '晚上', shortLabel: '晚', icon: '🌙' },
};

const TRACK2_OPTIONS = new Set([
  BATCH_FILTER_OPTIONS.FIRST_TWO,
  BATCH_FILTER_OPTIONS.LAST_TWO,
  BATCH_FILTER_OPTIONS.HIGHEST_TWO_SYS,
  BATCH_FILTER_OPTIONS.LOWEST_TWO_SYS,
]);

/** 解析 "YYYY-MM-DD HH:MM:SS" 字串，不做時區轉換（資料庫已是 UTC+8） */
export function parseLocalDate(dateStr) {
  if (!dateStr) return new Date(NaN);
  const [datePart, timePart] = String(dateStr).split(' ');
  const [y, m, d] = datePart.split('-').map(Number);
  const [hh, mm, ss] = (timePart || '00:00:00').split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, ss);
}

/** 格式化為 YYYY/MM/DD */
export function fmtDate(dateStr) {
  const d = parseLocalDate(dateStr);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

/** 格式化為 HH:MM:SS */
export function fmtTime(dateStr) {
  const d = parseLocalDate(dateStr);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

/** 格式化為 YYYY-MM-DD */
export function fmtISO(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * 將單筆量測時間歸屬至基礎「邏輯日」與「自然時段」。
 * - 00:00 ~ 02:29 → 前一邏輯日之「晚上 (evening)」
 * - 02:30 ~ 11:59 → 當日之「早上 (morning)」
 * - 12:00 ~ 17:59 → 當日之「午間 (afternoon)」
 * - 18:00 ~ 23:59 → 當日之「晚上 (evening)」
 */
export function assignLogicalDate(dateStr) {
  const d = parseLocalDate(dateStr);
  const hour = d.getHours();
  const minute = d.getMinutes();
  const totalMinutes = hour * 60 + minute;

  let logicalDate;
  let period;

  if (totalMinutes < 150) {
    const prev = new Date(d);
    prev.setDate(prev.getDate() - 1);
    logicalDate = fmtISO(prev);
    period = 'evening';
  } else if (totalMinutes < 720) {
    logicalDate = fmtISO(d);
    period = 'morning';
  } else if (totalMinutes < 1080) {
    logicalDate = fmtISO(d);
    period = 'afternoon';
  } else {
    logicalDate = fmtISO(d);
    period = 'evening';
  }

  return { logicalDate, period, localHour: hour };
}

/** 對數值陣列取四捨五入整數平均 */
export function avgValues(nums) {
  const valid = nums.map(Number).filter(v => !isNaN(v) && v > 0);
  if (valid.length === 0) return null;
  return Math.round(valid.reduce((sum, v) => sum + v, 0) / valid.length);
}

/** 計算紀錄陣列的 sys / dia / pul 四捨五入整數平均 */
export function avgTripletFromRows(rows) {
  if (!rows || rows.length === 0) return { sys: null, dia: null, pul: null };
  return {
    sys: avgValues(rows.map(r => r.sys)),
    dia: avgValues(rows.map(r => r.dia)),
    pul: avgValues(rows.map(r => r.pul)),
  };
}

/** 對多個已進位之整數三元組 { sys, dia, pul } 取等權算術平均（逐層四捨五入） */
export function avgTriplets(triplets) {
  const valid = (triplets || []).filter(t => t && (t.sys != null || t.dia != null || t.pul != null));
  if (valid.length === 0) return null;
  return {
    sys: avgValues(valid.map(t => t.sys)),
    dia: avgValues(valid.map(t => t.dia)),
    pul: avgValues(valid.map(t => t.pul)),
  };
}

/**
 * 依據動態連續資料規則切分群組，並套用「跨時段 30 分鐘合併規則」決定最終邏輯日與時段。
 * - 目前群組 < 3 筆時：相鄰 <= 300 秒併入同組
 * - 目前群組 >= 3 筆時：相鄰 <= 150 秒併入同組；> 150 秒切為新組
 * - 跨時段 30 分鐘規則：每個自然時段的第 1 組與前一時段最後一組間隔 <= 30 分鐘，則歸入前一時段；第 2 組以後不適用
 */
export function buildContinuousGroups(allRows) {
  if (!allRows || allRows.length === 0) return [];
  const sorted = [...allRows].sort((a, b) => a.date.localeCompare(b.date));

  const rawBatches = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = parseLocalDate(sorted[i - 1].date);
    const curr = parseLocalDate(sorted[i].date);
    const diffSec = Math.round(Math.abs(curr - prev) / 1000);
    const currentBatch = rawBatches[rawBatches.length - 1];
    const limitSec = currentBatch.length < 3 ? 300 : 150;

    if (diffSec <= limitSec) {
      currentBatch.push(sorted[i]);
    } else {
      rawBatches.push([sorted[i]]);
    }
  }

  // 先指派每個群組的自然時段（以群組首筆為基準），再檢查跨時段 30 分鐘合併
  const groups = rawBatches.map((batchRows, idx) => {
    const base = assignLogicalDate(batchRows[0].date);
    return {
      id: `grp-${idx}`,
      rows: batchRows,
      rawCount: batchRows.length,
      baseLogicalDate: base.logicalDate,
      basePeriod: base.period,
      logicalDate: base.logicalDate,
      period: base.period,
      reassignedFromPeriod: null,
    };
  });

  for (let i = 1; i < groups.length; i++) {
    const prev = groups[i - 1];
    const curr = groups[i];
    const isFirstInNaturalPeriod =
      curr.baseLogicalDate !== prev.baseLogicalDate || curr.basePeriod !== prev.basePeriod;

    if (isFirstInNaturalPeriod) {
      const prevEnd = parseLocalDate(prev.rows[prev.rows.length - 1].date);
      const currStart = parseLocalDate(curr.rows[0].date);
      const gapSec = Math.round((currStart - prevEnd) / 1000);

      if (gapSec >= 0 && gapSec <= 1800) {
        curr.logicalDate = prev.baseLogicalDate;
        curr.period = prev.basePeriod;
        curr.reassignedFromPeriod = curr.basePeriod;
      }
    }
  }

  return groups;
}

/** 判斷某邏輯日 YYYY-MM-DD 是否落於所選時間區間內 */
export function isLogicalDateInRange(logicalDate, range = 'all', customStart = '', customEnd = '') {
  if (!logicalDate) return false;
  if (range === 'all') return true;
  if (range === 'custom') {
    if (!customStart || !customEnd) return true;
    return logicalDate >= customStart && logicalDate <= customEnd;
  }
  const days = parseInt(range, 10) || 3;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  const cutoffISO = fmtISO(cutoff);
  return logicalDate >= cutoffISO;
}

/** 在 >= 3 筆的連續群組中依模式挑選 2 筆 */
function pickTwoFromQualifiedBatch(rows, option) {
  switch (option) {
    case BATCH_FILTER_OPTIONS.FIRST_TWO:
      return rows.slice(0, 2);
    case BATCH_FILTER_OPTIONS.LAST_TWO:
      return rows.slice(-2);
    case BATCH_FILTER_OPTIONS.HIGHEST_TWO_SYS:
      return [...rows]
        .sort((a, b) => (b.sys ?? 0) - (a.sys ?? 0) || a.date.localeCompare(b.date))
        .slice(0, 2)
        .sort((a, b) => a.date.localeCompare(b.date));
    case BATCH_FILTER_OPTIONS.LOWEST_TWO_SYS:
      return [...rows]
        .sort((a, b) => (a.sys ?? 999) - (b.sys ?? 999) || a.date.localeCompare(b.date))
        .slice(0, 2)
        .sort((a, b) => a.date.localeCompare(b.date));
    default:
      return rows;
  }
}

/**
 * 依據三大軌道商務邏輯，整理出每日完整結構與最終篩選後資料。
 * 回傳：{
 *   track: 'track1' | 'track2' | 'track3',
 *   dailyGroups: [...], // 由新到舊排序，含各時段平均、全日均、組結構與明細列
 *   filteredRows: [...], // 篩選後保留的一維紀錄陣列
 *   hasUnmet1: boolean,
 *   hasUnmet2: boolean,
 * }
 */
export function processHealthRecords(allRows, option = 'none', rangeOpts = {}) {
  const { range = 'all', customStart = '', customEnd = '', userRole = 'users' } = rangeOpts;
  const safeOption =
    option === BATCH_FILTER_OPTIONS.ADMIN_UNDER_THREE && userRole !== 'admins'
      ? BATCH_FILTER_OPTIONS.NONE
      : option;

  if (!allRows || allRows.length === 0) {
    return { track: 'track1', dailyGroups: [], filteredRows: [], hasUnmet1: false, hasUnmet2: false };
  }

  // ===== 軌道 1：不篩選（直接依邏輯日與原始筆數計算） =====
  if (!TRACK2_OPTIONS.has(safeOption) && safeOption !== BATCH_FILTER_OPTIONS.ADMIN_UNDER_THREE) {
    const dayMap = new Map();
    const filteredRows = [];

    allRows.forEach(r => {
      const { logicalDate, period } = assignLogicalDate(r.date);
      if (!isLogicalDateInRange(logicalDate, range, customStart, customEnd)) return;

      if (!dayMap.has(logicalDate)) {
        dayMap.set(logicalDate, { morning: [], afternoon: [], evening: [], all: [] });
      }
      const enriched = { ...r, period, _continuityStatus: 'none' };
      dayMap.get(logicalDate)[period].push(enriched);
      dayMap.get(logicalDate).all.push(enriched);
      filteredRows.push(enriched);
    });

    const dailyGroups = Array.from(dayMap.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([logicalDate, g]) => ({
        logicalDate,
        displayDate: logicalDate.replace(/-/g, '/'),
        track: 'track1',
        allAvg: avgTripletFromRows(g.all),
        morningAvg: g.morning.length > 0 ? avgTripletFromRows(g.morning) : null,
        afternoonAvg: g.afternoon.length > 0 ? avgTripletFromRows(g.afternoon) : null,
        eveningAvg: g.evening.length > 0 ? avgTripletFromRows(g.evening) : null,
        periodGroups: null,
        morningRows: [...g.morning].sort((a, b) => b.date.localeCompare(a.date)),
        afternoonRows: [...g.afternoon].sort((a, b) => b.date.localeCompare(a.date)),
        eveningRows: [...g.evening].sort((a, b) => b.date.localeCompare(a.date)),
        allRows: [...g.all].sort((a, b) => b.date.localeCompare(a.date)),
      }));

    return {
      track: 'track1',
      dailyGroups,
      filteredRows: filteredRows.sort((a, b) => b.date.localeCompare(a.date)),
      hasUnmet1: false,
      hasUnmet2: false,
    };
  }

  // ===== 共用基礎：先在全部資料建立連續群組與 30 分鐘跨時段歸屬，再依邏輯日範圍過濾 =====
  const allGroups = buildContinuousGroups(allRows).filter(g =>
    isLogicalDateInRange(g.logicalDate, range, customStart, customEnd)
  );

  const groupsByDay = new Map();
  allGroups.forEach(g => {
    if (!groupsByDay.has(g.logicalDate)) {
      groupsByDay.set(g.logicalDate, []);
    }
    groupsByDay.get(g.logicalDate).push(g);
  });

  let hasUnmet1 = false;
  let hasUnmet2 = false;
  const filteredRows = [];

  // ===== 軌道 3：管理者專屬稽核模式 =====
  if (safeOption === BATCH_FILTER_OPTIONS.ADMIN_UNDER_THREE) {
    const dailyGroups = [];

    Array.from(groupsByDay.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .forEach(([logicalDate, dayGroups]) => {
        // 僅顯示當日存在至少一組未滿 3 筆 (< 3) 之邏輯日
        const hasUnderThree = dayGroups.some(g => g.rawCount < 3);
        if (!hasUnderThree) return;

        const buckets = { morning: [], afternoon: [], evening: [], all: [] };
        dayGroups.forEach(g => {
          const status = g.rawCount === 1 ? 'unmet_1' : g.rawCount === 2 ? 'unmet_2' : 'met';
          if (status === 'unmet_1') hasUnmet1 = true;
          if (status === 'unmet_2') hasUnmet2 = true;

          g.rows.forEach(r => {
            const enriched = {
              ...r,
              period: g.period,
              _continuityStatus: status,
              _rawGroupCount: g.rawCount,
              _groupId: g.id,
              _reassignedFromPeriod: g.reassignedFromPeriod,
            };
            buckets[g.period].push(enriched);
            buckets.all.push(enriched);
            filteredRows.push(enriched);
          });
        });

        // 管理者模式均壓計算採軌道 1（不篩選）口徑：全部原始筆直接算術平均
        dailyGroups.push({
          logicalDate,
          displayDate: logicalDate.replace(/-/g, '/'),
          track: 'track3',
          allAvg: avgTripletFromRows(buckets.all),
          morningAvg: buckets.morning.length > 0 ? avgTripletFromRows(buckets.morning) : null,
          afternoonAvg: buckets.afternoon.length > 0 ? avgTripletFromRows(buckets.afternoon) : null,
          eveningAvg: buckets.evening.length > 0 ? avgTripletFromRows(buckets.evening) : null,
          periodGroups: null,
          morningRows: [...buckets.morning].sort((a, b) => b.date.localeCompare(a.date)),
          afternoonRows: [...buckets.afternoon].sort((a, b) => b.date.localeCompare(a.date)),
          eveningRows: [...buckets.evening].sort((a, b) => b.date.localeCompare(a.date)),
          allRows: [...buckets.all].sort((a, b) => b.date.localeCompare(a.date)),
        });
      });

    return {
      track: 'track3',
      dailyGroups,
      filteredRows: filteredRows.sort((a, b) => b.date.localeCompare(a.date)),
      hasUnmet1,
      hasUnmet2,
    };
  }

  // ===== 軌道 2：一般篩選模式（Layer 1 → Layer 2 → Layer 3 三層匯總） =====
  const dailyGroups = Array.from(groupsByDay.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([logicalDate, dayGroups]) => {
      const periodGroups = { morning: [], afternoon: [], evening: [] };
      const periodRows = { morning: [], afternoon: [], evening: [], all: [] };

      dayGroups.forEach(g => {
        const status = g.rawCount === 1 ? 'unmet_1' : g.rawCount === 2 ? 'unmet_2' : 'met';
        if (status === 'unmet_1') hasUnmet1 = true;
        if (status === 'unmet_2') hasUnmet2 = true;

        const pickedRaw = g.rawCount >= 3 ? pickTwoFromQualifiedBatch(g.rows, safeOption) : [...g.rows];
        const groupIndexInPeriod = periodGroups[g.period].length + 1;

        const enrichedRows = pickedRaw.map(r => ({
          ...r,
          period: g.period,
          _continuityStatus: status,
          _rawGroupCount: g.rawCount,
          _groupId: g.id,
          _groupOrder: groupIndexInPeriod,
          _reassignedFromPeriod: g.reassignedFromPeriod,
        }));

        // Layer 1：算出每組四捨五入整數「組均」
        const groupAvg = avgTripletFromRows(enrichedRows);

        periodGroups[g.period].push({
          id: g.id,
          period: g.period,
          order: groupIndexInPeriod,
          rawCount: g.rawCount,
          pickedCount: enrichedRows.length,
          continuityStatus: status,
          reassignedFromPeriod: g.reassignedFromPeriod,
          groupAvg,
          rows: enrichedRows, // 時間由舊到新（與組別順序一致）
        });

        enrichedRows.forEach(er => {
          periodRows[g.period].push(er);
          periodRows.all.push(er);
          filteredRows.push(er);
        });
      });

      // Layer 2：各時段取該時段所有「組均」等權算術平均
      const morningAvg = avgTriplets(periodGroups.morning.map(pg => pg.groupAvg));
      const afternoonAvg = avgTriplets(periodGroups.afternoon.map(pg => pg.groupAvg));
      const eveningAvg = avgTriplets(periodGroups.evening.map(pg => pg.groupAvg));

      // Layer 3：全日均取當日實際有資料之「時段平均」等權算術平均
      const allAvg = avgTriplets([morningAvg, afternoonAvg, eveningAvg]) || { sys: null, dia: null, pul: null };

      return {
        logicalDate,
        displayDate: logicalDate.replace(/-/g, '/'),
        track: 'track2',
        filterMode: safeOption,
        allAvg,
        morningAvg,
        afternoonAvg,
        eveningAvg,
        periodGroups,
        morningRows: [...periodRows.morning].sort((a, b) => b.date.localeCompare(a.date)),
        afternoonRows: [...periodRows.afternoon].sort((a, b) => b.date.localeCompare(a.date)),
        eveningRows: [...periodRows.evening].sort((a, b) => b.date.localeCompare(a.date)),
        allRows: [...periodRows.all].sort((a, b) => b.date.localeCompare(a.date)),
      };
    });

  return {
    track: 'track2',
    dailyGroups,
    filteredRows: filteredRows.sort((a, b) => b.date.localeCompare(a.date)),
    hasUnmet1,
    hasUnmet2,
  };
}
