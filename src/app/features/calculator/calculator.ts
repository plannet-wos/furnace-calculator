import { Component, computed, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDividerModule } from '@angular/material/divider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatButtonModule } from '@angular/material/button';

interface BuildingData {
  id: string;
  name: string;
  costs: { fc: number; rfc: number }[];
  /** Minutes per stage at FC5→6, FC6→7, FC7→8, FC8→9, FC9→10 (5 stages per tier) */
  minutesPerStage: [number, number, number, number, number];
  /** Levels upgraded in Joiner mode (Furnace + Camps + Embassy one behind) */
  joinerLevels: (t: number) => number;
  /** Levels upgraded in Rally Lead mode (Joiner + Embassy full + Command Center) */
  rallyLevels: (t: number) => number;
}

interface Strategy {
  label: string;
  name: string;
  refsPerWeek: number;
  fcPerWeek: number;
  rfcPerWeek: number;
  mondayRoutine: string;
  dailyRoutine: string;
}

interface StrategyResult {
  strategy: Strategy;
  index: number;
  weeks: number;
  fcForRefinements: number;
  totalFcNeeded: number;
  canAfford: boolean;
  delta: number;
  leftoverRfc: number;
}

interface OptimizedMix {
  lower: Strategy;
  upper: Strategy | null;
  lowerWeeks: number;
  upperWeeks: number;
  totalWeeks: number;
  fcForRefinements: number;
  totalFcNeeded: number;
  totalRfc: number;
  leftoverRfc: number;
  canAfford: boolean;
  delta: number;
  /** FC saved vs doing all N weeks at the upper (or sole) strategy */
  fcSaved: number;
  impossible: boolean;
}

interface LevelCost {
  fc: number;
  rfc: number;
}

interface BuildTimeRow {
  label: string;
  totalMinutes: number;
}

interface BuildTimeResult {
  rows: BuildTimeRow[];
  totalMinutes: number;
  totalSpeedPct: number;
}

const STAGES_PER_LEVEL = 5;
const TIER_LABELS = ['FC5 → FC6', 'FC6 → FC7', 'FC7 → FC8', 'FC8 → FC9', 'FC9 → FC10'];
/** Level label by tier-count index: 0 tiers done = FC5 baseline, 5 tiers done = FC10 */
const LEVEL_LABELS = ['FC5', 'FC6', 'FC7', 'FC8', 'FC9', 'FC10'];
/**
 * Individual start-level options, FC1-FC10. There's no FC cost data below FC5 (the game's Fire
 * Crystal tiers start there), so FC1-FC5 all map to the same tier-count index (0) — they exist
 * purely so players below FC5 aren't forced to misreport their building as already at FC5.
 */
const START_LEVEL_LABELS = ['FC1', 'FC2', 'FC3', 'FC4', 'FC5', 'FC6', 'FC7', 'FC8', 'FC9', 'FC10'];
/** Index into START_LEVEL_LABELS that represents FC5 (the lowest level with real cost data) */
const START_LEVEL_FC5_OFFSET = 4;

/** Pet level index → construction speed bonus % (index 0 = no pet) */
const PET_BOOSTS = [0, 5, 7, 9, 12, 15];

/** Expert discount options in hours */
const EXPERT_DISCOUNTS = [0, 2, 3, 4, 6, 8];

// FC8→9 and FC9→10 costs/times sourced from https://wostools.net/wiki/buildings (per-building
// pages). Each tier's 5-stage total = 4× the "-1..-4" sub-stage cost + the level-up stage cost;
// per-stage minutes are the wiki's displayed duration (rounded to the nearest hour) × 60,
// cross-checked for internal consistency against the existing FC7→FC8 tier already in this file.
const BUILDINGS: BuildingData[] = [
  {
    id: 'furnace',    name: 'Furnace',
    costs: [{ fc: 900, rfc: 60 }, { fc: 1080, rfc: 90 }, { fc: 1080, rfc: 120 }, { fc: 1260, rfc: 180 }, { fc: 1575, rfc: 420 }],
    minutesPerStage: [15 * 1440, 18 * 1440, 20 * 1440, 13 * 1440, 20 * 1440],
    joinerLevels: (t) => t,
    rallyLevels:  (t) => t,
  },
  {
    id: 'infantry',   name: 'Infantry Camp',
    costs: [{ fc: 405, rfc: 25 }, { fc: 486, rfc: 37 }, { fc: 486, rfc: 54 }, { fc: 567, rfc: 79 }, { fc: 706, rfc: 187 }],
    minutesPerStage: [3240, 3888, 4320, 2760, 4320],
    joinerLevels: (t) => t,
    rallyLevels:  (t) => t,
  },
  {
    id: 'marksman',   name: 'Marksman Camp',
    costs: [{ fc: 405, rfc: 25 }, { fc: 486, rfc: 37 }, { fc: 486, rfc: 54 }, { fc: 567, rfc: 79 }, { fc: 706, rfc: 187 }],
    minutesPerStage: [3240, 3888, 4320, 2760, 4320],
    joinerLevels: (t) => t,
    rallyLevels:  (t) => t,
  },
  {
    id: 'lancer',     name: 'Lancer Camp',
    costs: [{ fc: 405, rfc: 25 }, { fc: 486, rfc: 37 }, { fc: 486, rfc: 54 }, { fc: 567, rfc: 79 }, { fc: 706, rfc: 187 }],
    minutesPerStage: [3240, 3888, 4320, 2760, 4320],
    joinerLevels: (t) => t,
    rallyLevels:  (t) => t,
  },
  {
    id: 'embassy',    name: 'Embassy',
    costs: [{ fc: 225, rfc: 13 }, { fc: 270, rfc: 19 }, { fc: 270, rfc: 30 }, { fc: 315, rfc: 43 }, { fc: 391, rfc: 103 }],
    minutesPerStage: [14256, 17107, 19008, 12300, 18960],
    // Joiner: Embassy one level behind Furnace (minimum required)
    // Rally Lead: Embassy at full target level
    joinerLevels: (t) => Math.max(0, t - 1),
    rallyLevels:  (t) => t,
  },
  {
    id: 'command',    name: 'Command Center',
    costs: [{ fc: 180, rfc: 13 }, { fc: 216, rfc: 19 }, { fc: 216, rfc: 24 }, { fc: 252, rfc: 36 }, { fc: 315, rfc: 84 }],
    minutesPerStage: [2592, 3110, 3456, 2220, 3420],
    joinerLevels: () => 0,
    rallyLevels:  (t) => t,
  },
  {
    id: 'infirmary',  name: 'Infirmary',
    costs: [{ fc: 180, rfc: 13 }, { fc: 216, rfc: 19 }, { fc: 216, rfc: 24 }, { fc: 252, rfc: 36 }, { fc: 315, rfc: 84 }],
    minutesPerStage: [3024, 3628, 4032, 2580, 4020],
    joinerLevels: () => 0,
    rallyLevels:  () => 0,
  },
  {
    id: 'warAcademy', name: 'War Academy',
    costs: [{ fc: 405, rfc: 25 }, { fc: 486, rfc: 37 }, { fc: 486, rfc: 54 }, { fc: 567, rfc: 79 }, { fc: 706, rfc: 187 }],
    minutesPerStage: [4320, 5184, 5760, 3720, 5760],
    joinerLevels: () => 0,
    rallyLevels:  () => 0,
  },
];

const STRATEGIES: Strategy[] = [
  {
    label: 'A',
    name: 'Daily only',
    refsPerWeek: 7,
    fcPerWeek: 70,
    rfcPerWeek: 10.15,
    mondayRoutine: '1 refinement at half price → 10 FC, ~1.45 RFC',
    dailyRoutine: 'Tue–Sun: 1 refinement/day at 10 FC (all tier 1)',
  },
  {
    label: 'B',
    name: 'Tier 1 push',
    refsPerWeek: 26,
    fcPerWeek: 540,
    rfcPerWeek: 41.9,
    mondayRoutine: '20 refinements → 390 FC, ~29 RFC (1st at 10 FC, 19× at 20 FC)',
    dailyRoutine: 'Tue–Sun: 1 refinement/day at 25 FC (tier 2, half price)',
  },
  {
    label: 'C',
    name: 'Tier 2 push',
    refsPerWeek: 46,
    fcPerWeek: 1690,
    rfcPerWeek: 91.08,
    mondayRoutine: '40 refinements → 1,390 FC, ~72 RFC (tier 1: 390 FC + tier 2: 1,000 FC)',
    dailyRoutine: 'Tue–Sun: 1 refinement/day at 50 FC (tier 3, half price)',
  },
  {
    label: 'D',
    name: 'Tier 3 push',
    refsPerWeek: 66,
    fcPerWeek: 3780,
    rfcPerWeek: 156.21,
    mondayRoutine: '60 refinements → 3,390 FC, ~135.6 RFC (t1: 390 + t2: 1,000 + t3: 2,000 FC)',
    dailyRoutine: 'Tue–Sun: 1 refinement/day at 65 FC (tier 4, half price)',
  },
  {
    label: 'E',
    name: 'Tier 4 push',
    refsPerWeek: 86,
    fcPerWeek: 6470,
    rfcPerWeek: 226.56,
    mondayRoutine:
      '80 refinements → 5,990 FC, ~204.3 RFC (t1: 390 + t2: 1,000 + t3: 2,000 + t4: 2,600 FC)',
    dailyRoutine: 'Tue–Sun: 1 refinement/day at 80 FC (tier 5, half price)',
  },
  {
    label: 'F',
    name: 'Full send',
    refsPerWeek: 100,
    fcPerWeek: 8710,
    rfcPerWeek: 278.5,
    mondayRoutine:
      '94 refinements → 8,230 FC, ~256.2 RFC (tiers 1–4: 5,990 + 14× tier 5: 2,240 FC)',
    dailyRoutine: 'Tue–Sun: 1 refinement/day at 80 FC (tier 5, half price)',
  },
];

@Component({
  selector: 'app-calculator',
  standalone: true,
  imports: [
    DecimalPipe,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatCheckboxModule,
    MatExpansionModule,
    MatIconModule,
    MatButtonToggleModule,
    MatDividerModule,
    MatTooltipModule,
    MatButtonModule,
  ],
  templateUrl: './calculator.html',
  styleUrl: './calculator.scss',
})
export class CalculatorComponent {
  readonly fc = signal(0);
  readonly rfc = signal(0);
  readonly mode = signal<'joiner' | 'rally' | 'all'>('joiner');
  readonly targetLevel = signal<0 | 1 | 2 | 3 | 4 | 5>(3);
  readonly selectedStrategyIndex = signal(-1);
  readonly targetWeeks = signal(0);

  // Start point: what's already built before the target upgrades begin
  readonly startPoint = signal<'fc5' | 'fc8' | 'custom'>('fc5');
  /** Per-building current level, as an index into START_LEVEL_LABELS, used when startPoint === 'custom' */
  readonly customStartLevels = signal<Record<string, number>>(
    Object.fromEntries(BUILDINGS.map((b) => [b.id, START_LEVEL_FC5_OFFSET])),
  );
  readonly buildings = BUILDINGS;
  readonly levelLabels = LEVEL_LABELS;
  readonly startLevelLabels = START_LEVEL_LABELS;

  // Advanced: construction speedup inputs
  readonly baseSpeed  = signal(0);   // % from research / state buffs
  readonly petLevel   = signal(0);   // 0 = no pet, 1–5
  readonly expertDiscount = signal(0); // hours per stage: 0/2/3/4/6/8
  readonly hasVp           = signal(false);
  readonly hasChiefOrder   = signal(false);

  readonly strategies    = STRATEGIES;
  readonly petBoosts     = PET_BOOSTS;
  readonly expertOptions = EXPERT_DISCOUNTS;

  /** Cumulative cost to reach tier-count N (0=FC5 baseline .. 5=FC10) from the configured start point */
  readonly costs = computed(() => {
    const m = this.mode();
    return [0, 1, 2, 3, 4, 5].map((n) => this.calcBuildingCost(m, n));
  });

  readonly targetCost = computed((): LevelCost => this.costs()[this.targetLevel()]);

  readonly showSpeedup = computed(() => this.baseSpeed() > 0);

  readonly levelBreakdown = computed(() => {
    const c = this.costs();
    const t = this.targetLevel();
    const showTime = this.showSpeedup();
    const rows = TIER_LABELS.map((label, i) => ({
      label,
      fc: c[i + 1].fc - c[i].fc,
      rfc: c[i + 1].rfc - c[i].rfc,
      minutes: showTime ? this.calcTierBuildMinutes(i) : null,
    }));
    return rows.slice(0, t);
  });

  readonly totalBuildMinutes = computed(() => {
    if (!this.showSpeedup()) return null;
    return this.levelBreakdown().reduce((sum, r) => sum + (r.minutes ?? 0), 0);
  });

  readonly rfcNeeded = computed(() => Math.max(0, this.targetCost().rfc - this.rfc()));

  readonly results = computed((): StrategyResult[] => {
    const target = this.targetCost();
    const rfcNeeded = this.rfcNeeded();
    const playerFc = this.fc();
    return STRATEGIES.map((s, index) => {
      const weeks = rfcNeeded > 0 ? Math.ceil(rfcNeeded / s.rfcPerWeek) : 0;
      const fcForRefinements = weeks * s.fcPerWeek;
      const totalFcNeeded = target.fc + fcForRefinements;
      const canAfford = playerFc >= totalFcNeeded;
      const delta = playerFc - totalFcNeeded;
      const leftoverRfc = Math.round(weeks * s.rfcPerWeek - rfcNeeded);
      return { strategy: s, index, weeks, fcForRefinements, totalFcNeeded, canAfford, delta, leftoverRfc };
    });
  });

  readonly recommendedIndex = computed(() => {
    const affordable = this.results().filter((r) => r.canAfford);
    if (!affordable.length) return -1;
    return affordable.reduce((best, r) => (r.weeks < best.weeks ? r : best)).index;
  });

  readonly activeIndex = computed(() => {
    const sel = this.selectedStrategyIndex();
    return sel === -1 ? this.recommendedIndex() : sel;
  });

  readonly activeResult = computed((): StrategyResult | null => {
    const idx = this.activeIndex();
    return idx === -1 ? null : this.results()[idx];
  });

  readonly maxReachable = computed(() => {
    if (this.recommendedIndex() !== -1) return null;
    const playerFc = this.fc();
    const playerRfc = this.rfc();
    const m = this.mode();
    const t = this.targetLevel();
    for (let levels = t - 1; levels >= 1; levels--) {
      const cost = this.calcBuildingCost(m, levels);
      const rfcStillNeeded = Math.max(0, cost.rfc - playerRfc);
      let minTotal = Infinity;
      let bestStrategy = STRATEGIES[0];
      for (const s of STRATEGIES) {
        const weeks = rfcStillNeeded > 0 ? Math.ceil(rfcStillNeeded / s.rfcPerWeek) : 0;
        const total = cost.fc + weeks * s.fcPerWeek;
        if (total < minTotal) { minTotal = total; bestStrategy = s; }
      }
      if (playerFc >= minTotal) {
        return {
          level: levels + 5,
          minCost: minTotal,
          bestStrategy,
          fcShortfall: this.results()[0].totalFcNeeded - playerFc,
        };
      }
    }
    return {
      level: 5,
      minCost: 0,
      bestStrategy: STRATEGIES[0],
      fcShortfall: this.results()[0].totalFcNeeded - playerFc,
    };
  });

  /**
   * Finds the cheapest mix of (at most) two adjacent strategies that hits
   * rfcNeeded in exactly targetWeeks weeks.
   *
   * Optimal solution: use as many weeks of the cheaper bracket strategy as
   * possible, and only use the pricier one for the minimum weeks needed to
   * close the RFC gap.
   */
  readonly optimizedMix = computed((): OptimizedMix | null => {
    const n = this.targetWeeks();
    if (n <= 0) return null;

    const rfcNeeded = this.rfcNeeded();
    const fcForBuildings = this.targetCost().fc;
    const playerFc = this.fc();
    const avgRfc = rfcNeeded / n;

    // Impossible: even max strategy can't cover the average
    if (avgRfc > STRATEGIES[STRATEGIES.length - 1].rfcPerWeek) {
      return {
        lower: STRATEGIES[0], upper: null,
        lowerWeeks: 0, upperWeeks: n,
        totalWeeks: n, fcForRefinements: 0, totalFcNeeded: 0,
        totalRfc: 0, leftoverRfc: 0, canAfford: false, delta: 0, fcSaved: 0,
        impossible: true,
      };
    }

    let lower: Strategy;
    let upper: Strategy;
    let upperWeeks: number;

    if (avgRfc <= STRATEGIES[0].rfcPerWeek) {
      // All Strategy A is sufficient
      lower = STRATEGIES[0];
      upper = STRATEGIES[0];
      upperWeeks = 0;
    } else {
      // Find the two bracketing strategies
      let bracketIdx = 0;
      for (let i = 0; i < STRATEGIES.length - 1; i++) {
        if (STRATEGIES[i].rfcPerWeek < avgRfc && avgRfc <= STRATEGIES[i + 1].rfcPerWeek) {
          bracketIdx = i;
          break;
        }
        // Handle exact match on a strategy
        if (STRATEGIES[i].rfcPerWeek === avgRfc) {
          bracketIdx = i - 1 >= 0 ? i - 1 : 0;
          break;
        }
      }
      lower = STRATEGIES[bracketIdx];
      upper = STRATEGIES[bracketIdx + 1];

      // Minimum upper-strategy weeks needed to hit rfcNeeded
      const upperRfcPerWeek = upper.rfcPerWeek - lower.rfcPerWeek;
      const deficit = rfcNeeded - n * lower.rfcPerWeek;
      upperWeeks = Math.min(n, Math.ceil(deficit / upperRfcPerWeek));
    }

    const lowerWeeks = n - upperWeeks;
    const totalRfc = upperWeeks * upper.rfcPerWeek + lowerWeeks * lower.rfcPerWeek;
    const fcForRefinements = upperWeeks * upper.fcPerWeek + lowerWeeks * lower.fcPerWeek;
    const totalFcNeeded = fcForBuildings + fcForRefinements;
    const leftoverRfc = Math.round(totalRfc - rfcNeeded);
    const canAfford = playerFc >= totalFcNeeded;
    const delta = playerFc - totalFcNeeded;

    // Savings vs doing all N weeks at the upper strategy (the minimum pure strategy that works)
    const pureUpperFcRefines = n * upper.fcPerWeek;
    const fcSaved = pureUpperFcRefines - fcForRefinements;

    return {
      lower, upper: upperWeeks > 0 ? upper : null,
      lowerWeeks, upperWeeks,
      totalWeeks: n, fcForRefinements, totalFcNeeded,
      totalRfc, leftoverRfc, canAfford, delta, fcSaved,
      impossible: false,
    };
  });

  readonly totalSpeedPct = computed(() =>
    this.baseSpeed()
    + PET_BOOSTS[this.petLevel()]
    + (this.hasVp() ? 10 : 0)
    + (this.hasChiefOrder() ? 20 : 0)
  );

  /** Reduced minutes for a single stage of a building's tier */
  private reducedStageMinutes(baseMin: number): number {
    const multiplier = 1 + this.totalSpeedPct() / 100;
    const discountMin = this.expertDiscount() * 60;
    return Math.max(0, baseMin / multiplier - discountMin);
  }

  readonly buildTimeResult = computed((): BuildTimeResult | null => {
    const t = this.targetLevel();
    const breakdown = this.levelBreakdown();
    const rows: BuildTimeRow[] = [];
    let totalMinutes = 0;

    for (let i = 0; i < t; i++) {
      // Skip tiers already complete at the configured start point (no building needs them)
      if (breakdown[i].fc === 0 && breakdown[i].rfc === 0) continue;
      const levelMin = this.calcTierBuildMinutes(i);
      totalMinutes += levelMin;
      rows.push({ label: TIER_LABELS[i], totalMinutes: levelMin });
    }

    return { rows, totalMinutes, totalSpeedPct: this.totalSpeedPct() };
  });

  /** Total speedup minutes for one tier across all buildings included in the selected mode/target */
  private calcTierBuildMinutes(tierIndex: number): number {
    const m = this.mode();
    const target = this.targetLevel();
    let total = 0;
    for (const b of BUILDINGS) {
      const maxLevels =
        m === 'all'    ? target :
        m === 'rally'  ? b.rallyLevels(target) :
                         b.joinerLevels(target);
      const targetIdx = Math.min(target, maxLevels);
      const startIdx = this.startIdxFor(b.id);
      if (tierIndex < startIdx || tierIndex >= targetIdx) continue;
      total += this.reducedStageMinutes(b.minutesPerStage[tierIndex]) * STAGES_PER_LEVEL;
    }
    return total;
  }

  formatDuration(minutes: number): string {
    const d = Math.floor(minutes / (24 * 60));
    const h = Math.floor((minutes % (24 * 60)) / 60);
    const m = Math.round(minutes % 60);
    const parts: string[] = [];
    if (d > 0) parts.push(`${d}d`);
    if (h > 0) parts.push(`${h}h`);
    if (m > 0 || parts.length === 0) parts.push(`${m}m`);
    return parts.join(' ');
  }

  onFcInput(event: Event) {
    const val = parseInt((event.target as HTMLInputElement).value, 10);
    this.fc.set(isNaN(val) || val < 0 ? 0 : val);
  }

  onRfcInput(event: Event) {
    const val = parseInt((event.target as HTMLInputElement).value, 10);
    this.rfc.set(isNaN(val) || val < 0 ? 0 : val);
  }

  onTargetWeeksInput(event: Event) {
    const val = parseInt((event.target as HTMLInputElement).value, 10);
    this.targetWeeks.set(isNaN(val) || val < 0 ? 0 : val);
  }

  onModeChange(value: 'joiner' | 'rally' | 'all') {
    this.mode.set(value);
    this.selectedStrategyIndex.set(-1);
  }

  onTargetLevelChange(value: 0 | 1 | 2 | 3 | 4 | 5) {
    this.targetLevel.set(value);
    this.selectedStrategyIndex.set(-1);
  }

  onStartPointChange(value: 'fc5' | 'fc8' | 'custom') {
    const previous = this.startPoint();
    if (value === 'custom' && previous !== 'custom') {
      // Preseed the individual selectors with whichever preset was active
      const presetDisplayIdx = previous === 'fc8' ? START_LEVEL_FC5_OFFSET + 3 : START_LEVEL_FC5_OFFSET;
      this.customStartLevels.set(
        Object.fromEntries(BUILDINGS.map((b) => [b.id, presetDisplayIdx])),
      );
    }
    this.startPoint.set(value);
  }

  onCustomStartLevelChange(buildingId: string, value: number) {
    this.customStartLevels.update((levels) => ({ ...levels, [buildingId]: value }));
  }

  selectStrategy(index: number) {
    this.selectedStrategyIndex.set(this.selectedStrategyIndex() === index ? -1 : index);
  }

  targetLevelLabel(): string {
    return LEVEL_LABELS[this.targetLevel()];
  }

  /** Tier-count index (0=FC5 .. 5=FC10) the given building is already at before upgrades begin */
  private startIdxFor(buildingId: string): number {
    const sp = this.startPoint();
    if (sp === 'fc5') return 0;
    if (sp === 'fc8') return 3;
    const displayIdx = this.customStartLevels()[buildingId] ?? START_LEVEL_FC5_OFFSET;
    return Math.max(0, displayIdx - START_LEVEL_FC5_OFFSET);
  }

  private calcBuildingCost(mode: 'joiner' | 'rally' | 'all', levels: number): LevelCost {
    let fc = 0, rfc = 0;
    for (const b of BUILDINGS) {
      const maxLevels =
        mode === 'all'    ? levels :
        mode === 'rally'  ? b.rallyLevels(levels) :
                            b.joinerLevels(levels);
      const targetIdx = Math.min(levels, maxLevels);
      const startIdx = this.startIdxFor(b.id);
      for (let l = startIdx; l < targetIdx; l++) {
        fc += b.costs[l].fc;
        rfc += b.costs[l].rfc;
      }
    }
    return { fc, rfc };
  }
}
